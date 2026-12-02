// The chat route of MIA Assistant: POST /api/chat answers with server-sent events (progress lines, the answer, Sources
// with the SQL, cost and time). The conversation lives in the app session; no token reaches the browser.
// Kit v3.3: mia-gdo's chat route (G3, G4), made generic. What it takes from the app comes from the app module: the
// session context and the "mia" tools of its actions; the kit adds the email tool when the app has email (D-015).
// Kit v0.5 (F-102): the app's read-only "mia" tools too, whose SQL joins the answer's sources (rule 8). A message over
// its limit is refused with the limit (413), not cut; a page context over its limit is cut at a word, with "…" (F-100);
// the app config can raise both (assistant.limits). The tools get the person's message of the turn (ToolDeps.message, F-099).
// Kit v0.6 (F-141): and the session's read cache (ToolDeps.cached), the same h.cache the app's pages read through.
import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync, utimesSync, type Dirent } from "node:fs";
import { join } from "node:path";
import type express from "express";
import { appConfig, type Lang } from "../app.config.js";
import { sessionTools } from "../approvals/email.js";
import { createMiaServer, toolDeps, type ToolDeps } from "../approvals/tool.js";
import { LoginRequired } from "../mosaic/oauth.js";
import { appModels } from "../mosaic/sourced.js";
import type { Session, SessionStore } from "../web/session.js";
import type { AppHelpers, AppModule, SessionData } from "../web/server.js";
import { removeWorkspace, runAssistantTurn, workspaceRoot, type AssistantEvent } from "./assistant.js";

/** The longest message and page context the chat takes, in characters: the app config's assistant.limits, else these */
export function chatLimits(): { message: number; context: number } {
  const limits = (appConfig.assistant as { limits?: { message?: number; context?: number } }).limits;
  return { message: limits?.message ?? 2000, context: limits?.context ?? 500 };
}

interface Conversation {
  workspaceKey: string;
  resume: string | undefined;
  busy: boolean;
  /** the dates the agents get, read once per app session */
  sessionContext: string | undefined;
  /** the conversation's cost so far, in USD */
  spent: number;
  lang: Lang;
  /** the "mia" tools of this session: they know the person and their Mosaic access without the model passing them */
  mia?: ReturnType<typeof createMiaServer>;
  /** where a new draft is announced during a turn */
  emit: (event: AssistantEvent) => void;
  /** the person's message of the turn running now, for the tools (ToolDeps.message) */
  message?: string;
}

