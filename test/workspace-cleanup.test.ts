// MIA Assistant's conversation folders end with their session (F-187, F-188, D-038): at sign-out, once the idle time has
// passed, and at start-up, while a live conversation keeps its transcripts for resume. On a temporary root, with no
// model and no network.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prepareWorkspace, removeWorkspace } from "../src/agent/assistant.js";
import { conversationKey, sweepConversations } from "../src/agent/chat.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import { createApp, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore, type Session } from "../src/web/session.js";

const IDLE_MS = 60 * 60 * 1000;
const scratch = mkdtempSync(join(tmpdir(), "mia-workspace-cleanup-test-"));
const servers: Server[] = [];
let root: string;

afterAll(() => {
  servers.forEach((s) => s.close());
  rmSync(scratch, { recursive: true, force: true });
});

beforeEach(() => {
  root = mkdtempSync(join(scratch, "root-"));
});

/** The kit's server on a temporary workspace root, with a session store whose clock the test moves */
async function serve(clock: { t: number } = { t: Date.now() }) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const config = parseConfig(`STRATEGY_BASE_URL=https://studio.example.com\nPORT=${port}\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(IDLE_MS, () => clock.t);
  const audit = new AuditLog(join(mkdtempSync(join(scratch, "data-")), "audit.jsonl"));
  handler = createApp({ config, oauth, sessions, golden: loadGolden(), mosaic: null, log: () => {}, audit, workspaceRoot: root });
  /** A signed-in session whose conversation has run a turn: its folder with a transcript, and the SDK session to resume */
  const withConversation = () => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT", refresh_token: "RT", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: undefined });
    const workspaceKey = randomUUID();
    const resume = randomUUID();
    s.data.app = { assistant: { workspaceKey, resume, busy: false, sessionContext: undefined, spent: 0, lang: "en", emit: () => {} } };
    const transcript = writeTranscript(workspaceKey, resume);
    return { s, workspaceKey, resume, transcript };
  };
  const logout = (s: Session<SessionData>) => fetch(`${config.appBaseUrl}/auth/logout`, { method: "POST", redirect: "manual", headers: { cookie: `${SESSION_COOKIE}=${s.id}` } });
  return { sessions, withConversation, logout };
}

/** A transcript where the Agent SDK keeps one, under the workspace's CLAUDE_CONFIG_DIR */
function writeTranscript(key: string, sessionId: string): string {
  const { configDir } = prepareWorkspace(key, root);
  const dir = join(configDir, "projects", "workspace");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${sessionId}.jsonl`);
  writeFileSync(file, '{"type":"user"}\n');
  return file;
}

/** A folder last touched `ms` ago */
function age(path: string, ms: number): void {
  const t = new Date(Date.now() - ms);
  utimesSync(path, t, t);
}

describe("a conversation's folder at sign-out (F-188)", () => {
  it("is gone after POST /auth/logout, and another session's folder, transcript and resume stay", async () => {
    const { withConversation, logout, sessions } = await serve();
    const out = withConversation();
    const other = withConversation();
    const res = await logout(out.s);
    expect(res.status).toBe(303);
    expect(existsSync(join(root, out.workspaceKey))).toBe(false);
    expect(existsSync(other.transcript)).toBe(true);
    const still = sessions.get(other.s.id)!;
    expect(conversationKey(still)).toBe(other.workspaceKey);
    expect((still.data.app?.assistant as { resume?: string }).resume).toBe(other.resume);
  });

  it("is gone when the session ends because its login has to start again", async () => {
    const { withConversation, sessions } = await serve();
    const c = withConversation();
    sessions.delete(c.s.id);
    expect(existsSync(join(root, c.workspaceKey))).toBe(false);
  });

  it("stays when the session moves to a new id at sign-in", async () => {
    const { withConversation, sessions } = await serve();
    const c = withConversation();
    const next = sessions.rotate(c.s);
    expect(existsSync(c.transcript)).toBe(true);
    expect(conversationKey(next)).toBe(c.workspaceKey);
  });
});

