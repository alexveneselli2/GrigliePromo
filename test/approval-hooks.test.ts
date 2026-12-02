// Kit v0.5's approval hooks and helpers, with no database and no network: onRefused (the action's words for a refused
// row, a conflict closed), onApproved, h.approve (a one-click save in one request), appInfo(h) and the write-back flag
// in GET /api/app, the timed routes and the per-session read cache (h.cache).
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { DraftStore, type Draft } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { ReadCache, sessionCache } from "../src/web/cache.js";
import { createApp, type AppModule, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import type { Database, WriteBackTarget, Written } from "../src/writeback/writeback.js";
import { inEveryLang } from "./langs.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

const target: WriteBackTarget = {
  table: "team_actions",
  key: "action_id",
  columns: ["action_id", "subject", "approved_by"],
  row: (d, a) => {
    // a rule on saving the app checks again at approval (F-133): thrown from the target, before any statement
    if (d.payload.subject === "not mine") throw new Error("rule: only the record's owner saves it");
    return { action_id: d.id, subject: String(d.payload.subject ?? ""), approved_by: a.userId };
  },
};

/** A database that refuses a row whose subject is "stale" as PostgreSQL refuses a second child, and writes the rest once */
function fakeDatabase(): Database & { keys: Set<unknown> } {
  const keys = new Set<unknown>();
  return {
    keys,
    async query(_text, values) {
      if (values[1] === "stale") throw new Error('duplicate key value violates unique constraint "team_actions_one_child"');
      const fresh = !keys.has(values[0]);
      keys.add(values[0]);
      return { rowCount: fresh ? 1 : 0 };
    },
  };
}

const servers: Server[] = [];
afterAll(() => servers.forEach((s) => s.close()));

async function serve() {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\nDATABASE_URL=postgresql://u:p@localhost:5432/demo\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  const dir = mkdtempSync(join(tmpdir(), "mia-hooks-test-"));
  const auditFile = join(dir, "audit.jsonl");
  const drafts = new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl"));
  const approved: { draft: Draft; written?: Written }[] = [];
  let failApproved = false;
  const appModule: AppModule = {
    actions: {
      "team-action": {
        label: inEveryLang("Team action"),
        editable: { subject: 200 },
        writeBack: target,
        onRefused: ({ message, draft }) =>
          message.includes("one_child")
            ? { error: `Changed by someone else: ${draft.title} is closed`, conflict: true, close: true, reason: "drafted on an earlier version" }
            : message.includes("rule:")
              ? { error: "Only the record's owner can save it", status: 403, close: true, reason: "not the owner" }
              : undefined,
        onApproved: ({ draft, written }) => {
          if (failApproved) throw new Error("the app's follow-up failed");
          approved.push({ draft, ...(written ? { written } : {}) });
        },
      },
    },
    routes(app, h) {
      // A one-click save: the app's route makes the draft and approves it in the same request (h.approve)
      app.post(
        "/api/quick",
        h.api("quick", async (req, res, s) => {
          const draft = h.drafts.add({ owner: "U-ME", action: "team-action", title: "Quick", payload: { subject: String(req.body?.subject ?? "") }, lang: "en", author: "app" });
          const out = await h.approve(s, draft.id);
          res.status(out.status).json(out.ok ? { draft: out.draft, written: out.written } : { error: out.error, conflict: out.conflict ?? false });
        }),
      );
      // A page read through the session's cache, timed in the audit
      let reads = 0;
      app.get(
        "/api/thing",
        h.api(
          "thing",
          async (_req, res, s) => {
            const got = await h.cache(s).get("thing", async () => ({ value: { n: ++reads }, sources: [{ sql: "SELECT 1", rows: 1, ms: 1 }] }));
            res.locals.timing = { cache: got.hit ? "hit" : "miss", queries: got.hit ? 0 : 1 };
            res.json(got.entry.value);
          },
          { timed: true },
        ),
      );
    },
    appInfo: (h) => ({ canSave: Boolean(h.config.databaseUrl) }),
  };
  const db = fakeDatabase();
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {}, drafts, audit: new AuditLog(auditFile), appModule, database: db, readBackAtMs: [] });
  const signIn = () => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT-must-not-leak", refresh_token: "RT", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: undefined });
    s.data.mosaic = { userId: "U-ME", projectId: "P", semantics: undefined };
    return { s, cookie: `${SESSION_COOKIE}=${s.id}` };
  };
  const req = (method: string, path: string, cookie: string, body?: unknown) =>
    fetch(`${config.appBaseUrl}${path}`, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const audit = () => readFileSync(auditFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
  return { drafts, db, approved, signIn, req, audit, failApproved: (v: boolean) => (failApproved = v) };
}

describe("onRefused: the action's words for a refused row (kit v0.5)", () => {
  it("answers a conflict with 409 and the action's words, closes the draft, and the audit keeps the database's message", async () => {
    const app = await serve();
    const { cookie } = app.signIn();
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "Call notes", payload: { subject: "stale" }, lang: "en", author: "agent" });
    const res = await app.req("POST", `/api/drafts/${d.id}/approve`, cookie);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Changed by someone else: Call notes is closed", conflict: true, closed: true });
    expect(app.drafts.get("U-ME", d.id)?.status).toBe("rejected");
    const entries = app.audit();
    expect(entries.find((e) => e.kind === "writeback" && e.draft === d.id)).toMatchObject({ action: "refused", message: expect.stringContaining("team_actions_one_child"), words: "Changed by someone else: Call notes is closed", conflict: true });
    expect(entries.find((e) => e.kind === "draft" && e.draft === d.id)).toMatchObject({ action: "rejected", reason: "drafted on an earlier version" });
    expect(app.approved).toHaveLength(0);
  });
});

