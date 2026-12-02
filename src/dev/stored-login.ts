// Stored logins of test users, for development scripts only (D-002). The web app never imports this.
// The refresh token lives in the macOS Keychain, or on Linux in the kernel keyring (F-250); access tokens obtained from it stay in memory.
// Windows has no store yet: there, scripts and evals cannot act as a test user (kit roadmap).
import { appConfig } from "../app.config.js";
import type { Config } from "../config.js";
import { LibraryClient, type LibraryCall } from "../mosaic/library.js";
import { ensureFreshToken, LoginRequired, refreshNow, StrategyOAuth, type SessionAuth } from "../mosaic/oauth.js";
import { keychainDelete, keychainLoad, keychainSave, secretStoreName } from "./keychain.js";

export { secretStoreName };

// One Keychain service per app, so two MIA apps on the same computer keep their stored logins apart
const SERVICE = appConfig.keychainService;

export interface StoredLogin {
  refreshToken: string;
  clientId: string;
  issuer: string;
  /** Strategy user ID at login: Mosaic's current_user, or Library's in an app without a Mosaic model (the same ID, F-065, F-158) */
  userId: string | undefined;
  loginAt: string;
  refreshedAt: string;
}

const account = (config: Config, user: string) => `${new URL(config.strategyBaseUrl).host}/${user}`;

export function saveLogin(config: Config, user: string, login: StoredLogin): void {
  keychainSave(SERVICE, account(config, user), JSON.stringify(login));
}

export function loadLogin(config: Config, user: string): StoredLogin | undefined {
  const raw = keychainLoad(SERVICE, account(config, user));
  return raw ? (JSON.parse(raw) as StoredLogin) : undefined;
}

export function forgetLogin(config: Config, user: string): boolean {
  return keychainDelete(SERVICE, account(config, user));
}

export function newOAuth(config: Config, redirectUri: string, log?: (line: string) => void): StrategyOAuth {
  return new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri, clientName: appConfig.oauthClientName, log });
}

/** The stored login of a test user as a signed-in session: refreshes now and stores the new refresh token. */
export async function sessionFor(
  config: Config,
  user: string,
  log: (line: string) => void = () => {},
): Promise<{ oauth: StrategyOAuth; session: SessionAuth; stored: StoredLogin; rotated: boolean }> {
  const stored = loadLogin(config, user);
  if (!stored) throw new Error(`no stored login for ${user}: run npm run login -- --user ${user}`);
  const oauth = newOAuth(config, config.oauthRedirectUri, log);
  oauth.client = { client_id: stored.clientId, issuer: stored.issuer };
  const session = oauth.newSession();
  session.restoreRefreshToken(stored.refreshToken, stored.issuer);
  await refreshNow(oauth, session);
  const next = session.tokens()?.refresh_token ?? stored.refreshToken;
  const rotated = next !== stored.refreshToken;
  const updated = { ...stored, refreshToken: next, refreshedAt: new Date().toISOString() };
  try {
    saveLogin(config, user, updated);
  } catch (e) {
    // A rotated refresh token must be stored, or the next run has none. Otherwise only refreshedAt is lost.
    if (rotated) throw e;
    log(`[login] ${user}: refreshedAt not updated in the ${secretStoreName()} (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`);
  }
  return { oauth, session, stored: updated, rotated };
}

/**
 * The Library REST client on a script's session (F-065): the session's own access token in X-MSTR-AuthToken, refreshed
 * when it is about to expire and once on a 401. Each refresh ends the previous access token (F-062): a script keeps one
 * session for all its calls. The token never leaves the request headers.
 */
export function libraryFor(config: Config, oauth: StrategyOAuth, session: SessionAuth, onCall?: (call: LibraryCall) => void, fetchImpl?: typeof fetch): LibraryClient {
  const auth = {
    token: async () => {
      await ensureFreshToken(oauth, session);
      const token = session.tokens()?.access_token;
      if (!token) throw new LoginRequired("no access token");
      return token;
    },
    refresh: () => refreshNow(oauth, session),
  };
  return new LibraryClient(config.strategyBaseUrl, auth, onCall, fetchImpl);
}
