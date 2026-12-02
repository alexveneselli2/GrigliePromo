// Tools that propose drafts for approval: the in-process MCP server "mia", one per app session, so a tool knows the
// app user and their Mosaic access without the model passing them (rule 5). Tools create drafts only.
// The app defines each tool (step P6): its name, its input, the action it proposes, and `prepare`, which reads the
// facts with the user's own token and returns nothing when the record is not visible to them.
// Generalised in kit v3.1 from Sprint 0's propose_client_message (src/tools/mia.ts, H3 passed).
// Read-only tools (F-102, kit v0.5): the same server also serves tools that only read, with the user's own token, what
// one query cannot, such as rows of two models joined in code (Mosaic cannot join two models). They create no draft,
// do not count towards the drafts' limit, and their answer carries the SQL of every query behind it (rule 8).
// Kit v0.6 (F-141): in the web app a tool may also read through the session's cache (ToolDeps.cached), so it answers from
// what the pages have already read, with the person's own saves applied there, instead of reading again.
// F-168: in an app that reads Strategy through Library (F-158, F-163), a tool shares the app's own part of the session
// with the pages (ToolDeps.appState), and its answer carries the Library reads behind it, as a Mosaic tool's carries its
// SQL; they join the answer's sources.
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { z } from "zod";
import type { LibraryClient } from "../mosaic/library.js";
import type { QuerySource, SourcedQueries } from "../mosaic/sourced.js";
import type { Draft, DraftPayload, DraftStore } from "./drafts.js";

export const MAX_DRAFTS_PER_TURN = 5;

/** The draft to save; or why not, for the agent to tell the person. */
export type Prepared = { title: string; payload: DraftPayload; meta?: DraftPayload } | { refused: string };

export interface ProposalTool {
  name: string;
  description: string;
  input: z.ZodRawShape;
  /** the app module's action this tool proposes */
  action: string;
  /** Reads the facts with the user's own token and builds the draft; undefined when the record is not visible. */
  prepare(args: Record<string, unknown>): Promise<Prepared | undefined>;
}

/** What a cached read gives a tool: the value, the queries behind it (their SQL, rule 8), and whether it was cached */
export interface CachedRead<T> {
  value: T;
  sources: QuerySource[];
  hit: boolean;
}

/** What an app's tools get from the web app or a script, so they work the same in both. Build it with toolDeps(). */
export interface ToolDeps {
  /** Runs fn with a Mosaic session of the signed-in person, whose queries keep their source */
  read<T>(fn: (q: SourcedQueries) => Promise<T>): Promise<T>;
  /**
   * Kit v0.6 (F-141), optional: the app session's read cache (h.cache), when the tools run in the web app. A key the
   * pages have read comes back at once, with the person's own saves the app applied there; any other key is read once
   * with the person's own token, then kept for the pages too. Scripts and evals leave it out: a tool then reads with
   * `read`. A tool must work without it.
   */
  cached?<T>(key: string, load: (q: SourcedQueries) => Promise<{ value: T; sources: QuerySource[] }>): Promise<CachedRead<T>>;
  /**
   * F-163, optional: the person's Library REST client, on their own token, for a read-only tool of an app that reads
   * Strategy through Library (with no Mosaic model, F-158, `read` has nothing to read). In the web app every call goes to
   * the audit; scripts give their own client. A tool that needs it refuses, with a reason, when it is absent.
   */
  library?(): LibraryClient;
  /**
   * F-168: the app's own part of this session (the session's `app` data in the web app), where an app keeps what its
   * pages and its tools share, such as what it has read and its calls in flight. A script gets one object per
   * toolDeps(). Never a token.
   */
  appState(): Record<string, unknown>;
  /** every draft of this person, decided ones too, newest first (F-089) */
  drafts(): Draft[];
  /** this person's drafts waiting for a decision (kit v0.5: before, it returned every draft, F-089) */
  pending(): Draft[];
  lang(): string;
  /**
   * The person's message of this turn, as the chat route or a script received it (F-099): a tool that drafts from the
   * person's words can check the draft against them, not against the model's copy. "" when there is none.
   */
  message(): string;
}

/** ToolDeps from what the web app or a script has: pending() is drafts() still waiting, message() "" unless given,
 *  cached() and library() only when given (the web app's session cache and Library client, F-163), and appState() the
 *  session's app part when given, else one object of its own (F-168). */
export function toolDeps(d: { read: ToolDeps["read"]; drafts: () => Draft[]; lang: () => string; message?: () => string; cached?: ToolDeps["cached"]; library?: () => LibraryClient; appState?: () => Record<string, unknown> }): ToolDeps {
  const own: Record<string, unknown> = {};
  return {
    appState: d.appState ?? (() => own),
    read: d.read,
    drafts: d.drafts,
    pending: () => d.drafts().filter((x) => x.status === "pending"),
    lang: d.lang,
    message: d.message ?? (() => ""),
    ...(d.cached ? { cached: d.cached } : {}),
    ...(d.library ? { library: d.library } : {}),
  };
}

