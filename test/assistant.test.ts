// MIA Assistant's Agent SDK options, with no network and no model: rules 3, 5 and 6.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { AGENT_SETTINGS, assistantOptions, inheritedEnv, prepareWorkspace, progressLine, type AssistantTurn } from "../src/agent/assistant.js";
import { orchestratorPrompt, subagentPrompt, withAppContext, type MosaicPrompt } from "../src/agent/prompts.js";
import { appConfig } from "../src/app.config.js";
import { AuditLog } from "../src/audit.js";
import { ENV_KEYS, parseConfig } from "../src/config.js";
import { OTHER_LANG } from "./langs.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TOKEN = "AT-must-not-leak";
const KEY = `test-${process.pid}`;
const config = parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nANTHROPIC_API_KEY=key-for-the-agent\nMIA_MAX_BUDGET_USD=0.25\n");

// The Mosaic side of a turn, the same whatever the app's own config says, so these tests run in every app (F-158)
const ONE_MODEL: MosaicPrompt = { project: "Test Project", projectId: "P1", models: ["Orders"], semantics: undefined };
const TWO_MODELS: MosaicPrompt = { ...ONE_MODEL, models: ["Orders", "Stock"] };

const turn: AssistantTurn = {
  config,
  accessToken: TOKEN,
  workspaceKey: KEY,
  resume: undefined,
  mosaic: { ...ONE_MODEL, semantics: "## Schema\n- **metric one** (double): a metric." },
  sessionContext: "Today is the morning of the demo.",
  message: "A question",
  lang: "en",
  audit: new AuditLog(join(mkdtempSync(join(tmpdir(), "mia-assistant-test-")), "audit.jsonl")),
  auditUser: { session: "s", user: "u" },
  emit: () => {},
  log: () => {},
  signal: new AbortController().signal,
};
const options = assistantOptions(turn, {});
// The same turn in an app without a Mosaic model (F-158)
const libraryOnly = assistantOptions({ ...turn, mosaic: undefined }, {});

afterAll(() => rmSync(join(tmpdir(), appConfig.id, KEY), { recursive: true, force: true }));

