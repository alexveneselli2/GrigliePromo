// Stored login of a test user for development scripts (D-002).
//
//   npm run login -- --user hq [--no-open] [--port 3100]   sign in once in the browser, run the identity question, keep the refresh
//                                            token in the Keychain (macOS) or the kernel keyring (Linux, F-250)
//   On a server without a browser (F-250): ssh -L 3100:127.0.0.1:3100 <server>, then --port 3100 and open the printed address
//   on your own computer. The callback carries the port, so both sides of the tunnel use the same number.
//   npm run login -- --status                 for each test user: refresh with the stored login, then current_user and the identity question
//   npm run login -- --forget hq              delete a stored login
//
// Use a browser session where no other Strategy user is signed in: Library's SSO would sign that user in instead.
// The script refuses to store a login whose identity-question result belongs to another test user, or that Mosaic runs
// as the same Strategy user as another test user's stored login. On a new model with no identity question yet (step PM),
// it checks only the second, and says so: draft the question with npm run discover -- --metric "<metric>".
// An app without a Mosaic model (F-158) has no identity question: the script asks Library who the login is
// (GET /api/sessions/userInfo, the same Strategy user ID as Mosaic's current_user, F-065) and checks only the second.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseArgs } from "node:util";
import { appConfig, type TestUserId } from "../src/app.config.js";
import { APP_HOST, loadConfig, mask, type Config } from "../src/config.js";
import { loadGolden, type Golden } from "../src/evals/golden.js";
import { identityCheckQuestion, mosaicUser, projectValue, runIdentityCheck } from "../src/evals/identity-check.js";
import { forgetLogin, libraryFor, loadLogin, newOAuth, saveLogin, secretStoreName, sessionFor } from "../src/dev/stored-login.js";
import { callText, withMosaic } from "../src/mosaic/client.js";
import { LibraryError } from "../src/mosaic/library.js";
import { beginLogin, finishLogin, refreshNow, type SessionAuth, type StrategyOAuth } from "../src/mosaic/oauth.js";
import { appMosaic, type AppMosaic } from "../src/mosaic/sourced.js";

const LOGIN_TIMEOUT_MS = 5 * 60_000;
const users = Object.keys(appConfig.testUsers) as TestUserId[];
const log = (line: string) => console.log(`   ${line}`);

function isUser(u: string | undefined): u is TestUserId {
  return u !== undefined && (users as string[]).includes(u);
}

/** The app's identity question, or why there is none yet (an app on a new model, before step PM ends). */
function identityQuestion(mosaic: AppMosaic): { golden: Golden; questionId: string } | { missing: string } {
  let golden: Golden;
  try {
    golden = loadGolden();
  } catch (e) {
    return { missing: `evals/golden-questions.yaml cannot be read (${e instanceof Error ? e.message.split("\n")[0] : String(e)})` };
  }
  const questionId = identityCheckQuestion();
  if (golden.model !== mosaic.model) return { missing: `evals/golden-questions.yaml is for model "${golden.model ?? "(none)"}", the app uses "${mosaic.model}"` };
  if (!questionId) return { missing: "src/app.config.ts has no identityCheckQuestion" };
  if (!golden.questions.some((q) => q.id === questionId)) return { missing: `evals/golden-questions.yaml has no ${questionId}` };
  return { golden, questionId };
}

interface LoginCheck {
  userId: string | undefined;
  /** test users whose identity-question result this login gives; undefined when there is no identity question yet */
  matched: string[] | undefined;
  text: string;
}

/** Who Mosaic runs this login as, and, when the app has its identity question, whose result it gives. In an app without
 *  a Mosaic model (F-158): who Library says the login is. */
