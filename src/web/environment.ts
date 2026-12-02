// The Strategy environment a local app connects to, chosen by the person on the welcome page (spec 09, F-224).
// The address rule, the file in the data folder that keeps the choice and the addresses used before, which address the
// server uses, and the check that an address is a Strategy with Mosaic. Pure but for the store, which reads and writes
// one file, and the check, which makes at most two anonymous GETs through the fetch it is given; nothing here runs on
// import.
//   Hosted (PUBLIC_URL): the operator fixes the address with STRATEGY_BASE_URL, and nothing here is offered.
//   Otherwise: the chosen address, then STRATEGY_BASE_URL (the proposed default), then none.
// The scripts (src/dev) and their stored logins never read this file: they read .env.local only.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OAuthProtectedResourceMetadataSchema } from "@modelcontextprotocol/sdk/shared/auth.js";
import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { MOSAIC_MCP_PATH } from "../config.js";

export const ENVIRONMENT_FILE = "environment.json";
/** How many addresses the list of those used before keeps, newest first */
export const RECENT_MAX = 5;

export type EnvironmentAddress = { ok: true; url: string } | { ok: false; code: "address" };

const REFUSED: EnvironmentAddress = { ok: false, code: "address" };
// https://, then a host with an optional port, then at most one slash: no path, query, fragment, user, password,
// backslash or space. The text is judged before it is parsed, since the URL parser tidies `/.`, `?`, `#` and `https:h`
// into a bare origin.
const SHAPE = /^https:\/\/[^\s/?#@\\]+\/?$/i;

/** The address rule: `https://<host>` with an optional port, kept as its origin (the host lowercased, no default port,
 *  no slash). Anything else is refused with the code only: the text is never echoed. */
export function environmentUrl(text: unknown): EnvironmentAddress {
  if (typeof text !== "string") return REFUSED;
  const t = text.trim();
  if (t.length > 2048 || !SHAPE.test(t)) return REFUSED;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return REFUSED;
  }
  if (u.protocol !== "https:" || !u.hostname || u.username || u.password || u.pathname !== "/" || u.search || u.hash) return REFUSED;
  return { ok: true, url: u.origin };
}

interface EnvironmentFile {
  url: string | undefined;
  recent: string[];
}

const empty = (): EnvironmentFile => ({ url: undefined, recent: [] });

/** environment.json in the data folder: `{ "url": "https://<host>[:<port>]", "recent": [up to 5, newest first] }`.
 *  Read on every call (each address in its kept form, without doubles); written whole through a temporary file and a
 *  rename, mode 0600. A file that does not parse, or that holds an address the rule refuses, is ignored whole; one
 *  console line names the file, never its content. */
export class EnvironmentStore {
  readonly file: string;
  private warned = false;

  constructor(
    readonly dataDir: string,
    private readonly log: (line: string) => void = (line) => console.warn(line),
  ) {
    this.file = join(dataDir, ENVIRONMENT_FILE);
  }

  private ignored(): EnvironmentFile {
    if (!this.warned) this.log(`[environment] ${this.file} ignored: not a valid environment file`);
    this.warned = true;
    return empty();
  }

  private read(): EnvironmentFile {
    if (!existsSync(this.file)) return empty();
    let j: unknown;
    try {
      j = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      return this.ignored();
    }
    if (!j || typeof j !== "object" || Array.isArray(j)) return this.ignored();
    const { url, recent } = j as { url?: unknown; recent?: unknown };
    if (recent !== undefined && !Array.isArray(recent)) return this.ignored();
    const chosen = url === undefined ? undefined : environmentUrl(url);
    const list = ((recent as unknown[] | undefined) ?? []).map(environmentUrl);
    if (chosen?.ok === false || list.some((a) => !a.ok)) return this.ignored();
    return { url: chosen?.ok ? chosen.url : undefined, recent: [...new Set(list.map((a) => (a.ok ? a.url : "")))].slice(0, RECENT_MAX) };
  }

  private write(f: EnvironmentFile): void {
    mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ url: f.url, recent: f.recent }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
  }

  /** The address the person chose, or undefined when none is chosen (or the file was ignored) */
  chosen(): string | undefined {
    return this.read().url;
  }

  /** The addresses used before, newest first, the chosen one included */
  recent(): string[] {
    return this.read().recent;
  }

  /** Keeps `url` as the choice, first in the list, and the address it leaves (when there is one the rule accepts; a
   *  settings address on http is not) right after it, so going back needs no typing; at most 5. */
  choose(url: string, leaving?: string): void {
    const next = environmentUrl(url);
    if (!next.ok) throw new Error("Not an environment address");
    const left = leaving === undefined ? undefined : environmentUrl(leaving);
    const list = [next.url, ...(left?.ok ? [left.url] : []), ...this.read().recent];
    this.write({ url: next.url, recent: [...new Set(list)].slice(0, RECENT_MAX) });
  }
}

export interface ResolvedEnvironment {
  /** the Strategy address the server uses; undefined when none is set at all */
  url: string | undefined;
  source: "chosen" | "settings" | "none";
  /** whether the pages may offer a change: never under PUBLIC_URL */
  offered: boolean;
}

/** Which address the server uses. Hosted: the settings' only, never offered. Otherwise the chosen address, then the
 *  settings' (used at once, and proposed in the field), then none. */
