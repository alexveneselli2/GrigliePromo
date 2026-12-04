// Types of public/assets/griglia.js, for src/app/ and the tests
export type SezioneKey = "tema" | "sotto" | "s1" | "s2" | "s3" | "s4";
export interface Sezione {
  key: SezioneKey;
  field: string;
  spazi: string;
  short: string;
}
export interface PromoSection {
  key: SezioneKey;
  short: string;
  label: string;
  code: string;
}
export interface SpaziRow {
  sezione: string;
  reparto: string;
  pag?: number;
  prod: number;
  card: number;
}
export interface BudgetCell {
  prod: number;
  card: number;
  synthetic: boolean;
}
export interface Budget {
  byReparto: Record<string, Partial<Record<SezioneKey, BudgetCell>>>;
  bySection: Partial<Record<SezioneKey, BudgetCell>>;
  total: { prod: number; card: number };
}
export interface Count {
  p: number;
  c: number;
}
export type Selection = Record<string, Partial<Record<SezioneKey, Count>>>;
export interface Usage {
  byReparto: Record<string, Partial<Record<SezioneKey, Count>>>;
  bySection: Partial<Record<SezioneKey, Count>>;
  total: Count;
}

export const SEZIONI: Sezione[];
export const SYNTHETIC_RATIOS: Record<Exclude<SezioneKey, "tema">, number>;
export function sectionsOf(promo: Record<string, unknown>): PromoSection[];
export function largestRemainder(total: number, weights: number[]): number[];
export function buildBudget(spazi: SpaziRow[], famiglie: { rc: string }[], repartoToSpazi: Record<string, string[]>): Budget;
export function cell(sel: Selection | undefined, fc: string, sec: SezioneKey): Count;
export function setCount(sel: Selection, fc: string, sec: SezioneKey, kind: "p" | "c", value: number): Selection;
export function rowTotals(sel: Selection, fc: string, sections: { key: SezioneKey }[]): Count & { slots: number };
export function usage(sel: Selection, famiglie: { fc: string; rc: string }[], sections: { key: SezioneKey }[]): Usage;
export function light(used: number, budget: number): "none" | "ok" | "near" | "over";
export function selectionRows(sel: Selection, sections: { key: SezioneKey }[]): { fc: string; sec: SezioneKey; p: number; c: number }[];
