// The kit's server in an app with a Mosaic model, on the fake Mosaic (test/fake-mosaic.ts): the session's Mosaic set-up
// (who Mosaic runs as, the project value, the semantics), the owner it gives, /api/me and the identity check (H1), all
// with the person's own token. TEST_MOSAIC and the fixture's golden questions, so it runs whatever the app's config says.
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DraftStore } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig, type Config } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { appMosaic } from "../src/mosaic/sourced.js";
import { createApp, type AppDeps, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { startFakeMosaic, TEST_MOSAIC, type FakeMosaic } from "./fake-mosaic.js";

const TOKEN = "AT-must-not-leak";
const MOSAIC_USER = "5A1E0000000000000000000000000077";
const FIXTURE = fileURLToPath(new URL("./fixtures/golden.yaml", import.meta.url));

const servers: Server[] = [];
let mosaic: FakeMosaic;
let config: Config;

/** One app on its own port, with these deps over the defaults */
async function serve(extra: Partial<AppDeps>) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  config = parseConfig(`STRATEGY_BASE_URL=${mosaic.baseUrl}\nPORT=${port}\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  const dir = mkdtempSync(join(tmpdir(), "mia-server-mosaic-test-"));
  handler = createApp({
    config: { ...config, dataDir: dir },
    oauth,
    sessions,
    golden: loadGolden(FIXTURE),
    log: () => {},
    drafts: new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl")),
    audit: new AuditLog(join(dir, "audit.jsonl")),
    // Library is never needed here: a call to it fails the test
    fetch: async () => {
      throw new Error("no Library call expected");
    },
    ...extra,
  });
  const signedIn = () => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: TOKEN, refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: undefined });
    return { s, cookie: `${SESSION_COOKIE}=${s.id}` };
  };
  const get = (path: string, cookie: string) => fetch(config.appBaseUrl + path, { headers: { cookie } });
  return { signedIn, get };
}

beforeAll(async () => {
  // X01 of the fixture as Roma: Roma's total, and not HQ's
  mosaic = await startFakeMosaic({
    project: TEST_MOSAIC.project,
    models: { [TEST_MOSAIC.model]: ["total amount"] },
    userId: MOSAIC_USER,
    answer: (sql) => (/SUM\("total amount"\)/.test(sql) ? { columns: ["sales"], rows: [[1256731]] } : { columns: [], rows: [] }),
  });
});

afterAll(async () => {
  for (const s of servers) s.close();
  await mosaic.close();
});

describe("an app with a Mosaic model, on the fake Mosaic", () => {
  it("sets the session up with the person's token: who Mosaic runs as, the project, the model's semantics", async () => {
    const app = await serve({ mosaic: TEST_MOSAIC });
    const { s, cookie } = app.signedIn();
    const before = mosaic.calls.length;
    // the drafts' owner is who Mosaic runs as, read with the set-up
    expect((await app.get("/api/drafts", cookie)).status).toBe(200);
    const calls = mosaic.calls.slice(before);
    expect(calls.map((c) => c.tool)).toEqual(expect.arrayContaining(["get_projects", "query", "get_semantics"]));
    expect(calls.find((c) => c.tool === "query")?.sql).toMatch(/current_user/);
    expect(calls.find((c) => c.tool === "get_semantics")?.model).toBe(TEST_MOSAIC.model);
    for (const c of calls) expect(c.authorization).toBe(`Bearer ${TOKEN}`);
    expect(s.data.mosaic).toMatchObject({ userId: MOSAIC_USER, projectId: "P-SYNTH" });
    const me = (await (await app.get("/api/me", cookie)).json()) as { app: { mosaic: boolean }; userId: string; mosaicUser: string };
    expect(me.app.mosaic).toBe(true);
    expect(me.userId).toBe(MOSAIC_USER);
    expect(me.mosaicUser).toBe(MOSAIC_USER);
  });

  it("runs the identity question with the person's token and names the test user it matches (H1)", async () => {
    const app = await serve({ mosaic: TEST_MOSAIC, identityQuestion: "X01" });
    const { cookie } = app.signedIn();
    const before = mosaic.calls.length;
    const res = await app.get("/api/identity-check", cookie);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(TOKEN);
    const r = JSON.parse(text) as { questionId: string; matchedUsers: string[]; project: { name: string } };
    expect(r.questionId).toBe("X01");
    expect(r.matchedUsers).toEqual(["roma"]);
    expect(r.project.name).toBe(TEST_MOSAIC.project);
    for (const c of mosaic.calls.slice(before)) expect(c.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("reads the app's own model when createApp is given none, as the web app starts (main.ts)", async () => {
    const app = await serve({});
    const { cookie } = app.signedIn();
    const me = (await (await app.get("/api/me", cookie)).json()) as { app: { mosaic: boolean } };
    expect(me.app.mosaic).toBe(Boolean(appMosaic()));
  });
});
