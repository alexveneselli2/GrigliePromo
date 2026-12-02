// Files on a disk that survives restarts (kit v0.4): every file the app keeps is in MIA_DATA_DIR, written so that a
// crash leaves a whole file, and a new process on the same folder finds what the last one wrote.
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { describe, expect, it, vi } from "vitest";
import { DraftStore } from "../src/approvals/drafts.js";
import { parseConfig, VAR_DIR } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";
import { TEST_MOSAIC } from "./fake-mosaic.js";

// The kit's email action is tested whatever the app's config says: an app that sends no email deletes its `email`
// block, and these tests still run against an empty one (F-159)
vi.mock("../src/app.config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/app.config.js")>();
  return { ...real, appConfig: { ...real.appConfig, email: (real.appConfig as { email?: unknown }).email ?? { recipients: {} } } };
});

describe("the data folder", () => {
  it("is var/ in the repository by default, and MIA_DATA_DIR when set", () => {
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\n").dataDir).toBe(VAR_DIR.replace(/\/$/, ""));
    expect(parseConfig("STRATEGY_BASE_URL=https://studio.example.com\nMIA_DATA_DIR=/var/data\n").dataDir).toBe("/var/data");
  });

  it("holds the web app's drafts, outbox and audit, and a new store on it after a restart finds the drafts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mia-data-"));
    let handler: express.Express | undefined;
    const server = createServer((req, res) => handler!(req, res)).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = (server.address() as AddressInfo).port;
    const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\nMIA_DATA_DIR=${dir}\n`);
    const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
    const sessions = new SessionStore<SessionData>(60_000);
    handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: TEST_MOSAIC, log: () => {} });
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT-must-not-leak", refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: undefined });
    s.data.mosaic = { userId: "U-ME", projectId: "P", semantics: undefined };
    const cookie = `${SESSION_COOKIE}=${s.id}`;
    const post = (path: string) => fetch(`${config.appBaseUrl}${path}`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" });
    const { draft } = (await (await post("/api/email/test")).json()) as { draft: { id: string } };
    expect((await post(`/api/drafts/${draft.id}/approve`)).status).toBe(200);
    server.close();

    expect(readdirSync(dir).sort()).toEqual(["approvals.json", "audit.jsonl", "outbox.jsonl"]);
    // The next process, on the same disk, finds the approved draft; no temporary file is left behind
    const after = new DraftStore(join(dir, "approvals.json"), join(dir, "outbox.jsonl"));
    expect(after.get("U-ME", draft.id)).toMatchObject({ status: "approved" });
    const text = readdirSync(dir).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    expect(text).not.toMatch(/AT-must-not-leak|RT-must-not-leak/);
    for (const f of ["audit.jsonl", "outbox.jsonl"]) for (const line of readFileSync(join(dir, f), "utf8").trim().split("\n")) expect(() => JSON.parse(line)).not.toThrow();
    expect(existsSync(join(dir, `approvals.json.${process.pid}.tmp`))).toBe(false);
  });
});
