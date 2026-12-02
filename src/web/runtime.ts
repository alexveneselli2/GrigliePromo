// The web app's runtime (D-042, spec 09, F-224): it holds the live server, config, OAuth, session store and app, and
// restarts them in-process when the person chooses another Strategy environment, with no process exit.
//   start-up: the address is the chosen one (environment.json in the data folder), then STRATEGY_BASE_URL, then none;
//             under PUBLIC_URL STRATEGY_BASE_URL only, the file never read, and no change offered.
//   a change: every session signed out (its tokens revoked at the old environment where that is done within 3 s, and
//             dropped from memory at once), the server closed with its open connections, then a new config, OAuth and
//             session store on the new address, listening on the same host and port. The data folder's stores, the
//             write-back database and the golden questions are made once and kept.
// Nothing here runs on import; src/web/main.ts calls startWeb.
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import type express from "express";
import { appConfig } from "../app.config.js";
import { DraftStore } from "../approvals/drafts.js";
import { AuditLog } from "../audit.js";
import { withEnvironment, type Config } from "../config.js";
import { loadGolden, type Golden } from "../evals/golden.js";
import { revokeTokens, StrategyOAuth } from "../mosaic/oauth.js";
import { databaseFor, type Database } from "../writeback/writeback.js";
import { checkStrategy, environmentUrl, resolveEnvironment, type EnvironmentStore } from "./environment.js";
import { createApp, SESSION_IDLE_MS, type AppDeps, type AppModule, type EnvironmentControl, type SessionData } from "./server.js";
import { SessionStore } from "./session.js";

/** How long a change waits for the old environment's revocations before it signs the sessions out anyway */
export const REVOKE_WAIT_MS = 3000;

export interface WebOptions {
  /** the web settings (`loadWebSettings`): STRATEGY_BASE_URL there is only the proposed default, unless hosted */
  settings: Config;
  /** environment.json in the data folder: the choice and the addresses used before */
  store: EnvironmentStore;
  log?: (line: string) => void;
  /** for the check of a typed address and the Library REST calls; tests pass a fake Strategy */
  fetch?: typeof fetch;
  appModule?: AppModule;
  /** what ends the process when the server cannot listen again after a change; process.exit by default */
  exit?: (code: number) => void;
  /** what each app is built with besides the runtime's own; tests pass their own model, golden questions or folders */
  deps?: Partial<Omit<AppDeps, "config" | "oauth" | "sessions" | "environment" | "appModule" | "fetch" | "log">>;
}

/** What is live now: replaced whole at each change */
export interface WebCurrent {
  config: Config;
  oauth: StrategyOAuth;
  sessions: SessionStore<SessionData>;
  app: express.Express;
  server: Server;
}

export interface WebRuntime {
  /** the server's environment control (T120's), its one-change lock included */
  control: EnvironmentControl;
  current(): WebCurrent;
  /** closes the server and frees its port (tests) */
  stop(): Promise<void>;
}

function listen(app: express.Express, port: number, host: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer(app);
    const failed = (e: Error) => reject(e);
    server.once("error", failed);
    server.listen(port, host, () => {
      server.off("error", failed);
      resolve(server);
    });
  });
}

/** Stops taking connections, ends the open ones (keep-alive sockets and streams included) and waits until the port is free */
function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

const errorName = (e: unknown) => (e instanceof Error ? e.name : "error");

