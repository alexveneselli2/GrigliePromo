// HTTP tests of the kit's server with no network: no Strategy calls happen on these paths.
// Adapted in kit v3.1 from the Sprint 0 tests; the drafts tests cover the generic approval flow (H3).
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { appConfig } from "../src/app.config.js";
import { DraftStore } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig, type Config } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { emailEnabled } from "../src/approvals/email.js";
import { createApp, LANG_COOKIE, sessionCookieOptions, shellNav, type AppModule, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { inEveryLang, OTHER_LANG } from "./langs.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

// The kit's email action is tested whatever the app's config says: an app that sends no email deletes its `email`
// block, and these tests still run against an empty one (F-159)
vi.mock("../src/app.config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/app.config.js")>();
  // kit v0.6: an embedded Strategy dashboard on the test environment, and the login mode of a company login
  const strategyDashboard = { url: "https://studio.example.com/MicroStrategyLibrary/app/P1/D1", name: "Store performance", loginMode: 1048576 };
  return { ...real, appConfig: { ...real.appConfig, strategyDashboard, email: (real.appConfig as { email?: unknown }).email ?? { recipients: {} } } };
});

const TOKENS = { access_token: "AT-must-not-leak", refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 };
const ID_TOKEN = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ preferred_username: "mia.roma" })).toString("base64url")}.c2ln`;

// An app module with one action, as P6 would add for the reference app
const testModule: AppModule = {
  actions: {
    "client-message": { label: inEveryLang("Client message"), editable: { subject: 200, body: 2000 } },
    // kit v0.5: a field the person may empty, and an onEdit that sees the draft and gives it a new title
    "follow-up": {
      label: inEveryLang("Follow-up"),
      editable: { subject: 200, note: 500 },
      clearable: ["note"],
      onEdit: (patch, payload, _lang, draft) => ({ payload: patch, title: `${draft.action}: ${patch.subject ?? String(payload.subject)}` }),
      // kit v0.6 (F-243): the action's own words for an approved draft, in place of the shell's generic "approved"
      approved: inEveryLang("Requested on the other system (simulated)"),
    },
  },
};

const sessions = new SessionStore<SessionData>(60_000);
let config: Config;
let oauth: StrategyOAuth;
let server: Server;
let base: string;
let auditFile: string;
let outboxFile: string;
let drafts: DraftStore;

beforeAll(async () => {
  // The app redirects other host names to its own address, so its config needs the real port.
  let handler: express.Express | undefined;
  server = createServer((req, res) => handler!(req, res));
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\n`);
  oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  // Runtime files go to a temp folder, never to var/
  const dir = mkdtempSync(join(tmpdir(), "mia-server-test-"));
  auditFile = join(dir, "audit.jsonl");
  outboxFile = join(dir, "outbox.jsonl");
  drafts = new DraftStore(join(dir, "approvals.json"), outboxFile);
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {}, appModule: testModule, drafts, audit: new AuditLog(auditFile) });
  base = config.appBaseUrl;
});

afterAll(() => {
  server.close();
});

/** A signed-in session; with a user ID, as if Mosaic had already answered current_user for it. */
function signedInSession(userId?: string) {
  const auth = oauth.newSession();
  auth.saveTokens({ ...TOKENS, id_token: ID_TOKEN });
  const s = sessions.create({ auth, identity: { source: "id_token", name: undefined, username: "mia.roma", email: undefined, subject: undefined, claimNames: ["preferred_username"] } });
  if (userId) s.data.mosaic = { userId, projectId: "P", semantics: undefined };
  return s;
}

const get = (path: string, cookie?: string) => fetch(base + path, { redirect: "manual", headers: cookie ? { cookie } : {} });
const send = (method: string, path: string, body: unknown, cookie?: string) =>
  fetch(base + path, { method, redirect: "manual", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });

