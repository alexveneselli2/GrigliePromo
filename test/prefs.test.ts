// Each person's preferences (kit v0.5.1, src/web/prefs.ts): kept per Strategy user ID in the data folder, written whole,
// served at /api/prefs only for an app that declares them, each value checked by the app's rule. No network, no Mosaic.
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { DraftStore } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { checkPrefs, PrefsStore, type PrefRule } from "../src/web/prefs.js";
import { createApp, type AppModule, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

const PERIOD: PrefRule = (v) => {
  const p = String(v ?? "").trim();
  return /^\d{4}-\d{2}$/.test(p) ? { value: p } : { error: `"${p}" is not a month: write it as 2026-11` };
};
const RULES = { period: PERIOD, compact: (v: unknown) => (typeof v === "boolean" ? { value: v } : { error: "yes or no" }) };

describe("the preferences' store", () => {
  it("keeps each person's apart, merges what is set, and writes the file whole with no temporary file left", () => {
    const dir = mkdtempSync(join(tmpdir(), "mia-prefs-"));
    const store = new PrefsStore(join(dir, "prefs.json"));
    expect(store.get("U1")).toEqual({});
    store.set("U1", { period: "2026-11" }, "t1");
    store.set("U2", { period: "2026-10" }, "t2");
    expect(store.set("U1", { compact: true }, "t3")).toEqual({ period: "2026-11", compact: true });
    expect(store.get("U2")).toEqual({ period: "2026-10" });
    expect(readdirSync(dir)).toEqual(["prefs.json"]);
    expect(JSON.parse(readFileSync(join(dir, "prefs.json"), "utf8"))).toEqual({ version: 1, users: { U1: { period: "2026-11", compact: true, at: "t3" }, U2: { period: "2026-10", at: "t2" } } });
  });

  it("checks a body against the app's rules: an unknown name or a bad value is refused in words, a value may be tidied", () => {
    expect(checkPrefs({ period: " 2026-11 " }, RULES)).toEqual({ values: { period: "2026-11" } });
    expect(checkPrefs({ period: "Nov" }, RULES)).toEqual({ error: '"Nov" is not a month: write it as 2026-11' });
    expect(checkPrefs({ colour: "red" }, RULES)).toEqual({ error: '"colour" is not a preference of this app' });
    expect(checkPrefs({ toString: "x" }, RULES)).toEqual({ error: '"toString" is not a preference of this app' });
    expect(checkPrefs([], RULES)).toEqual({ error: "send the preferences as an object" });
    expect(checkPrefs({}, RULES)).toEqual({ error: "no preference to set" });
  });
});

const servers: Server[] = [];
afterAll(() => servers.forEach((s) => s.close()));

async function serve(appModule: AppModule) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const dir = mkdtempSync(join(tmpdir(), "mia-prefs-server-"));
  const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\nMIA_DATA_DIR=${dir}\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  const auditFile = join(dir, "audit.jsonl");
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {}, drafts: new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl")), audit: new AuditLog(auditFile), appModule });
  const signIn = (userId: string) => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT-must-not-leak", refresh_token: "RT", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: undefined });
    s.data.mosaic = { userId, projectId: "P", semantics: undefined };
    return `${SESSION_COOKIE}=${s.id}`;
  };
  const req = (method: string, path: string, cookie?: string, body?: unknown) =>
    fetch(`${config.appBaseUrl}${path}`, { method, headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { dir, auditFile, signIn, req };
}

describe("GET and PUT /api/prefs", () => {
  it("serve the signed-in person's own preferences, by their Strategy user ID; the audit keeps the names, not the values", async () => {
    const app = await serve({ prefs: RULES });
    const me = app.signIn("U-ME");
    const other = app.signIn("U-OTHER");
    expect((await app.req("GET", "/api/prefs")).status).toBe(401);
    expect(await (await app.req("GET", "/api/prefs", me)).json()).toEqual({ prefs: {} });
    const put = await app.req("PUT", "/api/prefs", me, { period: "1999-01" });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ prefs: { period: "1999-01" } });
    expect(await (await app.req("GET", "/api/prefs", me)).json()).toEqual({ prefs: { period: "1999-01" } });
    expect(await (await app.req("GET", "/api/prefs", other)).json()).toEqual({ prefs: {} });
    const bad = await app.req("PUT", "/api/prefs", me, { period: "soon" });
    expect([bad.status, await bad.json()]).toEqual([400, { error: '"soon" is not a month: write it as 2026-11' }]);
    expect((await app.req("PUT", "/api/prefs", me, { theme: "dark" })).status).toBe(400);
    const line = readFileSync(app.auditFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>).find((e) => e.kind === "prefs");
    expect(line).toMatchObject({ kind: "prefs", action: "set", names: ["period"] });
    expect(JSON.stringify(line)).not.toContain("1999-01");
    const file = readFileSync(join(app.dir, "prefs.json"), "utf8");
    expect(file).toContain("U-ME");
    expect(file).not.toContain("AT-must-not-leak");
  });

  it("do not exist for an app that declares no preference, and nothing is written", async () => {
    const app = await serve({});
    const me = app.signIn("U-ME");
    expect((await app.req("GET", "/api/prefs", me)).status).not.toBe(200);
    expect((await app.req("PUT", "/api/prefs", me, { period: "1999-01" })).status).not.toBe(200);
    expect(existsSync(join(app.dir, "prefs.json"))).toBe(false);
  });
});
