// Strategy Library REST API as the signed-in user (findings F-064, F-065): the session's own OAuth access token,
// the same one Mosaic gets, in X-MSTR-AuthToken. No cookie jar: Library's cookies are dropped and never reach the
// browser. The kit's own calls are named methods; an app that reads Strategy's metadata names its own endpoints
// through metadata() (F-163), GET or POST only, and decides itself which POSTs it allows. The token never appears in an
// error or a log line.
import { LoginRequired } from "./oauth.js";

export const LIBRARY_PATH = "/MicroStrategyLibrary";
const TIMEOUT_MS = 30_000;

/**
 * Library answered with an error. code, ticketId and iServerCode come from Library's JSON body (ERR009, ERR014…): at
 * its top level, or in errors[0] where the Modeling service (/api/model/…) puts them.
 */
export class LibraryError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly ticketId: string | undefined,
    message: string,
    readonly iServerCode?: number,
  ) {
    super(message);
    this.name = "LibraryError";
  }
}

/** One REST call, for the audit: no headers, no request or response body. */
export interface LibraryCall {
  method: string;
  path: string;
  status: number | null;
  ms: number;
  code?: string;
  ticketId?: string;
  /** the Intelligence Server's own error number (an integer), when Library gives one */
  iServerCode?: number;
}

export interface LibraryAuth {
  /** a fresh access token of the session */
  token(): Promise<string>;
  /** called once when Library answers 401: refresh, or throw LoginRequired */
  refresh(): Promise<void>;
}

export interface EmailMessage {
  recipients: string[];
  subject: string;
  content: string;
  /** the email device to send with; without it Library answered 500 ERR002 "Catastrophic failure" (F-067) */
  deviceId?: string | undefined;
}

export interface EmailAddress {
  address: string;
  /** the email device this address is bound to in Strategy (for example "Generic email") */
  deviceId: string | undefined;
}

/** A Strategy user as Library's search lists them: object type 34, subtype 8704 (a group is 8705) */
const USER_TYPE = 34;
const USER_SUBTYPE = 8704;
export interface StrategyUser {
  id: string;
  /** the display name, "Last, First" on most environments */
  name: string;
  login: string | null;
  enabled: boolean;
  /** whether Strategy has an email address for them (the address is never kept) */
  hasEmail: boolean;
}

export class LibraryClient {
  constructor(
    private readonly strategyBaseUrl: string,
    private readonly auth: LibraryAuth,
    private readonly onCall: (call: LibraryCall) => void = () => {},
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(method: string, path: string, body?: unknown, retried = false, extra: Record<string, string> = {}): Promise<unknown> {
    const started = Date.now();
    const headers: Record<string, string> = { Accept: "application/json", ...extra, "X-MSTR-AuthToken": await this.auth.token() };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.strategyBaseUrl}${LIBRARY_PATH}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      this.onCall({ method, path, status: null, ms: Date.now() - started });
      throw new LibraryError(0, undefined, undefined, `Library did not answer (${e instanceof Error ? e.message : String(e)})`);
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    const { code, ticketId, iServerCode, message } = errorOf(json);
    // the codes only: Library's text names objects and users, and stays out of the audit
    this.onCall({ method, path, status: res.status, ms: Date.now() - started, ...(res.ok ? {} : { code, ticketId, iServerCode }) });
    if (res.status === 401 && !retried) {
      await this.auth.refresh();
      return this.call(method, path, body, true, extra);
    }
    if (res.status === 401) throw new LoginRequired("Library rejected the token after a refresh");
    if (!res.ok) {
      throw new LibraryError(res.status, code, ticketId, `Strategy Library: ${message ?? `HTTP ${res.status}`}${code ? ` (${code})` : ""}`, iServerCode);
    }
    return json;
  }

