// Evals of MIA Assistant on evals/golden-questions.yaml, as the test users through their stored logins (D-002).
//   npm run eval                         truth check, then the agent on every question, two at a time, each in a fresh session
//   npm run eval -- --truth-only         the truth check alone: no model, no cost
//   npm run eval -- --only G01,X01       a subset
//   npm run eval -- --label <text>       a word for the report's name, such as the remedy under test
//   npm run eval -- --analyst-model <id> --orchestrator-model <id>   other models for this run
// A truth mismatch means the data or the permissions changed: it is reported apart and the question is skipped.
// Writes evals/reports/<time>[-<label>].md and .json. The agents get the semantics of every model the app reads and
// only the app's read-only "mia" tools (F-102), never a tool that proposes a draft, so an eval saves no draft.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runAssistantTurn } from "../src/agent/assistant.js";
import { appModule } from "../src/app/module.js";
import { appConfig } from "../src/app.config.js";
import { createMiaServer, toolDeps } from "../src/approvals/tool.js";
import { DraftStore } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { loadConfig, type Config } from "../src/config.js";
import { libraryFor, sessionFor } from "../src/dev/stored-login.js";
import type { LibraryClient } from "../src/mosaic/library.js";
import { loadGolden, modelOf, runsOf, truthCheckOf, type GoldenQuestion, type GoldenRun } from "../src/evals/golden.js";
import { mosaicUser, projectValue } from "../src/evals/identity-check.js";
import { h2By, h2Lines, median, scoreAnswer, type Expected } from "../src/evals/score.js";
import { callText, withMosaic } from "../src/mosaic/client.js";
import type { SessionAuth } from "../src/mosaic/oauth.js";
import { appModels, appMosaic, readSemantics, semanticColumns, SourcedQueries } from "../src/mosaic/sourced.js";

const REPORTS = new URL("../evals/reports/", import.meta.url);
const AT_A_TIME = 2;

const { values } = parseArgs({
  options: {
    only: { type: "string" },
    "truth-only": { type: "boolean", default: false },
    label: { type: "string" },
    "analyst-model": { type: "string" },
    "orchestrator-model": { type: "string" },
  },
});

const base = loadConfig();
const config: Config = { ...base, analystModel: values["analyst-model"] ?? base.analystModel, orchestratorModel: values["orchestrator-model"] ?? base.orchestratorModel };
// A golden question's truth is a Mosaic query's result: an app without a Mosaic model has none to evaluate yet (F-158)
const appModel = appMosaic();
if (!appModel) {
  console.error("This app reads no Mosaic model (no mosaic in src/app.config.ts): its golden questions need one, so there is nothing to evaluate (F-158).");
  process.exit(2);
}
const mosaicModel = appModel;
const golden = loadGolden();
const only = values.only?.split(",").map((s) => s.trim());
const questions = golden.questions.filter((q) => !only || only.includes(q.id));
const users = [...new Set(questions.flatMap((q) => runsOf(q).map((r) => r.user)))];

interface UserContext {
  session: SessionAuth;
  /** the user's Library client on this session's token, for the read-only tools (F-163) */
  library: LibraryClient;
  accessToken: string;
  projectId: string;
  semantics: string | undefined;
  userId: string;
  sessionContext: string;
}
interface Job {
  q: GoldenQuestion;
  run: GoldenRun;
}
interface Result {
  id: string;
  user: string;
  tags: string[];
  model?: string;
  ok: boolean;
  reasons: string[];
  costUsd: number;
  durationMs: number;
  turns: number;
  queries: number;
  answer: string;
}

async function contextOf(user: string): Promise<UserContext> {
  const { oauth, session } = await sessionFor(config, user);
  const accessToken = session.tokens()?.access_token;
  if (!accessToken) throw new Error(`no access token for ${user}`);
  const library = libraryFor(config, oauth, session);
  return withMosaic(config.mosaicMcpUrl, session, async (client) => {
    const projectId = projectValue(await callText(client, "get_projects", {}), mosaicModel.project);
    const me = await mosaicUser(client, projectId, mosaicModel.model);
    const { text: semantics, failed } = await readSemantics(client, mosaicModel.project, appModels(mosaicModel));
    for (const f of failed) console.log(`semantics of "${f.model}" not loaded for ${user}: ${f.error}`);
    const sessionContext = (await appModule.sessionContext?.(new SourcedQueries(client, projectId, undefined, semanticColumns(semantics)))) ?? "";
    return { session, library, accessToken, projectId, semantics, userId: me.value ?? user, sessionContext };
  });
}

