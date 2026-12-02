// MIA Assistant from the terminal, as a test user through that user's stored login (D-002).
//   npm run ask -- --user <id> "<question>"                  a new conversation; the last lines give its session id
//   npm run ask -- --user <id> --session <id> "<question>"   continues that conversation
// Prints the answer, the SQL that ran (the agent's queries and the read-only mia tools'), cost, duration and turns.
// Progress goes to stderr. The agents get the semantics of every model the app reads (F-102). In an app without a Mosaic
// model (F-158) they get no Mosaic tools: the user ID comes from Library and the answer from the app's read-only mia tools.
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runAssistantTurn, type AssistantEvent } from "../src/agent/assistant.js";
import { appModule } from "../src/app/module.js";
import { appConfig } from "../src/app.config.js";
import { DraftStore } from "../src/approvals/drafts.js";
import { sessionTools } from "../src/approvals/email.js";
import { createMiaServer, toolDeps, type ToolDeps } from "../src/approvals/tool.js";
import { AuditLog } from "../src/audit.js";
import { loadConfig } from "../src/config.js";
import { libraryFor, sessionFor } from "../src/dev/stored-login.js";
import { mosaicUser, projectValue } from "../src/evals/identity-check.js";
import { callText, withMosaic } from "../src/mosaic/client.js";
import { appModels, appMosaic, readSemantics, semanticColumns, SourcedQueries } from "../src/mosaic/sourced.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { user: { type: "string", default: Object.keys(appConfig.testUsers)[0] }, session: { type: "string" } },
});
const message = positionals.join(" ").trim();
if (!message) {
  console.error('usage: npm run ask -- --user <id> [--session <id>] "<question>"');
  process.exit(2);
}

const config = loadConfig();
if (!config.anthropicApiKey) {
  console.error("MIA Assistant needs a Claude API key: add ANTHROPIC_API_KEY to .env.local.");
  process.exit(1);
}
const user = values.user!;
const { oauth, session } = await sessionFor(config, user);
const accessToken = session.tokens()?.access_token;
if (!accessToken) throw new Error(`no access token for ${user}`);

const m = appMosaic();
const { mosaic, userId, sessionContext } = m
  ? await withMosaic(config.mosaicMcpUrl, session, async (client) => {
      const projectId = projectValue(await callText(client, "get_projects", {}), m.project);
      const me = await mosaicUser(client, projectId, m.model);
      const { text: semantics, failed } = await readSemantics(client, m.project, appModels(m));
      for (const f of failed) console.error(`semantics of "${f.model}" not loaded: ${f.error}`);
      const sessionContext = (await appModule.sessionContext?.(new SourcedQueries(client, projectId, undefined, semanticColumns(semantics)))) ?? "";
      return { mosaic: { project: m.project, projectId, models: appModels(m), semantics }, userId: me.value, sessionContext };
    })
  : { mosaic: undefined, userId: (await libraryFor(config, oauth, session).userInfo()).id as string | undefined, sessionContext: "" };

// The "mia" tools (the kit's email tool and the app's own): the drafts go to the same store as the web app's, for a
// person to decide there
const audit = new AuditLog(join(config.dataDir, "audit.jsonl"));
const auditUser = { session: "cli", user: userId ?? user };
const drafts = new DraftStore(join(config.dataDir, "approvals.json"), join(config.dataDir, "outbox.jsonl"));
const owner = userId ?? user;
const lang = () => appConfig.defaultLanguage;
const read: ToolDeps["read"] = (fn) => {
  if (!m || !mosaic) throw new Error("this app reads no Mosaic model: a tool reads through Library (F-158)");
  return withMosaic(config.mosaicMcpUrl, session, (client) => fn(new SourcedQueries(client, mosaic.projectId, undefined, semanticColumns(mosaic.semantics))));
};
// One Library client for the turn, on this session's token (F-163): each refresh ends the previous token (F-062)
const library = libraryFor(config, oauth, session);
const deps = toolDeps({ read, drafts: () => drafts.list(owner), lang, message: () => message, library: () => library });
const tools = sessionTools(deps, appModule);
const reads = appModule.readTools?.(deps) ?? [];
const mia =
  tools.length || reads.length
    ? createMiaServer({ drafts, owner, lang, onDraft: (d) => audit.write({ ...auditUser, kind: "draft", action: "created", draft: d.id, author: d.author, proposes: d.action, title: d.title }) }, tools, reads)
    : undefined;

let failed = false;
const emit = (event: AssistantEvent) => {
  if (event.type === "init") {
    console.error(`init: model ${event.model}\n  tools ${event.tools.join(", ")}\n  skills ${event.skills.join(", ")}\n  agents ${event.agents.join(", ")}\n  mcp ${event.mcp.join(", ")}`);
  } else if (event.type === "progress") {
    console.error(`… ${event.text}`);
  } else if (event.type === "done") {
    console.log(`\n${event.answer}\n`);
    const sources = [...event.sources, ...(mia?.sql() ?? [])];
    if (sources.length || m) console.log(`--- SQL (${sources.length})`);
    for (const sql of sources) console.log(`${sql}\n`);
    // the Library reads of the read-only mia tools (F-168)
    const libraryReads = mia?.reads() ?? [];
    if (libraryReads.length) console.log(`--- Strategy REST (${libraryReads.length})\n${libraryReads.join("\n")}\n`);
    console.log(`--- $${event.costUsd.toFixed(4)}, ${(event.durationMs / 1000).toFixed(1)} s, ${event.turns} turns`);
  } else if (event.type === "error") {
    failed = true;
    console.error(`ERROR ${event.message}`);
  }
};

const resumeId = await runAssistantTurn({
  config,
  accessToken,
  // One workspace per test user, so --session finds the conversation again
  workspaceKey: `cli-${user}`,
  resume: values.session,
  mosaic,
  sessionContext,
  ...(mia ? { mia } : {}),
  message,
  lang: appConfig.defaultLanguage,
  audit,
  auditUser,
  emit,
  log: () => {},
  signal: new AbortController().signal,
});
if (resumeId) console.log(`--- session ${resumeId}`);
process.exit(failed ? 1 : 0);
