// The write-back of kit v0.4, with no database and no network: the INSERT it builds and what it refuses, idempotency,
// and the order of an approval (the row first, then the email), on a fake database and a fake Library.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { appConfig } from "../src/app.config.js";
import { DraftStore, type Draft } from "../src/approvals/drafts.js";
import { ME } from "../src/approvals/email.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type AppModule, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import pg from "pg";
import { connectionFor, databaseFor, insertRows, insertStatement, isUnreachable, MAX_ROWS, safeMessage, WriteBack, type Database, type WriteBackTarget } from "../src/writeback/writeback.js";
import { inEveryLang } from "./langs.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

const SECRET_URL = "postgresql://writer:S3CRET-pw@db.example.com:5432/demo";
const target: WriteBackTarget = {
  table: "team_actions",
  key: "action_id",
  columns: ["action_id", "subject", "approved_by", "approved_at"],
  row: (d, a) => ({ action_id: d.id, subject: String(d.payload.subject ?? ""), approved_by: a.userId, approved_at: a.at }),
};
const draft = (over: Partial<Draft> = {}): Draft => ({ id: "d1", createdAt: "", owner: "U-ME", action: "team-action", title: "t", payload: { subject: "Hello" }, lang: "en", author: "agent", status: "pending", ...over });

/** A database that records each statement and answers rowCount 1 the first time a key is seen, 0 after (ON CONFLICT) */
function fakeDatabase(fail?: Error) {
  const seen: { text: string; values: unknown[] }[] = [];
  const keys = new Set<unknown>();
  const db: Database = {
    async query(text, values) {
      seen.push({ text, values });
      if (fail) throw fail;
      const fresh = !keys.has(values[0]);
      keys.add(values[0]);
      return { rowCount: fresh ? 1 : 0 };
    },
  };
  return { db, seen };
}

describe("the INSERT of a write-back", () => {
  it("is parameterised, on declared columns only, and does nothing on a key already there", () => {
    const s = insertStatement(target, { action_id: "d1", subject: "Hello'; DROP TABLE x; --", approved_by: "U", approved_at: "2026-11-05T09:00:00Z" });
    expect(s.text).toBe(`INSERT INTO "team_actions" ("action_id", "subject", "approved_by", "approved_at") VALUES ($1, $2, $3, $4) ON CONFLICT ("action_id") DO NOTHING`);
    expect(s.values).toEqual(["d1", "Hello'; DROP TABLE x; --", "U", "2026-11-05T09:00:00Z"]);
  });

  it("refuses an undeclared column, a name that is not plain, a row with no key and a key that is not declared", () => {
    expect(() => insertStatement(target, { action_id: "d1", amount: 5 })).toThrow(/amount not declared/);
    expect(() => insertStatement({ ...target, table: 'team_actions"; --' }, { action_id: "d1" })).toThrow(/not a plain/);
    expect(() => insertStatement(target, { subject: "x" })).toThrow(/no action_id/);
    expect(() => insertStatement({ ...target, key: "id" }, { action_id: "d1" })).toThrow(/key id is not a declared column/);
  });

  it("writes once: approving again finds the row there", async () => {
    const { db, seen } = fakeDatabase();
    const w = new WriteBack(db);
    expect(await w.write(target, draft(), { userId: "U", at: "2026-11-05T09:00:00Z" })).toMatchObject({ table: "team_actions", key: "d1", inserted: true });
    expect(await w.write(target, draft(), { userId: "U", at: "2026-11-05T09:01:00Z" })).toMatchObject({ inserted: false });
    expect(seen).toHaveLength(2);
    expect(seen.every((q) => /^INSERT INTO/.test(q.text) && !/UPDATE|DELETE/.test(q.text))).toBe(true);
  });

  it("is off with no database, and a database error loses any connection string or password", async () => {
    await expect(new WriteBack(fakeDatabase().db).write({ ...target, row: undefined }, draft(), { userId: "U", at: "x" })).rejects.toThrow(/neither row nor rows/);
    await expect(new WriteBack(undefined).write(target, draft(), { userId: "U", at: "x" })).rejects.toThrow(/no database configured/);
    expect(safeMessage(new Error(`connect ECONNREFUSED ${SECRET_URL}`))).toBe("connect ECONNREFUSED <url>");
    expect(safeMessage(new Error('password authentication failed for user "writer"'))).not.toMatch(/S3CRET/);
  });

  it("names no host when the database cannot be reached, and says when nothing can have been written", () => {
    const net = (message: string, code: string, syscall: string) => Object.assign(new Error(message), { code, syscall });
    expect(safeMessage(net("getaddrinfo ENOTFOUND db-host", "ENOTFOUND", "getaddrinfo"))).toBe("the database cannot be reached: ENOTFOUND");
    expect(safeMessage(net("connect ECONNREFUSED 10.0.0.1:5432", "ECONNREFUSED", "connect"))).toBe("the database cannot be reached: ECONNREFUSED");
    expect(safeMessage(net("connect ETIMEDOUT 10.0.0.1:5432", "ETIMEDOUT", "connect"))).toBe("the database cannot be reached: ETIMEDOUT");
    // Node 22 tries each address: an AggregateError with no message of its own
    expect(safeMessage(Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }))).toBe("the database cannot be reached: ECONNREFUSED");
    expect(safeMessage(new Error("Connection terminated due to connection timeout"))).toBe("the database cannot be reached: connection timeout");
    // a connection lost once a statement went out may have written the row: not "cannot be reached", and no address
    const lost = safeMessage(net("read ECONNRESET 10.0.0.1:5432", "ECONNRESET", "read"));
    expect([lost, isUnreachable(lost)]).toEqual(["read ECONNRESET", false]);
    expect(isUnreachable(safeMessage(net("getaddrinfo ENOTFOUND db-host", "ENOTFOUND", "getaddrinfo")))).toBe(true);
    expect(isUnreachable(safeMessage(new Error('duplicate key value violates unique constraint "x"')))).toBe(false);
  });
});

