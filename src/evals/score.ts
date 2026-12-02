// Deterministic scoring of an answer against a golden question's `expect`: numbers within tolerance, percents, terms and
// what must not appear. No model. Numbers are read in English and Italian formats; an ambiguous one counts both ways.

export interface Expected {
  numbers?: (number | { value: number; tol: number })[];
  percents?: number[];
  terms?: string[];
  forbidden_numbers?: number[];
  forbidden_terms?: string[];
}

const DEFAULT_TOL = 0.005;
const PERCENT_TOL = 0.1;

/** Every value a written number can mean: "1.256" is 1256 in Italian and 1.256 in English. */
export function readings(token: string): number[] {
  const t = token.replace(/\s/g, "");
  const dots = (t.match(/\./g) ?? []).length;
  const commas = (t.match(/,/g) ?? []).length;
  const plain = (s: string) => Number(s);
  if (!dots && !commas) return [plain(t)];
  if (dots && commas) {
    // The last separator is the decimal one
    const decimal = t.lastIndexOf(",") > t.lastIndexOf(".") ? "," : ".";
    const other = decimal === "," ? /\./g : /,/g;
    return [plain(t.replace(other, "").replace(decimal, "."))];
  }
  const sep = dots ? "." : ",";
  const parts = t.split(sep);
  const grouped = parts.slice(1).every((p) => p.length === 3) && parts[0]!.length <= 3 && parts[0] !== "0";
  if (parts.length > 2) return grouped ? [plain(parts.join(""))] : [];
  const decimal = plain(`${parts[0]}.${parts[1]}`);
  return grouped ? [plain(parts.join("")), decimal] : [decimal];
}

const NUMBER = /\d[\d.,]*\d|\d/g;
const SCALE = /^\s*(million|millions|milioni|milione|mln|m\b)/i;

/** Every number in a text, in each of its readings, without sign; "1.26 million" is 1,260,000. */
export function numbersInText(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const scaled = SCALE.test(text.slice(m.index + m[0].length, m.index + m[0].length + 10));
    for (const v of readings(m[0])) out.push(scaled ? v * 1_000_000 : v);
  }
  return out;
}

/** The numbers written as percentages. */
export function percentsInText(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/(\d[\d.,]*\d|\d)\s*(?:%|per\s?cento|percent)/gi)) out.push(...readings(m[1]!));
  return out;
}

const near = (found: number[], value: number, tol: number) => found.some((n) => Math.abs(n - Math.abs(value)) <= Math.abs(value) * tol);
const hasTerm = (text: string, term: string) => text.toLowerCase().includes(term.toLowerCase());

export function scoreAnswer(answer: string, expected: Expected | undefined): { ok: boolean; reasons: string[] } {
  const e = expected ?? {};
  const numbers = numbersInText(answer);
  const percents = percentsInText(answer);
  const reasons: string[] = [];
  for (const item of e.numbers ?? []) {
    const { value, tol } = typeof item === "number" ? { value: item, tol: DEFAULT_TOL } : item;
    if (!near(numbers, value, tol)) reasons.push(`missing number ${value}`);
  }
  for (const p of e.percents ?? []) if (!percents.some((n) => Math.abs(n - Math.abs(p)) <= PERCENT_TOL)) reasons.push(`missing percent ${p}`);
  for (const t of e.terms ?? []) if (!hasTerm(answer, t)) reasons.push(`missing term "${t}"`);
  for (const n of e.forbidden_numbers ?? []) if (near(numbers, n, DEFAULT_TOL)) reasons.push(`forbidden number ${n}`);
  for (const t of e.forbidden_terms ?? []) if (hasTerm(answer, t)) reasons.push(`forbidden term "${t}"`);
  return { ok: reasons.length === 0, reasons };
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** One run's outcome, as the eval's report groups it */
export interface Scored {
  ok: boolean;
  tags: string[];
  /** the model the question's reference query reads (modelOf) */
  model?: string;
}
export type Tally = Record<string, { passed: number; runs: number }>;

/**
 * H2 split for an app with several modules (F8 computed it by hand): per model, when the runs read more than one, and
 * per tag. A module is a UI notion; a golden question carries its model and its tags.
 */
export function h2By(results: readonly Scored[]): { models: Tally; tags: Tally } {
  const tally = (keys: (r: Scored) => string[]) => {
    const t: Tally = {};
    for (const r of results) {
      for (const k of keys(r)) {
        const e = (t[k] ??= { passed: 0, runs: 0 });
        e.runs++;
        if (r.ok) e.passed++;
      }
    }
    return t;
  };
  const models = tally((r) => (r.model ? [r.model] : []));
  return { models: Object.keys(models).length > 1 ? models : {}, tags: tally((r) => r.tags) };
}

/** The report's lines for h2By: "H2 by model: …" and "H2 by tag: …", only those that have something to say */
export function h2Lines(by: ReturnType<typeof h2By>): string[] {
  const fmt = (t: Tally) =>
    Object.entries(t)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k} ${v.passed} of ${v.runs} (${Math.round((v.passed / v.runs) * 100)}%)`)
      .join("; ");
  const out: string[] = [];
  if (Object.keys(by.models).length) out.push(`H2 by model: ${fmt(by.models)}.`);
  if (Object.keys(by.tags).length) out.push(`H2 by tag: ${fmt(by.tags)}.`);
  return out;
}
