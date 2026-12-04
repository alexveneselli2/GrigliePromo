// The grid's reads from Mosaic, with the signed-in person's token through h.queries: each keeps its SQL (rule 8).
// Every column name comes from src/app/model.ts; aliases keep the rows' keys stable whatever form the session lists.
import { sqlString, type SourcedQueries } from "../mosaic/sourced.js";
import { parseMosaicNumber, type MosaicTable } from "../mosaic/table.js";
import { COL, MODEL } from "./model.js";

const n = (c: string) => `"${c}"`;
const FROM = `FROM ${n(MODEL)}`;

/** The rows of a table as objects keyed by the query's aliases */
function objects(t: MosaicTable): Record<string, string>[] {
  return t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i] ?? ""])));
}
const num = (v: string | undefined) => (v === undefined || v === "" ? 0 : (parseMosaicNumber(v) ?? 0));
const text = (v: string | undefined) => (v === undefined || v === "" ? null : v);
const day = (v: string | undefined) => (v ? v.slice(0, 10) : "");

export interface Promo {
  canale: string;
  code: string;
  numero: number;
  anno: number;
  q: number;
  inizio: string;
  fine: string;
  tema: string;
  sottotema: string;
  speciale1: string;
  speciale2: string;
  speciale3: string;
  speciale4: string;
  ruolo: string;
  formato: string;
}

const PROMO_COLS: [keyof Promo, string][] = [
  ["canale", COL.canale],
  ["code", COL.promo],
  ["numero", COL.numero],
  ["anno", COL.anno],
  ["q", COL.quadrimestre],
  ["inizio", COL.dataInizio],
  ["fine", COL.dataFine],
  ["tema", COL.tema],
  ["sottotema", COL.sottotema],
  ["speciale1", COL.speciale1],
  ["speciale2", COL.speciale2],
  ["speciale3", COL.speciale3],
  ["speciale4", COL.speciale4],
  ["ruolo", COL.ruolo],
  ["formato", COL.formato],
];

export function promosSql(): string {
  const cols = PROMO_COLS.map(([k, c]) => `${n(c)} AS ${k}`).join(", ");
  return `SELECT ${cols} ${FROM} GROUP BY ${PROMO_COLS.map(([, c]) => n(c)).join(", ")} ORDER BY ${n(COL.canale)}, ${n(COL.dataInizio)}`;
}

/** Every promo the person can see (Strategy's security filters decide which) */
export async function readPromos(q: SourcedQueries): Promise<Promo[]> {
  return objects(await q.run(promosSql())).map((r) => ({
    canale: r.canale ?? "",
    code: r.code ?? "",
    numero: num(r.numero),
    anno: num(r.anno),
    q: num(r.q),
    inizio: day(r.inizio),
    fine: day(r.fine),
    tema: r.tema ?? "",
    sottotema: r.sottotema ?? "",
    speciale1: r.speciale1 ?? "",
    speciale2: r.speciale2 ?? "",
    speciale3: r.speciale3 ?? "",
    speciale4: r.speciale4 ?? "",
    ruolo: r.ruolo ?? "",
    formato: r.formato ?? "",
  }));
}

export interface Famiglia {
  fc: string;
  fn: string;
  rc: string;
  rn: string;
  sc: string;
  sn: string;
  /** net sales € */
  v: number;
  /** margin, 0–1 */
  m: number;
  inc: number;
  /** sales of the four months */
  mesi: [number, number, number, number];
  /** share of receipts, 0–1 */
  ps: number;
  ultima: string | null;
  penultima: string | null;
  nVol: number;
  nPromo: number;
}

export function famiglieSql(code: string): string {
  const attrs: [string, string][] = [
    ["fc", COL.famigliaCod],
    ["fn", COL.famiglia],
    ["rc", COL.repartoCod],
    ["rn", COL.reparto],
    ["sc", COL.settoreCod],
    ["sn", COL.settore],
    ["ultima", COL.ultima],
    ["penultima", COL.penultima],
  ];
  const metrics: [string, string][] = [
    ["v", COL.vendite],
    ["m", COL.margine],
    ["inc", COL.incidenza],
    ["m1", COL.venditeM1],
    ["m2", COL.venditeM2],
    ["m3", COL.venditeM3],
    ["m4", COL.venditeM4],
    ["ps", COL.scontrini],
    ["nvol", COL.nVolantino],
    ["npromo", COL.nPromo],
  ];
  return (
    `SELECT ${[...attrs.map(([k, c]) => `${n(c)} AS ${k}`), ...metrics.map(([k, c]) => `SUM(${n(c)}) AS ${k}`)].join(", ")} ` +
    `${FROM} WHERE ${n(COL.promo)} = ${sqlString(code)} GROUP BY ${attrs.map(([, c]) => n(c)).join(", ")} ORDER BY ${n(COL.repartoCod)}, ${n(COL.famigliaCod)}`
  );
}

/** The families with their decision-support figures for one promo */
export async function readFamiglie(q: SourcedQueries, code: string): Promise<Famiglia[]> {
  return objects(await q.run(famiglieSql(code))).map((r) => ({
    fc: r.fc ?? "",
    fn: r.fn ?? "",
    rc: r.rc ?? "",
    rn: r.rn ?? "",
    sc: r.sc ?? "",
    sn: r.sn ?? "",
    v: num(r.v),
    m: num(r.m),
    inc: num(r.inc),
    mesi: [num(r.m1), num(r.m2), num(r.m3), num(r.m4)],
    ps: num(r.ps),
    ultima: text(r.ultima),
    penultima: text(r.penultima),
    nVol: num(r.nvol),
    nPromo: num(r.npromo),
  }));
}

export interface Spazio {
  sezione: string;
  reparto: string;
  pag: number;
  prod: number;
  card: number;
}

export function spaziSql(code: string): string {
  return (
    `SELECT ${n(COL.sezione)} AS sezione, ${n(COL.repartoSpazi)} AS reparto, SUM(${n(COL.pagine)}) AS pag, ` +
    `SUM(${n(COL.prodotti)}) AS prod, SUM(${n(COL.card)}) AS card ${FROM} WHERE ${n(COL.promo)} = ${sqlString(code)} ` +
    `GROUP BY ${n(COL.sezione)}, ${n(COL.repartoSpazi)}`
  );
}

/** The space plan of one promo: slots per section and space department */
export async function readSpazi(q: SourcedQueries, code: string): Promise<Spazio[]> {
  return objects(await q.run(spaziSql(code))).map((r) => ({
    sezione: r.sezione ?? "",
    reparto: r.reparto ?? "",
    pag: num(r.pag),
    prod: num(r.prod),
    card: num(r.card),
  }));
}
