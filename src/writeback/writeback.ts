// Writes to the customer's database (kit v0.4): one row per approved draft, into a table the app module declares for
// that action, or one row per item when a draft decides several at once (a plan, D-020). A parameterised
// INSERT … ON CONFLICT (key) DO NOTHING, keyed on the draft id (or the draft id and the item), in one statement, so the
// rows of a draft are written all or none and a retried approval writes nothing twice. No UPDATE, no DELETE, no SQL from the model: the app declares the table, its columns and how a
// draft becomes a row. Off unless DATABASE_URL is set. The URL is read by the server only and never reaches the
// browser, the model, the audit or a log; database errors are passed on without anything that looks like a URL.
import pg from "pg";
import type { Draft } from "../approvals/drafts.js";

export type DbValue = string | number | boolean | null;

/** What an approval action writes: declared by the app module, checked here before every insert. */
export interface WriteBackTarget {
  table: string;
  /** the columns the app may write; any other column is refused */
  columns: readonly string[];
  /** the column that holds the draft id: the row's key, and the target of ON CONFLICT */
  key: string;
  /** the row of an approved draft, with the approver's Strategy user ID and the time of the approval */
  row?(draft: Draft, approval: { userId: string; at: string }): Record<string, DbValue>;
  /** or the rows of a draft that decides several items at once, each with its own key; at most MAX_ROWS */
  rows?(draft: Draft, approval: { userId: string; at: string }): Record<string, DbValue>[];
  /** Mosaic SQL that finds a row again by its key, through the model: the read-back. One statement writes all the rows
   *  of a draft, so the first one showing means they all do */
  readBack?(key: string): string;
}

/** The most rows one draft may write */
export const MAX_ROWS = 500;

/** The one call the module makes on a database: a parameterised statement. Tests pass a fake. */
export interface Database {
  query(text: string, values: unknown[]): Promise<{ rowCount: number | null }>;
  /** the connection's TLS, for the audit line at start; a fake may leave it out */
  readonly tls?: DbTls;
}

/** TLS of the connection: off, on with the certificate not checked, or verified (the certificate checked) */
export type DbTls = "off" | "on" | "verified";

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/** The INSERT for one row: declared table and columns only, every value a parameter. */
export function insertStatement(target: WriteBackTarget, row: Record<string, DbValue>): { text: string; values: DbValue[] } {
  return insertRows(target, [row]);
}

/** One INSERT for the rows of a draft: the same declared columns in every row, a key in each, no key twice. */
export function insertRows(target: WriteBackTarget, rows: Record<string, DbValue>[]): { text: string; values: DbValue[] } {
  for (const name of [target.table, target.key, ...target.columns]) if (!IDENTIFIER.test(name)) throw new Error(`write-back: ${name} is not a plain table or column name`);
  if (!target.columns.includes(target.key)) throw new Error(`write-back: the key ${target.key} is not a declared column of ${target.table}`);
  if (!rows.length) throw new Error(`write-back: no row to write into ${target.table}`);
  if (rows.length > MAX_ROWS) throw new Error(`write-back: ${rows.length} rows for one draft, at most ${MAX_ROWS}`);
  const names = Object.keys(rows[0]!);
  const undeclared = names.filter((n) => !target.columns.includes(n));
  if (undeclared.length) throw new Error(`write-back: ${undeclared.join(", ")} not declared for ${target.table}`);
  const keys = new Set<DbValue>();
  for (const row of rows) {
    if (Object.keys(row).length !== names.length || !names.every((n) => n in row)) throw new Error(`write-back: the rows of one draft must have the same columns`);
    const key = row[target.key];
    if (key === undefined || key === null || key === "") throw new Error(`write-back: the row has no ${target.key}`);
    if (keys.has(key)) throw new Error(`write-back: the key ${String(key)} appears twice`);
    keys.add(key);
  }
  const columns = names.map((n) => `"${n}"`).join(", ");
  const tuples = rows.map((_, r) => `(${names.map((_, i) => `$${r * names.length + i + 1}`).join(", ")})`).join(", ");
  return { text: `INSERT INTO "${target.table}" (${columns}) VALUES ${tuples} ON CONFLICT ("${target.key}") DO NOTHING`, values: rows.flatMap((row) => names.map((n) => row[n]!)) };
}

// Node's network errors read "<syscall> <code> <host>:<port>", the host and port a part of DATABASE_URL. These codes
// come before any statement is sent (Node 22 tries each address and throws an AggregateError with no message)
const NOT_CONNECTED = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"]);
// pg-pool's words when connectionTimeoutMillis runs out
const CONNECT_TIMEOUT = /timeout exceeded when trying to connect|connection terminated due to connection timeout/i;