async function checkLogin(config: Config, oauth: StrategyOAuth, session: SessionAuth): Promise<LoginCheck> {
  const mosaic = appMosaic();
  if (!mosaic) {
    // As the Mosaic branch does when current_user fails: say why, and let the login be stored, so that
    // npm run library-probe can show what Library answers; --status then reports it as not ok
    try {
      const me = await libraryFor(config, oauth, session).userInfo();
      // The name too: an ID alone does not show that the company's SSO signed in another account of the person (F-161)
      return { userId: me.id, matched: undefined, text: `Strategy user "${me.fullName ?? "(no name)"}" ${mask(me.id)} (Library); this app reads no Mosaic model, so it has no identity question` };
    } catch (e) {
      const why = e instanceof LibraryError ? `HTTP ${e.status}${e.code ? ` ${e.code}` : ""}: ${e.message}` : e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      return { userId: undefined, matched: undefined, text: `Strategy user unknown: Library did not say who this login is (${why}). Run npm run library-probe to see what Library answers` };
    }
  }
  const setup = identityQuestion(mosaic);
  return withMosaic(config.mosaicMcpUrl, session, async (client) => {
    if ("missing" in setup) {
      const project = projectValue(await callText(client, "get_projects", {}), mosaic.project);
      const me = await mosaicUser(client, project, mosaic.model);
      const who = me.value ? mask(me.value) : `unknown (${me.error})`;
      return { userId: me.value, matched: undefined, text: `Mosaic user ${who}; no identity question yet: ${setup.missing}` };
    }
    const r = await runIdentityCheck(client, {
      golden: setup.golden,
      questionId: setup.questionId,
      project: mosaic.project,
      testUsers: appConfig.testUsers,
    });
    const who = r.mosaicUser.value ? mask(r.mosaicUser.value) : `unknown (${r.mosaicUser.error})`;
    return {
      userId: r.mosaicUser.value,
      matched: r.matchedUsers,
      text: `Mosaic user ${who}; ${r.questionId} = ${r.numbers.join(" ") || "(no numbers)"} → ${r.matchedUsers.join(", ") || "no match"}`,
    };
  });
}

/** Another test user whose stored login Mosaic runs as the same Strategy user. */
function sameUserAs(config: Config, user: TestUserId, userId: string | undefined): TestUserId | undefined {
  if (!userId) return undefined;
  return users.find((other) => other !== user && loadLogin(config, other)?.userId === userId);
}

/** Serves /login (a redirect to Strategy) and waits for the OAuth callback at the root, then completes the login. */
function waitForCallback(
  server: ReturnType<typeof createServer>,
  oauth: ReturnType<typeof newOAuth>,
  session: SessionAuth,
  authorizationUrl: URL,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no login within 5 minutes")), LOGIN_TIMEOUT_MS);
    server.on("request", async (req, res) => {
      const url = new URL(req.url ?? "/", `http://${APP_HOST}`);
      const q = (k: string) => url.searchParams.get(k) ?? undefined;
      if (url.pathname === "/login") {
        res.writeHead(302, { Location: authorizationUrl.href, "Cache-Control": "no-store" }).end();
        return;
      }
      if (url.pathname !== "/" || (!q("code") && !q("error"))) {
        res.writeHead(404).end();
        return;
      }
      const page = (text: string) => `<!doctype html><meta charset="utf-8"><title>MIA login</title><p style="font:16px system-ui;margin:3rem">${text}</p>`;
      try {
        if (q("error")) throw new Error(`Strategy: ${q("error")} ${q("error_description") ?? ""}`.trim());
        await finishLogin(oauth, session, { code: q("code"), state: q("state"), iss: q("iss") });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page("Signed in: you can close this window."));
        clearTimeout(timer);
        resolve();
      } catch (e) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(page("Sign-in failed: go back to the terminal."));
        clearTimeout(timer);
        reject(e);
      }
    });
  });
}

/** The command that opens a browser here, or undefined (Linux with no display: a server reached over SSH, F-250). */
function browserOpener(): string | undefined {
  if (process.platform === "darwin") return "open";
  if (process.platform === "linux") return process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? "xdg-open" : undefined;
  return undefined;
}