// A plan: one draft decides several items, one row each, keyed on the draft id and the item
const plan: WriteBackTarget = {
  ...target,
  row: undefined,
  rows: (d, a) => String(d.payload.items ?? "").split(",").filter(Boolean).map((item) => ({ action_id: `${d.id}-${item}`, subject: item, approved_by: a.userId, approved_at: a.at })),
};
/** A database that answers, for each statement, how many of its keys (every fourth value) it had not seen */
function fakeRowsDatabase() {
  const seen: { text: string; values: unknown[] }[] = [];
  const keys = new Set<unknown>();
  const db: Database = {
    async query(text, values) {
      seen.push({ text, values });
      let fresh = 0;
      for (let i = 0; i < values.length; i += 4) if (!keys.has(values[i])) (keys.add(values[i]), fresh++);
      return { rowCount: fresh };
    },
  };
  return { db, seen };
}

describe("the rows of a draft that decides several items", () => {
  it("go into one parameterised INSERT, all or none", () => {
    const s = insertRows(target, [
      { action_id: "d1-a", subject: "a", approved_by: "U", approved_at: "t" },
      { action_id: "d1-b", subject: "b", approved_by: "U", approved_at: "t" },
    ]);
    expect(s.text).toBe(`INSERT INTO "team_actions" ("action_id", "subject", "approved_by", "approved_at") VALUES ($1, $2, $3, $4), ($5, $6, $7, $8) ON CONFLICT ("action_id") DO NOTHING`);
    expect(s.values).toEqual(["d1-a", "a", "U", "t", "d1-b", "b", "U", "t"]);
  });

  it("refuses no rows, too many, rows with other columns, and a key twice", () => {
    const r = (key: string) => ({ action_id: key, subject: "x" });
    expect(() => insertRows(target, [])).toThrow(/no row/);
    expect(() => insertRows(target, Array.from({ length: MAX_ROWS + 1 }, (_, i) => r(`k${i}`)))).toThrow(/at most/);
    expect(() => insertRows(target, [r("a"), { action_id: "b", approved_by: "U" }])).toThrow(/same columns/);
    expect(() => insertRows(target, [r("a"), r("a")])).toThrow(/appears twice/);
  });

  it("writes every row once; approving again adds none", async () => {
    const { db, seen } = fakeRowsDatabase();
    const w = new WriteBack(db);
    const d = draft({ payload: { items: "SIN1,SIN2,SIN3" } });
    expect(await w.write(plan, d, { userId: "U", at: "t" })).toMatchObject({ key: "d1-SIN1", rows: 3, insertedRows: 3, inserted: true });
    expect(await w.write(plan, d, { userId: "U", at: "t" })).toMatchObject({ rows: 3, insertedRows: 0, inserted: false });
    expect(seen).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ TLS from DATABASE_URL's sslmode (D-023)

/** What pg itself makes of a connection: the ssl it would use, with no network */
const pgSsl = (c: { connectionString: string; ssl: unknown }) =>
  (new pg.Client({ connectionString: c.connectionString, ssl: c.ssl as pg.ClientConfig["ssl"] }) as unknown as { connectionParameters: { ssl: unknown } }).connectionParameters.ssl;

describe("the TLS of the write-back's connection", () => {
  it("disable: no TLS, and sslmode leaves the string", () => {
    const c = connectionFor(`${SECRET_URL}?sslmode=disable`);
    expect(c).toMatchObject({ tls: "off", ssl: false });
    expect(c.connectionString).toBe(SECRET_URL);
    expect(pgSsl(c)).toBe(false);
  });

  it("require: TLS without the certificate check", () => {
    const c = connectionFor(`${SECRET_URL}?sslmode=require&application_name=mia`);
    expect(c).toMatchObject({ tls: "on", ssl: { rejectUnauthorized: false } });
    expect(c.connectionString).toBe(`${SECRET_URL}?application_name=mia`);
    expect(pgSsl(c)).toEqual({ rejectUnauthorized: false });
  });

  it("verify-full: TLS with the certificate checked", () => {
    const c = connectionFor(`${SECRET_URL}?sslmode=verify-full`);
    expect(c).toMatchObject({ tls: "verified", ssl: { rejectUnauthorized: true } });
    expect(c.connectionString).toBe(SECRET_URL);
    expect(pgSsl(c)).toEqual({ rejectUnauthorized: true });
  });

  it("no sslmode: verified, as before; a database on this machine keeps no TLS unless sslmode asks", () => {
    expect(connectionFor(SECRET_URL)).toEqual({ connectionString: SECRET_URL, tls: "verified", ssl: { rejectUnauthorized: true } });
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) expect(connectionFor(`postgresql://u:p@${host}:5432/demo`)).toMatchObject({ tls: "off", ssl: false });
    expect(connectionFor("postgresql://u:p@localhost:5432/demo?sslmode=require")).toMatchObject({ tls: "on" });
  });

  it("is the kit's choice: pg alone lets the URL win, so the TLS settings pg reads from it are taken out or refused", () => {
    expect(pgSsl({ connectionString: `${SECRET_URL}?sslmode=disable`, ssl: { rejectUnauthorized: true } })).toBe(false);
    for (const query of ["ssl=true", "sslrootcert=/tmp/ca.pem", "sslmode=require&uselibpqcompat=true", "sslnegotiation=direct"])
      expect(() => connectionFor(`${SECRET_URL}?${query}`)).toThrow(/takes TLS from sslmode only/);
    expect(() => connectionFor(`${SECRET_URL}?sslmode=prefer`)).toThrow(/sslmode=prefer .* not supported/);
    const messages = [`${SECRET_URL}?ssl=1`, `${SECRET_URL}?sslmode=allow`, "postgresql://writer:S3CRET-pw@[bad"].map((u) => {
      try {
        connectionFor(u);
        return "";
      } catch (e) {
        return (e as Error).message;
      }
    });
    expect(messages.every((m) => m.startsWith("write-back:") && !/S3CRET|db\.example\.com|writer/.test(m))).toBe(true);
  });

  it("databaseFor says which TLS it uses, and connects to nothing until the first write", () => {
    expect(databaseFor(`${SECRET_URL}?sslmode=require`).tls).toBe("on");
    expect(databaseFor(SECRET_URL).tls).toBe("verified");
  });
});

// ------------------------------------------------------------------ the approval that writes, on a fake database

const servers: Server[] = [];
afterAll(() => servers.forEach((s) => s.close()));

const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const library = (emailStatus: number) => async (url: string) => {
  const path = new URL(url).pathname.replace("/MicroStrategyLibrary", "");
  if (path === "/api/sessions/userInfo") return json(200, { id: "U-ME" });
  if (path === "/api/v2/users/U-ME/addresses") return json(200, { addresses: [{ deliveryType: "EMAIL", physicalAddress: "me@example.com", isDefault: true }] });
  if (path === "/api/emails") return emailStatus === 204 ? new Response(null, { status: 204 }) : json(emailStatus, { code: "ERR002", message: "(Catastrophic failure)" });
  return json(404, {});
};

async function serve(delivery: "simulated" | "strategy", database: Database | undefined, emailStatus = 204, writeBack: WriteBackTarget = target) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\nMIA_EMAIL_DELIVERY=${delivery}\nDATABASE_URL=${SECRET_URL}\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  const dir = mkdtempSync(join(tmpdir(), "mia-writeback-test-"));
  const files = { audit: join(dir, "audit.jsonl"), outbox: join(dir, "outbox.jsonl"), approvals: join(dir, "approvals.json") };
  const drafts = new DraftStore(files.approvals, files.outbox);
  const appModule: AppModule = {
    actions: { "team-action": { label: inEveryLang("Team action"), editable: {}, writeBack, email: () => ({ to: [ME], subject: "Done", text: "Done" }) } },
  };
  const logs: string[] = [];
  let emailStatusNow = emailStatus;
  const fetchImpl = ((url: string) => library(emailStatusNow)(url)) as unknown as typeof fetch;
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: (l) => logs.push(l), drafts, audit: new AuditLog(files.audit), fetch: fetchImpl, appModule, database, readBackAtMs: [] });
  const auth = oauth.newSession();
  auth.saveTokens({ access_token: "AT-must-not-leak", refresh_token: "RT", token_type: "Bearer", expires_in: 3600 });
  const s = sessions.create({ auth, identity: undefined });
  s.data.mosaic = { userId: "U-ME", projectId: "P", semantics: undefined };
  const cookie = `${SESSION_COOKIE}=${s.id}`;
  const approve = (id: string) => fetch(`${config.appBaseUrl}/api/drafts/${id}/approve`, { method: "POST", headers: { cookie } });
  const all = () => [files.audit, files.outbox, files.approvals].map((f) => { try { return readFileSync(f, "utf8"); } catch { return ""; } }).join("\n") + logs.join("\n");
  return { drafts, approve, all, logs, files, setEmail: (status: number) => (emailStatusNow = status), get: (path: string) => fetch(`${config.appBaseUrl}${path}`, { headers: { cookie } }) };
}