describe("a session past its idle time (F-188)", () => {
  it("has its folder swept though nobody asks for it again, while a live session's folder stays", async () => {
    const clock = { t: Date.now() };
    const { withConversation, sessions } = await serve(clock);
    const stopped = withConversation();
    clock.t += IDLE_MS / 2;
    const live = withConversation();
    clock.t += IDLE_MS / 2 + 1;
    expect(sweepConversations(sessions, root)).toBe(0);
    expect(existsSync(join(root, stopped.workspaceKey))).toBe(false);
    expect(sessions.get(stopped.s.id)).toBeUndefined();
    expect(existsSync(live.transcript)).toBe(true);
    expect(sessions.get(live.s.id)).toBeDefined();
  });

  it("has its folder removed when a request finds it expired", async () => {
    const clock = { t: Date.now() };
    const { withConversation, sessions } = await serve(clock);
    const c = withConversation();
    clock.t += IDLE_MS + 1;
    expect(sessions.get(c.s.id)).toBeUndefined();
    expect(existsSync(join(root, c.workspaceKey))).toBe(false);
  });
});

describe("the start-up sweep (F-188)", () => {
  it("removes only the conversation folders not touched within the idle time", () => {
    const old = randomUUID();
    const recent = randomUUID();
    writeTranscript(old, randomUUID());
    const kept = writeTranscript(recent, randomUUID());
    age(join(root, old), IDLE_MS + 60_000);
    age(join(root, recent), IDLE_MS - 60_000);
    // a script's workspace (npm run ask, eval) and the one-turn comment's are not conversations: never swept
    for (const key of ["cli-me", "advice"]) {
      prepareWorkspace(key, root);
      age(join(root, key), IDLE_MS * 10);
    }
    expect(sweepConversations(new SessionStore<SessionData>(IDLE_MS), root)).toBe(1);
    expect(existsSync(join(root, old))).toBe(false);
    expect(existsSync(kept)).toBe(true);
    expect(existsSync(join(root, "cli-me"))).toBe(true);
    expect(existsSync(join(root, "advice"))).toBe(true);
  });

  it("never follows a link named as a conversation, and answers 0 when there is no folder yet", () => {
    const outside = mkdtempSync(join(scratch, "outside-"));
    writeFileSync(join(outside, "keep.txt"), "x");
    const name = randomUUID();
    const link = join(root, name);
    symlinkSync(outside, link);
    // the link itself, and what it points to, both untouched for long
    const old = new Date(Date.now() - IDLE_MS * 10);
    utimesSync(outside, old, old);
    lutimesSync(link, old, old);
    expect(sweepConversations(new SessionStore<SessionData>(IDLE_MS), root)).toBe(0);
    expect(removeWorkspace(name, root)).toBe(false);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
    expect(sweepConversations(new SessionStore<SessionData>(IDLE_MS), join(root, "missing"))).toBe(0);
  });
});

describe("a live conversation (F-188)", () => {
  it("keeps its folder through the sweeps, and resume still finds its transcript", async () => {
    const { withConversation, sessions } = await serve();
    const c = withConversation();
    // its last turn was long ago, but the session is live: the sweep keeps the folder and touches it
    age(join(root, c.workspaceKey), IDLE_MS * 2);
    expect(sweepConversations(sessions, root)).toBe(0);
    expect(Date.now() - statSync(join(root, c.workspaceKey)).mtimeMs).toBeLessThan(IDLE_MS);
    // so a second instance of the app on the machine, starting up with no session of its own, keeps it too
    expect(sweepConversations(new SessionStore<SessionData>(IDLE_MS), root)).toBe(0);
    // the next turn resumes the same SDK session from the same CLAUDE_CONFIG_DIR
    const s = sessions.get(c.s.id)!;
    expect((s.data.app?.assistant as { resume?: string }).resume).toBe(c.resume);
    const { configDir } = prepareWorkspace(conversationKey(s)!, root);
    expect(c.transcript.startsWith(configDir)).toBe(true);
    expect(existsSync(c.transcript)).toBe(true);
  });
});

describe("removing a workspace folder (F-188)", () => {
  it("refuses a key that could leave the root, and removes only the folder named", () => {
    const sibling = mkdtempSync(join(scratch, "sibling-"));
    writeFileSync(join(sibling, "keep.txt"), "x");
    const name = sibling.slice(scratch.length + 1);
    for (const key of [`../${name}`, sibling, "..", ".", "", "a/b", `x/../../${name}`]) expect(removeWorkspace(key, root), key).toBe(false);
    expect(existsSync(join(sibling, "keep.txt"))).toBe(true);
    const key = randomUUID();
    writeTranscript(key, randomUUID());
    const other = randomUUID();
    writeTranscript(other, randomUUID());
    expect(removeWorkspace(key, root)).toBe(true);
    expect(existsSync(join(root, key))).toBe(false);
    expect(existsSync(join(root, other))).toBe(true);
    // gone already: nothing to do
    expect(removeWorkspace(key, root)).toBe(true);
  });
});