/** Starts the web app on the address the settings and the data folder give, and keeps it restartable on another. */
export async function startWeb(options: WebOptions): Promise<WebRuntime> {
  const { settings, store } = options;
  const log = options.log ?? console.log;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const settingsUrl = settings.strategyBaseUrl || undefined;
  // Under PUBLIC_URL the file is not read: the operator fixes the address
  const resolved = resolveEnvironment({ hosted: settings.hosted, settingsUrl, chosen: settings.hosted ? undefined : store.chosen() });

  // Made once and kept across changes: the data folder's stores, the write-back database, the golden questions
  const extra = options.deps ?? {};
  const golden: Golden = extra.golden ?? loadGolden();
  const drafts = extra.drafts ?? new DraftStore(join(settings.dataDir, "approvals.json"), join(settings.dataDir, "outbox.jsonl"));
  const audit = extra.audit ?? new AuditLog(join(settings.dataDir, "audit.jsonl"));
  const database: Database | undefined = extra.database ?? (settings.databaseUrl ? databaseFor(settings.databaseUrl) : undefined);

  let live = { url: resolved.url, source: resolved.source };
  let held = false;
  let stopped = false;

  const control: EnvironmentControl = {
    // The live address, not the file's: the route saves the choice before the switch, and the page waits until
    // /api/welcome names the new host, which it may do only once the new server answers
    current: () => ({ ...live }),
    recent: () => (resolved.offered ? store.recent() : []),
    offered: resolved.offered,
    claim() {
      if (held) return false;
      held = true;
      return true;
    },
    release() {
      held = false;
    },
    check: (url) => checkStrategy(url, fetchImpl),
    choose: (url) => store.choose(url, live.url),
    switchTo: (url) => switchTo(url),
  };

  function build(url: string | undefined): Omit<WebCurrent, "server"> {
    const config = withEnvironment(settings, url, settingsUrl);
    const oauth = new StrategyOAuth({
      mcpUrl: config.mosaicMcpUrl,
      redirectUri: config.oauthRedirectUri,
      clientName: appConfig.oauthClientName,
      clientId: config.oauthClientId,
      log: options.log,
    });
    const sessions = new SessionStore<SessionData>(SESSION_IDLE_MS);
    const app = createApp({
      ...extra,
      config,
      oauth,
      sessions,
      golden,
      drafts,
      audit,
      ...(database ? { database } : {}),
      ...(options.appModule ? { appModule: options.appModule } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      log,
      environment: control,
    });
    return { config, oauth, sessions, app };
  }

  const first = build(resolved.url);
  let now: WebCurrent = { ...first, server: await listen(first.app, first.config.port, first.config.listenHost) };

  /** Every live session signed out: each revocation started (it reads the tokens before its first await), then every
   *  session's tokens and pending login dropped at once, so a page's run in flight finds no token at its next call;
   *  the revocations raced against one timer; every session deleted either way, which runs its onEnd (F-188). */
  async function signEveryoneOut(old: WebCurrent): Promise<void> {
    const sessions = old.sessions.sweep();
    const revocations = sessions.map((s) => revokeTokens(old.oauth, s.data.auth).catch(() => []));
    for (const s of sessions) {
      s.data.auth.clearTokens();
      s.data.auth.clearPending();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, REVOKE_WAIT_MS);
    });
    await Promise.race([Promise.allSettled(revocations), waited]);
    clearTimeout(timer);
    for (const s of sessions) old.sessions.delete(s.id);
  }

  async function switchTo(url: string): Promise<void> {
    const next = environmentUrl(url);
    if (!next.ok || !resolved.offered || stopped) throw new Error("No change of environment here");
    const old = now;
    const from = live.url;
    await signEveryoneOut(old);
    await close(old.server);
    // A session made while the revocations ran (a login started on the old server) ends too
    for (const s of old.sessions.sweep()) old.sessions.delete(s.id);
    try {
      const built = build(next.url);
      const server = await listen(built.app, old.config.port, old.config.listenHost);
      now = { ...built, server };
      live = { url: next.url, source: "chosen" };
    } catch (e) {
      // Never a live process with no server: the choice is saved, so the next start is on the new address
      log(`[environment] cannot listen on ${old.config.listenHost}:${old.config.port} after the change (${errorName(e)})`);
      exit(1);
      return;
    }
    control.release();
    log(`[environment] restarted on ${new URL(next.url).host}${from ? `, from ${new URL(from).host}` : ""}; every session signed out`);
  }

  return {
    control,
    current: () => now,
    async stop() {
      stopped = true;
      await close(now.server);
    },
  };
}