/** A text of at most `max` characters, cut at the last word that fits, with "…" when cut */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(" ");
  return `${(space > max / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

function conversationOf(s: Session<SessionData>): Conversation {
  const app = (s.data.app ??= {});
  return (app.assistant ??= { workspaceKey: randomUUID(), resume: undefined, busy: false, sessionContext: undefined, spent: 0, lang: appConfig.defaultLanguage, emit: () => {} }) as Conversation;
}

// --- The conversation's folder on disk (F-187, F-188). The Agent SDK keeps a conversation's transcripts under the
// workspace's CLAUDE_CONFIG_DIR, which resume reads, so the folder lives as long as its session and no longer.

/** A conversation's workspace key, as conversationOf makes it: the sweeps take only folders named so, never a script's */
const CONVERSATION_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The session's conversation key, if it has a conversation; never makes one */
export function conversationKey(s: Session<SessionData>): string | undefined {
  const key = (s.data.app?.assistant as Partial<Conversation> | undefined)?.workspaceKey;
  return typeof key === "string" && CONVERSATION_KEY.test(key) ? key : undefined;
}

/** Removes the folder of a session's conversation: the server calls it when the session ends (sign-out, idle time) */
export function endConversation(s: Session<SessionData>, root: string = workspaceRoot()): void {
  const key = conversationKey(s);
  if (key && !removeWorkspace(key, root)) console.log("[chat] a conversation's folder could not be removed; the sweep tries again");
}

/**
 * The sweep, at start-up and then every few minutes: sessions past their idle time end, and the store's onEnd removes
 * their folders; the live conversations' folders are touched; every other conversation folder not touched within the
 * idle time is removed. So a second instance of the app on this machine keeps the folders of its live sessions, which it
 * touches itself, and a folder left by a run that stopped goes once the idle time has passed. Returns how many it removed.
 */
export function sweepConversations(sessions: SessionStore<SessionData>, root: string = workspaceRoot(), now: number = Date.now()): number {
  const live = new Set(sessions.sweep().flatMap((s) => conversationKey(s) ?? []));
  for (const key of live) {
    try {
      utimesSync(join(root, key), new Date(now), new Date(now));
    } catch {
      // no folder yet: the conversation has not run a turn
    }
  }
  let entries: Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  for (const e of entries) {
    // a real folder named as a conversation, not live here: a link is never followed
    if (!e.isDirectory() || !CONVERSATION_KEY.test(e.name) || live.has(e.name)) continue;
    try {
      if (now - lstatSync(join(root, e.name)).mtimeMs <= sessions.idleMs) continue;
    } catch {
      continue;
    }
    if (removeWorkspace(e.name, root)) removed++;
  }
  return removed;
}

/**
 * What the "mia" tools of one app session get (ToolDeps): reads with the person's own token, their drafts, the language,
 * the turn's message and (kit v0.6, F-141) the session's read cache, so a tool answers from what the pages have read.
 */
export function sessionToolDeps(h: Pick<AppHelpers, "asUser" | "queries" | "cache" | "drafts" | "library">, s: Session<SessionData>, owner: string, lang: () => string, message: () => string): ToolDeps {
  return toolDeps({
    // the person's Library client, every call in the audit under "assistant" (F-163)
    library: () => h.library(s, "assistant"),
    // the app's own part of the session, shared with its pages (F-168)
    appState: () => (s.data.app ??= {}),
    read: (fn) => h.asUser(s, (client, c) => fn(h.queries(s, client, c.projectId, "action"))),
    drafts: () => h.drafts.list(owner),
    lang,
    message,
    cached: async (key, load) => {
      const { entry, hit } = await h.cache(s).get(key, () => h.asUser(s, (client, c) => load(h.queries(s, client, c.projectId, "action"))));
      return { value: entry.value, sources: entry.sources, hit };
    },
  });
}

function miaFor(h: AppHelpers, s: Session<SessionData>, conversation: Conversation, owner: string, appModule: AppModule | undefined) {
  const lang = () => conversation.lang;
  const deps = sessionToolDeps(h, s, owner, lang, () => conversation.message ?? "");
  const tools = sessionTools(deps, appModule);
  const reads = appModule?.readTools?.(deps) ?? [];
  if (!tools.length && !reads.length) return undefined;
  const onDraft: Parameters<typeof createMiaServer>[0]["onDraft"] = (draft) => {
    h.audit.write({ session: h.tag(s), user: h.who(s), kind: "draft", action: "created", draft: draft.id, author: draft.author, proposes: draft.action, title: draft.title });
    conversation.emit({ type: "draft", id: draft.id });
  };
  return createMiaServer({ drafts: h.drafts, owner, lang, onDraft }, tools, reads);
}

export function chatRoutes(app: express.Express, h: AppHelpers, appModule: AppModule | undefined): void {
  app.post(
    "/api/chat/reset",
    h.api("chat", async (_req, res, s) => {
      const conversation = conversationOf(s);
      if (!conversation.busy) {
        conversation.resume = undefined;
        conversation.spent = 0;
      }
      res.json({ ok: true });
    }),
  );

  app.post(
    "/api/chat",
    h.api("chat", async (req, res, s) => {
      const lang = h.langOf(req, req.body?.lang);
      if (!h.config.anthropicApiKey) return res.status(503).json({ error: appConfig.ui[lang].chatUnavailable });
      const limits = chatLimits();
      const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      if (!message) return res.status(400).json({ error: "message" });
      if (message.length > limits.message) return res.status(413).json({ error: appConfig.ui[lang].messageTooLong.replace("{max}", String(limits.message)), max: limits.message, length: message.length });
      // What is on screen, as the page describes it: context for the answer, never a permission (D-005)
      // A context over the limit is the page's, not the person's: it is cut at a word, with "…", and the log says so
      const fullContext = typeof req.body?.context === "string" ? req.body.context.trim() : "";
      const pageContext = cutAtWord(fullContext, limits.context);
      if (pageContext !== fullContext) console.log(`[chat] page context cut from ${fullContext.length} to ${limits.context} characters (assistant.limits.context)`);
      const conversation = conversationOf(s);
      if (conversation.busy) return res.status(409).json({ error: "busy" });
      conversation.busy = true;
      conversation.lang = lang;
      conversation.message = message;
      try {
        // Who asks, and what the agents get of Mosaic: in an app without a Mosaic model (F-158), Library's user ID and
        // nothing of Mosaic (its session context reads Mosaic, so there is none yet)
        const m = h.mosaic;
        const ctx = m
          ? await h.asUser(s, async (client, c) => {
              conversation.sessionContext ??= (await appModule?.sessionContext?.(h.queries(s, client, c.projectId, "chat"))) ?? "";
              return { userId: c.userId, mosaic: { project: m.project, projectId: c.projectId, models: appModels(m), semantics: c.semantics } };
            })
          : { userId: await h.userId(s), mosaic: undefined };
        res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" });
        res.flushHeaders();
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        const send = (event: AssistantEvent) => {
          // The SDK's cost adds up over a resumed conversation: the panel shows what this answer cost (F-058)
          if (event.type === "done") {
            const total = event.costUsd;
            // The SQL of the read-only mia tools is part of the answer's sources too (rule 8), and so are their Library reads (F-168)
            event = { ...event, costUsd: total - conversation.spent, sources: [...event.sources, ...(conversation.mia?.sql() ?? [])], reads: conversation.mia?.reads() ?? [] };
            conversation.spent = total;
          }
          if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        conversation.emit = send;
        conversation.mia ??= miaFor(h, s, conversation, ctx.userId, appModule);
        h.audit.write({ session: h.tag(s), user: h.who(s), kind: "chat", lang, message });
        try {
          conversation.resume = await runAssistantTurn({
            config: h.config,
            // The token goes only into the Mosaic MCP server's header: an app without a model fetches none (F-158)
            accessToken: m ? await h.freshAccessToken(s) : "",
            workspaceKey: conversation.workspaceKey,
            resume: conversation.resume,
            mosaic: ctx.mosaic,
            spentBefore: conversation.spent,
            sessionContext: conversation.sessionContext ?? "",
            pageContext,
            ...(conversation.mia ? { mia: conversation.mia } : {}),
            message,
            lang,
            audit: h.audit,
            auditUser: { session: h.tag(s), user: h.who(s) },
            emit: send,
            log: console.log,
            signal: abort.signal,
          });
        } catch (e) {
          const text = e instanceof LoginRequired ? "login" : e instanceof Error ? e.message : String(e);
          console.log(`[chat] failed as ${h.who(s)}: ${text}`);
          send({ type: "error", message: text });
        } finally {
          conversation.emit = () => {};
          res.end();
        }
      } finally {
        conversation.busy = false;
      }
    }),
  );
}