export function resolveEnvironment(o: { hosted: boolean; settingsUrl: string | undefined; chosen: string | undefined }): ResolvedEnvironment {
  if (o.hosted) return { url: o.settingsUrl, source: o.settingsUrl ? "settings" : "none", offered: false };
  if (o.chosen) return { url: o.chosen, source: "chosen", offered: true };
  if (o.settingsUrl) return { url: o.settingsUrl, source: "settings", offered: true };
  return { url: undefined, source: "none", offered: true };
}

/** How long each GET of the check may take, its body included */
export const CHECK_TIMEOUT_MS = 5000;
/** How much of a metadata document the check reads at most */
export const CHECK_BODY_MAX = 64 * 1024;
const PRM = "/.well-known/oauth-protected-resource";

export type StrategyCheck = { ok: true } | { ok: false; code: "unreachable" | "not-strategy"; status?: number };

type Answer = { kind: "unreachable" } | { kind: "redirect" | "status" | "body"; status: number; body?: string };

/** One anonymous GET (no cookie, no token, no credentials; only the protocol-version header the SDK's discovery
 *  sends), following no redirect, its headers and its body bounded by one timer, at most `CHECK_BODY_MAX` bytes read.
 *  Nothing the host says is kept but the status and, on a 2xx, the body for the caller to judge; an error's message is
 *  dropped. */
async function getCapped(url: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<Answer> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve("timeout");
    }, timeoutMs);
  });
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const res = await Promise.race([
      fetchImpl(url, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        headers: { "mcp-protocol-version": LATEST_PROTOCOL_VERSION },
        signal: controller.signal,
      }),
      timedOut,
    ]);
    if (res === "timeout") return { kind: "unreachable" };
    // a browser gives an opaque redirect with status 0; Node gives the 3xx itself
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
      void res.body?.cancel().catch(() => {});
      return { kind: "redirect", status: res.status };
    }
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return { kind: "status", status: res.status };
    }
    if (!res.body) return { kind: "body", status: res.status, body: "" };
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > CHECK_BODY_MAX) {
      void res.body.cancel().catch(() => {});
      return { kind: "body", status: res.status };
    }
    reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const next = await Promise.race([reader.read(), timedOut]);
      if (next === "timeout") return { kind: "unreachable" };
      if (next.done) break;
      size += next.value.byteLength;
      if (size > CHECK_BODY_MAX) return { kind: "body", status: res.status };
      chunks.push(next.value);
    }
    reader = undefined;
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    return { kind: "body", status: res.status, body: new TextDecoder().decode(bytes) };
  } catch {
    // DNS, TLS, a refused connection, an abort: no answer, and the error's words are not kept
    return { kind: "unreachable" };
  } finally {
    clearTimeout(timer);
    if (reader) void reader.cancel().catch(() => {});
  }
}

/** Whether a metadata document is one the login itself would take for `mcpUrl`: it parses as the SDK's protected-
 *  resource metadata and its `resource` passes the SDK's `checkResourceAllowed`, as `selectResourceURL` checks it. */
function namesMosaic(body: string | undefined, mcpUrl: string): boolean {
  if (body === undefined) return false;
  try {
    const parsed = OAuthProtectedResourceMetadataSchema.safeParse(JSON.parse(body));
    if (!parsed.success) return false;
    return checkResourceAllowed({ requestedResource: mcpUrl, configuredResource: parsed.data.resource });
  } catch {
    return false;
  }
}

/** Is the address a Strategy with Mosaic? It reads the Mosaic MCP's protected-resource metadata on the typed origin
 *  from the URLs the login's own discovery reads, in its order (the SDK's `discoverMetadataWithFallback`; F-011):
 *  the path-inserted `/.well-known/oauth-protected-resource/collaboration/mcp/mosaic`, then, on an answer not ok and
 *  under 500 only, the root `/.well-known/oauth-protected-resource` (on Strategy the agent MCP's, which fails).
 *  At most two anonymous GETs; a redirect fails the check at once (the login would follow one within the host; the
 *  check follows none); each GET is bounded by `timeoutMs` and reads at most 64 KB. It needs the metadata, where the
 *  login would start without it. The result is a code and a status only: Strategy's words are never kept or logged.
 *  `url` must already pass the address rule. */
export async function checkStrategy(url: string, fetchImpl: typeof fetch, timeoutMs = CHECK_TIMEOUT_MS): Promise<StrategyCheck> {
  const address = environmentUrl(url);
  if (!address.ok) throw new Error("Not an environment address");
  const origin = address.url;
  const mcpUrl = `${origin}${MOSAIC_MCP_PATH}`;
  const judge = (a: Answer): StrategyCheck => {
    if (a.kind === "unreachable") return { ok: false, code: "unreachable" };
    if (a.kind === "body" && namesMosaic(a.body, mcpUrl)) return { ok: true };
    return { ok: false, code: "not-strategy", ...(a.status ? { status: a.status } : {}) };
  };
  const first = await getCapped(new URL(`${PRM}${MOSAIC_MCP_PATH}`, origin).href, fetchImpl, timeoutMs);
  if (first.kind === "status" && first.status < 500) return judge(await getCapped(new URL(PRM, origin).href, fetchImpl, timeoutMs));
  return judge(first);
}
