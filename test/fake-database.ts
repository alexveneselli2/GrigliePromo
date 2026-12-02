// A fake write-back table for tests (kit v0.5): it takes the kit's own statement (src/writeback/writeback.ts:
// INSERT … VALUES (…), (…) ON CONFLICT (key) DO NOTHING, every value a parameter) and plays PostgreSQL on it: the
// primary key (a key already there inserts nothing), unique indexes and foreign keys the test declares, checks, and
// PostgreSQL's own messages when it refuses, all rows of a statement or none. Each row it takes is handed to
// `onVisible` after `visibleAfterMs`, as a live source shows it in a Mosaic model some time later: what the kit's
// read-back measures. Never imported by the app itself. From the fourth app's fake table (H4 row C6).
import type { Database, DbValue } from "../src/writeback/writeback.js";

type Row = Record<string, DbValue>;

export interface FakeTableSpec {
  table: string;
  /** the primary key: the write-back target's key */
  key: string;
  /** unique indexes, such as one child per version: a row whose `columns` all equal another's is refused */
  unique?: { name: string; columns: string[]; where?: (row: Row) => boolean }[];
  /** foreign keys into this table itself, such as a version's base: a value must be a key already there (or null) */
  references?: { name: string; column: string }[];
  /** a check: the name of the constraint a row breaks, or undefined */
  check?: (row: Row) => string | undefined;
  /** rows already there, as a loader would have written them */
  rows?: Row[];
  /** when a row shows in the model after it is written, in ms; 0 or none: at once */
  visibleAfterMs?: number;
  onVisible?: (row: Row) => void;
  /** an error to throw instead of answering, such as a database that cannot be reached */
  fail?: () => Error | undefined;
}

export interface FakeTable extends Database {
  statements: { text: string; values: unknown[] }[];
  rows: Row[];
}

const pgError = (message: string, code: string) => Object.assign(new Error(message), { code });

export function fakeTable(spec: FakeTableSpec): FakeTable {
  const statements: FakeTable["statements"] = [];
  const rows: Row[] = [...(spec.rows ?? [])];
  // Seed rows with one key twice cannot exist in a real table: a test built on them fails for the wrong reason (F-133)
  const seen = new Set<DbValue>();
  for (const r of rows) {
    if (seen.has(r[spec.key]!)) throw new Error(`fake table: the seed rows hold the key ${String(r[spec.key])} twice; a real table cannot`);
    seen.add(r[spec.key]!);
  }
  const insert = new RegExp(`^INSERT INTO "${spec.table}" \\(([^)]+)\\) VALUES (.+) ON CONFLICT \\("${spec.key}"\\) DO NOTHING$`);
  return {
    statements,
    rows,
    tls: "off",
    async query(text, values) {
      statements.push({ text, values });
      const failure = spec.fail?.();
      if (failure) throw failure;
      const m = insert.exec(text);
      if (!m) throw new Error(`fake table: unexpected statement ${text.slice(0, 80)}`);
      const names = m[1]!.split(", ").map((n) => n.replace(/"/g, ""));
      const incoming: Row[] = [];
      for (let i = 0; i < values.length; i += names.length) incoming.push(Object.fromEntries(names.map((n, j) => [n, values[i + j] as DbValue])));
      // All or none: every row is checked against the table and the rows before it in the statement
      const taken: Row[] = [];
      for (const row of incoming) {
        const all = [...rows, ...taken];
        if (all.some((r) => r[spec.key] === row[spec.key])) continue;
        for (const fk of spec.references ?? []) {
          const v = row[fk.column];
          if (v != null && !all.some((r) => r[spec.key] === v)) throw pgError(`insert or update on table "${spec.table}" violates foreign key constraint "${fk.name}"`, "23503");
        }
        for (const u of spec.unique ?? []) {
          if (u.where && !u.where(row)) continue;
          if (all.some((r) => (!u.where || u.where(r)) && u.columns.every((c) => r[c] === row[c]))) throw pgError(`duplicate key value violates unique constraint "${u.name}"`, "23505");
        }
        const broken = spec.check?.(row);
        if (broken) throw pgError(`new row for relation "${spec.table}" violates check constraint "${broken}"`, "23514");
        taken.push(row);
      }
      rows.push(...taken);
      for (const row of taken) {
        const show = () => spec.onVisible?.(row);
        if (spec.visibleAfterMs) setTimeout(show, spec.visibleAfterMs);
        else show();
      }
      return { rowCount: taken.length };
    },
  };
}
