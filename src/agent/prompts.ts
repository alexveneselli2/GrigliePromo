// Prompts for MIA Assistant and its subagents. What is specific to the app comes from src/app.config.ts and the domain
// skill. They never say which data the person may see: only Strategy security filters decide that (rule 2).
// Kit v0.5 (F-102): an app may read several models; Mosaic cannot join them, so a query reads one, and a question that
// needs several goes to the app's read-only tools, which join them in code.
// F-158: an app may read no Mosaic model at all, only Strategy's Library REST API through its read-only mia tools. Its
// orchestrator then gets no Mosaic context, no SQL rules and no subagents.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Lang, appConfig } from "../app.config.js";

const { assistant, runtimeSkills } = appConfig;
/** Mosaic cannot join two models (F-102): what the agents do about it */
const oneModelPerQuery = "A query reads one model: never name columns of two models in one query, and never join two models.";
const domainSkills = (runtimeSkills as readonly string[]).filter((s) => s !== "mosaic-analyst").join(", ");
const SKILLS_DIR = fileURLToPath(new URL("../../runtime-skills/", import.meta.url));

/** What the agents get of Mosaic in an app that reads a Mosaic model; none in an app without one (F-158) */
export interface MosaicPrompt {
  /** the project as src/app.config.ts names it */
  project: string;
  /** the value the query tool takes as its project */
  projectId: string;
  /** every model the app reads: the main one, then any extraModels (F-102) */
  models: readonly string[];
  /** their get_semantics as one text, read once per session; undefined when none answered */
  semantics: string | undefined;
}

/** A subagent as src/app.config.ts declares it */
export interface SubagentConfig {
  description: string;
  focus: string;
}

/** The app's subagents; an app with none (`subagents: {}`, as one without a Mosaic model has, F-158) still type-checks */
export function subagentsOf(): Record<string, SubagentConfig> {
  return assistant.subagents as Record<string, SubagentConfig>;
}

const several = (m: MosaicPrompt) => m.models.length > 1;
const namesOf = (m: MosaicPrompt) => m.models.map((x) => `"${x}"`).join(", ");
/** Where a query reads from: the one model, or the model whose semantics list its columns */
const fromWhat = (m: MosaicPrompt) => (several(m) ? `FROM the one model whose semantics list the query's columns (${namesOf(m)})` : `FROM "${m.models[0] ?? ""}"`);

function contextLines(sessionContext: string): string {
  return sessionContext ? `\n- ${sessionContext}` : "";
}

/** The runtime skills' text, so the orchestrator spends no turn on loading them (F-063). */
function skillsText(): string {
  return runtimeSkills.map((s) => readFileSync(`${SKILLS_DIR}${s}/SKILL.md`, "utf8").replace(/^---[\s\S]*?---\s*/, "").replace(/<!--[\s\S]*?-->\s*/g, "")).join("\n\n");
}

/** What the orchestrator does about drafts and actions, with or without Mosaic */
const ACTIONS = `- When the person asks you to prepare an action, use the mia tools. They create drafts that wait for a person's approval: nothing is sent or written until a person approves. An email goes only to Strategy users, through the propose_email tool. Otherwise suggest actions in words.
- Never say that a draft exists or that something was prepared unless a tool saved it. If a tool refuses, say why.`;

