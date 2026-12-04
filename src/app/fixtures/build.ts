// Builds src/app/fixtures/griglie.json, the rows of the fake Mosaic, from the legacy app's data (legacy/src/data),
// which came from the buyers' Excel workbook (Riepilogo_Promo, AnagraficaFamiglie, DB_Griglia, DB_Spazi).
// Run once: npx tsx src/app/fixtures/build.ts. The JSON is committed; the dev harness and the tests read it.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COL, SEZIONI } from "../model.js";

type Row = Record<string, string | number | null>;
const legacy = (name: string) => new URL(`../../../legacy/src/data/${name}.js`, import.meta.url).href;
const load = async (name: string): Promise<any> => (await import(legacy(name))).default;

const PROMO: any[] = await load("promozioni");
const ANAG: any[] = await load("anagrafica");
const METRICS: Record<string, Record<string, any>> = await load("metrics");
const SPAZI: Record<string, Record<string, any>> = await load("spazi");
const { REPARTO_TO_SPAZI } = (await import(legacy("reparti"))) as { REPARTO_TO_SPAZI: Record<string, string[]> };

const promo: Row[] = PROMO.map((p) => ({
  [COL.canale]: p.canale,
  [COL.promo]: p.codice,
  [COL.numero]: p.numero,
  [COL.anno]: p.anno,
  [COL.quadrimestre]: p.quadrimestre,
  [COL.dataInizio]: p.dataInizio,
  [COL.dataFine]: p.dataFine,
  [COL.tema]: p.tema,
  [COL.sottotema]: p.sottotema,
  [COL.speciale1]: p.speciale1,
  [COL.speciale2]: p.speciale2,
  [COL.speciale3]: p.speciale3,
  [COL.speciale4]: p.speciale4Aff,
  [COL.ruolo]: p.ruoloTema,
  [COL.formato]: p.formato,
  [COL.agsSconti]: p.agsSconti,
  [COL.puntiJolly]: p.puntiJolly,
  [COL.temaAggNoFood]: p.temaAggNoFood?.trim() ?? null,
  [COL.temaVolExtra]: p.temaVolExtra,
  [COL.temaVolStagNoFood]: p.temaVolStagNoFood,
}));

const famiglie: Row[] = ANAG.map((f) => ({
  [COL.famigliaCod]: f.fc,
  [COL.famiglia]: f.fn,
  [COL.repartoCod]: f.rc,
  [COL.reparto]: f.rn,
  [COL.gruppoCod]: f.gc,
  [COL.gruppo]: f.gn,
  [COL.settoreCod]: f.sc,
  [COL.settore]: f.sn,
}));

const griglia: Row[] = [];
for (const [code, byFam] of Object.entries(METRICS)) {
  for (const [fc, m] of Object.entries(byFam)) {
    const row: Row = {
      [COL.promo]: code,
      [COL.famigliaCod]: fc,
      [COL.vendite]: m.v,
      [COL.margine]: m.m,
      [COL.incidenza]: m.inc,
      [COL.venditeM1]: m.m1,
      [COL.venditeM2]: m.m2,
      [COL.venditeM3]: m.m3,
      [COL.venditeM4]: m.m4,
      [COL.scontrini]: m.ps,
      [COL.penultima]: m.penultima,
      [COL.ultima]: m.ultima,
      [COL.nVolantino]: m.nVol,
      [COL.nPromo]: m.nPromo,
    };
    const legacyKey: Record<string, string> = { tema: "tema", sotto: "sotto", s1: "s1", s2: "s2", s3: "s3", s4: "s4" };
    for (const [k, pc] of Object.entries(COL.storico)) {
      row[pc.p] = m[legacyKey[k]!] ?? 0;
      row[pc.c] = m[`${legacyKey[k]!}C`] ?? 0;
    }
    griglia.push(row);
  }
}

const spazi: Row[] = [];
for (const [code, bySez] of Object.entries(SPAZI)) {
  for (const s of SEZIONI) {
    const sez = bySez[s.value];
    if (!sez) continue;
    for (const [rep, v] of Object.entries(sez.byReparto as Record<string, { pag: number; prod: number; card: number }>)) {
      spazi.push({ [COL.promo]: code, [COL.sezione]: s.value, [COL.repartoSpazi]: rep, [COL.pagine]: v.pag, [COL.prodotti]: v.prod, [COL.card]: v.card });
    }
  }
}

/** A table as columns and rows of values, a third of the size of an array of objects */
const columnar = (rows: Row[]) => {
  const columns = Object.keys(rows[0] ?? {});
  return { columns, rows: rows.map((r) => columns.map((c) => r[c] ?? null)) };
};
const out = {
  source: "legacy/src/data (buyers' workbook)",
  promo: columnar(promo),
  famiglie: columnar(famiglie),
  griglia: columnar(griglia),
  spazi: columnar(spazi),
  repartoToSpazi: REPARTO_TO_SPAZI,
};
const file = fileURLToPath(new URL("./griglie.json", import.meta.url));
writeFileSync(file, JSON.stringify(out));
console.log(`promo ${promo.length}, famiglie ${famiglie.length}, griglia ${griglia.length}, spazi ${spazi.length} -> ${file}`);