async function login(config: Config, user: TestUserId, open: boolean, port: number): Promise<number> {
  const strategyUser = appConfig.testUsers[user].strategyUser;
  const server = createServer();
  await new Promise<void>((r, j) => {
    server.once("error", j);
    server.listen(port, APP_HOST, () => r());
  });
  const redirectUri = `http://${APP_HOST}:${(server.address() as AddressInfo).port}/`;
  try {
    const oauth = newOAuth(config, redirectUri, log);
    const session = oauth.newSession();
    const url = await beginLogin(oauth, session);
    const start = `${redirectUri}login`;
    console.log(`Login as ${strategyUser} (${user}). Open this address in a browser session where no other Strategy user is signed in:\n\n${start}\n`);
    const opener = open ? browserOpener() : undefined;
    if (opener) spawn(opener, [start], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
    else if (open && process.platform === "linux") {
      const p = (server.address() as AddressInfo).port;
      console.log(`No browser on this computer. From your own computer: ssh -L ${p}:127.0.0.1:${p} <this server>, then open the address above there.${port ? "" : " Use --port <n> to keep the same port each time."}`);
    }
    await waitForCallback(server, oauth, session, url);
    // Who answers the check: Mosaic, or Library in an app without a Mosaic model (F-158)
    const asker = appMosaic() ? "Mosaic" : "Library";
    console.log(appMosaic() ? "Signed in. Checking who Mosaic runs as…" : "Signed in. Checking who Library says this login is…");

    const first = await checkLogin(config, oauth, session);
    console.log(`   ${first.text}`);
    if (first.matched && !first.matched.includes(user)) {
      console.error(`\nNot stored: this login does not give ${user}'s ${identityCheckQuestion()} result. Probably the browser was already signed in to Strategy as another user.`);
      return 1;
    }
    const twin = sameUserAs(config, user, first.userId);
    if (twin) {
      console.error(`\nNot stored: ${asker === "Mosaic" ? "Mosaic runs this login as" : "Library says this login is"} the same Strategy user as the stored login of ${twin}. Probably the browser was already signed in to Strategy as ${twin}.`);
      return 1;
    }
    if (!first.matched && appMosaic()) console.log("   Only the Strategy user was checked. Draft the identity question with npm run discover -- --metric \"<metric>\" (mia-new-app skill).");

    console.log("Refreshing the access token once, to check that the refresh works…");
    const before = session.tokens()?.refresh_token;
    await refreshNow(oauth, session);
    const after = session.tokens()?.refresh_token;
    const second = await checkLogin(config, oauth, session);
    console.log(`   refresh ok; refresh token rotated: ${before !== after ? "yes" : "no"}; ${second.text}`);
    if (second.userId !== first.userId) {
      console.error(`\nNot stored: after the refresh ${asker === "Mosaic" ? "Mosaic runs as a different user" : "Library says the login is a different Strategy user"}.`);
      return 1;
    }

    const now = new Date().toISOString();
    const tokens = session.tokens();
    if (!after || !oauth.client || !tokens?.issuer) throw new Error("the token response has no refresh token or issuer");
    saveLogin(config, user, {
      refreshToken: after,
      clientId: oauth.client.client_id,
      issuer: tokens.issuer,
      userId: first.userId,
      loginAt: now,
      refreshedAt: now,
    });
    if (loadLogin(config, user)?.refreshToken !== after) throw new Error(`the ${secretStoreName()} did not return what was stored`);
    console.log(`\nStored login for ${user} in the ${secretStoreName()} (refresh token ${mask(after)}).`);
    return 0;
  } finally {
    server.close();
  }
}

async function status(config: Config): Promise<number> {
  let failures = 0;
  for (const user of users) {
    const stored = loadLogin(config, user);
    if (!stored) {
      console.log(`${user.padEnd(8)} no stored login`);
      continue;
    }
    const ageH = ((Date.now() - Date.parse(stored.loginAt)) / 3_600_000).toFixed(1);
    try {
      const { oauth, session, rotated } = await sessionFor(config, user);
      const r = await checkLogin(config, oauth, session);
      // Without a Mosaic model, a login Library cannot name is not ok (F-158)
      const ok = (r.matched === undefined || r.matched.includes(user)) && r.userId === stored.userId && !sameUserAs(config, user, r.userId) && (appMosaic() !== undefined || r.userId !== undefined);
      if (!ok) failures++;
      console.log(`${user.padEnd(8)} ${ok ? "ok" : "MISMATCH"}; login ${ageH} h ago; refresh ok, rotated ${rotated ? "yes" : "no"}; ${r.text}`);
    } catch (e) {
      failures++;
      console.log(`${user.padEnd(8)} FAILED; login ${ageH} h ago; ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    }
  }
  return failures ? 1 : 0;
}

const { values } = parseArgs({
  options: { user: { type: "string" }, status: { type: "boolean" }, forget: { type: "string" }, "no-open": { type: "boolean" }, port: { type: "string" } },
});
const config = loadConfig();
let code: number;
if (values.status) {
  code = await status(config);
} else if (values.forget !== undefined) {
  if (!isUser(values.forget)) throw new Error(`--forget takes one of: ${users.join(", ")}`);
  console.log(forgetLogin(config, values.forget) ? `Stored login for ${values.forget} deleted.` : `No stored login for ${values.forget}.`);
  code = 0;
} else if (isUser(values.user)) {
  const port = values.port === undefined ? 0 : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port takes a port number, such as 3100");
  code = await login(config, values.user, !values["no-open"], port);
} else {
  console.error(`Usage: npm run login -- --user <${users.join("|")}> [--no-open] [--port <n>] | --status | --forget <user>`);
  code = 2;
}
process.exit(code);
