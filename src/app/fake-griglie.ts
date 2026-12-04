// A fake of Dimar's "Griglie Promo" Mosaic model for the dev harness and the app's tests: never imported by the app.
// The kit's fake Mosaic (test/fake-mosaic.ts, a real MCP server) answers each query by running its SQL on SQLite in
// memory (node:sqlite), loaded from src/app/fixtures/griglie.json. Mosaic's one model joins its tables by itself; here
// the query runs on the view that holds the columns it names: the space budget, the decision support facts, or the promos.
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { MosaicQueryError, startFakeMosaic, type FakeMosaic, type MosaicValue } from "../../test/fake-mosaic.js";
import { appConfig } from "../app.config.js";
import { COL, MODEL, modelColumns } from "./model.js";

interface Table {
  columns: string[];
  rows: MosaicValue[][];
}
export interface Fixtures {
  promo: Table;
  famiglie: Table;
  griglia: Table;
  spazi: Table;
  repartoToSpazi: Record<string, string[]>;
}

export function loadFixtures(): Fixtures {
  return JSON.parse(readFileSync(new URL("./fixtures/griglie.json", import.meta.url), "utf8")) as Fixtures;
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** SQLite in memory with the four tables and the three views a query can run on */
export function griglieDatabase(fx: Fixtures = loadFixtures()): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const [name, t] of Object.entries({ promo: fx.promo, famiglie: fx.famiglie, griglia: fx.griglia, spazi: fx.spazi })) {
    db.exec(`CREATE TABLE ${name} (${t.columns.map(q).join(", ")})`);
    const ins = db.prepare(`INSERT INTO ${name} VALUES (${t.columns.map(() => "?").join(", ")})`);
    db.exec("BEGIN");
    for (const r of t.rows) ins.run(...r);
    db.exec("COMMIT");
  }
  const promoCols = fx.promo.columns.filter((c) => c !== COL.promo).map((c) => `p.${q(c)}`);
  const famCols = fx.famiglie.columns.filter((c) => c !== COL.famigliaCod).map((c) => `f.${q(c)}`);
  db.exec(`CREATE VIEW v_promo AS SELECT * FROM promo`);
  db.exec(`CREATE VIEW v_famiglie AS SELECT * FROM famiglie`);
  db.exec(`CREATE VIEW v_griglia AS SELECT g.*, ${[...promoCols, ...famCols].join(", ")} FROM griglia g JOIN promo p ON p.${q(COL.promo)} = g.${q(COL.promo)} JOIN famiglie f ON f.${q(COL.famigliaCod)} = g.${q(COL.famigliaCod)}`);
  db.exec(`CREATE VIEW v_spazi AS SELECT s.*, ${promoCols.join(", ")} FROM spazi s JOIN promo p ON p.${q(COL.promo)} = s.${q(COL.promo)}`);
  return db;
}

const SPAZI_COLS = [COL.sezione, COL.repartoSpazi, COL.pagine, COL.prodotti, COL.card];

/** The view a query runs on, from the columns it names */
export function viewFor(sql: string, fx: Fixtures): string {
  const named = new Set([...sql.matchAll(/"([^"]+)"/g)].map((m) => m[1]!.replace(/ \(id\)$/, "")));
  if (SPAZI_COLS.some((c) => named.has(c))) return "v_spazi";
  if (fx.griglia.columns.some((c) => c !== COL.promo && c !== COL.famigliaCod && named.has(c))) return "v_griglia";
  if (named.has(COL.famigliaCod) && named.has(COL.promo)) return "v_griglia";
  if (fx.promo.columns.some((c) => named.has(c))) return "v_promo";
  return "v_famiglie";
}

/** Runs a query as Mosaic would answer it, on the view that holds its columns. `canale` plays a Strategy security
 *  filter on the channel: the person sees only that channel's promos, as the real model's filter would decide */
export function runQuery(db: DatabaseSync, fx: Fixtures, sql: string, canale?: string): { columns: string[]; rows: MosaicValue[][] } {
  const from = new RegExp(`FROM\\s+${q(MODEL).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "gi");
  if (!from.test(sql)) throw new MosaicQueryError(`MOSAIC_SQL_TABLE_NOT_FOUND: FROM must name the model "${MODEL}"`);
  const view = viewFor(sql, fx);
  const source = canale && view !== "v_famiglie" ? `(SELECT * FROM ${view} WHERE ${q(COL.canale)} = '${canale.replace(/'/g, "''")}')` : view;
  const local = sql.replace(from, `FROM ${source}`).replace(/\bDATE\s+'(\d{4}-\d{2}-\d{2})'/gi, "'$1'");
  try {
    const stmt = db.prepare(local);
    const rows = stmt.all() as Record<string, MosaicValue>[];
    const columns = stmt.columns().map((c) => c.name);
    return { columns, rows: rows.map((r) => columns.map((c) => r[c] ?? null)) };
  } catch (e) {
    throw new MosaicQueryError(`MOSAIC_SQL_ERROR: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** The kit's fake Mosaic, serving this app's model from the fixtures */
export async function startFakeGriglie(opts: { latencyMs?: number; userId?: string; canale?: string } = {}): Promise<FakeMosaic> {
  const fx = loadFixtures();
  const db = griglieDatabase(fx);
  return startFakeMosaic({
    project: appConfig.mosaic.project,
    models: { [MODEL]: modelColumns() },
    ...(opts.userId ? { userId: opts.userId } : {}),
    ...(opts.latencyMs ? { latencyMs: () => opts.latencyMs! } : {}),
    answer: (sql) => runQuery(db, fx, sql, opts.canale),
  });
}
