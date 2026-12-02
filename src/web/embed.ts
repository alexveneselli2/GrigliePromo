// A Strategy Library dashboard inside the app (kit v0.6; Sprint 0's D-010, F-037, F-039; the wholesale-orders POC
// brought it into its own places, F-248).
//
// The page shows the dashboard in an iframe, on the person's own Library session in this browser. The app passes it no
// token (rule 3), and Strategy's security applies as it does in Library. The server offers the URL only when it is on
// the Strategy environment the app signs in to: on another host the person's session would not be there. A company
// login (SAML, OIDC) cannot run inside a frame (F-039), so with `loginMode` the page opens Library's login dialog in a
// small window that reuses the SSO session and closes by itself; it never asks for generateIdentityToken. The page
// reports how that window ended (POST /api/embed/session), the shape of Library's message only, never a value: the
// audit shows that no token came back.

export interface DashboardSetting {
  /** the dashboard's address in Library: https://<environment>/<library>/app/<project id>/<dashboard id>[/…] */
  url: string;
  /** the page's title for it; the section's label when missing */
  name?: string;
  /** Library's login mode for the small login window (the company login, such as SAML); none: no window */
  loginMode?: number;
}

export interface EmbeddedDashboard {
  url: string;
  name: string | null;
  /** Library's login dialog in the company login mode, which a small window opens to reuse the SSO session (F-039) */
  loginUrl: string | null;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The dashboard to embed, only when it is on the environment the app signs in to (same origin), over https (plain
 *  http only on a loopback address, for a test Strategy); null otherwise, and with no environment set. */
export function embeddableDashboard(dashboard: DashboardSetting | undefined, strategyBaseUrl: string | undefined): EmbeddedDashboard | null {
  try {
    if (!dashboard?.url || !strategyBaseUrl) return null;
    const u = new URL(dashboard.url);
    if (u.origin !== new URL(strategyBaseUrl).origin) return null;
    if (u.protocol !== "https:" && !(u.protocol === "http:" && LOOPBACK.has(u.hostname))) return null;
    if (u.username || u.password) return null;
    const library = u.pathname.split("/")[1];
    const mode = dashboard.loginMode;
    const loginUrl = Number.isInteger(mode) && (mode as number) > 0 && library ? `${u.origin}/${library}/auth/login-dialog.jsp?loginMode=${mode}` : null;
    return { url: u.href, name: dashboard.name?.trim() || null, loginUrl };
  } catch {
    return null;
  }
}

const isFieldName = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,40}$/.test(v);

/** The audit line of a report from the page: how the login window ended and the shape of Library's message (its type,
 *  its field names, or a text's length and whether it is letters only), never a value; null for anything else. */
export function embedReport(body: unknown): { via: "message" | "closed"; message: { type: string; fields: string[]; length?: number; letters?: boolean }; ms: number } | null {
  const { via, type, fields, length, letters, ms } = (body ?? {}) as Record<string, unknown>;
  if (via !== "message" && via !== "closed") return null;
  if (!isFieldName(type) || !Array.isArray(fields) || fields.length > 10 || !fields.every(isFieldName)) return null;
  const textOk = length === undefined ? letters === undefined : Number.isInteger(length) && (length as number) >= 0 && (length as number) < 100_000 && typeof letters === "boolean";
  if (!textOk || typeof ms !== "number" || !(ms >= 0 && ms < 600_000)) return null;
  const message = { type, fields: [...fields], ...(length === undefined ? {} : { length: length as number, letters: letters as boolean }) };
  return { via, message, ms: Math.round(ms) };
}
