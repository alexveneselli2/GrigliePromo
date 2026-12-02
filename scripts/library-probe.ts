// Library REST probe (findings F-064, F-065, Q-10), as a test user through that user's stored login (D-002):
//
//   npm run library-probe -- --user hq
//   npm run library-probe -- --user hq --find rossi     (also lists the Strategy users and groups whose name matches, with their IDs:
//                                                        the IDs that src/app.config.ts email.recipients needs)
//   npm run library-probe -- --user hq --try-email    (also SENDS up to two test emails to the user's own address)
//
// Does the Library REST API accept the access token the app already holds (issued by /collaboration/token for the
// Mosaic MCP resource) in X-MSTR-AuthToken? If it does: who Library says the user is, and what that user may do with
// email and subscriptions (privileges, schedules, email devices, addresses, subscriptions, dynamic recipient lists,
// dashboards in the Mosaic project).
// GET requests only: it sends no email, creates and revokes nothing. With --try-email it then tries the ways Library may
// send an email (F-067, F-068), each to the signed-in user only, and reports what Library answers to each.
// The token goes only into request headers and is never printed. Response bodies go to var/probe/library-<time>/,
// with token, session and address values masked.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { appConfig } from "../src/app.config.js";
import { loadConfig, mask } from "../src/config.js";
import { sessionFor } from "../src/dev/stored-login.js";
import { mosaicUser, projectValue } from "../src/evals/identity-check.js";
import { callText, withMosaic } from "../src/mosaic/client.js";
import { appMosaic } from "../src/mosaic/sourced.js";

type Json = Record<string, unknown>;

const { values } = parseArgs({
  options: { user: { type: "string", default: Object.keys(appConfig.testUsers)[0] }, find: { type: "string" }, "try-email": { type: "boolean", default: false } },
});
const user = values.user!;
// Raw responses go to the data folder (MIA_DATA_DIR, default var/)
const OUT_DIR = join(loadConfig().dataDir, "probe", `library-${new Date().toISOString().replace(/[:.]/g, "-")}`) + "/";
const TIMEOUT_MS = 20_000;
// Values under these keys never reach the output or the files
const SECRET_KEYS = /token|session|secret|password|encryption|cookie|privatekey|certificate/i;
const ADDRESS_KEYS = /^(physicalAddress|defaultEmailAddress|value|email)$/i;

const config = loadConfig();
const library = `${config.strategyBaseUrl}/MicroStrategyLibrary`;
let saved = 0;

function redact(v: unknown, key = ""): unknown {
  if (typeof v === "string" && SECRET_KEYS.test(key)) return mask(v);
  if (typeof v === "string" && ADDRESS_KEYS.test(key) && v.includes("@")) return `${mask(v.split("@")[0])}@${v.split("@")[1]}`;
  if (Array.isArray(v)) return v.map((x) => redact(x, key));
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k)]));
  return v;
}

interface Result {
  status: number | null;
  /** the body with secrets and addresses masked; raw is the body as received, never printed or saved */
  json: unknown;
  raw: unknown;
  error: string | undefined;
  /** names only: Set-Cookie names and X-MSTR-* response headers */
  cookies: string[];
  mstrHeaders: string[];
}