/** How safeMessage begins when the server never reached the database: nothing was written, saving again is safe */
export const UNREACHABLE = "the database cannot be reached";
export const isUnreachable = (message: string): boolean => message.startsWith(UNREACHABLE);

/** A database error in words, with anything that looks like a connection string, credentials or the host taken out. */
export function safeMessage(e: unknown): string {
  const { code, syscall } = (e && typeof e === "object" ? e : {}) as { code?: unknown; syscall?: unknown };
  const connectTimeout = code === "ETIMEDOUT" && (syscall === "connect" || e instanceof AggregateError);
  if (NOT_CONNECTED.has(String(code)) || connectTimeout) return `${UNREACHABLE}: ${String(code)}`;
  const text = e instanceof Error ? e.message : String(e);
  if (CONNECT_TIMEOUT.test(text)) return `${UNREACHABLE}: connection timeout`;
  // Any other network error (a connection lost after a statement went out, say) without its address
  if (typeof syscall === "string" && typeof code === "string") return `${syscall} ${code}`;
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>").replace(/password[^\s,;]*/gi, "password …").slice(0, 300);
}

export interface Written {
  table: string;
  /** the first row's key: the one the read-back looks for */
  key: string;
  /** the rows the draft declared, and how many of them the database added (fewer on a retried approval) */
  rows: number;
  insertedRows: number;
  /** false when the rows were already there: a retried approval */
  inserted: boolean;
  ms: number;
}

export class WriteBack {
  constructor(private readonly db: Database | undefined) {}

  get enabled(): boolean {
    return this.db !== undefined;
  }

  async write(target: WriteBackTarget, draft: Draft, approval: { userId: string; at: string }): Promise<Written> {
    if (!this.db) throw new Error("write-back: no database configured (DATABASE_URL)");
    const rows = target.rows ? target.rows(draft, approval) : target.row ? [target.row(draft, approval)] : [];
    if (!target.rows && !target.row) throw new Error(`write-back: ${target.table} declares neither row nor rows`);
    const statement = insertRows(target, rows);
    const started = Date.now();
    const result = await this.db.query(statement.text, statement.values);
    const insertedRows = result.rowCount ?? 0;
    return { table: target.table, key: String(rows[0]![target.key]), rows: rows.length, insertedRows, inserted: insertedRows > 0, ms: Date.now() - started };
  }
}

const SSLMODES: Record<string, DbTls> = { disable: "off", require: "on", "verify-full": "verified" };
// TLS settings pg would read from the string and let win over the kit's choice
const PG_TLS_PARAMS = ["ssl", "sslcert", "sslkey", "sslrootcert", "sslnegotiation", "uselibpqcompat"];

/** The connection DATABASE_URL asks for. TLS follows its sslmode: disable → off, require → on, verify-full → verified;
 *  with no sslmode, verified, or off for a database on this machine. sslmode leaves the string before pg sees it, so
 *  the choice is the kit's and not pg's. Errors never hold the URL. */
export function connectionFor(url: string): { connectionString: string; tls: DbTls; ssl: false | { rejectUnauthorized: boolean } } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("write-back: DATABASE_URL is not a valid URL");
  }
  const other = PG_TLS_PARAMS.filter((p) => parsed.searchParams.has(p));
  if (other.length) throw new Error(`write-back: DATABASE_URL sets ${other.join(", ")}; the kit takes TLS from sslmode only (disable, require or verify-full)`);
  const mode = parsed.searchParams.get("sslmode");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
  const tls = mode === null ? (local ? "off" : "verified") : SSLMODES[mode];
  if (!tls) throw new Error(`write-back: sslmode=${mode!.slice(0, 20)} in DATABASE_URL is not supported: use disable, require or verify-full`);
  if (mode !== null) parsed.searchParams.delete("sslmode");
  return { connectionString: mode === null ? url : parsed.toString(), tls, ssl: tls === "off" ? false : { rejectUnauthorized: tls === "verified" } };
}

/** A small pool on DATABASE_URL, with the TLS its sslmode asks for. Nothing connects until the first write. */
export function databaseFor(url: string): Database {
  const { connectionString, tls, ssl } = connectionFor(url);
  const pool = new pg.Pool({ connectionString, ssl, max: 2, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  // An idle client that fails must not crash the server; the next query reports the problem
  pool.on("error", () => {});
  return { tls, query: (text, values) => pool.query(text, values) };
}
