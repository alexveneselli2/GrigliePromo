// Express server: welcome page, Strategy login, identity check, the shell's data, MIA Assistant's chat, approvals with
// email through Strategy, audit, sign-out, health check.
// The browser gets the session cookie, display claims and query results: never a token, code or secret.
// The app's own routes and approval actions come from an AppModule (src/app/module.ts); everything here is generic.
// Kit v3.1: extracted from the Sprint 0 server (29 Oct 2026). Kit v3.3: mia-gdo's server (G0–G6), the chat route
// (src/agent/chat.ts) and Sprint 0's email through Strategy (D-015). Private notes and the embedded Strategy dashboard
// (D-010) stay in the Sprint 0 repository for now.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import express, { type Request, type Response } from "express";
import { appConfig, isLang, type Lang } from "../app.config.js";
import { chatRoutes, endConversation } from "../agent/chat.js";
import { DraftStore, validEdit, type Delivery, type Draft, type DraftPayload } from "../approvals/drafts.js";
import { EMAIL_ACTION, emailAction, emailEnabled, ME, recipientLabel, recipients, testEmail, type EmailOut } from "../approvals/email.js";
import type { ProposalTool, ReadTool, ToolDeps } from "../approvals/tool.js";
import { AuditLog } from "../audit.js";
import { mask, type Config } from "../config.js";
import type { Golden } from "../evals/golden.js";
import { identityCheckQuestion, mosaicUser, projectValue, runIdentityCheck } from "../evals/identity-check.js";
import { callText, MosaicToolError, withMosaic } from "../mosaic/client.js";
import { LibraryClient, LibraryError, type EmailAddress } from "../mosaic/library.js";
import {
  beginLogin,
  ensureFreshToken,
  finishLogin,
  identityFromTokens,
  LoginFailed,
  LoginRequired,
  refreshNow,
  revokeTokens,
  type Identity,
  type SessionAuth,
  type StrategyOAuth,
} from "../mosaic/oauth.js";
import { appModels, appMosaic, readSemantics, semanticColumns, SourcedQueries, type AppMosaic } from "../mosaic/sourced.js";
import { readCookie, SESSION_COOKIE, type Session, type SessionStore } from "./session.js";
import { databaseFor, safeMessage, WriteBack, type Database, type WriteBackTarget, type Written } from "../writeback/writeback.js";
import { sessionCache, type ReadCache } from "./cache.js";
import { checkPrefs, declared, PrefsStore, type PrefRule, type Prefs } from "./prefs.js";
import { environmentUrl, type StrategyCheck } from "./environment.js";
import { embeddableDashboard, embedReport, type DashboardSetting } from "./embed.js";

const PUBLIC_DIR = fileURLToPath(new URL("../../public/", import.meta.url));
export const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;
export const LANG_COOKIE = `${appConfig.cookiePrefix}_lang`;

export interface SessionData {
  auth: SessionAuth;
  identity: Identity | undefined;
  /** Who Mosaic runs as (SQL current_user), the project value for the query tool and the semantics of every model the app reads, read once per session */
  mosaic?: { userId: string; projectId: string; semantics: string | undefined };
  /** Room for the app module's own per-session state, such as MIA Assistant's conversation (P2) */
  app?: Record<string, unknown>;
  /** The user as Library sees them, and their default email address in Strategy, read at the first email (D-015) */
  library?: { userId: string; email: EmailAddress | undefined };
  /** The signed-in person's full name as Library has it ("Last, First"), read once at sign-in, for the top bar */
  person?: { name: string };
  /** The person's Strategy user ID as Library gives it, read with the name: in an app without a Mosaic model (F-158) it
   *  is who owns their drafts and preferences, as Mosaic's current_user is in an app with one */
  libraryUserId?: string;
  /** The pages' read cache (kit v0.5, h.cache): query results and their SQL, never a token */
  cache?: ReadCache;
}

export type MosaicContext = NonNullable<SessionData["mosaic"]>;

/** What an app module gets to build its routes on: the session's Mosaic access and the shared stores. */
export interface AppHelpers {
  config: Config;
  /**
   * A JSON route with the signed-in person's session. With `timed` (kit v0.5) it writes the route's time to the audit,
   * kind "page", with "cold" for the session's first timed route and whatever the handler put in res.locals.timing
   * (such as the cache's hit or miss and the queries that ran).
   */
  api(route: string, handler: (req: Request, res: Response, s: Session<SessionData>) => Promise<unknown>, opts?: { timed?: boolean }): express.RequestHandler;
  /** The Mosaic model the server reads, or undefined for an app that reads Strategy through Library only (F-158) */
  mosaic: AppMosaic | undefined;
  /** Mosaic as the signed-in person. In an app without a Mosaic model it throws: read through `library` instead */
  asUser<T>(s: Session<SessionData>, fn: (client: Client, ctx: MosaicContext) => Promise<T>): Promise<T>;
  /** The person's Strategy user ID, read once per session: Mosaic's current_user, or Library's with no Mosaic model (F-158) */
  userId(s: Session<SessionData>): Promise<string>;
  queries(s: Session<SessionData>, client: Client, projectId: string, route: string): SourcedQueries;
  /** A fresh access token for this session, for MIA Assistant's Mosaic MCP header (P2). Server side only: never to the browser. */
  freshAccessToken(s: Session<SessionData>): Promise<string>;
  /** The Library REST client on this session's token (F-065); every call goes to the audit under `route` */
  library(s: Session<SessionData>, route: string): LibraryClient;
  /**
   * Approves a pending draft of this person's, as Approvals does: the row, then the email, then the outbox (kit v0.5).
   * For a one-click save: the app's route makes the draft (author "app") and approves it in the same request.
   */
  approve(s: Session<SessionData>, draftId: string): Promise<Approval>;
  /** This session's read cache (kit v0.5): reads of the app's pages, kept until Refresh; never shared, never a token */
  cache(s: Session<SessionData>): ReadCache;
  /**
   * Kit v0.5.1: this person's preferences, kept per Strategy user ID in the data folder (src/web/prefs.ts): a choice they
   * find again in a new session, never a scope of what anyone sees (rule 2)
   */
  prefs(s: Session<SessionData>): Promise<{ get(): Prefs; set(values: Prefs): Prefs }>;
  langOf(req: Request, requested?: unknown): Lang;
  tag(s: Session<SessionData>): string;
  who(s: Session<SessionData>): string;
  drafts: DraftStore;
  audit: AuditLog;
}

/** What an approval came to: the approved draft, or the status and words of a refusal (kit v0.5, h.approve) */
export type Approval =
  | { ok: true; status: 200; draft: Draft; written?: Written }
  | { ok: false; status: number; error: string; conflict?: boolean; closed?: boolean };

/** The words of a refused row (kit v0.5): what the person reads instead of the database's message, which the audit keeps */
export interface Refusal {
  error: string;
  /** a save that lost a race to another one (HTTP 409), rather than a failure (502) */
  conflict?: boolean;
  /** the draft can never be written, as drafted: the kit rejects it, with `reason` in the audit */
  close?: boolean;
  reason?: string;
  /** kit v0.5.1 (F-133): the HTTP status when neither 409 nor 502 says it, such as 403 for a rule on saving that the
   *  app checks again at approval (thrown from its target's `row` or `rows`) */
  status?: 403 | 409 | 422 | 502;
}

