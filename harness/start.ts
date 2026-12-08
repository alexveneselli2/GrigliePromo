// The dev harness (mia-ui skill, "Testing and seeing the pages without a Strategy login"): the real app on the fake
// "Griglie Promo" model (src/app/fake-griglie.ts), with one route that opens a test session with fake tokens. A test
// session, never a credential, and never in the app's own code. The image holds it, but the app never loads it: only
// `./deploy.sh --demo` runs it, in a container of its own published on the host's 127.0.0.1.
//
//   npm run harness            then open http://127.0.0.1:3000/harness/login
//   HARNESS_PORT=3100 npm run harness
//   HARNESS_LATENCY_MS=800 npm run harness   (each query waits, as Mosaic's first ones do)
//   HARNESS_CANALE=Ipermercati npm run harness   (a buyer whose security filter shows one channel)
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { DraftStore } from "../src/approvals/drafts.js";
import { startFakeGriglie } from "../src/app/fake-griglie.js";
import { appModule } from "../src/app/module.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";

const port = Number(process.env.HARNESS_PORT ?? 3000);
const latencyMs = Number(process.env.HARNESS_LATENCY_MS ?? 0);
const canale = process.env.HARNESS_CANALE || undefined;
const mosaic = await startFakeGriglie({ latencyMs, userId: "D1AA0000000000000000000000000001", ...(canale ? { canale } : {}) });
const config = parseConfig(`STRATEGY_BASE_URL=${mosaic.baseUrl}\nPORT=${port}\n`);
const dataDir = join(tmpdir(), "griglie-harness");
mkdirSync(dataDir, { recursive: true });
const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "harness", log: () => {} });
const sessions = new SessionStore<SessionData>(8 * 60 * 60 * 1000);

const app = createApp({
  config: { ...config, dataDir },
  oauth,
  sessions,
  golden: loadGolden(fileURLToPath(new URL("../evals/golden-questions.yaml", import.meta.url))),
  appModule,
  drafts: new DraftStore(join(dataDir, "approvals.json"), join(dataDir, "outbox.jsonl")),
  audit: new AuditLog(join(dataDir, "audit.jsonl")),
  log: (line) => console.log(line),
  fetch: async () => new Response(JSON.stringify({ fullName: "Buyer, Test", id: "D1AA0000000000000000000000000001" }), { headers: { "content-type": "application/json" } }),
});

const outer = express();
outer.get("/harness/login", (_req, res) => {
  const auth = oauth.newSession();
  auth.saveTokens({ access_token: "harness-access", refresh_token: "harness-refresh", token_type: "Bearer", expires_in: 8 * 3600 });
  const s = sessions.create({ auth, identity: undefined });
  res.cookie(SESSION_COOKIE, s.id, { httpOnly: true, sameSite: "lax", path: "/" });
  res.redirect("/");
});
outer.use(app);
// HARNESS_HOST=0.0.0.0 only inside the demo container, which Docker publishes on the host's 127.0.0.1 (deploy.sh --demo)
const host = process.env.HARNESS_HOST || "127.0.0.1";
outer.listen(port, host, () => {
  console.log(`Harness: http://${host}:${port}/harness/login (fake Mosaic ${mosaic.baseUrl}, data ${dataDir})`);
});