describe("the embedded Strategy dashboard (kit v0.6, F-248)", () => {
  it("is offered at start-up on the environment the app signs in to, with Library's login dialog", async () => {
    const cookie = `${SESSION_COOKIE}=${signedInSession("3F2A0000000000000000000000000009").id}`;
    const info = (await (await get("/api/app", cookie)).json()) as { strategyDashboard?: unknown };
    expect(info.strategyDashboard).toEqual({
      url: "https://studio.example.com/MicroStrategyLibrary/app/P1/D1",
      name: "Store performance",
      loginUrl: "https://studio.example.com/MicroStrategyLibrary/auth/login-dialog.jsp?loginMode=1048576",
    });
  });
  it("writes how the login window ended to the audit, the message's shape only; refuses anything else", async () => {
    const cookie = `${SESSION_COOKIE}=${signedInSession("3F2A0000000000000000000000000009").id}`;
    expect((await send("POST", "/api/embed/session", { via: "closed", type: "undefined", fields: [], ms: 5 })).status).toBe(401);
    const res = await send("POST", "/api/embed/session", { via: "message", type: "object", fields: ["status"], ms: 812, value: "AT-must-not-leak" }, cookie);
    expect(res.status).toBe(200);
    const line = JSON.parse(readFileSync(auditFile, "utf8").trim().split("\n").at(-1)!) as Record<string, unknown>;
    expect(line).toMatchObject({ kind: "embed", action: "library-login", via: "message", message: { type: "object", fields: ["status"] }, ms: 812 });
    expect(JSON.stringify(line)).not.toContain("AT-must-not-leak");
    expect((await send("POST", "/api/embed/session", { via: "message", type: "object", fields: ["a.b.c"], ms: 1 }, cookie)).status).toBe(400);
  });
});

describe("an export's audit line (F-139)", () => {
  it("keeps the page and the row count, never the data; refuses a body without them", async () => {
    const cookie = `${SESSION_COOKIE}=${signedInSession("3F2A0000000000000000000000000009").id}`;
    expect((await send("POST", "/api/audit/export", { page: "A list", rows: 12 })).status).toBe(401);
    const res = await send("POST", "/api/audit/export", { page: "A list", rows: 12, data: "a row's text" }, cookie);
    expect(res.status).toBe(200);
    const line = JSON.parse(readFileSync(auditFile, "utf8").trim().split("\n").at(-1)!) as Record<string, unknown>;
    expect(line).toMatchObject({ kind: "export", page: "A list", rows: 12 });
    expect(JSON.stringify(line)).not.toContain("a row's text");
    expect((await send("POST", "/api/audit/export", { page: "", rows: 1 }, cookie)).status).toBe(400);
    expect((await send("POST", "/api/audit/export", { page: "A list", rows: -1 }, cookie)).status).toBe(400);
  });
});

describe("health check", () => {
  it("answers ok with no session", async () => {
    const res = await get("/healthz");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });
});

describe("host name", () => {
  it("a request on another host name moves to the app's own address", async () => {
    const res = await new Promise<{ status: number | undefined; location: string | undefined }>((resolve, reject) => {
      const port = new URL(base).port;
      request({ host: "127.0.0.1", port, path: "/auth/login", headers: { Host: `localhost:${port}` } }, (r) => {
        r.resume();
        resolve({ status: r.statusCode, location: r.headers.location });
      })
        .on("error", reject)
        .end();
    });
    expect(res).toEqual({ status: 302, location: `${base}/auth/login` });
  });
});