/** The reference SQL as the question's user, and the numbers the app's code gives for it, if any (F-148). */
async function truthCheck(ctx: UserContext, job: Job): Promise<string | undefined> {
  return withMosaic(config.mosaicMcpUrl, ctx.session, async (client) => {
    const text = await callText(client, "query", { project: ctx.projectId, query: job.q.sql });
    const hook = appModule.goldenTruth;
    const r = await truthCheckOf(job.q.id, job.run, text, hook ? (id) => hook(id, new SourcedQueries(client, ctx.projectId, undefined, semanticColumns(ctx.semantics))) : undefined);
    return r.ok ? undefined : `missing ${r.missing.join(", ") || "-"}; forbidden ${r.forbidden.join(", ") || "-"}`;
  });
}

/** The app's read-only mia tools for one question, reading as its user; none of the tools that propose drafts */
function readOnlyMia(ctx: UserContext) {
  const deps = toolDeps({
    read: (fn) => withMosaic(config.mosaicMcpUrl, ctx.session, (client) => fn(new SourcedQueries(client, ctx.projectId, undefined, semanticColumns(ctx.semantics)))),
    drafts: () => [],
    lang: () => appConfig.defaultLanguage,
    library: () => ctx.library,
  });
  const reads = appModule.readTools?.(deps) ?? [];
  // No proposal tool, so the draft store is never written
  const drafts = new DraftStore(join(config.dataDir, "approvals.json"), join(config.dataDir, "outbox.jsonl"));
  return reads.length ? createMiaServer({ drafts, owner: ctx.userId, lang: deps.lang, onDraft: () => {} }, [], reads) : undefined;
}

async function ask(ctx: UserContext, job: Job, audit: AuditLog): Promise<Result> {
  const { q, run } = job;
  const model = modelOf(q.sql);
  const base = { id: q.id, user: run.user, tags: q.tags, ...(model ? { model } : {}) };
  const mia = readOnlyMia(ctx);
  let done: Extract<Parameters<Parameters<typeof runAssistantTurn>[0]["emit"]>[0], { type: "done" }> | undefined;
  let failure = "";
  await runAssistantTurn({
    config,
    accessToken: ctx.accessToken,
    workspaceKey: `eval-${q.id}-${run.user}`,
    resume: undefined,
    mosaic: { project: mosaicModel.project, projectId: ctx.projectId, models: appModels(mosaicModel), semantics: ctx.semantics },
    sessionContext: ctx.sessionContext,
    ...(mia ? { mia } : {}),
    message: q.question,
    lang: appConfig.defaultLanguage,
    audit,
    auditUser: { session: "eval", user: ctx.userId },
    emit: (e) => {
      if (e.type === "done") done = e;
      if (e.type === "error") failure = e.message;
    },
    log: () => {},
    signal: new AbortController().signal,
  }).catch((e: unknown) => {
    failure = e instanceof Error ? e.message : String(e);
  });
  if (!done) return { ...base, ok: false, reasons: [`no answer: ${failure}`], costUsd: 0, durationMs: 0, turns: 0, queries: 0, answer: "" };
  const finished = done as NonNullable<typeof done>;
  const score = scoreAnswer(finished.answer, run.expect as Expected | undefined);
  return { ...base, ...score, costUsd: finished.costUsd, durationMs: finished.durationMs, turns: finished.turns, queries: finished.sources.length + (mia?.sql().length ?? 0) + (mia?.reads().length ?? 0), answer: finished.answer };
}

