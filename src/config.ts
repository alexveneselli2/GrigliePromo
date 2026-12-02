// Typed configuration from .env.local.
// The file is parsed with dotenv.parse into this object, never into process.env,
// so its values reach a child process only when code passes them on purpose.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

export const ENV_FILE = fileURLToPath(new URL("../.env.local", import.meta.url));
// Runtime files (git-ignored): audit log, approvals, simulated outbox
export const VAR_DIR = fileURLToPath(new URL("../var/", import.meta.url));
export const MOSAIC_MCP_PATH = "/collaboration/mcp/mosaic";
// The OAuth callback is the app's root on a loopback IP: the Library authorization server accepts
// http://127.0.0.1:<any port>/ (RFC 8252 loopback redirect) and rejects localhost and other paths (findings F-016, F-017).
export const APP_HOST = "127.0.0.1";
export const OAUTH_CALLBACK_PATH = "/";

const baseUrl = z
  .url({ protocol: /^https?$/ })
  .refine((v) => {
    const u = new URL(v);
    return u.pathname === "/" && !u.search && !u.hash && !v.endsWith("/");
  }, "protocol and host only, no path and no trailing slash");

const optionalText = z.string().trim().min(1).optional();

// The public address of a hosted app. Library allows https://<host> with NO trailing slash as the callback
// (findings F-031, F-032), so the callback is this value exactly; a loopback run leaves it unset.
const publicUrl = z
  .url({ protocol: /^https$/ })
  .refine((v) => {
    const u = new URL(v);
    return u.pathname === "/" && !u.search && !u.hash && !v.endsWith("/");
  }, "https and host only, no path and no trailing slash");

export const ENV_KEYS = ["STRATEGY_BASE_URL", "PUBLIC_URL", "PORT", "MIA_LISTEN_HOST", "ANTHROPIC_API_KEY", "MIA_ORCHESTRATOR_MODEL", "MIA_ANALYST_MODEL", "MIA_MAX_BUDGET_USD", "STRATEGY_OAUTH_CLIENT_ID", "MIA_EMAIL_DELIVERY", "MIA_EMAIL_TEST_TO_ME", "DATABASE_URL", "MIA_DATA_DIR"] as const;

const EnvSchema = z.object({
  STRATEGY_BASE_URL: baseUrl,
  PUBLIC_URL: publicUrl.optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // A loopback run inside a container (F-152): the server listens on every interface of the container, so that
  // `docker run -p 127.0.0.1:<PORT>:<PORT>` reaches it, while the callback stays http://127.0.0.1:<PORT>/.
  // Only these two values; a hosted run (PUBLIC_URL) always listens on 0.0.0.0.
  MIA_LISTEN_HOST: z.enum(["127.0.0.1", "0.0.0.0"]).optional(),
  // Agent settings, needed from P2
  ANTHROPIC_API_KEY: optionalText,
  MIA_ORCHESTRATOR_MODEL: z.string().trim().min(1).default("claude-sonnet-5-5"),
  MIA_ANALYST_MODEL: z.string().trim().min(1).default("claude-sonnet-5-5"),
  MIA_MAX_BUDGET_USD: z.coerce.number().positive().default(0.5),
  // Only if an administrator registers our OAuth client (Q-1)
  STRATEGY_OAUTH_CLIENT_ID: optionalText,
  // Approved emails: the simulated outbox, or Strategy's email service as the signed-in user (D-015)
  MIA_EMAIL_DELIVERY: z.enum(["simulated", "strategy"]).default("simulated"),
  // For tests and demos (kit v0.4, D-017): every approved email goes only to the person who approves it
  MIA_EMAIL_TEST_TO_ME: z.enum(["true", "false"]).default("false"),
  // Write-back (kit v0.4): the customer's database, for the rows of approved actions. A secret: server only
  // Where the app keeps its files (kit v0.4): approvals, outbox, audit, probe output. A persistent disk when hosted
  MIA_DATA_DIR: z.string().trim().min(1).optional(),
  DATABASE_URL: z.string().trim().regex(/^postgres(ql)?:\/\/[^\s]+$/, "a postgres:// or postgresql:// URL").optional(),
});

export interface Config {
  strategyBaseUrl: string;
  mosaicMcpUrl: string;
  port: number;
  appBaseUrl: string;
  /** 127.0.0.1 for a local run (0.0.0.0 inside a container, MIA_LISTEN_HOST); 0.0.0.0 behind a platform's proxy when PUBLIC_URL is set */
  listenHost: string;
  /** true when the app is served at a public https address */
  hosted: boolean;
  oauthRedirectUri: string;
  oauthClientId: string | undefined;
  anthropicApiKey: string | undefined;
  orchestratorModel: string;
  analystModel: string;
  maxBudgetUsd: number;
  /** how approved emails leave: written to the simulated outbox, or sent by Strategy as the signed-in user (D-015) */
  emailDelivery: "simulated" | "strategy";
  /** true: every approved email goes only to the approver, marked as a test, with the intended recipients on its first line (D-017) */
  emailTestToMe: boolean;
  /** the write-back database (kit v0.4); a secret: never logged, never sent to the browser, the model or the audit */
  databaseUrl: string | undefined;
  /** the folder of every file the app keeps (MIA_DATA_DIR, default var/ in the repository); never a secret in it */
  dataDir: string;
}

