// Golden questions (evals/golden-questions.yaml): loading and the truth check of one result.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { z } from "zod";
import { numbersIn, parseMosaicTable } from "../mosaic/table.js";

export const GOLDEN_FILE = fileURLToPath(new URL("../../evals/golden-questions.yaml", import.meta.url));

const Expect = z.object({}).passthrough();

const Run = z.object({
  user: z.string(),
  truth: z.array(z.number()).default([]),
  truth_absent: z.array(z.number()).default([]),
  expect: Expect.optional(),
});

const Question = z.object({
  id: z.string(),
  user: z.string().optional(),
  question: z.string(),
  tags: z.array(z.string()).default([]),
  sql: z.string(),
  truth: z.array(z.number()).default([]),
  truth_absent: z.array(z.number()).default([]),
  expect: Expect.optional(),
  runs: z.array(Run).optional(),
});

// An app without a Mosaic model (F-158) has no project or model here, and no questions yet: a golden question's truth is
// a Mosaic query's result
const GoldenFile = z.object({
  reference_date: z.string(),
  project: z.string().optional(),
  model: z.string().optional(),
  questions: z.array(Question),
});

export type GoldenQuestion = z.infer<typeof Question>;
export type GoldenRun = z.infer<typeof Run>;
export type Golden = z.infer<typeof GoldenFile>;

export function loadGolden(file: string = GOLDEN_FILE): Golden {
  return GoldenFile.parse(YAML.parse(readFileSync(file, "utf8")));
}

/** The runs of a question: its own runs, or one run for its single user. */
export function runsOf(q: GoldenQuestion): GoldenRun[] {
  if (q.runs) return q.runs;
  return q.user ? [{ user: q.user, truth: q.truth, truth_absent: q.truth_absent, expect: q.expect }] : [];
}

/** The model a golden query reads, from its FROM "<model>"; undefined when it names none or several (test/app.test.ts
 *  requires exactly one) */
export function modelOf(sql: string): string | undefined {
  const read = [...new Set([...sql.matchAll(/\bFROM\s+"([^"]+)"/gi)].map((m) => m[1]!))];
  return read.length === 1 ? read[0] : undefined;
}

/**
 * The truth check of one run as `npm run eval` makes it (F-148): the numbers of the reference query's answer (Mosaic's
 * markdown table) and, when the app module has `goldenTruth`, the numbers its own code gives for the question, read as
 * the question's user. A figure that only a join in code gives right (MIA Assistant quotes it from a read-only tool) is
 * then guarded as a query's is: drift skips the question instead of failing a right answer.
 */
export async function truthCheckOf(id: string, run: GoldenRun, answer: string, fromCode?: (id: string) => Promise<number[] | undefined>): Promise<ReturnType<typeof checkTruth> & { fromCode: number[] }> {
  const code = (await fromCode?.(id)) ?? [];
  return { ...checkTruth(run, [...numbersIn(parseMosaicTable(answer)), ...code]), fromCode: code };
}

/** Truth check: every truth value is among the numbers, no truth_absent value is. Exact match. */
export function checkTruth(run: GoldenRun, numbers: number[]): { ok: boolean; missing: number[]; forbidden: number[] } {
  const missing = run.truth.filter((t) => !numbers.includes(t));
  const forbidden = run.truth_absent.filter((t) => numbers.includes(t));
  return { ok: missing.length === 0 && forbidden.length === 0, missing, forbidden };
}