describe("the server at start", () => {
  it("records once in the audit the TLS that DATABASE_URL chose, never the URL", async () => {
    // No fake: the server builds its own pool from DATABASE_URL, which connects to nothing before a write
    const app = await serve("simulated", undefined);
    const audit = readFileSync(app.files.audit, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(audit).toEqual([{ at: expect.any(String), session: "server", user: "server", kind: "writeback", action: "database TLS: verified" }]);
    expect(app.logs).toContain("[writeback] database TLS: verified");
    expect(app.all()).not.toMatch(/S3CRET|db\.example\.com|postgresql:/);
    const off = await serve("simulated", { ...fakeDatabase().db, tls: "off" });
    expect(readFileSync(off.files.audit, "utf8")).toContain('"action":"database TLS: off"');
  });
});

describe("approving a draft that writes a row", () => {
  it("writes the row, then approves; the audit has table, key and time, never the database URL", async () => {
    const { db, seen } = fakeDatabase();
    const app = await serve("simulated", db);
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "t", payload: { subject: "Hello" }, lang: "en", author: "agent" });
    const list = (await (await app.get("/api/drafts?lang=en")).json()) as { actions: Record<string, { writes: boolean }> };
    expect(list.actions["team-action"]?.writes).toBe(true);
    const res = await app.approve(d.id);
    expect(res.status).toBe(200);
    const approved = ((await res.json()) as { draft: Draft }).draft;
    expect(approved).toMatchObject({ status: "approved", writeBack: { table: "team_actions", key: d.id, inserted: true } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.values).toEqual([d.id, "Hello", "U-ME", expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)]);
    const audit = readFileSync(app.files.audit, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(audit.find((e) => e.kind === "writeback")).toMatchObject({ action: "inserted", table: "team_actions", key: d.id, ms: expect.any(Number) });
    expect(audit.at(-1)).toMatchObject({ kind: "draft", action: "approved", table: "team_actions", key: d.id });
    expect(app.all()).not.toMatch(/S3CRET|db\.example\.com|postgresql:/);
  });

  it("a plan's approval writes its rows in one statement, and the audit counts them", async () => {
    const { db, seen } = fakeRowsDatabase();
    const app = await serve("simulated", db, 204, plan);
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "t", payload: { items: "SIN1,SIN2" }, lang: "en", author: "app" });
    const res = await app.approve(d.id);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { draft: Draft }).draft).toMatchObject({ status: "approved", writeBack: { key: `${d.id}-SIN1`, rows: 2, inserted: true } });
    expect(seen).toHaveLength(1);
    const audit = readFileSync(app.files.audit, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(audit.find((e) => e.kind === "writeback")).toMatchObject({ action: "inserted", rows: 2, insertedRows: 2 });
  });

  it("a row the database refuses leaves the draft pending, sends nothing and shows no secret", async () => {
    const { db } = fakeDatabase(new Error(`connect ECONNREFUSED ${SECRET_URL}`));
    const app = await serve("strategy", db);
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "t", payload: { subject: "Hello" }, lang: "en", author: "agent" });
    const res = await app.approve(d.id);
    expect(res.status).toBe(502);
    const { error } = (await res.json()) as { error: string };
    expect(error).toBe(`${appConfig.ui.en.writeBackFailed}: connect ECONNREFUSED <url>`);
    expect(app.drafts.get("U-ME", d.id)).toMatchObject({ status: "pending" });
    expect(app.drafts.get("U-ME", d.id)?.writeBack).toBeUndefined();
    expect(existsSync(app.files.outbox)).toBe(false);
    expect(app.all()).not.toMatch(/S3CRET|db\.example\.com/);
  });

  it("a failed email leaves the row saved and the draft pending; approving again sends it and writes nothing twice", async () => {
    const { db, seen } = fakeDatabase();
    const app = await serve("strategy", db, 500);
    const d = app.drafts.add({ owner: "U-ME", action: "team-action", title: "t", payload: { subject: "Hello" }, lang: "en", author: "agent" });
    const first = await app.approve(d.id);
    expect(first.status).toBe(502);
    expect(((await first.json()) as { error: string }).error).toContain(appConfig.ui.en.savedEmailNotSent);
    expect(app.drafts.get("U-ME", d.id)).toMatchObject({ status: "pending", writeBack: { inserted: true } });
    app.setEmail(204);
    const second = await app.approve(d.id);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { draft: Draft }).draft).toMatchObject({ status: "approved", delivery: { via: "strategy" }, writeBack: { inserted: true } });
    expect(seen).toHaveLength(2);
    const audit = readFileSync(app.files.audit, "utf8");
    expect(audit).toContain('"action":"already there"');
    expect((await app.approve(d.id)).status).toBe(404);
  });
});