async function request(label: string, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<Result> {
  const r: Result = { status: null, json: undefined, raw: undefined, error: undefined, cookies: [], mstrHeaders: [] };
  try {
    const res = await fetch(`${library}${path}`, {
      method,
      headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    r.status = res.status;
    r.cookies = res.headers.getSetCookie().map((c) => c.split("=")[0] ?? "");
    r.mstrHeaders = [...res.headers.keys()].filter((h) => h.toLowerCase().startsWith("x-mstr"));
    const text = await res.text();
    try {
      r.raw = JSON.parse(text);
      r.json = redact(r.raw);
    } catch {
      r.json = text.slice(0, 300);
    }
  } catch (e) {
    r.error = e instanceof Error ? (e.name === "TimeoutError" ? "timeout" : e.message) : String(e);
  }
  mkdirSync(OUT_DIR, { recursive: true });
  const file = `${String(++saved).padStart(2, "0")}-${label.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`;
  writeFileSync(OUT_DIR + file, JSON.stringify({ path, status: r.status, error: r.error, cookies: r.cookies, mstrHeaders: r.mstrHeaders, body: r.json }, null, 2));
  const extra = [r.cookies.length ? `Set-Cookie ${r.cookies.join(", ")}` : "", r.mstrHeaders.length ? `headers ${r.mstrHeaders.join(", ")}` : ""].filter(Boolean).join("; ");
  console.log(`   ${method} ${path} -> ${r.status ?? `no response (${r.error})`}${errorOf(r)}${extra ? ` (${extra})` : ""}`);
  return r;
}

const get = (label: string, path: string, headers: Record<string, string>) => request(label, "GET", path, headers);

function errorOf(r: Result): string {
  const j = r.json as Json | undefined;
  return r.status !== null && r.status >= 400 && j && typeof j === "object" ? ` ${String(j.code ?? "")} "${String(j.message ?? "").slice(0, 160)}"` : "";
}

const list = (r: Result, key: string): Json[] => {
  const j = r.json as Json | Json[] | undefined;
  const v = Array.isArray(j) ? j : j?.[key];
  return Array.isArray(v) ? (v as Json[]) : [];
};

// ------------------------------------------------------------------ 1. the user's token, and who Mosaic says they are

console.log(`Library REST probe as ${user} on ${library}`);
const { session } = await sessionFor(config, user);
const token = session.tokens()?.access_token ?? "";
console.log(`   access token ${mask(token)}, expires in ${Math.round(((session.expiresAt ?? Date.now()) - Date.now()) / 1000)} s`);

// An app without a Mosaic model (F-158) skips Mosaic: Library alone says who the user is
const appModel = appMosaic();
const mosaic = appModel
  ? await withMosaic(config.mosaicMcpUrl, session, async (client) => {
      const projectsText = await callText(client, "get_projects", {});
      const project = projectValue(projectsText, appModel.project);
      const id = new RegExp(`${appModel.project}\\s*\\(id:\\s*([0-9A-F]{32})\\)`, "i").exec(projectsText)?.[1];
      return { projectId: id, user: (await mosaicUser(client, project, appModel.model)).value };
    })
  : { projectId: undefined, user: undefined };
console.log(
  appModel
    ? `   Mosaic current_user ${mosaic.user ?? "(unknown)"}; project "${appModel.project}" id ${mosaic.projectId ?? "(not in get_projects)"}`
    : "   This app reads no Mosaic model: Mosaic not asked",
);

// ------------------------------------------------------------------ 2. does Library take the token, and in which header

console.log("\n1. Header variants on GET /api/sessions/userInfo");
await get("userinfo no token", "/api/sessions/userInfo", {});
const bearer = await get("userinfo bearer", "/api/sessions/userInfo", { Authorization: `Bearer ${token}` });
const auth = { "X-MSTR-AuthToken": token };
const info = await get("userinfo x-mstr-authtoken", "/api/sessions/userInfo", auth);
const accepted = info.status === 200;
const libraryUser = (info.json as Json | undefined)?.id as string | undefined;
console.log(`   X-MSTR-AuthToken accepted: ${accepted ? "yes" : "no"}; Authorization Bearer accepted: ${bearer.status === 200 ? "yes" : "no"}`);
if (accepted) {
  const j = info.json as Json;
  console.log(`   Library user ${libraryUser}, "${String(j.fullName ?? "")}"${appModel ? `; same as Mosaic current_user: ${libraryUser !== undefined && libraryUser === mosaic.user ? "yes" : "no"}` : ""}`);
  // userInfo has no login name: the user record does (F-019 left it open)
  const me = await get("user", `/api/users/${libraryUser}`, auth);
  const m = me.json as Json | undefined;
  if (me.status === 200) console.log(`   login "${String(m?.username ?? "(absent)")}", enabled ${String(m?.enabled)}`);
}
if (!accepted) {
  console.log(`\nVerdict: the Library REST API does not accept the app's token. Plan B: a Library OAuth2 client of the app's own (Q-10).`);
  console.log(`Responses in ${OUT_DIR}`);
  process.exit(1);
}

// ------------------------------------------------------------------ 3. what this user can do with email and subscriptions

const projects = await get("projects", "/api/projects", auth);
const projectId = mosaic.projectId ?? (appModel ? (list(projects, "projects").find((p) => p.name === appModel.project)?.id as string | undefined) : undefined);
console.log(`\n2. Projects: ${list(projects, "projects").map((p) => `${String(p.name)} ${String(p.id)}`).join("; ") || "(none)"}`);
if (appModel) console.log(`   Mosaic project ${projectId ?? "(unknown)"}`);
const withProject = (id: string | undefined) => (id ? { ...auth, "X-MSTR-ProjectID": id } : auth);

console.log("\n3. Privileges");
const privileges = await get("privileges", "/api/sessions/privileges", auth);
const relevant = /distribution|subscri|email|e-mail|send|address|contact|schedule|history|mobile|bursting/i;
for (const p of list(privileges, "privileges").filter((p) => relevant.test(String(p.name ?? "")))) {
  const scope = Array.isArray(p.projects) ? ` (${(p.projects as Json[]).length} projects)` : p.isUserLevelAllowed ? " (user level)" : "";
  console.log(`   - ${String(p.name)}${scope}`);
}
console.log(`   ${list(privileges, "privileges").length} privileges in all`);

console.log("\n4. Delivery setup");
const schedules = await get("schedules", "/api/v2/schedules", auth);
const byType = list(schedules, "schedules").reduce<Record<string, string[]>>((acc, s) => ((acc[String(s.scheduleType ?? "?")] ??= []).push(String(s.name)), acc), {});
for (const [type, names] of Object.entries(byType)) console.log(`   schedules ${type}: ${names.length} (${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""})`);
const devices = await get("devices email", "/api/v2/devices?deviceType=email&includeDetails=true", auth);
// Which transmitter and mail server each email device uses: POST /api/v2/emails takes an optional deviceId (F-067)
for (const listed of list(devices, "devices")) {
  // The list carries names only: the details come from the device itself
  const one = /generic|mcp/i.test(String(listed.name)) ? await get(`device ${String(listed.name)}`, `/api/v2/devices/${String(listed.id)}`, auth) : undefined;
  const d = one?.status === 200 ? (one.json as Json) : listed;
  if (one) console.log(`   "${String(listed.description ?? "")}"; fields ${Object.keys(d).join(", ")}`);
  const email = ((d.deviceProperties as Json | undefined)?.email ?? {}) as Json;
  const host = (email.smartHostSettings ?? {}) as Json;
  const transmitter = (d.transmitter ?? {}) as Json;
  console.log(`   email device "${String(d.name)}" ${String(d.id)}: transmitter "${String(transmitter.name)}", format ${String(email.format)}, smart host ${host.server ? `${String(host.server)}:${String(host.port)}` : "(none)"}${host.alwaysUseSmartHost ? " always" : ""}${d.ootb ? ", out of the box" : ""}`);
}
const addresses = await get("addresses", `/api/v2/users/${libraryUser}/addresses`, auth);
for (const a of list(addresses, "addresses")) console.log(`   address ${String(a.deliveryType)} ${String(a.physicalAddress)} device ${String(a.deviceName)} ${String(a.deviceId)}${a.isDefault ? " (default)" : ""}`);
if (values.find) {
  // Strategy users and groups by name, with their IDs: an email recipient in src/app.config.ts is a list of these IDs.
  // The response shape is not confirmed on every environment: when nothing prints, read the saved file.
  const term = encodeURIComponent(values.find);
  const recipients = await get("collaboration recipients", `/api/collaboration/recipients?searchTerm=${term}&searchPattern=CONTAINS&limit=20`, auth);
  const recipientList = list(recipients, "recipients").length ? list(recipients, "recipients") : list(recipients, "users");
  console.log(`   Strategy users and groups matching "${values.find}":`);
  for (const r of recipientList) console.log(`     ${String(r.name ?? r.fullName ?? "")}  id ${String(r.id ?? "")}  (${String(r.type ?? r.subtype ?? "")})`);
  if (!recipientList.length) console.log("     none, or another response shape: see the file");
}

console.log("\n5. Subscriptions and dynamic recipient lists");
const subs = await get("subscriptions", "/api/subscriptions?limit=50", withProject(projectId));
console.log(`   subscriptions in the project: ${list(subs, "subscriptions").length}`);
const drl = await get("dynamic recipient lists", "/api/dynamicRecipientLists?limit=50", withProject(projectId));
console.log(`   dynamic recipient lists: ${list(drl, "dynamicRecipientLists").map((d) => String(d.name)).join(", ") || "(none)"}`);
// What a subscription on the Mosaic project could send: dashboards and documents (type 55) the user can see there. An
// app without a Mosaic model has no such project (F-158)
if (appModel) {
  const content = await get("dashboards in the Mosaic project", "/api/searches/results?type=55&limit=30&getAncestors=false", withProject(projectId));
  console.log(`   dashboards and documents in "${appModel.project}": ${list(content, "result").map((o) => `${String(o.name)} ${String(o.id)}`).join("; ") || "(none)"}`);
}

if (values["try-email"]) {
  // Each variant that Library accepts sends one email, to this user only. The subject says which variant it was.
  console.log("\n6. Test emails to the signed-in user (--try-email)");
  const own = (((addresses.raw as Json | undefined)?.addresses ?? []) as Json[]).find((a) => String(a.deliveryType).toLowerCase() === "email" && a.isDefault);
  const mcpDevice = list(devices, "devices").find((d) => d.name === "MCP Email")?.id as string | undefined;
  const sentAt = new Date().toISOString();
  const text = `Test email from ${appConfig.name} (npm run library-probe --try-email), ${sentAt}.\nIf this arrived, this way of sending works.`;
  const variants: [string, string, string, Json][] = [
    // F-067: v2 failed with no device and with "Generic email"; Strategy's own MCP device is the one left
    ["v2 emails, MCP Email device", "POST", "/api/v2/emails", { recipients: [own?.physicalAddress], subject: "[MIA test 1] /api/v2/emails, MCP Email device", content: text, deviceId: mcpDevice }],
    // F-068: Library's own share emails use /api/emails with notificationType DOSSIER_COMMENT and isHTML as a string
    ["v1 emails, DOSSIER_COMMENT", "POST", "/api/emails", { notificationType: "DOSSIER_COMMENT", userIds: [libraryUser], subject: "[MIA test 2] /api/emails, DOSSIER_COMMENT", content: text.replace(/\n/g, "<br>"), isHTML: "true" }],
  ];
  if (!own || !mcpDevice) console.log(`   skipped variant 1: ${own ? "" : "no default email address "}${mcpDevice ? "" : "no MCP Email device"}`);
  for (const [label, method, path, body] of variants) {
    if (path === "/api/v2/emails" && (!own || !mcpDevice)) continue;
    const r = await request(label, method, path, auth, body);
    console.log(`   ${label}: ${r.status !== null && r.status < 300 ? "accepted: check the inbox for the subject" : "rejected"}${r.status !== null && r.status >= 400 ? `, ticket ${String((r.json as Json | undefined)?.ticketId ?? "")}` : ""}`);
  }
}

console.log(`\nVerdict: the Library REST API accepts the app's token in X-MSTR-AuthToken, as ${libraryUser}.`);
console.log(`Responses in ${OUT_DIR}`);
