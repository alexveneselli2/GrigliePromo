// One turn of MIA Assistant with the Claude Agent SDK: the orchestrator and its subagents, the Mosaic MCP server with the
// signed-in user's access token. No built-in tools except Agent and Skill (rule 5). Sprint 0's assistant, made generic.
import { cpSync, lstatSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { query, type HookCallback, type Options } from "@anthropic-ai/claude-agent-sdk";
import { appConfig, type Lang } from "../app.config.js";
import type { createMiaServer } from "../approvals/tool.js";
import type { AuditLog } from "../audit.js";
import { ENV_KEYS, type Config } from "../config.js";
import { orchestratorPrompt, subagentPrompt, subagentsOf, withAppContext, type MosaicPrompt } from "./prompts.js";

const RUNTIME_SKILLS_DIR = fileURLToPath(new URL("../../runtime-skills/", import.meta.url));
const MOSAIC_TOOLS = ["mcp__mosaic__get_semantics", "mcp__mosaic__query"];

/** Flag settings that switch off what the bundled Claude Code CLI (2.1.310) brings along (F-077): its built-in plugins,
 *  and the bundled skills that CLAUDE_CODE_DISABLE_BUNDLED_SKILLS does not remove. The `skills` option already keeps them
 *  out of the model's context; this keeps them out of the session. A newer CLI may bring others: the init log names them. */
export const AGENT_SETTINGS = {
  enabledPlugins: { "agents-md@builtin": false, "telemetry@builtin": false, "plugin-authoring@builtin": false },
  skillOverrides: { design: "off", doctor: "off" },
} as const;

export type AssistantEvent =
  | { type: "init"; model: string; tools: string[]; skills: string[]; agents: string[]; mcp: string[] }
  | { type: "progress"; text: string }
  | { type: "delta"; text: string }
  | { type: "draft"; id: string }
  | { type: "done"; answer: string; sources: string[]; reads?: string[]; costUsd: number; durationMs: number; turns: number }
  | { type: "error"; message: string };

export interface AssistantTurn {
  config: Config;
  /** the signed-in user's OAuth access token: it goes only into the Mosaic MCP server headers (unused with no Mosaic model) */
  accessToken: string;
  /** random key of this conversation's workspace; never the session cookie */
  workspaceKey: string;
  /** Agent SDK session to resume, for the same conversation */
  resume: string | undefined;
  /** the Mosaic project and models with their semantics; undefined in an app without a Mosaic model (F-158), whose
   *  agent gets no Mosaic server, no subagents and only the app's mia tools */
  mosaic: MosaicPrompt | undefined;
  /** what the app tells the agents about this session: dates and the like, never permissions */
  sessionContext: string;
  /** what the person has on screen, as the page describes it: context, never a permission (D-005) */
  pageContext?: string;
  /** the app's "mia" tools for this session, when it has actions (P6) */
  mia?: ReturnType<typeof createMiaServer>;
  /** what the conversation had cost before this turn, in USD: the SDK's cost adds up over a resumed conversation (F-058, F-114) */
  spentBefore?: number;
  message: string;
  lang: Lang;
  audit: AuditLog;
  auditUser: { session: string; user: string };
  emit: (event: AssistantEvent) => void;
  log: (line: string) => void;
  signal: AbortSignal;
}

/** The folder that holds the app's agent workspaces, one per key: os.tmpdir()/<app id> (rule 6). */
export function workspaceRoot(): string {
  return join(tmpdir(), appConfig.id);
}

/** The per-conversation workspace outside the repository, with the runtime skills (rule 6). */
export function prepareWorkspace(key: string, root: string = workspaceRoot()): { cwd: string; configDir: string } {
  const dir = join(root, key);
  const cwd = join(dir, "work");
  const configDir = join(dir, "config");
  const skills = join(cwd, ".claude", "skills");
  // Copied on every turn: a workspace can outlive a change to the skills
  for (const skill of appConfig.runtimeSkills) cpSync(join(RUNTIME_SKILLS_DIR, skill), join(skills, skill), { recursive: true, filter: (src) => !src.endsWith(".DS_Store") });
  mkdirSync(configDir, { recursive: true });
  // Touched on every turn: the folder's own time says when it was last used, which the sweeps read (F-188)
  const t = new Date();
  utimesSync(dir, t, t);
  return { cwd, configDir };
}

/**
 * Removes one workspace folder with everything in it: the Agent SDK's transcripts under its CLAUDE_CONFIG_DIR among
 * them (F-187, F-188). Only a real folder directly under root, named by a key of letters, digits, "-" and "_": a key
 * that could leave root, and a link, are refused. True when the folder is gone or was never there.
 */
export function removeWorkspace(key: string, root: string = workspaceRoot()): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return false;
  const base = resolve(root);
  const dir = resolve(base, key);
  if (dirname(dir) !== base) return false;
  try {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return true;
    if (!stat.isDirectory()) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

/** The server's environment without what a parent Claude process left in it (F-078): a script or server started from
 *  inside Claude Code carries its base URL, tokens and session flags, and the agents would inherit them. Kit v0.5.1
 *  (CS-D-050, rule 7): nor any of the app's own settings (ENV_KEYS). Hosted, they come from the platform's environment
 *  (Render's dashboard, Docker's env file), so DATABASE_URL and the others would reach the agents' child process; the
 *  agents need none of them (their Mosaic URL and token come in the options, ANTHROPIC_API_KEY is passed on purpose). */
const APP_SETTINGS: ReadonlySet<string> = new Set(ENV_KEYS);
export function inheritedEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && !/^(ANTHROPIC_|CLAUDE)/.test(e[0]) && !APP_SETTINGS.has(e[0])));
}