describe("without a session", () => {
  it("the root shows the welcome page, whose button starts the Strategy login", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('href="/auth/login"');
  });

  it("the welcome texts and the page assets need no session", async () => {
    const w = await get("/api/welcome");
    expect(w.status).toBe(200);
    const body = (await w.json()) as { app: { brand: { mark: string }; uiAll: { en: { welcomeLogin: string } } } };
    // the app's own words for the button (an app without Mosaic does not promise it), whatever they are
    expect(body.app.uiAll.en.welcomeLogin).toBe((appConfig.ui as unknown as Record<string, { welcomeLogin: string }>).en!.welcomeLogin);
    expect(body.app.uiAll.en.welcomeLogin).toMatch(/\S/);
    expect(body.app.brand.mark).toBeTruthy();
    expect((await get("/assets/shell.js")).status).toBe(200);
    expect((await get("/assets/app.css")).status).toBe(200);
    expect((await get("/assets/nothing.js")).status).toBe(404);
  });

  it("/api/welcome says whether the app has Mosaic and something to approve, as /api/me does, with no session", async () => {
    type Flags = { app: { mosaic: boolean; approvals: boolean } };
    const flags = (b: Flags) => ({ mosaic: b.app.mosaic, approvals: b.app.approvals });
    // This server has a Mosaic model and actions: both true, the same as /api/me's
    const w = (await (await get("/api/welcome")).json()) as Flags;
    expect(flags(w)).toEqual({ mosaic: true, approvals: true });
    const me = (await (await get("/api/me", `${SESSION_COOKIE}=${signedInSession().id}`)).json()) as Flags;
    expect(flags(w)).toEqual(flags(me));
    // An app with no Mosaic model and no action of its own: mosaic false; approvals only if the kit's email action is in
    // the registry (this file's mock gives every run an `email` block, so the false case is drawn in test/welcome-env.test.ts)
    let handler: express.Express | undefined;
    const other = createServer((req, res) => handler!(req, res));
    other.listen(0, "127.0.0.1");
    try {
      await new Promise((r) => other.once("listening", r));
      const otherConfig = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${(other.address() as AddressInfo).port}\n`);
      const dir = mkdtempSync(join(tmpdir(), "mia-server-test-"));
      handler = createApp({ config: otherConfig, oauth, sessions, golden: loadGolden(), mosaic: null, log: () => {}, appModule: {}, drafts: new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl")), audit: new AuditLog(join(dir, "audit.jsonl")) });
      const welcome = await fetch(`${otherConfig.appBaseUrl}/api/welcome`, { redirect: "manual" });
      expect(welcome.status).toBe(200);
      const bare = (await welcome.json()) as Flags;
      expect(flags(bare)).toEqual({ mosaic: false, approvals: emailEnabled() });
      const bareMe = (await (await fetch(`${otherConfig.appBaseUrl}/api/me`, { redirect: "manual", headers: { cookie: `${SESSION_COOKIE}=${signedInSession().id}` } })).json()) as Flags;
      expect(flags(bare)).toEqual(flags(bareMe));
    } finally {
      other.close();
    }
  });

  it("the API answers 401 with the login path", async () => {
    for (const path of ["/api/me", "/api/identity-check", "/api/drafts", "/api/audit"]) {
      const res = await get(path);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ login: "/auth/login" });
    }
    for (const path of ["/api/drafts/abc/approve", "/api/drafts/abc/reject"]) expect((await send("POST", path, {})).status).toBe(401);
    expect((await send("PATCH", "/api/drafts/abc", {})).status).toBe(401);
  });

  it("the identity check page sends you to the welcome page", async () => {
    const res = await get("/check");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/");
  });

  it("a callback with no live session is refused", async () => {
    const res = await get("/?code=c&state=s");
    expect(res.status).toBe(400);
  });

  it("a Strategy error in the callback is shown", async () => {
    const res = await get("/?error=access_denied&error_description=redirect_uri%20not%20allowed");
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("redirect_uri not allowed");
  });
});

describe("with a signed-in session", () => {
  it("serves the page and the user, never a token", async () => {
    const s = signedInSession();
    const cookie = `${SESSION_COOKIE}=${s.id}`;
    const page = await get("/", cookie);
    expect(page.status).toBe(200);
    const me = await get("/api/me", cookie);
    const body = await me.text();
    expect(me.status).toBe(200);
    expect(body).toContain("mia.roma");
    for (const secret of [TOKENS.access_token, TOKENS.refresh_token, ID_TOKEN]) expect(body).not.toContain(secret);
    expect(me.headers.get("cache-control")).toBe("no-store");
    expect(me.headers.get("referrer-policy")).toBe("no-referrer");
    expect(me.headers.get("set-cookie")).toBeNull();
  });

  it("/api/me gives the signed-in person's name once Library has given it, else null", async () => {
    const s = signedInSession();
    const person = async () => ((await (await get("/api/me", `${SESSION_COOKIE}=${s.id}`)).json()) as { person: string | null }).person;
    expect(await person()).toBeNull();
    s.data.person = { name: "Rossi, Anna" };
    expect(await person()).toBe("Rossi, Anna");
  });

  it("/api/me gives the chosen language, every language's strings, and whether the chat is available", async () => {
    const res = await get("/api/me", `${SESSION_COOKIE}=${signedInSession().id}; ${LANG_COOKIE}=${OTHER_LANG}`);
    const me = (await res.json()) as { app: { lang: string; ui: { signOut: string }; uiAll: Record<string, { signOut: string }>; chatAvailable: boolean } };
    expect(me.app.lang).toBe(OTHER_LANG);
    expect(me.app.ui.signOut).toBe(appConfig.ui[OTHER_LANG].signOut);
    for (const l of appConfig.languages) expect(me.app.uiAll[l]?.signOut).toBe(appConfig.ui[l].signOut);
    expect(me.app.chatAvailable).toBe(false);
  });

  it("/api/me says the shell's menu, the sidebar unless the app config asks for the top menu, and whether the app has approvals", async () => {
    // The menu: "top" only for "top"; anything else, unset included, is the sidebar, the default
    expect(shellNav("top")).toBe("top");
    for (const v of ["side", undefined, null, "", "TOP", "bottom", true, 1]) expect(shellNav(v)).toBe("side");
    type Me = { app: { nav: string; approvals: boolean } };
    // The expectations come from the app config and the kit, never literals, so they hold whatever this app chooses
    const nav = shellNav((appConfig as { nav?: unknown }).nav);
    const me = (await (await get("/api/me", `${SESSION_COOKIE}=${signedInSession().id}`)).json()) as Me;
    expect(me.app.nav).toBe(nav);
    // The test module has actions: there is something to approve
    expect(me.app.approvals).toBe(Object.keys(testModule.actions ?? {}).length > 0 || emailEnabled());
    // A module with no action: approvals only if the kit's email action is in the registry
    let handler: express.Express | undefined;
    const other = createServer((req, res) => handler!(req, res));
    other.listen(0, "127.0.0.1");
    try {
      await new Promise((r) => other.once("listening", r));
      const otherConfig = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${(other.address() as AddressInfo).port}\n`);
      const dir = mkdtempSync(join(tmpdir(), "mia-server-test-"));
      handler = createApp({ config: otherConfig, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {}, appModule: {}, drafts: new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl")), audit: new AuditLog(join(dir, "audit.jsonl")) });
      const res = await fetch(`${otherConfig.appBaseUrl}/api/me`, { redirect: "manual", headers: { cookie: `${SESSION_COOKIE}=${signedInSession().id}` } });
      expect(res.status).toBe(200);
      const bare = (await res.json()) as Me;
      expect(bare.app.approvals).toBe(emailEnabled());
      expect(bare.app.nav).toBe(nav);
    } finally {
      other.close();
    }
  });

  it("a callback whose state does not match is refused and leaks nothing", async () => {
    const s = signedInSession();
    s.data.auth.state();
    s.data.auth.saveCodeVerifier("v");
    const res = await get("/?code=c&state=wrong", `${SESSION_COOKIE}=${s.id}`);
    const body = await res.text();
    expect(res.status).toBe(400);
    expect(body).toContain("state");
    expect(body).not.toContain(TOKENS.access_token);
  });

  it("Sign out ends the session and clears the cookie", async () => {
    const s = signedInSession();
    const res = await fetch(`${base}/auth/logout`, { method: "POST", redirect: "manual", headers: { cookie: `${SESSION_COOKIE}=${s.id}` } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/signed-out");
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=;`));
    expect(sessions.get(s.id)).toBeUndefined();
    expect(s.data.auth.signedIn).toBe(false);
  });

  it("server pages follow the language cookie", async () => {
    expect(await (await get("/signed-out")).text()).toContain(appConfig.ui[appConfig.defaultLanguage].signedOutTitle);
    for (const l of appConfig.languages) expect(await (await get("/signed-out", `${LANG_COOKIE}=${l}`)).text()).toContain(appConfig.ui[l].signedOutTitle);
  });
});

describe("cookie names: two apps on one host", () => {
  it("start with the app's prefix", () => {
    expect(SESSION_COOKIE).toBe(`${appConfig.cookiePrefix}_sid`);
    expect(LANG_COOKIE).toBe(`${appConfig.cookiePrefix}_lang`);
  });

  it("a session cookie under another app's name signs nobody in", async () => {
    const res = await get("/api/me", `other_app_sid=${signedInSession().id}`);
    expect(res.status).toBe(401);
  });

  it("a language cookie under another app's name is ignored", async () => {
    const other = OTHER_LANG;
    const plain = await (await get("/signed-out")).text();
    expect(await (await get("/signed-out", `other_app_lang=${other}`)).text()).toBe(plain);
  });

  it("the pages take the language cookie's name from the server", async () => {
    const welcome = (await (await get("/api/welcome")).json()) as { app: { langCookie: string } };
    const me = (await (await get("/api/me", `${SESSION_COOKIE}=${signedInSession().id}`)).json()) as { app: { langCookie: string } };
    expect(welcome.app.langCookie).toBe(LANG_COOKIE);
    expect(me.app.langCookie).toBe(LANG_COOKIE);
    for (const file of ["welcome.html", "check.html", "assets/shell.js"]) {
      const text = readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");
      expect(text.match(/document\.cookie = `[^$]/), `${file} writes a cookie name of its own`).toBeNull();
    }
  });
});