/** What a read-only tool returns: its text and the SQL of every query behind its figures, and (F-168) the Library reads
 *  behind its facts, one line each (method, path, status, ms; never a header or a body); or why it read nothing */
export type ReadResult = { text: string; sql: string[]; reads?: string[] } | { refused: string };

/** A tool that only reads, with the user's own token; it creates no draft. */
export interface ReadTool {
  name: string;
  description: string;
  input: z.ZodRawShape;
  /** Reads with the user's own token (ToolDeps.read) and says what it found */
  run(args: Record<string, unknown>): Promise<ReadResult>;
}

export interface ProposalContext {
  drafts: DraftStore;
  /** the Strategy user ID (Mosaic current_user) of the signed-in person */
  owner: string;
  lang: () => string;
  onDraft: (draft: Draft) => void;
  maxPerTurn?: number;
}

// A type alias, not an interface, so it fits the MCP result type with its index signature
export type ToolText = {
  content: { type: "text"; text: string }[];
  isError: boolean;
};

const text = (s: string, isError = false): ToolText => ({ content: [{ type: "text", text: s }], isError });

/** One proposal: the limit per turn, the visibility check through `prepare`, then a pending draft. Testable without a model. */
export async function propose(ctx: ProposalContext, turn: { count: number }, spec: ProposalTool, args: Record<string, unknown>): Promise<ToolText> {
  const max = ctx.maxPerTurn ?? MAX_DRAFTS_PER_TURN;
  if (turn.count >= max) return text(`Limit reached: at most ${max} drafts per request.`, true);
  const prepared = await spec.prepare(args);
  if (!prepared) return text("Not visible with this user's permissions: no draft saved.", true);
  if ("refused" in prepared) return text(`No draft saved: ${prepared.refused}`, true);
  const draft = ctx.drafts.add({ owner: ctx.owner, action: spec.action, title: prepared.title, payload: prepared.payload, ...(prepared.meta ? { meta: prepared.meta } : {}), lang: ctx.lang(), author: "agent" });
  turn.count++;
  ctx.onDraft(draft);
  return text(`Draft ${draft.id} saved: ${draft.title}. It waits for a person's approval; nothing was sent or written.`);
}

/**
 * One read: the tool's text with its SQL after it, so the model can cite it (rule 8); the SQL also goes to `sql`, and
 * the Library reads (F-168) to `reads`. A part with nothing in it is left out. Testable without a model.
 */
export async function readOnly(spec: ReadTool, args: Record<string, unknown>, sql: string[] = [], reads: string[] = []): Promise<ToolText> {
  const result = await spec.run(args);
  if ("refused" in result) return text(`Nothing read: ${result.refused}`, true);
  sql.push(...result.sql);
  const libraryReads = result.reads ?? [];
  reads.push(...libraryReads);
  const parts = [result.text];
  if (result.sql.length) parts.push(`SQL (${result.sql.length} ${result.sql.length === 1 ? "query" : "queries"}, Mosaic, the person's own permissions):\n${result.sql.join("\n\n")}`);
  if (libraryReads.length) parts.push(`Strategy REST (${libraryReads.length} ${libraryReads.length === 1 ? "read" : "reads"}, the person's own permissions):\n${libraryReads.join("\n")}`);
  return text(parts.join("\n\n"));
}

/**
 * The "mia" MCP server for one app session: the proposal tools, then the read-only tools. Call newTurn() at the start
 * of each user message; sql() is the SQL the read-only tools ran in this turn, for the answer's sources (rule 8), and
 * reads() their Library reads (F-168).
 */
export function createMiaServer(ctx: ProposalContext, tools: ProposalTool[], reads: ReadTool[] = []) {
  const turn = { count: 0, sql: [] as string[], reads: [] as string[] };
  return {
    server: createSdkMcpServer({
      name: "mia",
      version: "0.1.0",
      alwaysLoad: true,
      tools: [
        ...tools.map((spec) => tool(spec.name, spec.description, spec.input, (args) => propose(ctx, turn, spec, args as Record<string, unknown>))),
        ...reads.map((spec) => tool(spec.name, spec.description, spec.input, (args) => readOnly(spec, args as Record<string, unknown>, turn.sql, turn.reads), { annotations: { readOnlyHint: true } })),
      ],
    }),
    newTurn: () => {
      turn.count = 0;
      turn.sql = [];
      turn.reads = [];
    },
    sql: () => [...turn.sql],
    reads: () => [...turn.reads],
    /** the read-only tools' names as the agent sees them (mcp__mia__<name>), for their own progress line (F-112) */
    readNames: new Set(reads.map((r) => `mcp__mia__${r.name}`)),
  };
}