function report(results: Result[], skipped: { id: string; user: string; why: string }[]) {
  const ran = results.filter((r) => r.durationMs > 0);
  const identity = results.filter((r) => r.tags.includes("identity"));
  const passed = results.filter((r) => r.ok).length;
  const summary = {
    at: new Date().toISOString(),
    label: values.label ?? "",
    models: { orchestrator: config.orchestratorModel, analyst: config.analystModel },
    users,
    runs: results.length,
    passed,
    h1: identity.length ? identity.filter((r) => r.ok).length / identity.length : null,
    h2: results.length ? passed / results.length : null,
    h5: { medianCostUsd: median(ran.map((r) => r.costUsd)), medianSeconds: median(ran.map((r) => r.durationMs / 1000)) },
    totalCostUsd: ran.reduce((n, r) => n + r.costUsd, 0),
    // per model and per tag, for an app with several modules
    h2By: h2By(results),
  };
  const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
  const lines = [
    `# Eval ${summary.at}${summary.label ? ` (${summary.label})` : ""}`,
    "",
    `Models: orchestrator ${config.orchestratorModel}, analyst ${config.analystModel}. Users: ${users.join(", ")}.`,
    `H1 identity: ${pct(summary.h1)} (${identity.length} runs). H2: ${pct(summary.h2)} (${passed} of ${results.length}). H5: median $${summary.h5.medianCostUsd.toFixed(3)}, ${summary.h5.medianSeconds.toFixed(1)} s. Total $${summary.totalCostUsd.toFixed(2)}.`,
    ...h2Lines(summary.h2By),
    "",
    "| Question | User | Result | Cost | Time | Turns | Queries | Why |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.user} | ${r.ok ? "pass" : "FAIL"} | $${r.costUsd.toFixed(3)} | ${(r.durationMs / 1000).toFixed(1)} s | ${r.turns} | ${r.queries} | ${r.reasons.join("; ")} |`),
    ...(skipped.length ? ["", "## Truth check failed: skipped, the data or the permissions changed", "", ...skipped.map((s) => `- ${s.id} as ${s.user}: ${s.why}`)] : []),
    "",
    "## Answers",
    ...results.flatMap((r) => ["", `### ${r.id} as ${r.user}`, "", r.answer]),
  ];
  mkdirSync(REPORTS, { recursive: true });
  const name = `${summary.at.replace(/[:.]/g, "-")}${values.label ? `-${values.label}` : ""}`;
  writeFileSync(new URL(`${name}.md`, REPORTS), lines.join("\n"));
  writeFileSync(new URL(`${name}.json`, REPORTS), JSON.stringify({ summary, results, skipped }, null, 2));
  console.log(`\n${lines[2]}\n${lines[3]}\nReport: evals/reports/${name}.md`);
}

const contexts = new Map<string, UserContext>();
for (const user of users) contexts.set(user, await contextOf(user));
const jobs: Job[] = questions.flatMap((q) => runsOf(q).map((run) => ({ q, run })));

const ready: Job[] = [];
const skipped: { id: string; user: string; why: string }[] = [];
for (const job of jobs) {
  const why = await truthCheck(contexts.get(job.run.user)!, job).catch((e: unknown) => (e instanceof Error ? e.message : String(e)));
  console.log(`truth ${job.q.id} ${job.run.user}: ${why ?? "ok"}`);
  if (why) skipped.push({ id: job.q.id, user: job.run.user, why });
  else ready.push(job);
}
if (values["truth-only"]) {
  console.log(`\n${ready.length} of ${jobs.length} ok`);
  process.exit(skipped.length ? 1 : 0);
}

const audit = new AuditLog(join(config.dataDir, "audit.jsonl"));
const results: Result[] = [];
const queue = [...ready];
await Promise.all(
  Array.from({ length: AT_A_TIME }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const r = await ask(contexts.get(job.run.user)!, job, audit);
      results.push(r);
      console.log(`${r.ok ? "pass" : "FAIL"} ${r.id} ${r.user}: $${r.costUsd.toFixed(3)}, ${(r.durationMs / 1000).toFixed(1)} s, ${r.queries} queries${r.ok ? "" : ` — ${r.reasons.join("; ")}`}`);
    }
  }),
);
results.sort((a, b) => a.id.localeCompare(b.id) || a.user.localeCompare(b.user));
report(results, skipped);
process.exit(0);
