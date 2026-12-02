// npm run dev / npm start: the web app. Local: http://127.0.0.1:<PORT>, reachable only from this machine (in a container,
// MIA_LISTEN_HOST=0.0.0.0 listens on all of the container's interfaces, published on the host's loopback only, F-152).
// Hosted (PUBLIC_URL set): all interfaces on PORT, behind the platform's HTTPS proxy (P8, D-007).
// No watch mode: each restart drops the in-memory sessions and registers a new OAuth client.
// The Strategy environment (D-042, spec 09): locally, the one chosen on the welcome page (environment.json in the data
// folder), then STRATEGY_BASE_URL, then none, which the welcome page asks for; a change restarts the app in-process
// (src/web/runtime.ts). Hosted, STRATEGY_BASE_URL only.
import { sweepConversations } from "../agent/chat.js";
import { appModule } from "../app/module.js";
import { appConfig } from "../app.config.js";
import { loadWebSettings } from "../config.js";
import { EnvironmentStore } from "./environment.js";
import { startWeb } from "./runtime.js";
import { SESSION_IDLE_MS } from "./server.js";

// A stop (SIGTERM from Docker, a platform, or the desktop app's watcher) runs the process's exit handlers, as Node's
// default for the signal does not: the Agent SDK's stop the Claude Code processes a MIA Assistant turn started (F-159)
process.once("SIGTERM", () => process.exit(0));

const settings = loadWebSettings();
const web = await startWeb({ settings, store: new EnvironmentStore(settings.dataDir), log: console.log, appModule }).catch((error: unknown) => {
  console.error(`Cannot listen on ${settings.listenHost}:${settings.port}: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});

// MIA Assistant's conversation folders, with the Agent SDK's transcripts (F-188): at start-up, those not touched within
// the idle time (a run that stopped left them; a second instance's live ones stay); then every few minutes, those of
// sessions past their idle time and of runs that stopped. Sign-out removes its own at once (server.ts). The sweep reads
// the live session store, which a change of environment replaces
const removed = sweepConversations(web.current().sessions);
if (removed) console.log(`[chat] start-up: ${removed} conversation folders of earlier runs removed`);
setInterval(() => sweepConversations(web.current().sessions), Math.min(10 * 60 * 1000, SESSION_IDLE_MS / 4)).unref();

const config = web.current().config;
console.log(`${appConfig.name}: ${config.appBaseUrl}`);
if (config.mosaicMcpUrl) console.log(`Mosaic MCP ${config.mosaicMcpUrl}; OAuth callback ${config.oauthRedirectUri}`);
else console.log(`No Strategy environment set: the welcome page asks for one; OAuth callback ${config.oauthRedirectUri}`);