  /**
   * One call on a path the app's own code names (F-163), as the signed-in user: GET; POST for a search that reads and
   * changes nothing; and (F-180) PUT and DELETE on an object of the session itself that the app allows by path, such
   * as a report instance that is not run and the answers to its prompts. The project's ID goes in X-MSTR-ProjectID
   * for a project's objects; the query is encoded here, an array as the parameter repeated; `headers` adds Library
   * headers of the call's own (X-MSTR-…, never the token or the project). It names no endpoint: the app keeps the list
   * of its paths, and which POST, PUT and DELETE it allows, in its own code. Refused before any network call: another
   * method, a path that is not plainly under /api/ (a query, a fragment, a percent-escape, a backslash, "." or "..",
   * "//"), a GET or DELETE with a body, a header that is not a Library header of the call's own.
   */
  async metadata(method: MetadataMethod, path: string, options: { projectId?: string | undefined; query?: Record<string, QueryValue> | undefined; body?: unknown; headers?: Record<string, string> | undefined } = {}): Promise<unknown> {
    if (!METADATA_METHODS.has(method)) throw new LibraryError(0, undefined, undefined, `Strategy Library: ${String(method)} is not a metadata call (GET, POST, PUT or DELETE only)`);
    // a path under /api/ only: no query, fragment, space, percent-escape or backslash (fetch would read "%2e%2e" or "\\"
    // as a dot segment and leave /api/), no "." or ".." segment, no "//"; and the address it makes stays under /api/
    const plain = /^\/api\/[^?#\s%\\]*$/.test(path) && !path.includes("//") && !path.split("/").some((seg) => seg === "." || seg === "..");
    if (!plain || !new URL(`${this.strategyBaseUrl}${LIBRARY_PATH}${path}`).pathname.startsWith(`${LIBRARY_PATH}/api/`)) throw new LibraryError(0, undefined, undefined, `Strategy Library: not an API path: ${path}`);
    if ((method === "GET" || method === "DELETE") && options.body !== undefined) throw new LibraryError(0, undefined, undefined, `Strategy Library: a ${method} takes no body (${path})`);
    for (const [name, value] of Object.entries(options.headers ?? {})) {
      if (!/^X-MSTR-[A-Za-z-]+$/.test(name) || /^X-MSTR-(AuthToken|ProjectID)$/i.test(name) || /[\r\n]/.test(value)) throw new LibraryError(0, undefined, undefined, `Strategy Library: not a header of the call's own: ${name}`);
    }
    const qs = queryString(options.query);
    return this.call(method, qs ? `${path}?${qs}` : path, options.body, false, { ...(options.headers ?? {}), ...(options.projectId ? { "X-MSTR-ProjectID": options.projectId } : {}) });
  }

  /** The signed-in user as Library sees them: the same ID as Mosaic's current_user (F-065). */
  async userInfo(): Promise<{ id: string; fullName: string | undefined }> {
    const j = (await this.call("GET", "/api/sessions/userInfo")) as { id?: unknown; fullName?: unknown } | undefined;
    if (typeof j?.id !== "string") throw new LibraryError(200, undefined, undefined, "Strategy Library: userInfo without an id");
    return { id: j.id, fullName: typeof j.fullName === "string" ? j.fullName : undefined };
  }

  /** The user's default email address in Strategy (or the first one) with its device; undefined when there is none. */
  async defaultEmailAddress(userId: string): Promise<EmailAddress | undefined> {
    const j = (await this.call("GET", `/api/v2/users/${encodeURIComponent(userId)}/addresses`)) as { addresses?: unknown } | undefined;
    const emails = (Array.isArray(j?.addresses) ? j.addresses : []).filter(
      (a): a is { physicalAddress: string; isDefault?: boolean; deviceId?: unknown } =>
        a !== null && typeof a === "object" && String((a as { deliveryType?: unknown }).deliveryType).toLowerCase() === "email" && typeof (a as { physicalAddress?: unknown }).physicalAddress === "string",
    );
    const a = emails.find((x) => x.isDefault) ?? emails[0];
    return a ? { address: a.physicalAddress, deviceId: typeof a.deviceId === "string" ? a.deviceId : undefined } : undefined;
  }

  /**
   * Strategy users whose name contains `term`, as Library's own share dialog finds them (GET /api/collaboration/recipients,
   * the call behind `npm run library-probe -- --find`): users only, no groups. Their ID is what an email to a Strategy
   * user needs (D-015). The address itself is not returned: only whether Strategy has one.
   */
  async searchUsers(term: string, limit = 50): Promise<StrategyUser[]> {
    const q = `searchTerm=${encodeURIComponent(term)}&searchPattern=CONTAINS&limit=${limit}`;
    const j = await this.call("GET", `/api/collaboration/recipients?${q}`);
    const list = Array.isArray(j) ? j : Array.isArray((j as { recipients?: unknown } | undefined)?.recipients) ? (j as { recipients: unknown[] }).recipients : [];
    return list
      .filter((r): r is Record<string, unknown> => r !== null && typeof r === "object" && typeof (r as { id?: unknown }).id === "string" && typeof (r as { name?: unknown }).name === "string")
      .filter((r) => r.subtype === USER_SUBTYPE || (r.subtype === undefined && r.type === USER_TYPE))
      .map((r) => ({
        id: r.id as string,
        name: r.name as string,
        login: typeof r.abbreviation === "string" ? r.abbreviation : null,
        enabled: r.enabled !== false,
        hasEmail: typeof r.defaultEmailAddress === "string" && r.defaultEmailAddress.includes("@"),
      }));
  }

  /** Sends an email to email addresses, as the signed-in user (POST /api/v2/emails, 204). On studio.strategy.com it
   *  answered 500 ERR002 with and without a deviceId (F-067): kept for sending to people who are not Strategy users. */
  async sendEmail(message: EmailMessage): Promise<void> {
    const { recipients, subject, content, deviceId } = message;
    await this.call("POST", "/api/v2/emails", { recipients, subject, content, ...(deviceId ? { deviceId } : {}) });
  }

  /**
   * Sends a plain-text email to Strategy users, as the signed-in user: Strategy finds their addresses (POST /api/emails,
   * 204). The shape is the one Library's own share emails use (F-068): notificationType DOSSIER_COMMENT and isHTML as
   * the string "true". NONE answered 404 ERR004 (F-067). The text is escaped and its line breaks kept.
   */
  async sendEmailToUsers(message: { userIds: string[]; subject: string; content: string }): Promise<void> {
    const { userIds, subject, content } = message;
    await this.call("POST", "/api/emails", { notificationType: "DOSSIER_COMMENT", userIds, subject, content: textToHtml(content), isHTML: "true" });
  }
}

/** What metadata() takes (F-163, F-180): the app's own code says which POST, PUT and DELETE it allows */
export type MetadataMethod = "GET" | "POST" | "PUT" | "DELETE";
const METADATA_METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "DELETE"]);
/** A query parameter's value: an array repeats the parameter (type=3&type=55); undefined leaves it out */
export type QueryValue = string | number | boolean | undefined | readonly (string | number | boolean)[];

