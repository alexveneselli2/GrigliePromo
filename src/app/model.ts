// The Mosaic model GrigliePromo reads: every name of it lives here, so a change of the real model (Dimar's) is one edit.
// docs/mosaic-contract.md describes it for the Strategy team; the fake Mosaic of the dev harness and the tests serves the
// same names from src/app/fixtures/griglie.json. The session's own forms ("<name> (id)") are adapted by h.queries (F-033).
import { appConfig } from "../app.config.js";

export const MODEL = appConfig.mosaic.model;

/** Attributes and metrics of the model, as get_semantics lists them */
export const COL = {
  // promo brief (one row per promo)
  canale: "Canale",
  promo: "Codice Promo",
  numero: "Numero Promo",
  anno: "Anno",
  quadrimestre: "Quadrimestre",
  dataInizio: "Data Inizio",
  dataFine: "Data Fine",
  tema: "Tema",
  sottotema: "Sottotema",
  speciale1: "Speciale 1",
  speciale2: "Speciale 2",
  speciale3: "Speciale 3",
  speciale4: "Speciale 4 Affiancamento",
  ruolo: "Ruolo Tema",
  formato: "Formato",
  agsSconti: "AGS Sconti",
  puntiJolly: "Punti Jolly",
  temaAggNoFood: "Tema Aggiuntivo No Food",
  temaVolExtra: "Tema Volantino Extra",
  temaVolStagNoFood: "Tema Volantino Stagionale No Food",
  // merchandise hierarchy (ECR level IV)
  famigliaCod: "Codice Famiglia",
  famiglia: "Famiglia",
  repartoCod: "Codice Reparto",
  reparto: "Reparto",
  gruppoCod: "Codice Gruppo",
  gruppo: "Gruppo",
  settoreCod: "Codice Settore",
  settore: "Settore",
  // decision support, promo × family (metrics)
  vendite: "Vendite Nette",
  margine: "Margine %",
  incidenza: "Incidenza Promo %",
  venditeM1: "Vendite Mese 1",
  venditeM2: "Vendite Mese 2",
  venditeM3: "Vendite Mese 3",
  venditeM4: "Vendite Mese 4",
  scontrini: "Scontrini %",
  penultima: "Penultima Promo Volantino",
  ultima: "Ultima Promo Volantino",
  nVolantino: "N Volte Volantino",
  nPromo: "N Volte Promo",
  // the slots the family had in the same promo last year, by section (metrics; reference only)
  storico: {
    tema: { p: "Storico Tema Prodotti", c: "Storico Tema Card" },
    sotto: { p: "Storico Sottotema Prodotti", c: "Storico Sottotema Card" },
    s1: { p: "Storico Speciale 1 Prodotti", c: "Storico Speciale 1 Card" },
    s2: { p: "Storico Speciale 2 Prodotti", c: "Storico Speciale 2 Card" },
    s3: { p: "Storico Speciale 3 Prodotti", c: "Storico Speciale 3 Card" },
    s4: { p: "Storico Speciale 4 Prodotti", c: "Storico Speciale 4 Card" },
  },
  // space budget, promo × section × space department (metrics)
  sezione: "Sezione Volantino",
  repartoSpazi: "Reparto Spazi",
  pagine: "Pagine",
  prodotti: "Slot Prodotti",
  card: "Slot Card",
} as const;

/** The flyer's sections: the app's key, and the value of COL.sezione in the model */
export const SEZIONI = [
  { key: "tema", value: "Tema" },
  { key: "sotto", value: "Sottotema" },
  { key: "s1", value: "Speciale1" },
  { key: "s2", value: "Speciale2" },
  { key: "s3", value: "Speciale3" },
  { key: "s4", value: "Speciale4_Affiancamento" },
] as const;
export type SezioneKey = (typeof SEZIONI)[number]["key"];

/** Every column the fake Mosaic lists for the model */
export function modelColumns(): string[] {
  const out: string[] = [];
  for (const v of Object.values(COL)) {
    if (typeof v === "string") out.push(v);
    else for (const pc of Object.values(v)) out.push(pc.p, pc.c);
  }
  return out;
}