/** What the audit keeps of a tool input: the SQL, never a credential. */
function auditInput(tool: string, input: unknown): unknown {
  const i = (input ?? {}) as Record<string, unknown>;
  if (tool === "mcp__mosaic__query") return { query: i.query };
  if (tool === "Agent") return { subagent_type: i.subagent_type, description: i.description };
  if (tool === "Skill") return { skill: i.skill ?? i.command };
  return i;
}

function rowsIn(response: unknown): number | undefined {
  const m = /Query returned (\d+) rows?/i.exec(JSON.stringify(response ?? ""));
  return m ? Number(m[1]) : undefined;
}

export function progressLine(lang: Lang, tool: string, input: Record<string, unknown>, readNames: ReadonlySet<string> = new Set()): string | undefined {
  const p = appConfig.ui[lang].progress;
  if (tool === "Agent") return p.agent.replace("{agent}", String(input.subagent_type ?? ""));
  if (tool === "Skill") return p.skill.replace("{skill}", String(input.skill ?? input.command ?? ""));
  if (tool === "mcp__mosaic__query") return p.query;
  if (tool === "mcp__mosaic__get_semantics") return p.semantics;
  // A read-only "mia" tool reads; the others save a draft (F-112)
  if (readNames.has(tool)) return p.read;
  if (tool.startsWith("mcp__mia__")) return p.draft;
  return undefined;
}

export function assistantOptions(turn: AssistantTurn, hooks: Options["hooks"]): Options {
  const { config, mosaic } = turn;
  const { cwd, configDir } = prepareWorkspace(turn.workspaceKey);
  // A subagent's tools are Mosaic's: an app without a Mosaic model has none, and its orchestrator works alone (F-158)
  const subagents = mosaic
    ? Object.entries(subagentsOf()).map(([name, a]) => [
        name,
        {
          description: a.description,
          prompt: subagentPrompt(a.focus, mosaic, turn.sessionContext),
          tools: MOSAIC_TOOLS,
          skills: [...appConfig.runtimeSkills],
          model: config.analystModel,
          maxTurns: 15,
          background: false,
        },
      ])
    : [];
  return {
    cwd,
    settingSources: ["project"],
    settings: { ...AGENT_SETTINGS },
    skills: [...appConfig.runtimeSkills],
    tools: mosaic ? ["Agent", "Skill"] : ["Skill"],
    allowedTools: mosaic ? ["Agent", "Skill", "mcp__mosaic__*", "mcp__mia__*"] : ["Skill", "mcp__mia__*"],
    disallowedTools: ["Agent(fork)"],
    permissionMode: "dontAsk",
    mcpServers: {
      ...(mosaic
        ? {
            mosaic: {
              type: "http" as const,
              url: config.mosaicMcpUrl,
              headers: { Authorization: `Bearer ${turn.accessToken}` },
              alwaysLoad: true,
            },
          }
        : {}),
      ...(turn.mia ? { mia: turn.mia.server } : {}),
    },
    agents: Object.fromEntries(subagents),
    systemPrompt: orchestratorPrompt(turn.sessionContext, mosaic),
    model: config.orchestratorModel,
    maxTurns: 20,
    maxBudgetUsd: config.maxBudgetUsd,
    ...(turn.resume ? { resume: turn.resume } : {}),
    includePartialMessages: true,
    hooks,
    abortController: abortControllerFor(turn.signal),
    env: {
      ...inheritedEnv(),
      ANTHROPIC_API_KEY: config.anthropicApiKey,
      CLAUDE_CONFIG_DIR: configDir,
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "1",
      // A subagent in the background ends the turn early, with no figures, and the answer comes in a second result
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
      CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1",
      // Only our runtime skills: without this, the skills that ship with Claude Code are listed too (F-025)
      CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: "1",
      CLAUDE_AGENT_SDK_CLIENT_APP: `${appConfig.id}/0.1.0`,
    },
  };
}

