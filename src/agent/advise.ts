// A short comment by the model on facts the app has already read: one turn, no tools, no Mosaic, no skills. The app gives
// the facts, so every figure in the text can be traced to the page's queries (rule 8). The user's token never comes here.
// Kit v0.5: a budget per call (default MIA_MAX_BUDGET_USD) and a callback for the audit, with the cost and time of each
// call, refused or not, so a writer's spend is in the person's trail like MIA Assistant's.
import { query } from "@anthropic-ai/claude-agent-sdk";
import { appConfig } from "../app.config.js";
import type { Config } from "../config.js";
import { AGENT_SETTINGS, inheritedEnv, prepareWorkspace } from "./assistant.js";

export interface Advice {
  text: string;
  costUsd: number;
  durationMs: number;
}

export interface AdviseOptions {
  /** the most this call may cost, in USD; default config.maxBudgetUsd */
  budgetUsd?: number;
  /** called once per call, with its outcome: the caller writes it to the audit (never the facts or the text) */
  audit?: (entry: { ok: boolean; costUsd?: number; durationMs: number; error?: string }) => void;
}

export async function adviseOn(config: Config, system: string, facts: unknown, instruction: string, opts: AdviseOptions = {}): Promise<Advice> {
  const started = Date.now();
  try {
    const advice = await adviseOnce(config, system, facts, instruction, opts.budgetUsd ?? config.maxBudgetUsd);
    opts.audit?.({ ok: true, costUsd: advice.costUsd, durationMs: advice.durationMs });
    return advice;
  } catch (e) {
    opts.audit?.({ ok: false, durationMs: Date.now() - started, error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    throw e;
  }
}

async function adviseOnce(config: Config, system: string, facts: unknown, instruction: string, budgetUsd: number): Promise<Advice> {
  const { cwd, configDir } = prepareWorkspace("advice");
  const run = query({
    prompt: `${instruction}\n\nFacts (JSON):\n${JSON.stringify(facts)}`,
    options: {
      cwd,
      settingSources: [],
      settings: { ...AGENT_SETTINGS },
      tools: [],
      allowedTools: [],
      permissionMode: "dontAsk",
      systemPrompt: system,
      model: config.analystModel,
      maxTurns: 1,
      maxBudgetUsd: budgetUsd,
      env: {
        ...inheritedEnv(),
        ANTHROPIC_API_KEY: config.anthropicApiKey,
        CLAUDE_CONFIG_DIR: configDir,
        CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
        CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: "1",
        CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: "1",
        CLAUDE_AGENT_SDK_CLIENT_APP: `${appConfig.id}/0.1.0`,
      },
    },
  });
  try {
    for await (const msg of run) {
      if (msg.type !== "result") continue;
      if (msg.subtype === "success" && !msg.is_error) return { text: msg.result, costUsd: msg.total_cost_usd, durationMs: msg.duration_ms };
      throw new Error(msg.subtype === "success" ? msg.result : msg.subtype);
    }
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
  throw new Error("no result from the model");
}
