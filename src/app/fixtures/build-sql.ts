// The test data of the app's Postgres (db/init/02-dati-test.sql) from the fixtures, the same data the fake model serves:
//   npx tsx src/app/fixtures/build-sql.ts
// Each fixture column goes to the db/init/01-schema.sql column of the same meaning; "NA" stays as the brief writes it.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadFixtures } from "../fake-griglie.js";

type V = string | number | null;
const fx = loadFixtures();
export const TEST_DATA_FILE = fileURLToPath(
  new URL("../../../db/init/02-dati-test.sql", import.meta.url),
);
const lit = (v: V) =>
  v === null || v === undefined
    ? "NULL"
    : typeof v === "number"
      ? String(v)
      : `'${String(v).replace(/'/g, "''")}'`;

const TABLES: {
  table: string;
  from: keyof typeof fx;
  columns: Record<string, string>;
}[] = [
  {
    table: "promo",
    from: "promo",
    columns: {
      "Codice Promo": "codice_promo",
      Canale: "canale",
      "Numero Promo": "numero_promo",
      Anno: "anno",
      Quadrimestre: "quadrimestre",
      "Data Inizio": "data_inizio",
      "Data Fine": "data_fine",
      Tema: "tema",
      Sottotema: "sottotema",
      "Speciale 1": "speciale_1",
      "Speciale 2": "speciale_2",
      "Speciale 3": "speciale_3",
      "Speciale 4 Affiancamento": "speciale_4_affiancamento",
      "Ruolo Tema": "ruolo_tema",
      Formato: "formato",
      "AGS Sconti": "ags_sconti",
      "Punti Jolly": "punti_jolly",
      "Tema Aggiuntivo No Food": "tema_aggiuntivo_no_food",
      "Tema Volantino Extra": "tema_volantino_extra",
      "Tema Volantino Stagionale No Food": "tema_volantino_stagionale_no_food",
    },
  },
  {
    table: "famiglia",
    from: "famiglie",
    columns: {
      "Codice Famiglia": "codice_famiglia",
      Famiglia: "famiglia",
      "Codice Reparto": "codice_reparto",
      Reparto: "reparto",
      "Codice Gruppo": "codice_gruppo",
      Gruppo: "gruppo",
      "Codice Settore": "codice_settore",
      Settore: "settore",
    },
  },
  {
    table: "kpi_famiglia",
    from: "griglia",
    columns: {
      "Codice Promo": "codice_promo",
      "Codice Famiglia": "codice_famiglia",
      "Vendite Nette": "vendite_nette",
      "Margine %": "margine",
      "Incidenza Promo %": "incidenza_promo",
      "Vendite Mese 1": "vendite_mese_1",
      "Vendite Mese 2": "vendite_mese_2",
      "Vendite Mese 3": "vendite_mese_3",
      "Vendite Mese 4": "vendite_mese_4",
      "Scontrini %": "scontrini",
      "Penultima Promo Volantino": "penultima_promo_volantino",
      "Ultima Promo Volantino": "ultima_promo_volantino",
      "N Volte Volantino": "n_volte_volantino",
      "N Volte Promo": "n_volte_promo",
      "Storico Tema Prodotti": "storico_tema_prodotti",
      "Storico Tema Card": "storico_tema_card",
      "Storico Sottotema Prodotti": "storico_sottotema_prodotti",
      "Storico Sottotema Card": "storico_sottotema_card",
      "Storico Speciale 1 Prodotti": "storico_speciale_1_prodotti",
      "Storico Speciale 1 Card": "storico_speciale_1_card",
      "Storico Speciale 2 Prodotti": "storico_speciale_2_prodotti",
      "Storico Speciale 2 Card": "storico_speciale_2_card",
      "Storico Speciale 3 Prodotti": "storico_speciale_3_prodotti",
      "Storico Speciale 3 Card": "storico_speciale_3_card",
      "Storico Speciale 4 Prodotti": "storico_speciale_4_prodotti",
      "Storico Speciale 4 Card": "storico_speciale_4_card",
    },
  },
  {
    table: "spazi",
    from: "spazi",
    columns: {
      "Codice Promo": "codice_promo",
      "Sezione Volantino": "sezione_volantino",
      "Reparto Spazi": "reparto_spazi",
      Pagine: "pagine",
      "Slot Prodotti": "slot_prodotti",
      "Slot Card": "slot_card",
    },
  },
];

/** The SQL of the test data, as db/init/02-dati-test.sql holds it */
export function testDataSql(): string {
  const out: string[] = [
    "-- Postgres di Griglie Promo: DATI DI TEST (dal vecchio file Excel dei buyer, gli stessi del modello finto).",
    "-- Generato da src/app/fixtures/build-sql.ts: non modificarlo a mano. Eseguito una volta sola, alla prima creazione.",
    "SET search_path TO griglie;",
    "BEGIN;",
  ];
  for (const t of TABLES) {
    const src = fx[t.from] as { columns: string[]; rows: V[][] };
    const idx = Object.keys(t.columns).map((c) => {
      const i = src.columns.indexOf(c);
      if (i < 0) throw new Error(`${t.from}: no column ${c}`);
      return i;
    });
    const cols = Object.values(t.columns).join(", ");
    for (let k = 0; k < src.rows.length; k += 500) {
      const chunk = src.rows
        .slice(k, k + 500)
        .map((r) => `(${idx.map((i) => lit(r[i] ?? null)).join(", ")})`);
      out.push(
        `INSERT INTO ${t.table} (${cols}) VALUES\n${chunk.join(",\n")};`,
      );
    }
  }
  const map = Object.entries(
    fx.repartoToSpazi as Record<string, string[]>,
  ).flatMap(([rc, list]) => list.map((sp) => `(${lit(rc)}, ${lit(sp)})`));
  out.push(
    `INSERT INTO reparto_spazi (codice_reparto, reparto_spazi) VALUES\n${map.join(",\n")};`,
  );
  out.push("COMMIT;", "");
  return out.join("\n");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(TEST_DATA_FILE, testDataSql());
  console.log(
    `${TEST_DATA_FILE}: ${TABLES.map((t) => `${t.table} ${(fx[t.from] as { rows: unknown[] }).rows.length}`).join(", ")}`,
  );
}
