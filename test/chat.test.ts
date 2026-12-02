// The kit's chat route of MIA Assistant (src/agent/chat.ts), with no network and no model.
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { DraftStore } from "../src/approvals/drafts.js";
import { chatLimits, cutAtWord } from "../src/agent/chat.js";
import { appModule } from "../src/app/module.js";
import { appConfig } from "../src/app.config.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { OTHER_LANG } from "./langs.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

const servers: Server[] = [];
afterAll(() => servers.forEach((s) => s.close()));

async function serve(extraEnv: string) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\n${extraEnv}`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  const dir = mkdtempSync(join(tmpdir(), "mia-chat-test-"));
  const drafts = new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl"));
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {}, appModule, drafts, audit: new AuditLog(join(dir, "audit.jsonl")) });
  const signedIn = () => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT", refresh_token: "RT", token_type: "Bearer", expires_in: 3600 });
    return sessions.create({ auth, identity: undefined });
  };
  const post = (body: unknown, cookie?: string) =>
    fetch(`${config.appBaseUrl}/api/chat`, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  return { post, cookie: () => `${SESSION_COOKIE}=${signedIn().id}` };
}

describe("POST /api/chat", () => {
  it("needs a session", async () => {
    const { post } = await serve("ANTHROPIC_API_KEY=key\n");
    expect((await post({ message: "A question" })).status).toBe(401);
  });

  it("says so when the app has no Claude key", async () => {
    const { post, cookie } = await serve("");
    const res = await post({ message: "A question", lang: OTHER_LANG }, cookie());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: appConfig.ui[OTHER_LANG].chatUnavailable });
  });

  it("refuses a message over the limit with the limit, rather than cutting it (F-100)", async () => {
    const { post, cookie } = await serve("ANTHROPIC_API_KEY=key\n");
    const max = chatLimits().message;
    const res = await post({ message: "x".repeat(max + 1), lang: OTHER_LANG }, cookie());
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: appConfig.ui[OTHER_LANG].messageTooLong.replace("{max}", String(max)), max, length: max + 1 });
  });

  it("cuts a page context over its limit at a word, with an ellipsis", () => {
    expect(cutAtWord("short", 10)).toBe("short");
    expect(cutAtWord("Account on screen: a long name here", 20)).toBe("Account on screen:…");
    expect(cutAtWord("x".repeat(30), 10)).toBe(`${"x".repeat(9)}…`);
  });

  it("refuses an empty message", async () => {
    const { post, cookie } = await serve("ANTHROPIC_API_KEY=key\n");
    expect((await post({ message: "  " }, cookie())).status).toBe(400);
  });
});
