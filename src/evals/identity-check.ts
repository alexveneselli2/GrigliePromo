// Identity check (H1): run a golden question's SQL with the signed-in user's token and see which
// of its runs the result matches. The SQL is the same for every user: only Strategy security
// filters can make the results differ. Nothing here filters by user.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { appConfig } from "../app.config.js";
import { callText } from "../mosaic/client.js";
import { numbersIn, parseMosaicTable, type MosaicTable } from "../mosaic/table.js";
import { checkTruth, runsOf, type Golden } from "./golden.js";

export interface RunMatch {
  user: string;
  strategyUser: string | undefined;
  truth: number[];
  truthAbsent: number[];
  ok: boolean;
  missing: number[];
  forbidden: number[];
}

export interface IdentityCheckResult {
  questionId: string;
  question: string;
  project: { name: string; value: string };
  model: string;
  sql: string;
  table: MosaicTable;
  numbers: number[];
  runs: RunMatch[];
  matchedUsers: string[];
  /** Who Mosaic runs the query as (SQL current_user), or why that could not be read. */
  mosaicUser: { value: string | undefined; sql: string | undefined; error: string | undefined };
  durationMs: number;
}

const WHO_AM_I = (model: string) => ["SELECT current_user AS user_name", `SELECT current_user AS user_name FROM "${model}" LIMIT 1`];

/** The signed-in user as Mosaic sees it. The tokens are opaque and carry no id_token (findings F-018). */
export async function mosaicUser(client: Client, project: string, model: string): Promise<IdentityCheckResult["mosaicUser"]> {
  let error: string | undefined;
  for (const sql of WHO_AM_I(model)) {
    try {
      const value = parseMosaicTable(await callText(client, "query", { project, query: sql })).rows[0]?.[0];
      if (value) return { value, sql, error: undefined };
      error = "empty result";
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 200) : String(e);
    }
  }
  return { value: undefined, sql: undefined, error };
}

/** The value to pass as `project` to the query tool, from the get_projects output (JSON or a markdown table). */
export function projectValue(getProjectsText: string, name: string): string {
  try {
    const parsed: unknown = JSON.parse(getProjectsText);
    const list = Array.isArray(parsed) ? parsed : (parsed as { projects?: unknown })?.projects;
    if (Array.isArray(list)) {
      const hit = list.find((p) => p && typeof p === "object" && Object.values(p).includes(name)) as Record<string, unknown> | undefined;
      const id = hit?.id ?? hit?.projectId ?? hit?.project_id;
      if (typeof id === "string" && id) return id;
    }
  } catch {
    // not JSON: try a markdown table
  }
  const table = parseMosaicTable(getProjectsText);
  const row = table.rows.find((r) => r.includes(name));
  const idCol = table.columns.findIndex((c) => /^(project[ _]?)?id$/i.test(c));
  if (row && idCol >= 0 && row[idCol]) return row[idCol];
  return name;
}

export async function runIdentityCheck(
  client: Client,
  opts: { golden: Golden; questionId: string; project: string; testUsers: Record<string, { strategyUser: string }> },
): Promise<IdentityCheckResult> {
  const started = Date.now();
  const q = opts.golden.questions.find((x) => x.id === opts.questionId);
  if (!q) throw new Error(`golden question ${opts.questionId} not found`);
  const project = projectValue(await callText(client, "get_projects", {}), opts.project);
  const table = parseMosaicTable(await callText(client, "query", { project, query: q.sql }));
  const numbers = numbersIn(table);
  const runs = runsOf(q).map((run) => ({
    user: run.user,
    strategyUser: opts.testUsers[run.user]?.strategyUser,
    truth: run.truth,
    truthAbsent: run.truth_absent,
    ...checkTruth(run, numbers),
  }));
  const model = opts.golden.model ?? "";
  return {
    questionId: q.id,
    question: q.question,
    project: { name: opts.project, value: project },
    model,
    sql: q.sql.trim(),
    table,
    numbers,
    runs,
    matchedUsers: runs.filter((r) => r.ok).map((r) => r.user),
    mosaicUser: await mosaicUser(client, project, model),
    durationMs: Date.now() - started,
  };
}

/** The golden question the identity check runs (H1): `identityCheckQuestion` in src/app.config.ts, which an app without
 *  a Mosaic model leaves out (F-158) */
export function identityCheckQuestion(): string | undefined {
  return (appConfig as { identityCheckQuestion?: string }).identityCheckQuestion;
}