describe("Refusal.status: a rule refused at approval (kit v0.5.1, F-133)", () => {
  it("answers with the action's status and words, in Approvals and in the app's own one-click route; nothing is written", async () => {
    const app = await serve();
    const { cookie } = app.signIn();
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "Someone else's", payload: { subject: "not mine" }, lang: "en", author: "agent" });
    const res = await app.req("POST", `/api/drafts/${d.id}/approve`, cookie);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Only the record's owner can save it", closed: true });
    expect(app.drafts.get("U-ME", d.id)?.status).toBe("rejected");
    const quick = await app.req("POST", "/api/quick", cookie, { subject: "not mine" });
    expect(quick.status).toBe(403);
    expect(app.db.keys.size).toBe(0);
    expect(app.audit().find((e) => e.kind === "writeback" && e.draft === d.id)).toMatchObject({ action: "refused", words: "Only the record's owner can save it" });
  });
});

describe("onApproved and h.approve (kit v0.5)", () => {
  it("a one-click save drafts and approves in one request; onApproved gets the row it wrote", async () => {
    const app = await serve();
    const { cookie } = app.signIn();
    const res = await app.req("POST", "/api/quick", cookie, { subject: "Hello" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { draft: Draft; written: Written };
    expect(body.draft).toMatchObject({ status: "approved", author: "app", writeBack: { table: "team_actions", inserted: true } });
    expect(body.written).toMatchObject({ table: "team_actions", key: body.draft.id, inserted: true });
    expect(app.approved.map((a) => [a.draft.id, a.written?.key])).toEqual([[body.draft.id, body.draft.id]]);
    // a decided draft is not approved twice
    expect((await app.req("POST", `/api/drafts/${body.draft.id}/approve`, cookie)).status).toBe(404);
  });

  it("a refused one-click save comes back with the action's words, and a failing onApproved does not undo an approval", async () => {
    const app = await serve();
    const { cookie } = app.signIn();
    const refused = await app.req("POST", "/api/quick", cookie, { subject: "stale" });
    expect([refused.status, ((await refused.json()) as { conflict: boolean }).conflict]).toEqual([409, true]);
    app.failApproved(true);
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "t", payload: { subject: "Fine" }, lang: "en", author: "agent" });
    const res = await app.req("POST", `/api/drafts/${d.id}/approve`, cookie);
    expect(res.status).toBe(200);
    expect(app.drafts.get("U-ME", d.id)?.status).toBe("approved");
  });
});

describe("GET /api/app (kit v0.5)", () => {
  it("says whether approvals can write, and appInfo gets the helpers", async () => {
    const app = await serve();
    const { cookie } = app.signIn();
    const body = (await (await app.req("GET", "/api/app", cookie)).json()) as Record<string, unknown>;
    expect(body).toMatchObject({ writeBack: true, canSave: true });
  });
});

describe("timed routes and the session's read cache (kit v0.5)", () => {
  it("time each route in the audit, cold the first, with the handler's own details; a read is cached per session", async () => {
    const app = await serve();
    const a = app.signIn();
    const b = app.signIn();
    expect(await (await app.req("GET", "/api/thing", a.cookie)).json()).toEqual({ n: 1 });
    expect(await (await app.req("GET", "/api/thing", a.cookie)).json()).toEqual({ n: 1 });
    // another person's session reads for itself
    expect(await (await app.req("GET", "/api/thing", b.cookie)).json()).toEqual({ n: 2 });
    const pages = app.audit().filter((e) => e.kind === "page");
    expect(pages.map((e) => [e.cold, e.cache, e.queries])).toEqual([
      [true, "miss", 1],
      [false, "hit", 0],
      [true, "miss", 1],
    ]);
    expect(pages.every((e) => typeof e.ms === "number" && /^thing: \d+ ms/.test(String(e.action)))).toBe(true);
    expect(JSON.stringify(sessionCache(a.s).snapshot())).not.toMatch(/AT-must-not-leak/);
  });

  it("shares one read between two requests at once, and Refresh keeps what it is told to keep", async () => {
    const c = new ReadCache();
    let loads = 0;
    const load = async () => ({ value: ++loads, sources: [] });
    const [x, y] = await Promise.all([c.get("k", load), c.get("k", load)]);
    expect([x.entry.value, y.entry.value, loads]).toEqual([1, 1, 1]);
    await c.get("list", load);
    c.clear((k) => k === "list");
    expect(c.keys()).toEqual(["list"]);
    expect(c.update<number>("list", (n) => n + 10)).toBe(true);
    expect(c.peek<number>("list")?.value).toBe(12);
  });
});