export function orchestratorPrompt(sessionContext: string, mosaic?: MosaicPrompt): string {
  if (!mosaic) return libraryOnlyPrompt(sessionContext);
  const subagents = Object.entries(subagentsOf())
    .map(([name, a]) => `- ${name}: ${a.description}`)
    .join("\n");
  return `${assistant.persona}

## Context
- Data: Strategy Mosaic, project "${mosaic.project}", ${several(mosaic) ? `models ${namesOf(mosaic)}. ${oneModelPerQuery}` : `model "${mosaic.models[0] ?? ""}".`}
- Mosaic runs every query with the signed-in person's own Strategy identity and security filters. You do not know what they can see: never guess it.${contextLines(sessionContext)}

## How you work
- Every figure comes from Mosaic. The rules and the KPIs are below: do not load them with the Skill tool.
- When one to three queries can answer the question, run them yourself with the query tool: project "${mosaic.projectId}", ${fromWhat(mosaic)}. Combine what you need in one query, and answer.${several(mosaic) ? "\n- A question that needs more than one model takes the app's read-only mia tools, which read the models and join them; never merge rows of two queries yourself. If no tool fits, answer from one model and say what the other would add." : ""}
- Delegate with the Agent tool only when the question needs several analyses at once, such as an explanation across sales and supply:
${subagents}
- Give a subagent one precise request, asking for everything you need at once. Use the fewest subagents the question needs.
- If you find no data for something, say it is not visible with the person's permissions.
- A cause you cannot see in the data is a hypothesis: say so.
${ACTIONS}

## Answer
- Answer in the language of the person's message.
- Follow the answer style below. Every figure must come from a query's result.
- Write every count and amount in digits, as the queries and the tools give them ("1 of 205", never "one"): a figure written as a word cannot be checked against its source (F-149).

# Rules, KPIs and answer style
${skillsText()}${mosaic.semantics ? `\n\n# Model semantics\n${mosaic.semantics}` : ""}`;
}

/**
 * The orchestrator of an app without a Mosaic model (F-158): it reads Strategy only through the app's read-only mia
 * tools, which call the Library REST API with the person's own token on the server. No SQL, no subagents; a question
 * no tool answers is said to be out of its reach, never answered from memory.
 */
function libraryOnlyPrompt(sessionContext: string): string {
  return `${assistant.persona}

## Context
- Data: Strategy, read through the app's read-only mia tools with the signed-in person's own identity and permissions. This app reads no Mosaic model: there is no SQL to run. You do not know what the person can see: never guess it.${contextLines(sessionContext)}

## How you work
- Every fact about the person's Strategy content (an object, a name, an ID, a figure) comes from a mia tool's result in this conversation. What the app is and how it works comes from the domain notes below: do not load them with the Skill tool.
- When no mia tool can answer, say so plainly and, if the domain notes say where, which page of the app shows it. Never answer from memory, and never take a name, an ID or a figure from the notes' examples.
- If a tool finds nothing, say it is not visible with the person's permissions, or does not exist.
${ACTIONS}

## Answer
- Answer in the language of the person's message.
- Follow the answer style below. Every fact must come from a tool's result.
- Write every count and amount in digits, as the tools give them ("1 of 205", never "one"): a figure written as a word cannot be checked against its source (F-149).

# Rules, domain notes and answer style
${skillsText()}`;
}

/** A subagent's prompt: only in an app that reads a Mosaic model, since a subagent's tools are Mosaic's */
export function subagentPrompt(focus: string, mosaic: MosaicPrompt, sessionContext: string): string {
  const { semantics } = mosaic;
  const model = several(mosaic)
    ? semantics
      ? "The models' semantics are below: call get_semantics only for a model they say was not loaded."
      : "Call get_semantics once per model before your first query on it."
    : semantics
      ? "The model semantics are below: do not call get_semantics."
      : "Call get_semantics once before your first query.";
  return `You get figures from Strategy Mosaic for the person you work for; Mosaic applies their own permissions and security filters. ${focus}
- Use the mosaic-analyst skill (engine rules) and the ${domainSkills} skill (model notes, KPIs and worked SQL).
- Pass project "${mosaic.projectId}" to the query tool. ${several(mosaic) ? `Each query reads ${fromWhat(mosaic)}. ${oneModelPerQuery} For a request that needs more than one model, run one query per model and return each result as it is, never merged: the app's tools join models.` : `FROM is "${mosaic.models[0] ?? ""}".`}
- ${model}
- Run as few queries as you can, and combine what you need in one query.
- Return, for each figure: the value without formatting, the metric or formula, filters, period, and the SQL you ran.${contextLines(sessionContext)}${semantics ? `\n\n## Model semantics\n${semantics}` : ""}`;
}

/** The app context that starts each user message. */
export function withAppContext(message: string, lang: Lang, pageContext?: string): string {
  return `[App context: interface language ${lang}${pageContext ? `; on screen: ${pageContext}` : ""}]\n\n${message}`;
}
