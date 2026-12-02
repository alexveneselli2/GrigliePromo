// Auth probe (P1), with no credentials: how can a client sign users in to the Mosaic MCP server?
//
//   npm run probe
//   npm run probe -- --callback [url ...]
//
// 1. JSON-RPC initialize without a token: HTTP status and WWW-Authenticate header.
// 2. Protected resource metadata (RFC 9728).
// 3. Authorization server metadata (RFC 8414 and OpenID Connect paths).
// 4. The same discovery through @modelcontextprotocol/sdk, to see whether its OAuth support finds it.
// It registers no client, starts no login and reads no credential. Raw responses go to var/probe/<time>/.
//
// With --callback, it only checks whether Strategy Library accepts each redirect URI (default: this app's own
// callback), as the app's login would send it, and exits with 1 if one is not accepted. Run it before a hosted demo:
// an administrator registers a hosted app's callback, and that registration can disappear (findings F-032, F-034).
// It registers the client and starts an authorization request, but nobody signs in: no code, no token.
import { mkdirSync, writeFileSync } from "node:fs";
import { relative, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverOAuthServerInfo, extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "../src/config.js";
import { checkCallback } from "../src/mosaic/callback-check.js";

type Json = Record<string, unknown>;

interface Fetched {
  label: string;
  method: string;
  url: string;
  status: number | null;
  finalUrl: string | undefined;
  contentType: string | undefined;
  error: string | undefined;
  file: string | undefined;
  json: Json | undefined;
}

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// Raw responses go to the data folder (MIA_DATA_DIR, default var/)
const OUT_DIR = join(loadConfig().dataDir, "probe", new Date().toISOString().replace(/[:.]/g, "-")) + "/";
const TIMEOUT_MS = 15_000;

const PRM_FIELDS = ["resource", "authorization_servers", "scopes_supported", "bearer_methods_supported", "resource_name"];
const AS_FIELDS = [
  "issuer",
  "authorization_endpoint",
  "token_endpoint",
  "registration_endpoint",
  "client_id_metadata_document_supported",
  "code_challenge_methods_supported",
  "scopes_supported",
  "response_types_supported",
  "response_modes_supported",
  "grant_types_supported",
  "token_endpoint_auth_methods_supported",
  "authorization_response_iss_parameter_supported",
  "revocation_endpoint",
  "introspection_endpoint",
  "userinfo_endpoint",
  "end_session_endpoint",
  "jwks_uri",
];

const fetched: Fetched[] = [];

// ------------------------------------------------------------------ output helpers

function format(v: unknown): string {
  if (v === undefined) return "(absent)";
  if (Array.isArray(v)) return v.length ? v.map(String).join(", ") : "[]";
  if (v !== null && typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function row(label: string, value: unknown): void {
  console.log(`   ${label.padEnd(48)} ${format(value)}`);
}

function yesNo(ok: boolean): string {
  return ok ? "yes" : "no";
}

function statusText(f: Fetched): string {
  if (f.status === null) return `no HTTP response (${f.error})`;
  const redirect = f.finalUrl ? ` after redirect to ${f.finalUrl}` : "";
  const type = f.contentType ? `, ${f.contentType.split(";")[0]}` : "";
  return `${f.status}${type}${redirect}`;
}

function describeError(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as Error & { cause?: { code?: string; message?: string } }).cause;
    return [e.name === "TimeoutError" ? "timeout" : e.message, cause?.code ?? cause?.message].filter(Boolean).join(": ");
  }
  return String(e);
}

function save(label: string, body: string, contentType: string | undefined): string {
  mkdirSync(OUT_DIR, { recursive: true });
  const ext = contentType?.includes("json") ? "json" : "txt";
  const name = `${String(fetched.length + 1).padStart(2, "0")}-${label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.${ext}`;
  writeFileSync(OUT_DIR + name, body);
  return name;
}

function parseObject(text: string): Json | undefined {
  try {
    const v: unknown = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : undefined;
  } catch {
    return undefined;
  }
}

function unique(urls: (string | undefined)[]): string[] {
  return [...new Set(urls.filter((u): u is string => Boolean(u)))];
}

function stripSlash(u: string): string {
  return u.replace(/\/+$/, "");
}

// ------------------------------------------------------------------ HTTP

async function getJson(label: string, url: string): Promise<Fetched> {
  const f: Fetched = { label, method: "GET", url, status: null, finalUrl: undefined, contentType: undefined, error: undefined, file: undefined, json: undefined };
  try {
    const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.text();
    f.status = res.status;
    f.finalUrl = res.redirected ? res.url : undefined;
    f.contentType = res.headers.get("content-type") ?? undefined;
    f.file = save(label, body, f.contentType);
    f.json = res.ok ? parseObject(body) : undefined;
  } catch (e) {
    f.error = describeError(e);
  }
  fetched.push(f);
  console.log(`   GET ${url} -> ${statusText(f)}`);
  return f;
}

/** Splits a WWW-Authenticate value into scheme and parameters, for display. */
function authParams(header: string): { scheme: string; params: Record<string, string> } {
  const scheme = header.trim().split(/\s+/)[0] ?? "";
  const params: Record<string, string> = {};
  for (const m of header.matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    params[m[1]!] = m[2] ?? m[3] ?? "";
  }
  return { scheme, params };
}

// ------------------------------------------------------------------ callback check

/** Checks each redirect URI and returns the exit code: 0 when all are accepted. */
async function callbackChecks(uris: string[]): Promise<number> {
  console.log(`Strategy Library callback check, ${new Date().toISOString()}`);
  console.log(`MCP endpoint: ${config.mosaicMcpUrl}`);
  console.log("Nobody signs in: no code and no token are issued.");
  let failed = 0;
  for (const uri of uris) {
    console.log(`\n${uri}`);
    try {
      new URL(uri);
    } catch {
      console.log("   not a URL");
      failed++;
      continue;
    }
    try {
      const c = await checkCallback({ mcpUrl: config.mosaicMcpUrl, redirectUri: uri, clientName: "mia-auth-probe", clientId: config.oauthClientId });
      console.log(`   ${c.verdict}: ${c.reason}`);
      console.log(`   client ${c.clientId}; ${c.hops.join(" → ")}`);
      if (c.verdict !== "accepted") failed++;
    } catch (e) {
      console.log(`   unclear: ${describeError(e)}`);
      failed++;
    }
  }
  console.log(`\n${uris.length - failed} of ${uris.length} accepted.`);
  return failed ? 1 : 0;
}

// ------------------------------------------------------------------ probe

const config = loadConfig();
const mcpUrl = new URL(config.mosaicMcpUrl);
const base = config.strategyBaseUrl;

const callbackAt = process.argv.indexOf("--callback");
if (callbackAt >= 0) {
  const uris = process.argv.slice(callbackAt + 1);
  process.exitCode = await callbackChecks(uris.length ? uris : [config.oauthRedirectUri]);
  await new Promise<void>((done) => process.stdout.write("", () => done()));
  process.exit();
}

console.log(`Strategy Mosaic MCP auth probe, ${new Date().toISOString()}`);
console.log(`MCP endpoint: ${config.mosaicMcpUrl}`);
console.log(`No credentials are sent. Raw responses: ${relative(ROOT, OUT_DIR)}/`);

// 1. initialize without a token
console.log("\n1. initialize without a token");
const initBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "mia-auth-probe", version: "0.1.0" } },
});
let headerResourceMetadata: string | undefined;
let sdkHeaderParams: ReturnType<typeof extractWWWAuthenticateParams> | undefined;
{
  const f: Fetched = { label: "initialize-anonymous", method: "POST", url: config.mosaicMcpUrl, status: null, finalUrl: undefined, contentType: undefined, error: undefined, file: undefined, json: undefined };
  try {
    const res = await fetch(config.mosaicMcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: initBody,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    f.status = res.status;
    f.contentType = res.headers.get("content-type") ?? undefined;
    // Response headers as evidence; cookie values are not kept, only their names.
    const headers: Json = {};
    res.headers.forEach((v, k) => {
      if (k !== "set-cookie") headers[k] = v;
    });
    const cookies = res.headers.getSetCookie().map((c) => c.split("=")[0]);
    if (cookies.length) headers["set-cookie (names only)"] = cookies;
    f.file = save(f.label, JSON.stringify({ status: res.status, headers, body }, null, 2), "application/json");

    row("HTTP status", `${res.status}${res.statusText ? " " + res.statusText : ""}`);
    const www = res.headers.get("www-authenticate");
    row("WWW-Authenticate", www ?? undefined);
    if (www) {
      const { scheme, params } = authParams(www);
      row("  scheme", scheme);
      for (const [k, v] of Object.entries(params)) row(`  ${k}`, v);
      headerResourceMetadata = params.resource_metadata;
    }
    if (res.headers.get("location")) row("Location", res.headers.get("location"));
    row("Content-Type", f.contentType);
    if (cookies.length) row("Set-Cookie (names only)", cookies);
    row("Body (first 200 characters)", body.replace(/\s+/g, " ").slice(0, 200) || "(empty)");
    sdkHeaderParams = extractWWWAuthenticateParams(res);
  } catch (e) {
    f.error = describeError(e);
    row("HTTP status", statusText(f));
  } finally {
    fetched.push(f);
  }
}

// 2. Protected resource metadata
console.log("\n2. Protected resource metadata (RFC 9728)");
const prmCandidates = unique([
  headerResourceMetadata,
  `${mcpUrl.origin}/.well-known/oauth-protected-resource${mcpUrl.pathname}`,
  `${mcpUrl.origin}/.well-known/oauth-protected-resource`,
]);
let prm: Fetched | undefined;
for (const url of prmCandidates) {
  const f = await getJson("protected-resource", url);
  if (!prm && f.json && ("authorization_servers" in f.json || "resource" in f.json)) prm = f;
}
let asUrl = base;
if (prm?.json) {
  console.log(`   Using ${prm.url}`);
  for (const k of PRM_FIELDS) row(k, prm.json[k]);
  const other = Object.keys(prm.json).filter((k) => !PRM_FIELDS.includes(k));
  if (other.length) row("other fields", other);
  row("resource is the MCP URL", yesNo(prm.json.resource === config.mosaicMcpUrl));
  const servers = prm.json.authorization_servers;
  if (Array.isArray(servers) && typeof servers[0] === "string") asUrl = servers[0];
  else console.log("   No authorization server advertised: trying the base URL.");
} else {
  console.log("   No protected resource metadata found: trying the base URL as authorization server.");
}

// 3. Authorization server metadata
const as = new URL(asUrl);
const asPath = stripSlash(as.pathname);
console.log(`\n3. Authorization server metadata for ${asUrl} (RFC 8414, OpenID Connect)`);
const asCandidates = unique([
  `${as.origin}/.well-known/oauth-authorization-server${asPath}`,
  `${as.origin}/.well-known/openid-configuration${asPath}`,
  `${as.origin}${asPath}/.well-known/oauth-authorization-server`,
  `${as.origin}${asPath}/.well-known/openid-configuration`,
  `${as.origin}/.well-known/oauth-authorization-server`,
  `${as.origin}/.well-known/openid-configuration`,
]);
const asDocs: Fetched[] = [];
for (const url of asCandidates) {
  const f = await getJson(url.includes("openid") ? "openid-configuration" : "oauth-authorization-server", url);
  if (f.json && typeof f.json.issuer === "string" && !asDocs.some((d) => JSON.stringify(d.json) === JSON.stringify(f.json))) asDocs.push(f);
}
if (asDocs.length === 0) console.log("   No authorization server metadata found.");
for (const doc of asDocs) {
  const m = doc.json!;
  console.log(`\n   Using ${doc.url}`);
  for (const k of AS_FIELDS) row(k, m[k]);
  const other = Object.keys(m).filter((k) => !AS_FIELDS.includes(k));
  if (other.length) row("other fields", other);
  const list = (k: string): unknown[] => (Array.isArray(m[k]) ? (m[k] as unknown[]) : []);
  console.log("   Checks");
  row("issuer is the authorization server URL", yesNo(stripSlash(String(m.issuer)) === stripSlash(asUrl)));
  row("authorization_endpoint is /collaboration/authorize", yesNo(m.authorization_endpoint === `${base}/collaboration/authorize`));
  row("token_endpoint is /collaboration/token", yesNo(m.token_endpoint === `${base}/collaboration/token`));
  row("PKCE S256", yesNo(list("code_challenge_methods_supported").includes("S256")));
  row("offline_access in scopes_supported", yesNo(list("scopes_supported").includes("offline_access")));
  row("grant authorization_code / refresh_token", `${yesNo(list("grant_types_supported").includes("authorization_code"))} / ${yesNo(list("grant_types_supported").includes("refresh_token"))}`);
  row("public client (token auth method none)", yesNo(list("token_endpoint_auth_methods_supported").includes("none")));
  row("iss in the authorization response (RFC 9207)", yesNo(m.authorization_response_iss_parameter_supported === true));
  console.log("   Registration options");
  row("A dynamic client registration", m.registration_endpoint ? `yes: ${String(m.registration_endpoint)}` : "no registration_endpoint");
  row("B client ID metadata document", m.client_id_metadata_document_supported === true ? "yes" : `no (client_id_metadata_document_supported ${format(m.client_id_metadata_document_supported)})`);
  row("C administrator registration", "cannot be seen in metadata (Workstation, Model Context Protocol section)");
}

// 4. Cross-check with the MCP SDK's discovery
console.log("\n4. The same discovery through @modelcontextprotocol/sdk");
row("WWW-Authenticate as parsed by the SDK", sdkHeaderParams ? { resourceMetadataUrl: sdkHeaderParams.resourceMetadataUrl?.href, scope: sdkHeaderParams.scope, error: sdkHeaderParams.error } : undefined);
try {
  const info = await discoverOAuthServerInfo(config.mosaicMcpUrl, sdkHeaderParams?.resourceMetadataUrl ? { resourceMetadataUrl: sdkHeaderParams.resourceMetadataUrl } : {});
  row("authorizationServerUrl", info.authorizationServerUrl);
  row("protected resource metadata found", yesNo(Boolean(info.resourceMetadata)));
  row("authorization server metadata found", info.authorizationServerMetadata ? `yes, issuer ${info.authorizationServerMetadata.issuer}` : "no");
  if (info.authorizationServerMetadata && asDocs[0]?.json) {
    row("same issuer and endpoints as step 3", yesNo(
      info.authorizationServerMetadata.issuer === asDocs[0].json.issuer &&
        info.authorizationServerMetadata.authorization_endpoint === asDocs[0].json.authorization_endpoint &&
        info.authorizationServerMetadata.token_endpoint === asDocs[0].json.token_endpoint,
    ));
  }
} catch (e) {
  row("SDK discovery failed", describeError(e));
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_DIR + "summary.json", JSON.stringify(fetched.map(({ json: _json, ...rest }) => rest), null, 2));
console.log(`\nSaved ${fetched.length} responses and summary.json in ${relative(ROOT, OUT_DIR)}/`);