/** What onRefused and onApproved get: the draft, the person's session and the server's helpers */
export interface ApprovalContext {
  draft: Draft;
  lang: Lang;
  s: Session<SessionData>;
  h: AppHelpers;
}

/** An action a draft can propose: how the approvals view names it, and which payload fields a person may edit. */
export interface ApprovalAction {
  label: Record<Lang, string>;
  /**
   * The words for an approved draft of this action, on its card and in the toast, in place of the shell's generic
   * "approved": an app says what approving did, such as a simulated request to another system. An email sent through
   * Strategy keeps the shell's "sent to …".
   */
  approved?: Record<Lang, string>;
  /** editable text fields, with their maximum length */
  editable: Record<string, number>;
  /** editable fields a person may empty in Approvals (kit v0.5); the others must keep a value */
  clearable?: readonly string[];
  /**
   * Checks an edit against the draft's record and returns the fields to save, which can be more than those edited, or
   * what is wrong. Kit v0.5: it also gets the whole draft, and may return a new title with the fields (D-022).
   */
  onEdit?(patch: Record<string, string>, payload: DraftPayload, lang: string, draft: Draft): DraftPayload | string | { payload: DraftPayload; title?: string };
  /** When set, approving the draft also sends it as an email through Strategy, with MIA_EMAIL_DELIVERY=strategy (D-015) */
  email?(draft: Draft): EmailOut;
  /** When set and DATABASE_URL is too, approving the draft first writes one row into the customer's database (kit v0.4) */
  writeBack?: WriteBackTarget;
  /**
   * When the database refuses the row (kit v0.5): words for the person instead of the database's message (which stays
   * in the audit), whether it is a conflict, and whether the draft is closed. Undefined keeps the kit's answer.
   */
  onRefused?(refusal: ApprovalContext & { message: string }): Refusal | undefined | Promise<Refusal | undefined>;
  /** After an approval (kit v0.5), with the row it wrote if any: an app keeps its pages' cache ahead of Mosaic here */
  onApproved?(approved: ApprovalContext & { written?: Written }): void | Promise<void>;
}

export interface AppModule {
  routes?(app: express.Express, h: AppHelpers): void;
  actions?: Record<string, ApprovalAction>;
  /** What MIA Assistant knows of this session, read once with the user's token: dates and the like, never permissions */
  sessionContext?(q: SourcedQueries): Promise<string>;
  /** The "mia" tools of the app's actions (P6), for the web app and for scripts */
  tools?(deps: ToolDeps): ProposalTool[];
  /** Read-only "mia" tools, for the web app, `npm run ask` and the evals: answers that need several models joined in code (F-102) */
  readTools?(deps: ToolDeps): ReadTool[];
  /** What the app's pages need at start-up besides the kit's (GET /api/app): no user data. Kit v0.5: with the helpers */
  appInfo?(h: AppHelpers): Record<string, unknown>;
  /**
   * Kit v0.5.1: the person's preferences the app keeps, each with its rule (src/web/prefs.ts). With them, the kit serves
   * GET and PUT /api/prefs; with none, no route.
   */
  prefs?: Record<string, PrefRule>;
  /**
   * Numbers the app's own code gives for a golden question, read as the question's user (F-148). `npm run eval` adds them
   * to the reference SQL's numbers for the truth check, so a figure only a join in code gives right (MIA Assistant
   * quotes it from a read-only tool) is guarded as a query's is: drift skips the question instead of failing a right
   * answer. Undefined: the reference SQL alone.
   */
  goldenTruth?(id: string, q: SourcedQueries): Promise<number[] | undefined>;
}

export interface AppDeps {
  config: Config;
  oauth: StrategyOAuth;
  sessions: SessionStore<SessionData>;
  golden: Golden;
  appModule?: AppModule;
  drafts?: DraftStore;
  audit?: AuditLog;
  log?: (line: string) => void;
  /** for the Library REST calls; tests pass a fake Strategy */
  fetch?: typeof fetch;
  /** the write-back database; by default from DATABASE_URL. Tests pass a fake */
  database?: Database;
  /** when to look for a written row in Mosaic, in ms after the approval; [] for none */
  readBackAtMs?: number[];
  /** the Mosaic model to read; by default the app's (`mosaic` in src/app.config.ts), null for none (F-158). Tests pass
   *  one or null, so both ways run whatever the app's own config says */
  mosaic?: AppMosaic | null;
  /** the golden question the identity check runs; by default the app's (`identityCheckQuestion`). Tests pass their own */
  identityQuestion?: string;
  /** where MIA Assistant's conversation folders are removed from when a session ends; by default os.tmpdir()/<app id>.
   *  Tests pass a temporary folder (F-188) */
  workspaceRoot?: string;
  /** The Strategy environment chosen in the app (D-042, spec 09, F-224): with it, a local server takes a change on
   *  POST /api/environment and tells the pages the environment; without it (and always under PUBLIC_URL) the route
   *  answers 404 and nothing else changes. The runtime (src/web/runtime.ts) gives it */
  environment?: EnvironmentControl;
}

/** What the server needs to take a change of environment. Read at each request, never when the app is built */
export interface EnvironmentControl {
  /** the address the server uses now (an origin), and where it comes from; undefined and "none" when none is set */
  current(): { url: string | undefined; source: "chosen" | "settings" | "none" };
  /** the addresses used before, newest first */
  recent(): string[];
  /** whether the pages may offer a change: never under PUBLIC_URL */
  readonly offered: boolean;
  /** the one-change lock: false while another change holds it */
  claim(): boolean;
  release(): void;
  /** whether the address is a Strategy with Mosaic: a code and a status only (checkStrategy) */
  check(url: string): Promise<StrategyCheck>;
  /** keeps the address as the choice, the one it leaves right after it in the list */
  choose(url: string): void;
  /** restarts the app on the address; it releases the lock once the new server listens */
  switchTo(url: string): void | Promise<void>;
}