// The web app's settings (D-042, spec 09): the Strategy address may be chosen on the welcome page and kept in the data
// folder, so STRATEGY_BASE_URL is only its proposed default, and optional, unless the app is hosted (PUBLIC_URL), where
// the operator fixes it. The scripts keep EnvSchema: they need the address.
const WebEnvSchema = EnvSchema.extend({ STRATEGY_BASE_URL: baseUrl.optional() }).superRefine((v, ctx) => {
  if (v.PUBLIC_URL !== undefined && v.STRATEGY_BASE_URL === undefined) ctx.addIssue({ code: "custom", path: ["STRATEGY_BASE_URL"], message: "required when PUBLIC_URL is set" });
});

/** Builds the configuration from the text of an env file. Errors name the variable, never its value. */
export function parseConfig(text: string): Config {
  return configFrom(dotenv.parse(text));
}

function configFrom(values: Record<string, string | undefined>, schema: typeof EnvSchema | typeof WebEnvSchema = EnvSchema): Config {
  // Empty assignments (KEY=) count as unset, so the defaults apply.
  const raw = Object.fromEntries(Object.entries(values).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== ""));
  const result = schema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join(".") || "(file)"}: ${i.message}`);
    throw new Error(`Invalid .env.local\n  ${problems.join("\n  ")}`);
  }
  const env = result.data;
  const hosted = env.PUBLIC_URL !== undefined;
  const appBaseUrl = env.PUBLIC_URL ?? `http://${APP_HOST}:${env.PORT}`;
  return {
    // Only the web's loader can leave the address unset: then both are empty strings, which nothing reads before a sign-in
    strategyBaseUrl: env.STRATEGY_BASE_URL ?? "",
    mosaicMcpUrl: env.STRATEGY_BASE_URL ? `${env.STRATEGY_BASE_URL}${MOSAIC_MCP_PATH}` : "",
    port: env.PORT,
    appBaseUrl,
    listenHost: hosted ? "0.0.0.0" : (env.MIA_LISTEN_HOST ?? APP_HOST),
    hosted,
    // Local: the loopback root, with its slash. Hosted: the public address with no slash, as registered in Workstation.
    oauthRedirectUri: hosted ? appBaseUrl : `${appBaseUrl}${OAUTH_CALLBACK_PATH}`,
    oauthClientId: env.STRATEGY_OAUTH_CLIENT_ID,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    orchestratorModel: env.MIA_ORCHESTRATOR_MODEL,
    analystModel: env.MIA_ANALYST_MODEL,
    maxBudgetUsd: env.MIA_MAX_BUDGET_USD,
    emailDelivery: env.MIA_EMAIL_DELIVERY,
    emailTestToMe: env.MIA_EMAIL_TEST_TO_ME === "true",
    databaseUrl: env.DATABASE_URL,
    dataDir: resolve(env.MIA_DATA_DIR ?? VAR_DIR),
  };
}

/** Reads and parses .env.local. On a hosting platform there is no file: the settings come from its environment
 *  variables, and only the keys this app knows are read. */
export function loadConfig(file: string = ENV_FILE, env: NodeJS.ProcessEnv = process.env): Config {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    if (env.STRATEGY_BASE_URL) return configFrom(Object.fromEntries(ENV_KEYS.map((k) => [k, env[k]])));
    throw new Error(`Missing ${file}: copy .env.example to .env.local and fill it in.`);
  }
  return parseConfig(text);
}

/** The web app's settings (D-042): as `loadConfig`, but STRATEGY_BASE_URL is optional unless PUBLIC_URL is set (with
 *  none, `strategyBaseUrl` and `mosaicMcpUrl` are empty strings), and with no file the platform's variables are read
 *  whenever any of ENV_KEYS is set, so an installed app whose launcher sets only MIA_DATA_DIR can start and ask for an
 *  environment. The address the server uses comes from `withEnvironment` (src/web/environment.ts chooses it). */
export function loadWebSettings(file: string = ENV_FILE, env: NodeJS.ProcessEnv = process.env): Config {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    if (ENV_KEYS.some((k) => (env[k] ?? "").trim() !== "")) return configFrom(Object.fromEntries(ENV_KEYS.map((k) => [k, env[k]])), WebEnvSchema);
    throw new Error(`Missing ${file}: copy .env.example to .env.local and fill it in.`);
  }
  return configFrom(dotenv.parse(text), WebEnvSchema);
}

/** The configuration on a Strategy address (D-042): `url` (an origin, or undefined when none is set) gives
 *  `strategyBaseUrl` and `mosaicMcpUrl`. An administrator's STRATEGY_OAUTH_CLIENT_ID belongs to the settings' own
 *  address (`settingsUrl`), so it is dropped on any other. A new object: `config` is never changed, so the settings
 *  stay the base of every later change. */
export function withEnvironment(config: Config, url: string | undefined, settingsUrl: string | undefined): Config {
  const own = url !== undefined && settingsUrl !== undefined && originOf(url) === originOf(settingsUrl);
  return {
    ...config,
    strategyBaseUrl: url ?? "",
    mosaicMcpUrl: url ? `${url}${MOSAIC_MCP_PATH}` : "",
    oauthClientId: own ? config.oauthClientId : undefined,
  };
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** Masks a secret for output: first 4 characters and length. */
export function mask(secret: string | undefined | null): string {
  if (!secret) return "(empty)";
  return `${secret.slice(0, 4)}… (${secret.length} chars)`;
}
