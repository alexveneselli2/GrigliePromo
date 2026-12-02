// An app without a Mosaic model (F-158): the kit's server reads who the person is from Library, runs no Mosaic set-up,
// and refuses h.asUser with a clear message. No network: Library is a fake fetch, and STRATEGY_BASE_URL points at a fake
// Mosaic that must receive no call, so a Mosaic call fails a test here instead of reaching the network.
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DraftStore } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig, type Config } from "../src/config.js";
import { libraryFor } from "../src/dev/stored-login.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type AppModule, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { startFakeMosaic, TEST_MOSAIC, type FakeMosaic } from "./fake-mosaic.js";

// Two people, each with their own token and Strategy user ID
const TOKEN = "AT-must-not-leak";
const LIBRARY_ID = "7C1B0000000000000000000000000042";
const OTHER_TOKEN = "AT-other-must-not-leak";
const OTHER_ID = "7C1B0000000000000000000000000043";
const PEOPLE: Record<string, { id: string; fullName: string }> = {
  [TOKEN]: { id: LIBRARY_ID, fullName: "Rossi, Anna" },
  [OTHER_TOKEN]: { id: OTHER_ID, fullName: "Bianchi, Luca" },
};

interface Call {
  method: string;
  path: string;
  token: string | null;
}

/** Library as a fake fetch: userInfo answers who the token belongs to, anything else is a 404. Every call is recorded
 *  with its token header. `hold` makes userInfo wait for a promise the test releases; `fail` makes it answer 500 */
function fakeLibrary(calls: Call[], ctl: { hold?: Promise<void>; fail?: boolean } = {}): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const token = new Headers(init?.headers).get("X-MSTR-AuthToken");
    calls.push({ method: init?.method ?? "GET", path: url.pathname, token });
    if (url.pathname.endsWith("/api/sessions/userInfo")) {
      if (ctl.hold) await ctl.hold;
      if (ctl.fail) return Response.json({ code: "ERR001", message: "Library is down" }, { status: 500 });
      const person = PEOPLE[token ?? ""];
      return person ? Response.json(person) : Response.json({ code: "ERR003", message: "no session" }, { status: 401 });
    }
    return Response.json({ code: "ERR004", message: "not found" }, { status: 404 });
  };
}

// An app module with a page that tries Mosaic, one that asks who the person is, and a preference
const testModule: AppModule = {
  routes(app, h) {
    app.get("/api/tries-mosaic", h.api("tries-mosaic", async (_req, res, s) => res.json(await h.asUser(s, async (_c, ctx) => ctx.userId))));
    app.get("/api/who", h.api("who", async (_req, res, s) => res.json({ userId: await h.userId(s), mosaic: h.mosaic ?? null })));
  },
  prefs: { period: (v) => (typeof v === "string" ? { value: v } : { error: "a period" }) },
};

const sessions = new SessionStore<SessionData>(60_000);
const calls: Call[] = [];
const ctl: { hold?: Promise<void>; fail?: boolean } = {};
let config: Config;
let oauth: StrategyOAuth;
let server: Server;
let mosaic: FakeMosaic;
let drafts: DraftStore;
let auditFile: string;
const logs: string[] = [];

beforeAll(async () => {
  // Mosaic exists at the base URL, so any call to it is recorded here and fails the last test
  mosaic = await startFakeMosaic({ project: TEST_MOSAIC.project, models: { [TEST_MOSAIC.model]: ["a"] }, answer: () => ({ columns: ["n"], rows: [[1]] }) });
  let handler: express.Express | undefined;
  server = createServer((req, res) => handler!(req, res));
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  config = parseConfig(`STRATEGY_BASE_URL=${mosaic.baseUrl}\nPORT=${port}\n`);
  oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const dir = mkdtempSync(join(tmpdir(), "mia-library-only-test-"));
  auditFile = join(dir, "audit.jsonl");
  drafts = new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl"));
  // mosaic: null is an app without a Mosaic model, whatever this app's own config says
  handler = createApp({ config: { ...config, dataDir: dir }, oauth, sessions, golden: loadGolden(), mosaic: null, log: (l) => logs.push(l), appModule: testModule, drafts, audit: new AuditLog(auditFile), fetch: fakeLibrary(calls, ctl) });
});

afterAll(async () => {
  server.close();
  await mosaic.close();
});

function signedIn(token = TOKEN) {
  const auth = oauth.newSession();
  auth.saveTokens({ access_token: token, refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 });
  const s = sessions.create({ auth, identity: undefined });
  return { s, cookie: `${SESSION_COOKIE}=${s.id}` };
}

const get = (path: string, cookie: string) => fetch(config.appBaseUrl + path, { headers: { cookie } });
const userInfoCalls = () => calls.filter((c) => c.path.endsWith("/api/sessions/userInfo")).length;