function abortControllerFor(signal: AbortSignal): AbortController {
  const controller = new AbortController();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", () => controller.abort(), { once: true });
  return controller;
}

/** Runs one turn and returns the Agent SDK session id, to resume the same conversation next time. */
export async function runAssistantTurn(turn: AssistantTurn): Promise<string | undefined> {
  const { emit, audit, auditUser, log, lang } = turn;
  const started = new Map<string, number>();
  const sources: string[] = [];

  const pre: HookCallback = async (input, toolUseId) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    started.set(toolUseId ?? input.tool_use_id, Date.now());
    const i = (input.tool_input ?? {}) as Record<string, unknown>;
    if (input.tool_name === "mcp__mosaic__query" && typeof i.query === "string") sources.push(i.query);
    const text = progressLine(lang, input.tool_name, i, turn.mia?.readNames);
    if (text) emit({ type: "progress", text });
    return {};
  };
  const post: HookCallback = async (input, toolUseId) => {
    if (input.hook_event_name !== "PostToolUse" && input.hook_event_name !== "PostToolUseFailure") return {};
    const id = toolUseId ?? input.tool_use_id;
    const response = input.hook_event_name === "PostToolUse" ? input.tool_response : undefined;
    audit.write({
      ...auditUser,
      kind: "agent-tool",
      agent: input.agent_type ?? "orchestrator",
      tool: input.tool_name,
      input: auditInput(input.tool_name, input.tool_input),
      rows: rowsIn(response),
      failed: input.hook_event_name === "PostToolUseFailure" || undefined,
      ms: started.has(id) ? Date.now() - started.get(id)! : undefined,
    });
    return {};
  };

  turn.mia?.newTurn();
  const run = query({
    prompt: withAppContext(turn.message, lang, turn.pageContext),
    options: assistantOptions(turn, {
      PreToolUse: [{ hooks: [pre] }],
      PostToolUse: [{ hooks: [post] }],
      PostToolUseFailure: [{ hooks: [post] }],
    }),
  });

  let sessionId: string | undefined;
  let ended = false;
  try {
    for await (const msg of run) {
      if (msg.type === "system" && msg.subtype === "init") {
        sessionId = msg.session_id;
        const mcp = msg.mcp_servers.map((s) => `${s.name}=${s.status}`);
        emit({ type: "init", model: msg.model, tools: msg.tools, skills: msg.skills, agents: msg.agents ?? [], mcp });
        log(`[agent] init: model ${msg.model}; tools ${msg.tools.join(", ")}; mcp ${mcp.join(", ")}; skills ${msg.skills.join(", ")}; agents ${(msg.agents ?? []).join(", ")}`);
        const foreign = [...msg.skills.filter((s) => !(appConfig.runtimeSkills as readonly string[]).includes(s)), ...msg.plugins.map((p) => `plugin ${p.name}`)];
        if (foreign.length) log(`[agent] init lists what is not the app's (hidden from the model by the skills option; add it to AGENT_SETTINGS): ${foreign.join(", ")}`);
      } else if (msg.type === "stream_event" && msg.parent_tool_use_id === null) {
        const e = msg.event;
        if (e.type === "content_block_delta" && e.delta.type === "text_delta") emit({ type: "delta", text: e.delta.text });
      } else if (msg.type === "result") {
        sessionId = msg.session_id;
        if (msg.subtype === "success" && msg.is_error) {
          // The turn ended on an API error (such as an invalid key): result holds the error text
          emit({ type: "error", message: msg.result });
        } else if (msg.subtype === "success") {
          emit({ type: "done", answer: msg.result, sources, costUsd: msg.total_cost_usd, durationMs: msg.duration_ms, turns: msg.num_turns });
        } else {
          emit({ type: "error", message: `${msg.subtype} after ${msg.num_turns} turns` });
        }
        // The answer's cost and the conversation's: the SDK gives the conversation's (F-114)
        const answerCost = msg.total_cost_usd - (turn.spentBefore ?? 0);
        log(`[agent] result ${msg.subtype}: $${answerCost.toFixed(4)} this answer, $${msg.total_cost_usd.toFixed(4)} the conversation, ${msg.duration_ms} ms, ${msg.num_turns} turns, ${sources.length} queries`);
        ended = true;
      }
    }
  } catch (e) {
    // After an error result the SDK also throws: the person already has the error, once is enough
    if (!ended) throw e;
  }
  return sessionId;
}