describe("drafts waiting for approval (H3)", () => {
  const newDraft = (owner: string) =>
    drafts.add({ owner, action: "client-message", title: "Message to Anna", payload: { email: "anna@example.com", subject: "Hello", body: "Text" }, lang: "en", author: "agent" });
  const lastAudit = () => JSON.parse(readFileSync(auditFile, "utf8").trim().split("\n").at(-1)!) as Record<string, unknown>;

  it("lists only the signed-in person's drafts, with the actions in their language", async () => {
    const mine = newDraft("U-ROMA");
    newDraft("U-MILANO");
    const res = await get(`/api/drafts?lang=${OTHER_LANG}`, `${SESSION_COOKIE}=${signedInSession("U-ROMA").id}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { drafts: { id: string }[]; actions: Record<string, { label: string; editable: Record<string, number> }> };
    expect(body.drafts.map((d) => d.id)).toContain(mine.id);
    expect(body.drafts.every((d) => drafts.get("U-ROMA", d.id))).toBe(true);
    expect(body.actions["client-message"]).toEqual({ label: inEveryLang("Client message")[OTHER_LANG], editable: { subject: 200, body: 2000 }, clearable: [], sends: false, testToMe: false, writes: false });
    expect(body.actions["client-message"]).not.toHaveProperty("approved", expect.anything());
    // An action's own words for an approved draft reach the shell in the person's language (F-243)
    expect(body.actions["follow-up"]).toMatchObject({ approved: inEveryLang("Requested on the other system (simulated)")[OTHER_LANG] });
    // The kit's email action is there for every app with email; it sends only with MIA_EMAIL_DELIVERY=strategy (D-015)
    expect(body.actions.email).toEqual({ label: appConfig.ui[OTHER_LANG].emailAction, editable: { subject: 200, body: 4000 }, clearable: [], sends: false, testToMe: false, writes: false });
  });

  it("edits only the action's editable fields, as text, within their length", async () => {
    const d = newDraft("U-ROMA");
    const cookie = `${SESSION_COOKIE}=${signedInSession("U-ROMA").id}`;
    expect((await send("PATCH", `/api/drafts/${d.id}`, { payload: { email: "eve@example.com" } }, cookie)).status).toBe(400);
    expect((await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: "" } }, cookie)).status).toBe(400);
    expect((await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: 42 } }, cookie)).status).toBe(400);
    expect((await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: "x".repeat(201) } }, cookie)).status).toBe(400);
    const ok = await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: " New subject " } }, cookie);
    expect(ok.status).toBe(200);
    expect(drafts.get("U-ROMA", d.id)?.payload).toMatchObject({ subject: "New subject", email: "anna@example.com" });
    expect(lastAudit()).toMatchObject({ user: "U-ROMA", kind: "draft", action: "edited", draft: d.id, fields: ["subject"] });
  });

  it("lets a person empty a clearable field, and onEdit retitle the draft from the whole draft (kit v0.5)", async () => {
    const d = drafts.add({ owner: "U-ROMA", action: "follow-up", title: "Follow-up", payload: { subject: "Call", note: "Bring the plan" }, lang: "en", author: "agent" });
    const cookie = `${SESSION_COOKIE}=${signedInSession("U-ROMA").id}`;
    const res = await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: "Call back", note: "" } }, cookie);
    expect(res.status).toBe(200);
    expect(drafts.get("U-ROMA", d.id)).toMatchObject({ title: "follow-up: Call back", payload: { subject: "Call back", note: "" } });
    // the other fields still may not be emptied
    expect((await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: "" } }, cookie)).status).toBe(400);
  });

  it("approve goes to the simulated outbox once; another person cannot decide it", async () => {
    const d = newDraft("U-ROMA");
    expect((await send("POST", `/api/drafts/${d.id}/approve`, {}, `${SESSION_COOKIE}=${signedInSession("U-MILANO").id}`)).status).toBe(404);
    const cookie = `${SESSION_COOKIE}=${signedInSession("U-ROMA").id}`;
    expect((await send("POST", `/api/drafts/${d.id}/approve`, {}, cookie)).status).toBe(200);
    expect((await send("POST", `/api/drafts/${d.id}/reject`, {}, cookie)).status).toBe(404);
    expect((await send("PATCH", `/api/drafts/${d.id}`, { payload: { subject: "Late" } }, cookie)).status).toBe(404);
    const outbox = readFileSync(outboxFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(outbox.filter((o) => o.draft === d.id)).toHaveLength(1);
    expect(outbox.find((o) => o.draft === d.id)).toMatchObject({ simulated: true, action: "client-message" });
    expect(lastAudit()).toMatchObject({ user: "U-ROMA", kind: "draft", action: "approved", draft: d.id, outbox: true });
  });

  it("a rejected draft never reaches the outbox", async () => {
    const d = newDraft("U-ROMA");
    expect((await send("POST", `/api/drafts/${d.id}/reject`, {}, `${SESSION_COOKIE}=${signedInSession("U-ROMA").id}`)).status).toBe(200);
    expect(readFileSync(outboxFile, "utf8")).not.toContain(d.id);
  });
});

describe("the session cookie", () => {
  it("is httpOnly and SameSite=Lax, Secure only on https", () => {
    expect(sessionCookieOptions("http://localhost:3000")).toEqual({ httpOnly: true, sameSite: "lax", path: "/", secure: false });
    expect(sessionCookieOptions("https://mia.example.com").secure).toBe(true);
  });
});