/** onEdit's answer with a new title (kit v0.5), told apart from a plain payload, whose fields are never objects */
function isRetitled(v: DraftPayload | { payload: DraftPayload; title?: string }): v is { payload: DraftPayload; title?: string } {
  return typeof (v as { payload?: unknown }).payload === "object" && (v as { payload?: unknown }).payload !== null;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** The interface language: the request's, then the page's choice (a plain preference cookie), the browser's if the app follows it, the default. */
function langOf(req: Request, requested?: unknown): Lang {
  if (isLang(requested)) return requested;
  const chosen = readCookie(req.headers.cookie, LANG_COOKIE);
  if (isLang(chosen)) return chosen;
  if (!appConfig.followBrowserLanguage) return appConfig.defaultLanguage;
  const accepted = req.acceptsLanguages(...appConfig.languages);
  return isLang(accepted) ? accepted : appConfig.defaultLanguage;
}

function page(lang: Lang, title: string, body: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(appConfig.ui[lang].appName)}</title>
<style>body{font:16px/1.5 Arial,Helvetica,sans-serif;margin:0;background:#fff;color:#1a1a1a}main{max-width:40rem;margin:4rem auto;padding:0 1rem}a{color:#c9500a}</style>
</head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`;
}

function errorPage(lang: Lang, problem: string, detail?: string): string {
  const ui = appConfig.ui[lang];
  return page(
    lang,
    ui.loginErrorTitle,
    `<p><strong>${esc(problem)}</strong></p>${detail ? `<p>${esc(detail)}</p>` : ""}<p><a href="/auth/login">${esc(ui.signInAgain)}</a></p>`,
  );
}

/** The session cookie: only the random session id, out of reach of page scripts. */
export function sessionCookieOptions(appBaseUrl: string): express.CookieOptions {
  return { httpOnly: true, sameSite: "lax", path: "/", secure: appBaseUrl.startsWith("https:") };
}

/** The shell's menu, from `nav` at the top level of the app config (F-222): "top" draws the top menu, anything else,
 *  unset included, the sidebar, which stays the default. */
export function shellNav(value: unknown): "top" | "side" {
  return value === "top" ? "top" : "side";
}

function describe(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

export function createApp(deps: AppDeps): express.Express {
  const { config, oauth, sessions, golden } = deps;
  // The Mosaic model this server reads, if any (F-158)
  const mosaic: AppMosaic | undefined = deps.mosaic === undefined ? appMosaic() : (deps.mosaic ?? undefined);
  // Every file the app keeps is in the data folder (MIA_DATA_DIR, kit v0.4): a persistent disk when hosted
  const drafts = deps.drafts ?? new DraftStore(join(config.dataDir, "approvals.json"), join(config.dataDir, "outbox.jsonl"));
  const audit = deps.audit ?? new AuditLog(join(config.dataDir, "audit.jsonl"));
  const log = deps.log ?? console.log;
  // The write-back is off unless the database is configured; nothing connects before the first approval that writes
  const database = deps.database ?? (config.databaseUrl ? databaseFor(config.databaseUrl) : undefined);
  const writeBack = new WriteBack(database);
  // Once at start, the TLS that DATABASE_URL's sslmode chose: never the URL
  if (database?.tls) {
    audit.write({ session: "server", user: "server", kind: "writeback", action: `database TLS: ${database.tls}` });
    log(`[writeback] database TLS: ${database.tls}`);
  }
  const readBackAt = deps.readBackAtMs ?? [0, 3_000, 10_000, 30_000, 60_000, 120_000];
  // The kit's email action first, then the app's own: an app can replace it under the same name
  const actions: Record<string, ApprovalAction> = { ...(emailEnabled() ? { [EMAIL_ACTION]: emailAction() } : {}), ...deps.appModule?.actions };
  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);
  // Behind a platform's proxy, the client address and https come from its forwarded headers
  if (config.hosted) app.set("trust proxy", 1);
  // Health check for the platform: no session, no data
  app.get("/healthz", (_req, res) => {
    res.type("text").send("ok");
  });

  // One origin only: the session cookie set before the login must come back on the callback,
  // so a request on another host name (such as localhost) moves to the app's own address.
  const appHost = new URL(config.appBaseUrl).host;
  app.use((req, res, next) => {
    if (req.headers.host !== appHost && req.method === "GET") return res.redirect(302, config.appBaseUrl + req.originalUrl);
    next();
  });

  app.use((_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
    next();
  });
  app.use(express.json({ limit: "16kb" }));

  const current = (req: Request) => sessions.get(readCookie(req.headers.cookie, SESSION_COOKIE));
  const signedIn = (req: Request) => {
    const s = current(req);
    return s?.data.auth.signedIn ? s : undefined;
  };
  const setCookie = (res: Response, s: Session<SessionData>) => res.cookie(SESSION_COOKIE, s.id, sessionCookieOptions(config.appBaseUrl));
  const tag = (s: Session<SessionData>) => mask(s.id);
  const who = (s: Session<SessionData>) => {
    const i = s.data.identity;
    // Library's user ID only in an app without a Mosaic model (F-158): with one, the lines read as before
    return s.data.mosaic?.userId ?? (mosaic ? undefined : s.data.libraryUserId) ?? i?.username ?? i?.email ?? i?.name ?? "(unknown user)";
  };
  const param = (req: Request, k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : undefined);

  // The Strategy environment chosen in the app (D-042, spec 09, F-224): only with the runtime's control, and never
  // offered under PUBLIC_URL, where the operator fixes the address. Read at each request
  const environment = deps.environment;
  const envOffered = () => Boolean(environment && !config.hosted && environment.offered);
  const hostOf = (url: string | undefined) => (url ? new URL(url).host : null);

  // The root is also the OAuth callback (findings F-017, F-032). With no session it shows the welcome page,
  // whose button starts the Strategy login (D-006).
  app.get("/", async (req, res) => {
    if (param(req, "code") !== undefined || param(req, "error") !== undefined || param(req, "state") !== undefined) return callback(req, res);
    res.sendFile(signedIn(req) ? "index.html" : "welcome.html", { root: PUBLIC_DIR });
  });

  app.get("/check", (req, res) => {
    if (!signedIn(req)) return res.redirect(302, "/");
    res.sendFile("check.html", { root: PUBLIC_DIR });
  });

  app.get("/auth/login", async (req, res) => {
    // With no environment set at all (D-042), there is no Strategy to sign in to: back to the welcome page, which asks
    if (environment && environment.current().url === undefined) return res.redirect(302, "/");
    const existing = current(req);
    if (existing?.data.auth.signedIn) return res.redirect(302, "/");
    const s = existing ?? sessions.create({ auth: oauth.newSession(), identity: undefined });
    s.data = { auth: oauth.newSession(), identity: undefined };
    try {
      const url = await beginLogin(oauth, s.data.auth);
      setCookie(res, s);
      log(`[auth] login started (session ${tag(s)})`);
      res.redirect(302, url.href);
    } catch (e) {
      log(`[auth] login could not start: ${describe(e)}`);
      const lang = langOf(req);
      res.status(502).type("html").send(errorPage(lang, appConfig.ui[lang].loginNotStarted, describe(e)));
    }
  });

  async function callback(req: Request, res: Response) {
    const lang = langOf(req);
    const ui = appConfig.ui[lang];
    const s = current(req);
    const error = param(req, "error");
    if (error) {
      const description = param(req, "error_description");
      log(`[auth] callback error from Strategy: ${error}${description ? ` (${description})` : ""}`);
      s?.data.auth.clearPending();
      return res.status(400).type("html").send(errorPage(lang, `Strategy: ${error}`, description));
    }
    if (!s) {
      log("[auth] callback without a live session");
      return res.status(400).type("html").send(errorPage(lang, ui.sessionExpired));
    }
    const iss = param(req, "iss");
    try {
      await finishLogin(oauth, s.data.auth, { code: param(req, "code"), state: param(req, "state"), iss });
    } catch (e) {
      log(`[auth] callback failed (session ${tag(s)}): ${describe(e)}`);
      const problem = e instanceof LoginFailed ? e.message : ui.codeExchangeFailed;
      return res.status(400).type("html").send(errorPage(lang, problem, e instanceof LoginFailed ? undefined : describe(e)));
    }
    const next = sessions.rotate(s);
    next.data.identity = identityFromTokens(next.data.auth.tokens());
    setCookie(res, next);
    const i = next.data.identity;
    log(`[auth] signed in: ${who(next)} (session ${tag(next)}); iss in callback ${iss ? "present" : "absent"}; identity from ${i.source}, claims ${i.claimNames.join(", ") || "(none)"}`);
    // Mosaic's session set-up starts now, while the browser loads the shell, so the first page waits less for it (F-109).
    // An app without a Mosaic model has none (F-158)
    if (mosaic) void asUser(next, async () => undefined).catch((e) => log(`[mosaic] set-up at sign-in failed (session ${tag(next)}): ${describe(e)}`));
    // Who is signed in, by name, for the top bar: one Library call, in the audit; the shell shows the ID until it is known
    void libraryUserId(next).catch((e) => log(`[library] name at sign-in not read (session ${tag(next)}): ${describe(e)}`));
    // Back to the clean root, so the code and state leave the address bar and the history.
    res.redirect(302, "/");
  }

  app.post("/auth/logout", async (req, res) => {
    const s = current(req);
    if (s) {
      const outcomes = await revokeTokens(oauth, s.data.auth);
      sessions.delete(s.id);
      log(`[auth] signed out: ${who(s)} (session ${tag(s)}); revocation ${outcomes.join(", ") || "not needed"}`);
    }
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    // The account menu's Change environment (D-042, spec 09): the same sign-out, ending on the welcome page's form, only
    // where the environment can change (the runtime's control, not hosted); otherwise the signed-out page, as before
    res.redirect(303, param(req, "then") === "environment" && envOffered() ? "/#environment" : "/signed-out");
  });

  app.get("/signed-out", (req, res) => {
    const lang = langOf(req);
    const ui = appConfig.ui[lang];
    res.type("html").send(page(lang, ui.signedOutTitle, `<p>${esc(ui.signedOutBody)}</p><p><a href="/">${esc(ui.signInAgain)}</a></p>`));
  });

  // The pages' visual effects (glow, blur, hover lifts, gradient fills, animations), a level from the app config: on by
  // default; `effects: false` (F-136) has the shell and the identity check mark <html data-effects="off"> and app.css turn
  // them off; `effects: "subtle"` (UX batch 4) marks "subtle": depth, feedback and short transitions, no blur or glow.
  // The welcome page keeps its own look (CS-D-042)
  const fxSetting = (appConfig as { effects?: boolean | "subtle" }).effects;
  const EFFECTS: boolean | "subtle" = fxSetting === false ? false : fxSetting === "subtle" ? "subtle" : true;
  // The shell's menu (F-222): the sidebar unless the app config says `nav: "top"`. And whether the app has anything to
  // approve: an action in the registry, the app's own or the kit's email action; the shell hides Approvals without one
  const NAV = shellNav((appConfig as { nav?: unknown }).nav);
  const APPROVALS = Object.keys(actions).length > 0;

  // Texts for the welcome page, before any login: app strings only, no user data.
  // With the environment control (D-042): which environment, the addresses used before, whether a change is offered
  // and whether none is set yet (the first start); hosts and addresses only. Whether the app has a Mosaic model and
  // anything to approve, as /api/me says them, so the page's strip names only the steps the app has (D-043 B 3)
  app.get("/api/welcome", (req, res) => {
    res.json({
      app: { brand: appConfig.brand, lang: langOf(req), langCookie: LANG_COOKIE, languages: appConfig.languages, uiAll: appConfig.ui, hosted: config.hosted, mosaic: Boolean(mosaic), approvals: APPROVALS },
      ...(environment ? { environment: welcomeEnvironment(environment) } : {}),
    });
  });

  function welcomeEnvironment(control: EnvironmentControl) {
    const url = control.current().url;
    const offered = envOffered();
    return { host: hostOf(url), recent: offered ? control.recent() : [], offered, needed: offered && url === undefined };
  }

  // A change of environment (D-042, spec 09), from the app's own page only, one at a time, checked before it is saved.
  // Without the control, or under PUBLIC_URL, the route is not there (404, as for any unknown address).
  const appOrigin = new URL(config.appBaseUrl).origin;
  /** The same-origin rule: the app's own Host; an Origin equal to the app's or, with none, Sec-Fetch-Site same-origin
   *  (a Sec-Fetch-Site that is there must say same-origin, even beside a matching Origin); a JSON body */
  const fromOwnPage = (req: Request) => {
    if (req.headers.host !== appHost) return false;
    const site = req.headers["sec-fetch-site"];
    const origin = req.headers.origin;
    if (site !== undefined && site !== "same-origin") return false;
    if (origin !== undefined ? origin !== appOrigin : site !== "same-origin") return false;
    return Boolean(req.is("application/json"));
  };
  /** The audit line of a change or a refusal (T124): `session` and `user` "server", since a change made before sign-in
   *  has no person, so it is in audit.jsonl and on nobody's audit page; hosts and codes only, never the text typed.
   *  The console says the same. A write that fails is logged by its class and never stops the route */
  const auditEnvironment = (entry: Record<string, string | number | undefined>, line: string) => {
    try {
      audit.write({ session: "server", user: "server", kind: "environment", ...entry });
    } catch (e) {
      log(`[environment] the audit line was not written (${e instanceof Error ? e.name : "error"})`);
    }
    log(`[environment] ${line}`);
  };
  app.post("/api/environment", async (req, res, next) => {
    const control = environment;
    if (!control || !envOffered()) return next();
    if (!fromOwnPage(req)) return res.status(403).json({ code: "origin" });
    const address = environmentUrl((req.body as { url?: unknown } | undefined)?.url);
    if (!address.ok) {
      // The text the rule refuses is never kept: its code only
      auditEnvironment({ action: "environment refused", code: "address" }, "refused an address (address)");
      return res.status(400).json({ code: "address" });
    }
    if (!control.claim()) return res.status(409).json({ code: "busy" });
    const url = address.url;
    // The lock stays held only once the switch is handed over; it releases it when the new server listens
    let handed = false;
    try {
      const now = control.current().url;
      if (now !== undefined && new URL(now).origin === url) return res.json({ same: true });
      const checked = await control.check(url);
      const host = new URL(url).host;
      if (!checked.ok) {
        const status: { status?: number } = checked.status !== undefined ? { status: checked.status } : {};
        auditEnvironment({ action: "environment refused", host, code: checked.code, ...status }, `refused ${host} (${checked.code}${checked.status !== undefined ? `, HTTP ${checked.status}` : ""})`);
        return res.status(502).json({ code: checked.code, ...status });
      }
      control.choose(url);
      handed = true;
      // The switch runs once the answer is out, or the browser gone: `close` fires either way, and has already fired
      // when the browser left during the check, so a dropped connection never leaves the choice saved and the lock held
      const go = () => {
        Promise.resolve()
          .then(() => control.switchTo(url))
          .catch((e: unknown) => {
            log(`[environment] the switch failed (${e instanceof Error ? e.name : "error"})`);
            control.release();
          });
      };
      if (res.destroyed || req.socket.destroyed) go();
      else res.once("close", go);
      // Written once the switch is handed over, so nothing here can leave the choice saved with no switch
      const from = hostOf(now) ?? "none";
      auditEnvironment({ action: "environment changed", from, to: host }, `changed from ${from} to ${host}`);
      res.json({ host });
    } catch (e) {
      // A fault of the server's own (the check or the save threw): a code only, never the error's words
      log(`[environment] change not made (${e instanceof Error ? e.name : "error"})`);
      if (!res.headersSent) res.status(500).json({ code: "failed" });
    } finally {
      if (!handed) control.release();
    }
  });

  app.get("/api/me", (req, res) => {
    const s = signedIn(req);
    if (!s) return res.status(401).json({ login: "/auth/login" });
    const lang = langOf(req);
    res.json({
      app: {
        brand: appConfig.brand,
        lang,
        langCookie: LANG_COOKIE,
        languages: appConfig.languages,
        ui: appConfig.ui[lang],
        uiAll: appConfig.ui,
        effects: EFFECTS,
        nav: NAV,
        approvals: APPROVALS,
        chatAvailable: Boolean(config.anthropicApiKey),
        emailDelivery: emailEnabled() ? config.emailDelivery : null,
        emailTestToMe: emailEnabled() && config.emailTestToMe,
        // false for an app without a Mosaic model (F-158): the pages then name the Strategy user, not who Mosaic runs as
        mosaic: Boolean(mosaic),
        // With the environment control only (D-042): the host the app is on, and whether it may change
        ...(environment ? { environment: { host: hostOf(environment.current().url), offered: envOffered() } } : {}),
      },
      user: s.data.identity,
      person: s.data.person?.name ?? null,
      mosaicUser: s.data.mosaic?.userId ?? null,
      // The Strategy user ID the app knows the person by: Mosaic's current_user, or Library's with no Mosaic model
      userId: (mosaic ? s.data.mosaic?.userId : s.data.libraryUserId) ?? null,
      tokenExpiresAt: s.data.auth.expiresAt ? new Date(s.data.auth.expiresAt).toISOString() : null,
    });
  });

  // --- Mosaic as the signed-in user

  /** A new session's Mosaic set-up while it runs: requests that arrive meanwhile (the first page and the shell's
   *  /api/drafts) wait for it instead of running their own (F-103, F-109) */
  const settingUp = new WeakMap<SessionData, Promise<MosaicContext>>();

  /** Runs fn with a Mosaic client that carries this session's access token; reads who Mosaic runs as, once. */
  async function asUser<T>(s: Session<SessionData>, fn: (client: Client, ctx: MosaicContext) => Promise<T>): Promise<T> {
    if (!mosaic) throw new Error("this app reads no Mosaic model (no mosaic in src/app.config.ts): read through h.library (F-158)");
    const m = mosaic;
    await ensureFreshToken(oauth, s.data.auth);
    return withMosaic(config.mosaicMcpUrl, s.data.auth, async (client) => {
      if (!s.data.mosaic) {
        const data = s.data;
        let setup = settingUp.get(data);
        if (!setup) {
          setup = (async () => {
            const projectId = projectValue(await callText(client, "get_projects", {}), m.project);
            const me = await mosaicUser(client, projectId, m.model);
            if (!me.value) throw new Error(`Mosaic current_user not available: ${me.error}`);
            // Every model the app reads, as one text with a heading per model when there are several (F-102)
            const { text: semantics, failed } = await readSemantics(client, m.project, appModels(m));
            data.mosaic = { userId: me.value, projectId, semantics };
            log(`[mosaic] session ${tag(s)} runs as ${me.value}; semantics ${semantics ? `${semantics.length} chars` : "not loaded"}${failed.map((f) => `; not loaded for "${f.model}": ${f.error}`).join("")}`);
            return data.mosaic;
          })();
          settingUp.set(data, setup);
          // Forgotten once settled: a failed set-up is tried again by the next request
          setup.then(() => settingUp.delete(data), () => settingUp.delete(data));
        }
        await setup;
      }
      return fn(client, s.data.mosaic!);
    });
  }

  // Column names follow this session's semantics: the same model can name them differently per session (F-033)
  const queries = (s: Session<SessionData>, client: Client, projectId: string, route: string) =>
    new SourcedQueries(
      client,
      projectId,
      (src) => audit.write({ session: tag(s), user: who(s), kind: "mosaic", route, sql: src.sql, rows: src.rows, ms: src.ms }),
      semanticColumns(s.data.mosaic?.semantics),
    );

  async function freshAccessToken(s: Session<SessionData>): Promise<string> {
    await ensureFreshToken(oauth, s.data.auth);
    const token = s.data.auth.tokens()?.access_token;
    if (!token) throw new LoginRequired("no access token");
    return token;
  }

  /** JSON API routes with the signed-in user's session; a Mosaic 401 after a refresh sends them back to the login. */
  function api(route: string, handler: (req: Request, res: Response, s: Session<SessionData>) => Promise<unknown>, opts: { timed?: boolean } = {}): express.RequestHandler {
    return async (req, res) => {
      const s = signedIn(req);
      if (!s) {
        res.status(401).json({ login: "/auth/login" });
        return;
      }
      try {
        const started = Date.now();
        const cold = opts.timed ? sessionCache(s).served++ === 0 : false;
        await handler(req, res, s);
        if (opts.timed) {
          const ms = Date.now() - started;
          const extra = (res.locals.timing ?? {}) as Record<string, unknown>;
          audit.write({ session: tag(s), user: who(s), kind: "page", route, action: `${route}: ${ms} ms${cold ? ", cold" : ""}${extra.cache ? `, ${String(extra.cache)}` : ""}`, ms, cold, ...extra });
        }
      } catch (e) {
        if (e instanceof LoginRequired) {
          log(`[auth] login required (session ${tag(s)}): ${e.message}`);
          s.data.auth.clearTokens();
          sessions.delete(s.id);
          if (!res.headersSent) res.status(401).json({ login: "/auth/login" });
          return;
        }
        log(`[${route}] failed as ${who(s)}: ${describe(e)}`);
        const message = e instanceof MosaicToolError ? `Mosaic (${e.tool}): ${e.message}` : describe(e);
        if (!res.headersSent) res.status(502).json({ error: message });
      }
    };
  }

  /** A session's Library user read while it runs: requests that arrive meanwhile wait for it instead of reading again */
  const readingUser = new WeakMap<SessionData, Promise<string>>();

  /** The person's Strategy user ID and full name as Library gives them (GET /api/sessions/userInfo), read once per session */
  function libraryUserId(s: Session<SessionData>): Promise<string> {
    const data = s.data;
    if (data.libraryUserId) return Promise.resolve(data.libraryUserId);
    let reading = readingUser.get(data);
    if (!reading) {
      reading = libraryFor(s, "me")
        .userInfo()
        .then((u) => {
          data.libraryUserId = u.id;
          if (u.fullName) data.person = { name: u.fullName };
          return u.id;
        });
      readingUser.set(data, reading);
      // Forgotten once settled: a failed read is tried again by the next request
      reading.then(() => readingUser.delete(data), () => readingUser.delete(data));
    }
    return reading;
  }

  /** Who owns the person's drafts and preferences: the Strategy user ID Mosaic runs as, read once per session with the
   *  person's token, or Library's in an app without a Mosaic model (F-158) */
  const userIdOf = async (s: Session<SessionData>): Promise<string> =>
    mosaic ? (s.data.mosaic?.userId ?? asUser(s, async (_client, ctx) => ctx.userId)) : libraryUserId(s);

  // Each person's preferences (kit v0.5.1), by their Strategy user ID, once the session has read it
  const prefsStore = new PrefsStore(join(config.dataDir, "prefs.json"));
  const prefsOf = async (s: Session<SessionData>) => {
    const id = await userIdOf(s);
    return { get: () => prefsStore.get(id), set: (values: Prefs) => prefsStore.set(id, values) };
  };
  const helpers: AppHelpers = { config, api, mosaic, asUser, userId: userIdOf, queries, freshAccessToken, library: (s, route) => libraryFor(s, route), approve: (s, id) => approve(s, id), cache: sessionCache, prefs: prefsOf, langOf, tag, who, drafts, audit };

  const prefRules = deps.appModule?.prefs;
  if (prefRules && Object.keys(prefRules).length) {
    app.get(
      "/api/prefs",
      api("prefs", async (_req, res, s) => {
        res.json({ prefs: declared((await prefsOf(s)).get(), prefRules) });
      }),
    );
    app.put(
      "/api/prefs",
      api("prefs", async (req, res, s) => {
        const checked = checkPrefs(req.body, prefRules);
        if ("error" in checked) return res.status(400).json({ error: checked.error });
        const saved = (await prefsOf(s)).set(checked.values);
        // the names set, never the values: a preference may say something about the person
        audit.write({ session: tag(s), user: who(s), kind: "prefs", action: "set", names: Object.keys(checked.values) });
        res.json({ prefs: declared(saved, prefRules) });
      }),
    );
  }

  deps.appModule?.routes?.(app, helpers);

  // What the shell needs at start-up besides /api/me: the sample questions, the demo's "today", the app's own values
  app.get(
    "/api/app",
    api("app", async (_req, res) => {
      const demoToday = (appConfig as { demoToday?: string }).demoToday ?? null;
      // writeBack: whether approvals can write rows here (DATABASE_URL set), so a page can say "saving is off" at start-up
      // strategyDashboard (kit v0.6, D-010): the Library dashboard the app embeds, only on the environment it signs in to
      const dashboard = embeddableDashboard((appConfig as { strategyDashboard?: DashboardSetting }).strategyDashboard, config.strategyBaseUrl);
      res.json({ today: demoToday, sampleQuestions: appConfig.assistant.sampleQuestions, writeBack: writeBack.enabled, ...(dashboard ? { strategyDashboard: dashboard } : {}), ...deps.appModule?.appInfo?.(helpers) });
    }),
  );

  // How the small Strategy login window of the embedded dashboard ended (kit v0.6, F-039): by Library's message or
  // closed, and that message's shape only, never a value, so the audit shows that no token came back
  app.post(
    "/api/embed/session",
    api("embed", async (req, res, s) => {
      const report = embedReport(req.body);
      if (!report) return res.status(400).json({ error: "bad request" });
      audit.write({ session: tag(s), user: who(s), kind: "embed", action: "library-login", ...report });
      res.json({ ok: true });
    }),
  );

  // MIA Assistant (P2): POST /api/chat with server-sent events, the conversation in the app session
  chatRoutes(app, helpers, deps.appModule);
  // Its conversation's folder, with the Agent SDK's transcripts, ends with the session (F-188): at sign-out, when a login
  // has to start again, and once the idle time has passed (main.ts sweeps the sessions nobody asks for again)
  sessions.onEnd((s) => endConversation(s, deps.workspaceRoot));

  // --- Strategy Library REST as the signed-in user: the session's token, the same as Mosaic's (F-065)

  /** Every call goes to the audit: method, path, status and time, never a header or a body. */
  const libraryFor = (s: Session<SessionData>, route: string) =>
    new LibraryClient(
      config.strategyBaseUrl,
      { token: () => freshAccessToken(s), refresh: () => refreshNow(oauth, s.data.auth) },
      (call) => audit.write({ session: tag(s), user: who(s), kind: "library", route, ...call }),
      deps.fetch,
    );

  /**
   * Sends an approved draft by Strategy's email service, as the signed-in user (D-015): to Strategy users only, by
   * their ID, and Strategy finds their addresses (F-068). "me" is the signed-in user, who must have an email address
   * in Strategy; the other recipients come from src/app.config.ts email.recipients. In test mode (MIA_EMAIL_TEST_TO_ME,
   * D-017) it goes to "me" only, whatever its recipients: "[TEST]" before the subject, the intended ones on its first line.
   */
  async function sendByStrategy(s: Session<SessionData>, draft: Draft, email: EmailOut): Promise<Delivery> {
    const lang = isLang(draft.lang) ? draft.lang : appConfig.defaultLanguage;
    const ui = appConfig.ui[lang];
    const library = libraryFor(s, "email");
    const test = config.emailTestToMe;
    const users = email.users ?? [];
    const intended = [...email.to.map((k) => recipientLabel(k, lang)), ...users.map((u) => u.label)].join(", ");
    const to = test ? [ME] : email.to;
    const userIds: string[] = test ? [] : users.map((u) => u.id);
    for (const key of to) {
      if (key === ME) {
        if (!s.data.library) {
          const me = await library.userInfo();
          s.data.library = { userId: me.id, email: await library.defaultEmailAddress(me.id) };
        }
        if (!s.data.library.email) throw new LibraryError(404, undefined, undefined, appConfig.ui[lang].noStrategyEmail);
        userIds.push(s.data.library.userId);
      } else {
        const r = recipients()[key];
        if (!r?.userIds.length) throw new LibraryError(400, undefined, undefined, `${appConfig.ui[lang].unknownRecipient}: ${key}`);
        userIds.push(...r.userIds);
      }
    }
    if (!userIds.length) throw new LibraryError(400, undefined, undefined, appConfig.ui[lang].unknownRecipient);
    if (!email.subject.trim() || !email.text.trim()) throw new LibraryError(400, undefined, undefined, appConfig.ui[lang].emailEmpty);
    const subject = test ? `${ui.emailTestPrefix} ${email.subject}` : email.subject;
    const content = test ? `${ui.emailIntended.replace("{to}", intended)}\n\n${email.text}` : email.text;
    await library.sendEmailToUsers({ userIds: [...new Set(userIds)], subject, content });
    const sentTo = test ? [recipientLabel(ME, lang)] : [...to.map((k) => recipientLabel(k, lang)), ...users.map((u) => u.label)];
    return { via: "strategy", to: sentTo.join(", "), ...(test ? { test: true, intended } : {}) };
  }

  // --- Drafts waiting for approval (rule 5, H3). Approving writes the draft to the outbox (var/outbox.jsonl); an
  // email action with MIA_EMAIL_DELIVERY=strategy is sent by Strategy first (D-015). Nothing else leaves the app.
  // Drafts belong to the Strategy user who asked for them (Mosaic current_user, or Library's user ID in an app without a
  // Mosaic model, F-158), so ownership survives a new login.

  // The owner is read with the user's token once per session, then reused: deciding a draft calls neither Mosaic nor Library.
  const owner = userIdOf;
  const sends = (a: ApprovalAction | undefined) => Boolean(a?.email) && config.emailDelivery === "strategy";
  const actionsFor = (lang: Lang) =>
    Object.fromEntries(Object.entries(actions).map(([id, a]) => [id, { label: a.label[lang], approved: a.approved?.[lang], editable: a.editable, clearable: a.clearable ?? [], sends: sends(a), testToMe: sends(a) && config.emailTestToMe, writes: Boolean(a.writeBack) && writeBack.enabled }]));

  app.get(
    "/api/drafts",
    api("drafts", async (req, res, s) => {
      res.json({ drafts: drafts.list(await owner(s)), actions: actionsFor(langOf(req, req.query.lang)), emailDelivery: emailEnabled() ? config.emailDelivery : null });
    }),
  );

  app.patch(
    "/api/drafts/:id",
    api("drafts", async (req, res, s) => {
      const me = await owner(s);
      const id = String(req.params.id);
      const draft = drafts.get(me, id);
      if (!draft || draft.status !== "pending") return res.status(404).json({ error: "draft not found or already decided" });
      const action = actions[draft.action];
      const patch = validEdit(req.body?.payload, action?.editable ?? {}, action?.clearable ?? []);
      if (typeof patch === "string") return res.status(400).json({ error: patch });
      const checked = action?.onEdit?.(patch, draft.payload, draft.lang, draft) ?? patch;
      if (typeof checked === "string") return res.status(400).json({ error: checked });
      const { payload, title } = isRetitled(checked) ? checked : { payload: checked, title: undefined };
      const edited = drafts.edit(me, id, payload, title);
      if (!edited) return res.status(404).json({ error: "draft not found or already decided" });
      audit.write({ session: tag(s), user: who(s), kind: "draft", action: "edited", draft: id, fields: Object.keys(patch) });
      res.json({ draft: edited });
    }),
  );

  /** Looks for a written row in Mosaic with the person's token, a few times, and notes when it showed (kit v0.4).
   *  The model may cache its data: the delay is measured, not assumed. Runs after the approval has answered. */
  function readBack(s: Session<SessionData>, me: string, draft: Draft, target: WriteBackTarget, written: Written): void {
    // A row is read back through Mosaic: an app without a Mosaic model has nowhere to look (F-158)
    if (!mosaic || !readBackAt.length) return;
    const sql = target.readBack?.(written.key);
    if (!sql) return;
    const started = Date.now();
    const note = drafts.get(me, draft.id)?.writeBack;
    void (async () => {
      for (const at of readBackAt) {
        await new Promise((r) => setTimeout(r, Math.max(0, at - (Date.now() - started))));
        try {
          const rows = await asUser(s, (client, ctx) => queries(s, client, ctx.projectId, "writeback").run(sql));
          if (rows.rows.length) {
            const ms = Date.now() - started;
            if (note) drafts.noteWriteBack(me, draft.id, { ...note, readBack: { visible: true, ms, at: new Date().toISOString() } });
            audit.write({ session: tag(s), user: who(s), kind: "writeback", action: "visible in Mosaic", draft: draft.id, table: written.table, key: written.key, ms });
            return;
          }
        } catch (e) {
          log(`[writeback] read-back of ${draft.id} failed: ${describe(e)}`);
          if (e instanceof LoginRequired) break;
        }
      }
      if (note) drafts.noteWriteBack(me, draft.id, { ...note, readBack: { visible: false, at: new Date().toISOString() } });
      audit.write({ session: tag(s), user: who(s), kind: "writeback", action: "not visible in Mosaic", draft: draft.id, table: written.table, key: written.key, ms: Date.now() - started });
    })();
  }

  // Approving: first the row an action writes (kit v0.4), then its email, and the draft is approved only once both are
  // accepted. A refused row leaves the draft pending with the database's message, or the action's own words (onRefused,
  // kit v0.5); a failed email leaves it pending with the row saved, and approving again sends the email and writes
  // nothing twice (ON CONFLICT DO NOTHING). The route and h.approve (a one-click save) run the same steps.
  const sending = new Set<string>();
  async function approve(s: Session<SessionData>, id: string): Promise<Approval> {
    const me = await owner(s);
    const pending = drafts.pending(me, id);
    if (!pending) return { ok: false, status: 404, error: "draft not found or already decided" };
    if (sending.has(id)) return { ok: false, status: 409, error: "already being sent" };
    const action = actions[pending.action];
    const lang = isLang(pending.lang) ? pending.lang : appConfig.defaultLanguage;
    const ui = appConfig.ui[lang];
    sending.add(id);
    try {
      let written: Written | undefined;
      if (action?.writeBack && writeBack.enabled) {
        const at = new Date().toISOString();
        try {
          written = await writeBack.write(action.writeBack, pending, { userId: me, at });
        } catch (e) {
          const message = safeMessage(e);
          // The action's words for the refusal, if it has any; a failing hook leaves the kit's answer
          const said = await Promise.resolve()
            .then(() => action.onRefused?.({ draft: pending, lang, s, h: helpers, message }))
            .catch((err: unknown) => {
              log(`[writeback] onRefused of ${pending.action} failed: ${describe(err)}`);
              return undefined;
            });
          audit.write({ session: tag(s), user: who(s), kind: "writeback", action: "refused", draft: id, table: action.writeBack.table, message, ...(said ? { words: said.error, ...(said.conflict ? { conflict: true } : {}) } : {}) });
          log(`[writeback] ${id} by ${who(s)} not written: ${message}`);
          if (said?.close && drafts.decide(me, id, "rejected")) {
            audit.write({ session: tag(s), user: who(s), kind: "draft", action: "rejected", draft: id, proposal: pending.action, outbox: false, reason: said.reason ?? said.error });
          }
          if (said) return { ok: false, status: said.status ?? (said.conflict ? 409 : 502), error: said.error, ...(said.conflict ? { conflict: true } : {}), ...(said.close ? { closed: true } : {}) };
          return { ok: false, status: 502, error: `${ui.writeBackFailed}: ${message}` };
        }
        audit.write({ session: tag(s), user: who(s), kind: "writeback", action: written.inserted ? "inserted" : "already there", draft: id, table: written.table, key: written.key, ms: written.ms, ...(written.rows > 1 ? { rows: written.rows, insertedRows: written.insertedRows } : {}) });
        drafts.noteWriteBack(me, id, { table: written.table, key: written.key, at: pending.writeBack?.at ?? at, inserted: written.inserted || Boolean(pending.writeBack?.inserted), ...(written.rows > 1 ? { rows: written.rows } : {}) });
      }
      let delivery: Delivery = { via: "simulated" };
      if (action?.email && sends(action)) {
        try {
          delivery = await sendByStrategy(s, pending, action.email(pending));
        } catch (e) {
          if (!(e instanceof LibraryError)) throw e;
          audit.write({ session: tag(s), user: who(s), kind: "draft", action: "send-failed", draft: id, proposal: pending.action, status: e.status, code: e.code, ticketId: e.ticketId });
          log(`[drafts] send failed ${id} by ${who(s)}: ${e.message}`);
          return { ok: false, status: 502, error: written ? `${ui.savedEmailNotSent}: ${e.message}` : e.message };
        }
      }
      const draft = drafts.decide(me, id, "approved", delivery);
      if (!draft) return { ok: false, status: 404, error: "draft not found or already decided" };
      audit.write({ session: tag(s), user: who(s), kind: "draft", action: draft.status, draft: draft.id, proposal: draft.action, outbox: true, via: delivery.via, ...(delivery.to ? { sentTo: delivery.to } : {}), ...(delivery.test ? { test: true, intended: delivery.intended } : {}), ...(written ? { table: written.table, key: written.key } : {}) });
      log(`[drafts] approved ${draft.id} by ${who(s)}, ${written ? `${written.rows > 1 ? `${written.rows} rows` : "row"} in ${written.table}, ` : ""}${delivery.via === "strategy" ? `sent by Strategy email${delivery.test ? " as a test to the approver" : ""}` : "outbox only"}`);
      if (written && action?.writeBack) readBack(s, me, draft, action.writeBack, written);
      // The app's own follow-up (kit v0.5): the approval stands whatever it does
      await Promise.resolve()
        .then(() => action?.onApproved?.({ draft, lang, s, h: helpers, ...(written ? { written } : {}) }))
        .catch((e: unknown) => log(`[drafts] onApproved of ${draft.action} failed: ${describe(e)}`));
      return { ok: true, status: 200, draft, ...(written ? { written } : {}) };
    } finally {
      sending.delete(id);
    }
  }

  app.post(
    "/api/drafts/:id/approve",
    api("drafts", async (req, res, s) => {
      const out = await approve(s, String(req.params.id));
      if (out.ok) return res.json({ draft: out.draft });
      res.status(out.status).json({ error: out.error, ...(out.conflict ? { conflict: true } : {}), ...(out.closed ? { closed: true } : {}) });
    }),
  );

  app.post(
    "/api/drafts/:id/reject",
    api("drafts", async (req, res, s) => {
      const draft = drafts.decide(await owner(s), String(req.params.id), "rejected");
      if (!draft) return res.status(404).json({ error: "draft not found or already decided" });
      audit.write({ session: tag(s), user: who(s), kind: "draft", action: draft.status, draft: draft.id, proposal: draft.action, outbox: false });
      log(`[drafts] rejected ${draft.id} by ${who(s)}`);
      res.json({ draft });
    }),
  );

  // A test email to the signed-in person, prepared by the app with no model (P6): it waits in Approvals like any draft
  app.post(
    "/api/email/test",
    api("email", async (req, res, s) => {
      if (!emailEnabled()) return res.status(404).json({ error: "this app has no email" });
      const draft = drafts.add(testEmail(await owner(s), langOf(req, req.body?.lang)));
      audit.write({ session: tag(s), user: who(s), kind: "draft", action: "created", draft: draft.id, author: draft.author, proposes: draft.action, title: draft.title });
      res.json({ draft });
    }),
  );

  // --- The audit trail, each person's own entries only

  app.get(
    "/api/audit",
    api("audit", async (_req, res, s) => {
      res.json({ entries: audit.readFor(await owner(s)) });
    }),
  );

  // An export of a list on screen (F-139): the shell made the file in the browser from rows it already held; the audit
  // keeps the page and the row count, never the data
  app.post(
    "/api/audit/export",
    api("audit", async (req, res, s) => {
      const page = String(req.body?.page ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
      const rows = Number(req.body?.rows);
      if (!page || !Number.isInteger(rows) || rows < 0 || rows > 1_000_000) return res.status(400).json({ error: "page and rows are needed" });
      audit.write({ session: tag(s), user: who(s), kind: "export", page, rows });
      res.json({ ok: true });
    }),
  );

  // --- Identity check (H1): the identity golden question run with the signed-in user's own token. In an app without a
  // Mosaic model (F-158): who Library says the token belongs to, read now with the same token

  app.get("/api/identity-check", async (req, res) => {
    const s = signedIn(req);
    if (!s) return res.status(401).json({ login: "/auth/login" });
    try {
      await ensureFreshToken(oauth, s.data.auth);
      if (!mosaic) {
        // A check, read fresh: it answers and keeps nothing in the session (the session's own ID comes from libraryUserId)
        const started = Date.now();
        const u = await libraryFor(s, "check").userInfo();
        log(`[check] Library user: ${u.id} (${Date.now() - started} ms)`);
        return res.json({ library: { userId: u.id, name: u.fullName ?? null }, durationMs: Date.now() - started });
      }
      const questionId = deps.identityQuestion ?? identityCheckQuestion();
      if (!questionId) throw new Error("the app reads a Mosaic model but has no identity question (identityCheckQuestion in src/app.config.ts)");
      const project = mosaic.project;
      const result = await withMosaic(config.mosaicMcpUrl, s.data.auth, (client) =>
        runIdentityCheck(client, {
          golden,
          questionId,
          project,
          testUsers: appConfig.testUsers,
        }),
      );
      const mu = result.mosaicUser;
      log(`[check] Mosaic current_user: ${mu.value ? `${mu.value} (${mu.sql})` : `not available (${mu.error})`}`);
      log(`[check] ${result.questionId} as ${mu.value ?? who(s)}: ${result.numbers.join(" ") || "(no numbers)"} → ${result.matchedUsers.join(", ") || "no match"} (${result.durationMs} ms)`);
      res.json(result);
    } catch (e) {
      if (e instanceof LoginRequired) {
        log(`[auth] login required (session ${tag(s)}): ${e.message}`);
        s.data.auth.clearTokens();
        sessions.delete(s.id);
        return res.status(401).json({ login: "/auth/login" });
      }
      log(`[check] failed as ${who(s)}: ${describe(e)}`);
      const message = e instanceof MosaicToolError ? `Mosaic (${e.tool}): ${e.message}` : describe(e);
      res.status(502).json({ error: message });
    }
  });

  // Page assets (styles, scripts): no data in them, so they are served without a session.
  app.use("/assets", express.static(join(PUBLIC_DIR, "assets"), { index: false, fallthrough: false }));

  return app;
}