describe("the agent's tools (rule 5)", () => {
  it("are Agent and Skill among the built-in tools, and no others", () => {
    expect(options.tools).toEqual(["Agent", "Skill"]);
    expect(options.allowedTools).toEqual(["Agent", "Skill", "mcp__mosaic__*", "mcp__mia__*"]);
    expect(options.disallowedTools).toContain("Agent(fork)");
  });

  it("give every subagent the Mosaic tools and the runtime skills only", () => {
    const agents = Object.entries(options.agents ?? {});
    expect(agents.map(([name]) => name).sort()).toEqual(Object.keys(appConfig.assistant.subagents).sort());
    for (const [, agent] of agents) {
      expect(agent.tools!.every((t) => t.startsWith("mcp__mosaic__"))).toBe(true);
      expect(agent.skills).toEqual([...appConfig.runtimeSkills]);
      expect(agent.prompt).toContain("metric one");
      expect(agent.prompt).toContain("P1");
      expect(agent.background).toBe(false);
    }
  });

  it("allow one level of delegation and no skill of Claude Code, under the spend cap", () => {
    expect(options.env?.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH).toBe("1");
    expect(options.env?.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBe("1");
    expect(options.env?.CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS).toBe("1");
    expect(options.env?.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS).toBe("1");
    expect(options.settingSources).toEqual(["project"]);
    // The CLI's built-in plugins and the bundled skills that survive the switch above stay off (F-077)
    expect(options.settings).toEqual(AGENT_SETTINGS);
    expect(Object.values(AGENT_SETTINGS.enabledPlugins).every((on) => on === false)).toBe(true);
    expect(Object.values(AGENT_SETTINGS.skillOverrides).every((v) => v === "off")).toBe(true);
    expect(options.maxBudgetUsd).toBe(0.25);
  });

  it("inherit nothing of a parent Claude process: no base URL, token or session flag (F-078)", () => {
    const env = inheritedEnv({ PATH: "/usr/bin", ANTHROPIC_BASE_URL: "http://proxy", ANTHROPIC_API_KEY: "parent-key", CLAUDECODE: "1", CLAUDE_CODE_OAUTH_TOKEN: "t", CLAUDE_CODE_SIMPLE: "1" });
    expect(env).toEqual({ PATH: "/usr/bin" });
    expect(options.env?.ANTHROPIC_API_KEY).toBe("key-for-the-agent");
  });

  it("inherit none of the app's own settings, which a hosted app takes from the platform's environment (CS-D-050)", () => {
    const hosted = Object.fromEntries(ENV_KEYS.map((k) => [k, `value-of-${k}`]));
    const env = inheritedEnv({ ...hosted, PATH: "/usr/bin", HOME: "/home/node", NODE_ENV: "production" });
    expect(Object.keys(env).sort()).toEqual(["HOME", "NODE_ENV", "PATH"]);
    expect(JSON.stringify(env)).not.toContain("value-of-");
  });

  it("pass the agents only the settings the kit gives them on purpose", () => {
    for (const name of Object.keys(options.env ?? {})) {
      if (/^(ANTHROPIC_|CLAUDE)/.test(name)) expect(["ANTHROPIC_API_KEY", "CLAUDE_CONFIG_DIR", "CLAUDE_AGENT_SDK_CLIENT_APP"].includes(name) || /^CLAUDE_(CODE|AGENT_SDK)_DISABLE_|^CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH$/.test(name), name).toBe(true);
    }
  });
});

describe("the progress lines", () => {
  it("say a read-only mia tool reads, and the others save a draft (F-112)", () => {
    const p = appConfig.ui[OTHER_LANG].progress;
    expect(progressLine(OTHER_LANG, "mcp__mia__list_things", {}, new Set(["mcp__mia__list_things"]))).toBe(p.read);
    expect(progressLine(OTHER_LANG, "mcp__mia__propose_email", {}, new Set(["mcp__mia__list_things"]))).toBe(p.draft);
    expect(progressLine(OTHER_LANG, "mcp__mosaic__query", {})).toBe(p.query);
  });
});

describe("the user's token (rule 3)", () => {
  it("goes only into the Mosaic MCP server headers", () => {
    const mosaic = options.mcpServers?.mosaic as { headers: Record<string, string> };
    expect(mosaic.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    const { mcpServers: _mcp, env: _env, ...rest } = options;
    expect(JSON.stringify(rest)).not.toContain(TOKEN);
    expect(JSON.stringify(options.env)).not.toContain(TOKEN);
  });
});

describe("the workspace (rule 6)", () => {
  it("lives outside the repository, in the app's own folder, with the runtime skills only", () => {
    const { cwd, configDir } = prepareWorkspace(KEY);
    expect(options.cwd).toBe(cwd);
    expect(cwd.startsWith(join(tmpdir(), appConfig.id))).toBe(true);
    expect(relative(ROOT, cwd).startsWith("..")).toBe(true);
    expect(options.env?.CLAUDE_CONFIG_DIR).toBe(configDir);
    expect(readdirSync(join(cwd, ".claude", "skills")).sort()).toEqual([...appConfig.runtimeSkills].sort());
  });
});

describe("the orchestrator's prompt", () => {
  it("holds the semantics and the runtime skills, so a simple question costs no extra turn", () => {
    const prompt = options.systemPrompt as string;
    expect(prompt).toContain("metric one");
    expect(prompt).toContain("P1");
    // every runtime skill's title, whichever skills the app lists
    for (const skill of appConfig.runtimeSkills) {
      const title = /^# .+$/m.exec(readFileSync(join(ROOT, "runtime-skills", skill, "SKILL.md"), "utf8").replace(/^---[\s\S]*?---\s*/, ""))?.[0];
      expect(title, `runtime-skills/${skill} has a "# " title`).toBeDefined();
      expect(prompt).toContain(title);
    }
    expect(prompt).not.toMatch(/^---$/m);
  });
});

describe("the prompts", () => {
  it("name every model the app reads; with several, a query reads one and the app's read-only tools join them (F-102)", () => {
    for (const m of [ONE_MODEL, TWO_MODELS]) {
      const prompts = [orchestratorPrompt("", m), subagentPrompt("Your focus.", m, "")];
      for (const p of prompts) for (const model of m.models) expect(p).toContain(`"${model}"`);
      expect(prompts[0]).toContain(`"${m.project}"`);
      for (const p of prompts) expect(p).toContain(`"${m.projectId}"`);
    }
    const two = [orchestratorPrompt("", TWO_MODELS), subagentPrompt("Your focus.", TWO_MODELS, "")];
    for (const p of two) expect(p).toContain("A query reads one model: never name columns of two models in one query, and never join two models.");
    expect(two[0]).toContain("takes the app's read-only mia tools");
    expect(two[1]).toContain("Call get_semantics once per model");
    expect(subagentPrompt("Your focus.", { ...TWO_MODELS, semantics: "## Model ..." }, "")).toContain("call get_semantics only for a model they say was not loaded");
    const one = [orchestratorPrompt("", ONE_MODEL), subagentPrompt("Your focus.", ONE_MODEL, "")];
    expect(one[0]).toContain('FROM "Orders"');
    expect(one[1]).toContain('FROM is "Orders"');
    expect(one[0]).not.toContain("read-only mia tools");
  });

  it("carry the session context and the app's language, and say nothing of what the person may see", () => {
    const prompts = [orchestratorPrompt("Today is a date.", ONE_MODEL), subagentPrompt("Your focus.", ONE_MODEL, "Today is a date."), orchestratorPrompt("Today is a date.")];
    for (const p of prompts) expect(p).toContain("Today is a date.");
    expect(prompts[1]).toContain("get_semantics");
    expect(withAppContext("Hello", OTHER_LANG)).toContain("Hello");
    for (const user of Object.values(appConfig.testUsers)) for (const p of prompts) expect(p).not.toContain(user.strategyUser);
  });

  it("ask for counts and amounts in digits, so the eval and the figure checks can read them (F-149)", () => {
    expect(orchestratorPrompt("", ONE_MODEL)).toMatch(/Write every count and amount in digits/);
    expect(orchestratorPrompt("")).toMatch(/Write every count and amount in digits/);
  });
});

describe("an app without a Mosaic model (F-158)", () => {
  it("gives the agent Skill and the app's mia tools only: no Mosaic server, no Agent, no subagent", () => {
    expect(libraryOnly.tools).toEqual(["Skill"]);
    expect(libraryOnly.allowedTools).toEqual(["Skill", "mcp__mia__*"]);
    expect(libraryOnly.disallowedTools).toContain("Agent(fork)");
    expect(Object.keys(libraryOnly.mcpServers ?? {})).not.toContain("mosaic");
    expect(libraryOnly.agents).toEqual({});
  });

  it("serves the app's mia tools when it has them", () => {
    const mia = { server: { type: "sdk", name: "mia", instance: {} }, readNames: new Set<string>(), sql: () => [] } as unknown as NonNullable<AssistantTurn["mia"]>;
    expect(Object.keys(assistantOptions({ ...turn, mosaic: undefined, mia }, {}).mcpServers ?? {})).toEqual(["mia"]);
  });

  it("tells the orchestrator to answer from the tools' results, with no SQL, no model and no delegation", () => {
    const prompt = libraryOnly.systemPrompt as string;
    expect(prompt).toContain(appConfig.assistant.persona);
    expect(prompt).toContain("Every fact about the person's Strategy content (an object, a name, an ID, a figure) comes from a mia tool's result");
    expect(prompt).toContain("Today is the morning of the demo.");
    // the kit's own words, before the app's runtime skills
    const own = prompt.split("# Rules, domain notes and answer style")[0]!;
    expect(own.length).toBeLessThan(prompt.length);
    for (const word of ["get_semantics", "query tool", 'FROM "', "Agent tool", "metric one", "P1", "Test Project"]) expect(own).not.toContain(word);
  });

  it("never puts the user's token anywhere in the options (rule 3)", () => {
    expect(JSON.stringify(libraryOnly)).not.toContain(TOKEN);
  });
});