describe("an app without a Mosaic model (F-158)", () => {
  it("knows the person by the Strategy user ID Library gives, read once per session with their own token", async () => {
    const { s, cookie } = signedIn();
    const before = userInfoCalls();
    expect(await (await get("/api/who", cookie)).json()).toEqual({ userId: LIBRARY_ID, mosaic: null });
    expect((await get("/api/drafts", cookie)).status).toBe(200);
    expect(await (await get("/api/who", cookie)).json()).toEqual({ userId: LIBRARY_ID, mosaic: null });
    expect(userInfoCalls() - before).toBe(1);
    expect(calls.at(-1)?.token).toBe(TOKEN);
    expect(s.data.mosaic).toBeUndefined();
    expect(s.data.person).toEqual({ name: "Rossi, Anna" });
  });

  it("shares one Library read between requests that arrive while it runs", async () => {
    const { cookie } = signedIn();
    let release!: () => void;
    ctl.hold = new Promise((r) => (release = r));
    const before = userInfoCalls();
    const both = Promise.all([get("/api/who", cookie), get("/api/who", cookie)]);
    // both requests are in the server before Library answers
    while (userInfoCalls() === before) await new Promise((r) => setTimeout(r, 5));
    await new Promise((r) => setTimeout(r, 30));
    release();
    const [a, b] = await both;
    ctl.hold = undefined;
    expect(await a.json()).toEqual({ userId: LIBRARY_ID, mosaic: null });
    expect(await b.json()).toEqual({ userId: LIBRARY_ID, mosaic: null });
    expect(userInfoCalls() - before).toBe(1);
  });

  it("reads again after a failed read, and keeps no failure", async () => {
    const { cookie } = signedIn();
    ctl.fail = true;
    const failed = await get("/api/who", cookie);
    ctl.fail = false;
    expect(failed.status).toBe(502);
    expect(await (await get("/api/who", cookie)).json()).toEqual({ userId: LIBRARY_ID, mosaic: null });
  });

  it("keeps two people's drafts and preferences apart, and one person's in every session of theirs", async () => {
    const anna = signedIn(TOKEN);
    const annaAgain = signedIn(TOKEN);
    const luca = signedIn(OTHER_TOKEN);
    drafts.add({ owner: LIBRARY_ID, action: "nothing", title: "Anna's draft", payload: {}, lang: "en", author: "agent" });
    const titles = async (cookie: string) => ((await (await get("/api/drafts", cookie)).json()) as { drafts: { title: string }[] }).drafts.map((d) => d.title);
    expect(await titles(anna.cookie)).toContain("Anna's draft");
    expect(await titles(annaAgain.cookie)).toContain("Anna's draft");
    expect(await titles(luca.cookie)).not.toContain("Anna's draft");

    const put = await fetch(`${config.appBaseUrl}/api/prefs`, { method: "PUT", headers: { cookie: anna.cookie, "content-type": "application/json" }, body: JSON.stringify({ period: "2026-11" }) });
    expect(put.status).toBe(200);
    expect(await (await get("/api/prefs", annaAgain.cookie)).json()).toEqual({ prefs: { period: "2026-11" } });
    expect(await (await get("/api/prefs", luca.cookie)).json()).toEqual({ prefs: {} });
  });

  it("tells the pages so in /api/me, with Library's user ID once it is known", async () => {
    const { cookie } = signedIn();
    const first = (await (await get("/api/me", cookie)).json()) as { app: { mosaic: boolean }; userId: string | null; mosaicUser: string | null };
    expect(first.app.mosaic).toBe(false);
    expect(first.mosaicUser).toBeNull();
    await get("/api/who", cookie);
    const next = (await (await get("/api/me", cookie)).json()) as { userId: string | null; person: string | null };
    expect(next.userId).toBe(LIBRARY_ID);
    expect(next.person).toBe("Rossi, Anna");
  });

  it("checks identity with Library, not with a golden question, and keeps nothing of the check in the session", async () => {
    const { s, cookie } = signedIn();
    const res = await get("/api/identity-check", cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { library: { userId: string; name: string | null }; durationMs: number };
    expect(body.library).toEqual({ userId: LIBRARY_ID, name: "Rossi, Anna" });
    expect(JSON.stringify(body)).not.toContain(TOKEN);
    expect(s.data.libraryUserId).toBeUndefined();
  });

  it("refuses h.asUser with the reason", async () => {
    const { cookie } = signedIn();
    const res = await get("/api/tries-mosaic", cookie);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toContain("h.library");
  });

  it("writes Library calls to the audit with no token, logs no token, and never called Mosaic", () => {
    const audit = readFileSync(auditFile, "utf8");
    expect(audit).toContain("/api/sessions/userInfo");
    expect(audit).not.toContain(TOKEN);
    expect(logs.join("\n")).not.toContain(TOKEN);
    expect(mosaic.calls).toEqual([]);
  });
});

describe("a script's Library client (F-158)", () => {
  it("sends the session's token in X-MSTR-AuthToken and reports the call without it", async () => {
    const scriptCalls: Call[] = [];
    const reported: unknown[] = [];
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: TOKEN, refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 });
    const me = await libraryFor(config, oauth, auth, (c) => reported.push(c), fakeLibrary(scriptCalls)).userInfo();
    expect(me).toEqual({ id: LIBRARY_ID, fullName: "Rossi, Anna" });
    expect(scriptCalls).toEqual([{ method: "GET", path: "/MicroStrategyLibrary/api/sessions/userInfo", token: TOKEN }]);
    expect(JSON.stringify(reported)).not.toContain(TOKEN);
  });
});
