// Strategy login: OAuth through Strategy Library, with the auth() flow of @modelcontextprotocol/sdk
// (discovery, dynamic registration, PKCE S256, resource indicator, refresh).
// One client registration per server process; one SessionAuth (OAuthClientProvider) per app session.
// Tokens, the client secret, PKCE verifiers and codes live only in this process's memory:
// never logged, sent to the browser, put in a prompt or written to disk.
import { randomBytes } from "node:crypto";
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { mask } from "../config.js";

const REFRESH_MARGIN_MS = 60_000;

/** The user must sign in (again): no tokens, or they can no longer be refreshed. */
export class LoginRequired extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "LoginRequired";
  }
}

/** The callback cannot complete this login. The message is safe to show. */
export class LoginFailed extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "LoginFailed";
  }
}

export interface StrategyOAuthOptions {
  mcpUrl: string;
  redirectUri: string;
  clientName: string;
  clientId?: string | undefined;
  log?: (line: string) => void;
}

/** State shared by all sessions of this process: the client registration and the discovery result. */
export class StrategyOAuth {
  client: OAuthClientInformationMixed | undefined;
  discovery: OAuthDiscoveryState | undefined;
  readonly clientMetadata: OAuthClientMetadata;

  constructor(readonly options: StrategyOAuthOptions) {
    // Confidential client: the server accepts only client_secret_post (findings F-012).
    this.clientMetadata = {
      client_name: options.clientName,
      redirect_uris: [options.redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    };
    if (options.clientId) this.client = { client_id: options.clientId };
  }

  log(line: string): void {
    (this.options.log ?? console.log)(`[auth] ${line}`);
  }

  get issuer(): string | undefined {
    return this.discovery?.authorizationServerMetadata?.issuer;
  }

  get revocationEndpoint(): string | undefined {
    const m = this.discovery?.authorizationServerMetadata;
    return m && "revocation_endpoint" in m && m.revocation_endpoint ? String(m.revocation_endpoint) : undefined;
  }

  newSession(): SessionAuth {
    return new SessionAuth(this);
  }
}

export class SessionAuth implements OAuthClientProvider {
  private _tokens: OAuthTokens | undefined;
  private _verifier: string | undefined;
  private _state: string | undefined;
  expiresAt: number | undefined;
  authorizationUrl: URL | undefined;

  constructor(private readonly shared: StrategyOAuth) {}

  get redirectUrl(): string {
    return this.shared.options.redirectUri;
  }

  get clientMetadata(): OAuthClientMetadata {
    return this.shared.clientMetadata;
  }

  state(): string {
    this._state = randomBytes(32).toString("base64url");
    return this._state;
  }

  get pendingState(): string | undefined {
    return this._state;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.shared.client;
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    const isNew = info.client_id !== this.shared.client?.client_id;
    this.shared.client = info;
    if (isNew) {
      const secret = "client_secret" in info && info.client_secret ? "issued" : "not issued";
      const method = "token_endpoint_auth_method" in info ? info.token_endpoint_auth_method : undefined;
      const uris = "redirect_uris" in info ? info.redirect_uris.join(" ") : "";
      this.shared.log(
        `client registered: client_id ${mask(info.client_id)}, client_secret ${secret}, token_endpoint_auth_method ${method ?? "(absent)"}, redirect_uris ${uris}; fields ${Object.keys(info).join(", ")}`,
      );
    }
  }

  tokens(): OAuthTokens | undefined {
    return this._tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    this._tokens = tokens;
    this.expiresAt = tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined;
    const fields = Object.keys(tokens).filter((k) => k !== "issuer");
    this.shared.log(`tokens saved: fields ${fields.join(", ")}; expires_in ${tokens.expires_in ?? "(absent)"}; scope "${tokens.scope ?? ""}"`);
  }

  get signedIn(): boolean {
    return Boolean(this._tokens?.access_token);
  }

  /** Starts from a stored refresh token (scripts, D-002): call refreshNow() before using the session. */
  restoreRefreshToken(refreshToken: string, issuer: string): void {
    this._tokens = { access_token: "", token_type: "Bearer", refresh_token: refreshToken, issuer };
    this.expiresAt = 0;
  }

  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }

  saveCodeVerifier(verifier: string): void {
    this._verifier = verifier;
  }

  codeVerifier(): string {
    if (!this._verifier) throw new LoginFailed("no login in progress for this session");
    return this._verifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.shared.discovery = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.shared.discovery;
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery"): void {
    if (scope === "all" || scope === "tokens") this.clearTokens();
    if (scope === "all" || scope === "verifier") this.clearPending();
    if (scope === "all" || scope === "discovery") this.shared.discovery = undefined;
    if (scope === "all" || scope === "client") this.shared.client = undefined;
  }

  clearPending(): void {
    this._verifier = undefined;
    this._state = undefined;
    this.authorizationUrl = undefined;
  }

  clearTokens(): void {
    this._tokens = undefined;
    this.expiresAt = undefined;
  }
}