/**
 * An error answer's fields, each at the body's top level, as the classic REST API answers ({code, message, ticketId,
 * iServerCode}), else in the first of `errors`, as the Modeling service answers ({errors: [{code, message, …}]},
 * ms-StructErrors in Library's OpenAPI); mstrio-py reads both the same way. Any other body (not JSON, an array, an
 * empty `errors`) has none. It never throws, so a failed call always reaches the audit.
 */
function errorOf(json: unknown): { code: string | undefined; ticketId: string | undefined; iServerCode: number | undefined; message: string | undefined } {
  const top: Record<string, unknown> = json !== null && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const errors = top.errors;
  const first: Record<string, unknown> = Array.isArray(errors) && errors[0] !== null && typeof errors[0] === "object" ? (errors[0] as Record<string, unknown>) : {};
  const text = (key: string) => [top[key], first[key]].find((v): v is string => typeof v === "string");
  const int = (key: string) => [top[key], first[key]].find((v): v is number => Number.isInteger(v));
  return { code: text("code"), ticketId: text("ticketId"), iServerCode: int("iServerCode"), message: text("message") };
}

/** A query string from named values, encoded; "" for none */
export function queryString(query: Record<string, QueryValue> | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    for (const v of Array.isArray(value) ? value : [value]) params.append(key, String(v));
  }
  return params.toString();
}

/** Plain text as HTML: escaped, with its line breaks. */
export function textToHtml(text: string): string {
  const escaped = text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  return escaped.replace(/\r?\n/g, "<br>");
}
