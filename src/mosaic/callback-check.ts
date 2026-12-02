// Credential-less check of an OAuth callback: does the Strategy Library authorization server accept this redirect URI?
// It builds the authorization URL as the app's login does (registration, PKCE S256, resource indicator), then follows
// the redirects by hand with no cookie and stops at the login page. Nobody signs in, so no code and no token are issued.
// A hosted app's callback is registered by a Strategy administrator and can disappear (findings F-032, F-034).
import { mask } from "../config.js";
import { beginLogin, StrategyOAuth } from "./oauth.js";

export type CallbackVerdict = "accepted" | "rejected" | "unclear";

export interface CallbackResult {
  verdict: CallbackVerdict;
  reason: string;
  /** each response: status and address without its query (the query carries the state and the PKCE challenge) */
  hops: string[];
}

export interface CallbackCheck extends CallbackResult {
  redirectUri: string;
  /** masked */
  clientId: string;
}

const MAX_HOPS = 6;
const TIMEOUT_MS = 15_000;

const bare = (u: URL) => `${u.origin}${u.pathname}`;

function oauthError(body: string): { error: string; description: string } | undefined {
  try {
    const v = JSON.parse(body) as { error?: unknown; error_description?: unknown };
    if (typeof v.error !== "string") return undefined;
    return { error: v.error, description: typeof v.error_description === "string" ? v.error_description : "" };
  } catch {
    return undefined;
  }
}

/** Follows the authorization redirects until the login page, the callback or an error. */
export async function followAuthorization(start: URL, redirectUri: string, fetchFn: typeof fetch = fetch): Promise<CallbackResult> {
  const callback = bare(new URL(redirectUri));
  const hops: string[] = [];
  let url = start;
  for (let i = 0; i < MAX_HOPS; i++) {
    const res = await fetchFn(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    hops.push(`${res.status} ${bare(url)}`);
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      const next = new URL(location, url);
      // The server redirects only to a callback it accepts, even to report another error.
      if (bare(next) === callback) {
        const error = next.searchParams.get("error");
        return { verdict: "accepted", reason: error ? `back to the callback with error ${error}` : "back to the callback", hops };
      }
      if (/login/i.test(next.pathname)) return { verdict: "accepted", reason: `login page ${bare(next)}`, hops };
      // Library answers a redirect URI it refuses with a 400 at its own /oauth2/authorize (F-016, F-031, F-034). A
      // redirect from there to anything but the callback means it took the redirect URI and moved on to sign the person
      // in: its login page (F-017), or the company's identity provider through SAML or OIDC, whose address need not say
      // "login" (F-160)
      if (/\/oauth2\/authorize$/.test(url.pathname)) return { verdict: "accepted", reason: `sign-in at ${bare(next)}`, hops };
      url = next;
      continue;
    }
    if (res.ok && /login/i.test(url.pathname)) return { verdict: "accepted", reason: `login page ${bare(url)}`, hops };
    const error = oauthError((await res.text()).slice(0, 2000));
    if (error && /redirect_uri/i.test(`${error.error} ${error.description}`)) {
      return { verdict: "rejected", reason: `${error.error}: ${error.description}`, hops };
    }
    const type = res.headers.get("content-type")?.split(";")[0];
    return { verdict: "unclear", reason: error ? `${error.error}: ${error.description}` : `${res.status}${type ? ` ${type}` : ""}`, hops };
  }
  return { verdict: "unclear", reason: `more than ${MAX_HOPS} redirects`, hops };
}

/** Starts the app's login for redirectUri, follows it to Library's answer, and discards the PKCE verifier. */
export async function checkCallback(options: { mcpUrl: string; redirectUri: string; clientName: string; clientId?: string | undefined }): Promise<CallbackCheck> {
  const oauth = new StrategyOAuth({ ...options, log: () => {} });
  const session = oauth.newSession();
  try {
    const start = await beginLogin(oauth, session);
    return { redirectUri: options.redirectUri, clientId: mask(oauth.client?.client_id), ...(await followAuthorization(start, options.redirectUri)) };
  } finally {
    session.clearPending();
  }
}