/** Starts a login: registers the client if needed and returns the Strategy authorization URL. */
export async function beginLogin(oauth: StrategyOAuth, session: SessionAuth): Promise<URL> {
  const result = await auth(session, { serverUrl: oauth.options.mcpUrl });
  if (result !== "REDIRECT" || !session.authorizationUrl) throw new LoginFailed("the authorization server did not start the login");
  return session.authorizationUrl;
}

/** RFC 9207: an iss in the callback must be the issuer. The server does not send it (F-012), and our callback serves only this issuer. */
export function issMatches(received: string | undefined, issuer: string | undefined): boolean {
  if (received === undefined) return true;
  return issuer !== undefined && received === issuer;
}

/** Completes a login from the callback parameters: state and iss checks, then the code exchange. */
export async function finishLogin(
  oauth: StrategyOAuth,
  session: SessionAuth,
  params: { code: string | undefined; state: string | undefined; iss: string | undefined },
): Promise<void> {
  if (!session.pendingState) throw new LoginFailed("no login in progress for this session");
  if (params.state !== session.pendingState) throw new LoginFailed("the state parameter does not match");
  if (!issMatches(params.iss, oauth.issuer)) throw new LoginFailed("the iss parameter does not match the issuer");
  if (!params.code) throw new LoginFailed("the authorization code is missing");
  try {
    const result = await auth(session, { serverUrl: oauth.options.mcpUrl, authorizationCode: params.code });
    if (result !== "AUTHORIZED") throw new LoginFailed("the code exchange failed");
  } finally {
    session.clearPending();
  }
}

/** Refreshes the access token now with the session's refresh token. On failure the tokens are dropped. */
export async function refreshNow(oauth: StrategyOAuth, session: SessionAuth): Promise<void> {
  if (!session.tokens()?.refresh_token) throw new LoginRequired("no refresh token");
  let result: string;
  try {
    result = await auth(session, { serverUrl: oauth.options.mcpUrl });
  } catch (e) {
    session.clearTokens();
    throw new LoginRequired(`refresh failed (${e instanceof Error ? `${e.name}: ${e.message.slice(0, 200)}` : "error"})`);
  }
  // auth() starts a new authorization when the refresh fails with a server error.
  if (result !== "AUTHORIZED") {
    session.clearTokens();
    session.clearPending();
    throw new LoginRequired("refresh failed");
  }
}

/** Refreshes the access token when it expires within a minute. */
export async function ensureFreshToken(oauth: StrategyOAuth, session: SessionAuth): Promise<void> {
  if (!session.signedIn) throw new LoginRequired("not signed in");
  if (session.expiresAt === undefined || session.expiresAt - Date.now() > REFRESH_MARGIN_MS) return;
  await refreshNow(oauth, session);
  oauth.log("access token refreshed before expiry");
}

/**
 * Asks the server to revoke the session's tokens (RFC 7009), then forgets them. Best effort: with no client
 * secret, /collaboration/revoke answers 401 (findings F-020), so in practice the tokens are only dropped here.
 */
export async function revokeTokens(oauth: StrategyOAuth, session: SessionAuth): Promise<string[]> {
  const endpoint = oauth.revocationEndpoint;
  const client = oauth.client;
  const tokens = session.tokens();
  const outcomes: string[] = [];
  if (endpoint && client && tokens) {
    for (const [hint, token] of [
      ["refresh_token", tokens.refresh_token],
      ["access_token", tokens.access_token],
    ] as const) {
      if (!token) continue;
      const body = new URLSearchParams({ token, token_type_hint: hint, client_id: client.client_id });
      if ("client_secret" in client && client.client_secret) body.set("client_secret", client.client_secret);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        outcomes.push(`${hint} ${res.status}`);
      } catch {
        outcomes.push(`${hint} failed`);
      }
    }
  }
  session.clearTokens();
  session.clearPending();
  return outcomes;
}

export interface Identity {
  source: "id_token" | "access_token" | "none";
  name: string | undefined;
  username: string | undefined;
  email: string | undefined;
  subject: string | undefined;
  claimNames: string[];
}

function jwtClaims(token: string | undefined): Record<string, unknown> | undefined {
  const parts = token?.split(".");
  if (!parts || parts.length !== 3 || !parts[1]) return undefined;
  try {
    const v: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function text(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

/**
 * Who signed in, from the token contents: there is no userinfo endpoint (F-012).
 * The id_token comes straight from the token endpoint over TLS, so it is read without a signature check
 * (there is no jwks_uri). Only these display claims and the claim names leave this function, never a token.
 */
export function identityFromTokens(tokens: OAuthTokens | undefined): Identity {
  for (const source of ["id_token", "access_token"] as const) {
    const claims = jwtClaims(tokens?.[source]);
    if (claims) {
      return {
        source,
        name: text(claims.name),
        username: text(claims.preferred_username) ?? text(claims.username) ?? text(claims.upn),
        email: text(claims.email),
        subject: text(claims.sub),
        claimNames: Object.keys(claims),
      };
    }
  }
  return { source: "none", name: undefined, username: undefined, email: undefined, subject: undefined, claimNames: [] };
}
