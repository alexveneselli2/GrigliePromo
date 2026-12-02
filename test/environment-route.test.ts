// The route that takes a change of Strategy environment, and what the pages are told of it (D-042, spec 09, F-224).
// The real createApp with a fake environment control: its check waits on a promise the test resolves, so nothing here
// reaches the network, signs in or restarts anything (the restart is the runtime's, test/restart.test.ts).
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { DraftStore } from "../src/approvals/drafts.js";
import { AuditLog } from "../src/audit.js";
import { parseConfig, type Config } from "../src/config.js";
import { loadGolden } from "../src/evals/golden.js";
import { StrategyOAuth } from "../src/mosaic/oauth.js";
import type { StrategyCheck } from "../src/web/environment.js";
import { createApp, type EnvironmentControl, type SessionData } from "../src/web/server.js";
import { SESSION_COOKIE, SessionStore } from "../src/web/session.js";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** A fake control: it records every call, holds the lock as the runtime's would, and its check waits for the test */
function fakeControl(start: { url?: string; recent?: string[]; offered?: boolean }) {
  const state = { url: start.url, held: false, failSave: false };
  const calls: string[] = [];
  let checkCalled = deferred<string>();
  let answer: ((r: StrategyCheck | Error) => void) | undefined;
  let switched = deferred<string>();
  const control: EnvironmentControl = {
    current: () => ({ url: state.url, source: state.url ? "settings" : "none" }),
    recent: () => {
      calls.push("recent");
      return [...(start.recent ?? [])];
    },
    offered: start.offered ?? true,
    claim() {
      calls.push("claim");
      if (state.held) return false;
      state.held = true;
      return true;
    },
    release() {
      calls.push("release");
      state.held = false;
    },
    check(url) {
      calls.push(`check ${url}`);
      const seen = checkCalled;
      checkCalled = deferred<string>();
      return new Promise<StrategyCheck>((resolve, reject) => {
        answer = (r) => (r instanceof Error ? reject(r) : resolve(r));
        seen.resolve(url);
      });
    },
    choose(url) {
      calls.push(`choose ${url}`);
      if (state.failSave) throw new Error("disk full at /a/private/path");
    },
    switchTo(url) {
      calls.push(`switch ${url}`);
      switched.resolve(url);
    },
  };
  return {
    control,
    state,
    calls,
    /** resolves when the next check starts */
    checkStarted: () => checkCalled.promise,
    answer: (r: StrategyCheck | Error) => answer!(r),
    switched: () => switched.promise,
    reset() {
      calls.length = 0;
      switched = deferred<string>();
    },
  };
}

const servers: Server[] = [];
const dataDir = mkdtempSync(join(tmpdir(), "mia-environment-route-"));

/** A server on a free port with its own config (the port in it), and the control if any */
async function serve(settings: (port: number) => string, environment?: EnvironmentControl, log: (line: string) => void = () => {}) {
  let handler: express.Express | undefined;
  const server = createServer((req, res) => handler!(req, res));
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;
  const config: Config = parseConfig(`${settings(port)}PORT=${port}\nMIA_DATA_DIR=${dataDir}\n`);
  const oauth = new StrategyOAuth({ mcpUrl: config.mosaicMcpUrl, redirectUri: config.oauthRedirectUri, clientName: "test", log: () => {} });
  const sessions = new SessionStore<SessionData>(60_000);
  handler = createApp({
    config,
    oauth,
    sessions,
    golden: loadGolden(),
    mosaic: null,
    log,
    drafts: new DraftStore(join(dataDir, `approvals-${port}.json`), join(dataDir, `outbox-${port}.jsonl`)),
    audit: new AuditLog(join(dataDir, `audit-${port}.jsonl`)),
    workspaceRoot: join(dataDir, "workspaces"),
    ...(environment ? { environment } : {}),
  });
  const signedInCookie = () => {
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT-must-not-leak", refresh_token: "RT-must-not-leak", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: { source: "id_token", name: undefined, username: "someone", email: undefined, subject: undefined, claimNames: [] } });
    return `${SESSION_COOKIE}=${s.id}`;
  };
  const auditFile = join(dataDir, `audit-${port}.jsonl`);
  return { port, config, own: new URL(config.appBaseUrl).host, origin: new URL(config.appBaseUrl).origin, signedInCookie, auditFile };
}

afterAll(() => {
  for (const s of servers) s.close();
});

type Answer = { status: number; headers: IncomingHttpHeaders; text: string; json: Record<string, unknown> | undefined };

/** One raw request, with exactly the headers given (fetch would add or withhold some), on the server's port */
function call(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string }, onSent?: (abort: () => void) => void): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { ...(o.body !== undefined ? { "content-length": String(Buffer.byteLength(o.body)) } : {}), ...o.headers } }, (r) => {
      let text = "";
      r.setEncoding("utf8");
      r.on("data", (c: string) => (text += c));
      r.on("end", () => {
        let json: Record<string, unknown> | undefined;
        try {
          json = JSON.parse(text) as Record<string, unknown>;
        } catch {
          json = undefined;
        }
        resolve({ status: r.statusCode!, headers: r.headers, text, json });
      });
    });
    req.on("error", reject);
    req.end(o.body);
    onSent?.(() => req.destroy());
  });
}

describe("the route that changes the Strategy environment (D-042)", () => {
  it("a change is taken only from the app's own page as JSON, one at a time, checked before it is saved and refused under PUBLIC_URL; the welcome texts name the environment and the ones used before", async () => {
    const settings = "https://Studio.Example.com";
    const fake = fakeControl({ url: settings, recent: ["https://studio.example.com", "https://other.example.com:8443"] });
    const app = await serve(() => `STRATEGY_BASE_URL=${settings}\n`, fake.control);
    const json = { "content-type": "application/json" };
    const own = { host: app.own, origin: app.origin, ...json };
    const post = (headers: Record<string, string>, body: unknown, onSent?: (abort: () => void) => void) =>
      call(app.port, { method: "POST", path: "/api/environment", headers, body: typeof body === "string" ? body : JSON.stringify(body) }, onSent);
    const NEW = "https://next.example.com";

    // --- the welcome texts and /api/me name the environment and the ones used before
    const welcome = await call(app.port, { path: "/api/welcome", headers: { host: app.own } });
    expect(welcome.status).toBe(200);
    expect(welcome.json!.environment).toEqual({ host: "studio.example.com", recent: ["https://studio.example.com", "https://other.example.com:8443"], offered: true, needed: false });
    expect((welcome.json!.app as Record<string, unknown>).hosted).toBe(false);
    const me = await call(app.port, { path: "/api/me", headers: { host: app.own, cookie: app.signedInCookie() } });
    expect(me.status).toBe(200);
    expect((me.json!.app as Record<string, unknown>).environment).toEqual({ host: "studio.example.com", offered: true });
    fake.reset();

    // --- the same-origin rule: 403 `origin`, before the address is even read, and the lock never taken
    const refusedOrigin: Record<string, string>[] = [
      { host: app.own, ...json }, // neither Origin nor Sec-Fetch-Site
      { host: app.own, origin: "null", ...json },
      { host: app.own, origin: "https://evil.example.com", ...json },
      { host: app.own, origin: "https://evil.example.com", "sec-fetch-site": "same-origin", ...json },
      { host: app.own, origin: app.origin, "sec-fetch-site": "cross-site", ...json },
      { host: app.own, origin: app.origin, "sec-fetch-site": "same-site", ...json },
      { host: app.own, "sec-fetch-site": "none", ...json },
      { host: `localhost:${app.port}`, origin: app.origin, ...json }, // another Host (DNS rebinding)
      { host: "evil.example.com", "sec-fetch-site": "same-origin", ...json },
      { host: app.own, origin: app.origin, "content-type": "text/plain" }, // a type other than JSON
      { host: app.own, origin: app.origin, "content-type": "application/x-www-form-urlencoded" },
      { host: app.own, origin: app.origin }, // no type at all
    ];
    for (const headers of refusedOrigin) {
      const r = await post(headers, { url: NEW });
      expect(r.status, JSON.stringify(headers)).toBe(403);
      expect(r.json).toEqual({ code: "origin" });
    }
    // the form a cross-site page could send: urlencoded, its body never read as an address
    expect((await post({ host: app.own, origin: "https://evil.example.com", "content-type": "application/x-www-form-urlencoded" }, `url=${encodeURIComponent(NEW)}`)).status).toBe(403);
    // the rule comes before the address rule: a cross-site request with a bad address still gets 403
    expect((await post({ host: app.own, origin: "https://evil.example.com", ...json }, { url: "http://bad" })).status).toBe(403);
    expect(fake.calls).toEqual([]);

    // --- the address rule: 400 `address`, never the text typed back
    const secret = "pa55-not-a-real-secret";
    for (const url of [`https://user:${secret}@next.example.com`, `http://${secret}.example.com`, `https://next.example.com/${secret}`, `https://next.example.com/?k=${secret}`, "", 42, null]) {
      const r = await post(own, { url });
      expect(r.status, String(url)).toBe(400);
      expect(r.json).toEqual({ code: "address" });
      expect(r.text).not.toContain(secret);
    }
    expect((await post(own, {})).status).toBe(400);
    // the page's own request without Origin, with Sec-Fetch-Site same-origin, passes the rule as well
    expect((await post({ host: app.own, "sec-fetch-site": "same-origin", ...json }, { url: "nope" })).json).toEqual({ code: "address" });
    expect(fake.calls).toEqual([]);

    // --- the current address: 200 `{ same: true }` (compared as an origin), no check, the lock released
    const same = await post({ ...own, "sec-fetch-site": "same-origin" }, { url: "https://studio.example.com/" });
    expect(same.status).toBe(200);
    expect(same.json).toEqual({ same: true });
    expect(fake.calls).toEqual(["claim", "release"]);
    expect(fake.state.held).toBe(false);
    fake.reset();

    // --- a failed check: 502 with its code and status only, nothing saved, no switch, the lock released
    let started = fake.checkStarted();
    let pending = post(own, { url: NEW });
    expect(await started).toBe(NEW);
    fake.answer({ ok: false, code: "not-strategy", status: 404 });
    let r = await pending;
    expect(r.status).toBe(502);
    expect(r.json).toEqual({ code: "not-strategy", status: 404 });
    started = fake.checkStarted();
    pending = post(own, { url: "https://Next.Example.com:443" });
    expect(await started).toBe(NEW); // the origin, as the rule keeps it
    fake.answer({ ok: false, code: "unreachable" });
    r = await pending;
    expect(r.status).toBe(502);
    expect(r.json).toEqual({ code: "unreachable" });
    expect(fake.calls).toEqual(["claim", `check ${NEW}`, "release", "claim", `check ${NEW}`, "release"]);
    expect(fake.state.held).toBe(false);
    fake.reset();

    // --- a check that throws: a code only, never its words, and the lock released in the `finally`
    started = fake.checkStarted();
    pending = post(own, { url: NEW });
    await started;
    fake.answer(new Error(`boom ${secret}`));
    r = await pending;
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ code: "failed" });
    expect(r.text).not.toContain(secret);
    expect(fake.calls).toEqual(["claim", `check ${NEW}`, "release"]);
    fake.reset();

    // --- a save that throws: the same, and no switch
    fake.state.failSave = true;
    started = fake.checkStarted();
    pending = post(own, { url: NEW });
    await started;
    fake.answer({ ok: true });
    r = await pending;
    expect(r.status).toBe(500);
    expect(r.json).toEqual({ code: "failed" });
    expect(r.text).not.toContain("private");
    expect(fake.calls).toEqual(["claim", `check ${NEW}`, `choose ${NEW}`, "release"]);
    expect(fake.state.held).toBe(false);
    fake.state.failSave = false;
    fake.reset();

    // --- one change at a time: a second POST during the first's check gets 409, and is neither checked nor saved
    started = fake.checkStarted();
    pending = post(own, { url: NEW });
    await started;
    const busy = await post(own, { url: "https://third.example.com" });
    expect(busy.status).toBe(409);
    expect(busy.json).toEqual({ code: "busy" });
    // the order of the answers: the address rule before the lock, the lock before the current address
    expect((await post(own, { url: "http://bad.example.com" })).status).toBe(400);
    expect((await post(own, { url: settings })).status).toBe(409);
    expect(fake.calls).toEqual(["claim", `check ${NEW}`, "claim", "claim"]);
    // the first passes its check: saved, answered with the host, then switched once the answer is out; the lock stays
    // held (the runtime releases it once the new server listens)
    fake.answer({ ok: true });
    r = await pending;
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ host: "next.example.com" });
    expect(await fake.switched()).toBe(NEW);
    expect(fake.calls).toEqual(["claim", `check ${NEW}`, "claim", "claim", `choose ${NEW}`, `switch ${NEW}`]);
    expect(fake.state.held).toBe(true);
    expect((await post(own, { url: "https://third.example.com" })).status).toBe(409);
    fake.control.release();
    fake.reset();

    // --- the browser leaves during the check: the choice is saved and the switch still runs, once
    started = fake.checkStarted();
    let abort: () => void = () => {};
    const dropped = post(own, { url: NEW }, (a) => (abort = a)).catch(() => undefined);
    await started;
    abort();
    await dropped;
    await new Promise((res) => setTimeout(res, 50));
    fake.answer({ ok: true });
    expect(await fake.switched()).toBe(NEW);
    await new Promise((res) => setTimeout(res, 50));
    expect(fake.calls.filter((c) => c.startsWith("switch"))).toEqual([`switch ${NEW}`]);
    expect(fake.calls).toEqual(["claim", `check ${NEW}`, `choose ${NEW}`, `switch ${NEW}`]);
    fake.control.release();

    // --- the first start: none set; the welcome texts ask, and /auth/login goes back to the welcome page, no session
    const none = fakeControl({ recent: [] });
    const first = await serve(() => "STRATEGY_BASE_URL=https://unused.example.com\n", none.control);
    const asked = await call(first.port, { path: "/api/welcome", headers: { host: first.own } });
    expect(asked.json!.environment).toEqual({ host: null, recent: [], offered: true, needed: true });
    const login = await call(first.port, { path: "/auth/login", headers: { host: first.own } });
    expect(login.status).toBe(302);
    expect(login.headers.location).toBe("/");
    expect(login.headers["set-cookie"]).toBeUndefined();

    // --- under PUBLIC_URL: the route is not there, whatever the request, and the pages are told it is not offered
    const fixed = fakeControl({ url: "https://studio.example.com", recent: ["https://other.example.com"], offered: false });
    const hosted = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\nPUBLIC_URL=https://app.example.com\n", fixed.control);
    expect(hosted.config.hosted).toBe(true);
    const refused = await call(hosted.port, { method: "POST", path: "/api/environment", headers: { host: hosted.own, origin: hosted.origin, ...json }, body: JSON.stringify({ url: NEW }) });
    expect(refused.status).toBe(404);
    expect(refused.json).toBeUndefined();
    const hostedWelcome = await call(hosted.port, { path: "/api/welcome", headers: { host: hosted.own } });
    expect(hostedWelcome.json!.environment).toEqual({ host: "studio.example.com", recent: [], offered: false, needed: false });
    const hostedMe = await call(hosted.port, { path: "/api/me", headers: { host: hosted.own, cookie: hosted.signedInCookie() } });
    expect((hostedMe.json!.app as Record<string, unknown>).environment).toEqual({ host: "studio.example.com", offered: false });
    // a control that says it is not offered is refused the same way, even on a local server
    const notOffered = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\n", fakeControl({ url: "https://studio.example.com", offered: false }).control);
    expect((await call(notOffered.port, { method: "POST", path: "/api/environment", headers: { host: notOffered.own, origin: notOffered.origin, ...json }, body: JSON.stringify({ url: NEW }) })).status).toBe(404);
    expect(fixed.calls).toEqual([]);

    // --- with no control: no route, and neither the welcome texts nor /api/me gain a key
    const plain = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\n");
    expect((await call(plain.port, { method: "POST", path: "/api/environment", headers: { host: plain.own, origin: plain.origin, ...json }, body: JSON.stringify({ url: NEW }) })).status).toBe(404);
    const plainWelcome = await call(plain.port, { path: "/api/welcome", headers: { host: plain.own } });
    expect(Object.keys(plainWelcome.json!)).toEqual(["app"]);
    const plainMe = await call(plain.port, { path: "/api/me", headers: { host: plain.own, cookie: plain.signedInCookie() } });
    expect(plainMe.json!.app).not.toHaveProperty("environment");
  });

  it("sign-out for a change of environment ends on the welcome page's form, only where the environment can change", async () => {
    /** A sign-out from the account menu (`then` as given) on a signed-in session: where it ends, the cookie cleared,
     *  and the session gone (its cookie gets 401 on /api/me afterwards) */
    const signOut = async (s: Awaited<ReturnType<typeof serve>>, then?: string) => {
      const cookie = s.signedInCookie();
      const out = await call(s.port, { method: "POST", path: `/auth/logout${then === undefined ? "" : `?then=${then}`}`, headers: { host: s.own, cookie } });
      expect(out.status).toBe(303);
      expect(String(out.headers["set-cookie"])).toContain(`${SESSION_COOKIE}=;`);
      expect((await call(s.port, { path: "/api/me", headers: { host: s.own, cookie } })).status).toBe(401);
      return out.headers.location;
    };

    // --- a local server with the environment control: Change environment ends on the welcome page with the form open
    // (#environment, T122b); a plain sign-out, or any other `then`, ends on the signed-out page as before
    const local = fakeControl({ url: "https://studio.example.com", recent: [] });
    const here = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\n", local.control);
    expect(await signOut(here, "environment")).toBe("/#environment");
    expect(await signOut(here)).toBe("/signed-out");
    for (const other of ["", "other", "Environment", "https%3A%2F%2Fevil.example.com", "environment&then=environment"]) expect(await signOut(here, other), other).toBe("/signed-out");
    // with no session it still ends on the form: nothing to sign out, the same page
    const bare = await call(here.port, { method: "POST", path: "/auth/logout?then=environment", headers: { host: here.own } });
    expect(bare.status).toBe(303);
    expect(bare.headers.location).toBe("/#environment");
    // signing out changes nothing of the environment: no lock taken, no check, no save, no switch
    expect(local.calls.filter((c) => c !== "recent")).toEqual([]);

    // --- under PUBLIC_URL, a control that says it is not offered, and no control at all: the signed-out page, as before
    const hosted = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\nPUBLIC_URL=https://app.example.com\n", fakeControl({ url: "https://studio.example.com", offered: false }).control);
    const notOffered = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\n", fakeControl({ url: "https://studio.example.com", offered: false }).control);
    const plain = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\n");
    for (const s of [hosted, notOffered, plain]) {
      expect(await signOut(s, "environment")).toBe("/signed-out");
      expect(await signOut(s)).toBe("/signed-out");
    }
  });

  it("the audit records a change and a refused address with the host and a code only", async () => {
    const lines: string[] = [];
    const settings = "https://Studio.Example.com";
    const fake = fakeControl({ url: settings, recent: [] });
    const app = await serve(() => `STRATEGY_BASE_URL=${settings}\n`, fake.control, (l) => lines.push(l));
    const own = { host: app.own, origin: app.origin, "content-type": "application/json" };
    const post = (body: unknown, headers: Record<string, string> = own, onSent?: (abort: () => void) => void) =>
      call(app.port, { method: "POST", path: "/api/environment", headers, body: JSON.stringify(body) }, onSent);
    /** The audit file's entries, each without its time */
    const entries = () =>
      existsSync(app.auditFile)
        ? readFileSync(app.auditFile, "utf8").trim().split("\n").filter(Boolean).map((l) => {
            const { at, ...rest } = JSON.parse(l) as Record<string, unknown>;
            expect(typeof at).toBe("string");
            return rest;
          })
        : [];
    const server = { session: "server", user: "server", kind: "environment" };
    const secret = "pa55-not-a-real-secret";

    // --- an address the rule refuses: its code only, never the text typed, nor a host read from it
    for (const url of [`https://user:${secret}@evil.example.com`, `http://${secret}.example.com`, `https://next.example.com/${secret}`, `https://next.example.com/?k=${secret}`]) {
      expect((await post({ url })).status).toBe(400);
    }
    expect(entries()).toEqual(Array.from({ length: 4 }, () => ({ ...server, action: "environment refused", code: "address" })));
    expect(lines).toEqual(Array.from({ length: 4 }, () => "[environment] refused an address (address)"));

    // --- what is not a change or a refusal of the address writes nothing: another origin, the current address
    expect((await post({ url: `https://${secret}.example.com` }, { ...own, origin: "https://evil.example.com" })).status).toBe(403);
    expect((await post({ url: "https://studio.example.com" })).json).toEqual({ same: true });
    expect(entries()).toHaveLength(4);
    expect(lines).toHaveLength(4);

    // --- a refused check: the host (as the rule keeps it), the code and the status when there is one
    let started = fake.checkStarted();
    let pending = post({ url: "https://Next.Example.com:8443/" });
    await started;
    fake.answer({ ok: false, code: "not-strategy", status: 404 });
    expect((await pending).status).toBe(502);
    started = fake.checkStarted();
    pending = post({ url: "https://gone.example.com" });
    await started;
    fake.answer({ ok: false, code: "unreachable" });
    expect((await pending).status).toBe(502);
    expect(entries().slice(4)).toEqual([
      { ...server, action: "environment refused", host: "next.example.com:8443", code: "not-strategy", status: 404 },
      { ...server, action: "environment refused", host: "gone.example.com", code: "unreachable" },
    ]);
    expect(lines.slice(4)).toEqual(["[environment] refused next.example.com:8443 (not-strategy, HTTP 404)", "[environment] refused gone.example.com (unreachable)"]);

    // --- a change: from the old host to the new one, written once the switch is handed over
    started = fake.checkStarted();
    pending = post({ url: "https://next.example.com:8443" });
    await started;
    fake.answer({ ok: true });
    expect((await pending).json).toEqual({ host: "next.example.com:8443" });
    expect(await fake.switched()).toBe("https://next.example.com:8443");
    fake.control.release();
    fake.reset();
    expect(entries().slice(6)).toEqual([{ ...server, action: "environment changed", from: "studio.example.com", to: "next.example.com:8443" }]);
    expect(lines.slice(6)).toEqual(["[environment] changed from studio.example.com to next.example.com:8443"]);

    // --- a change whose browser left during the check: the same one line
    started = fake.checkStarted();
    let abort: () => void = () => {};
    const dropped = post({ url: "https://third.example.com" }, own, (a) => (abort = a)).catch(() => undefined);
    await started;
    abort();
    await dropped;
    await new Promise((res) => setTimeout(res, 50));
    fake.answer({ ok: true });
    expect(await fake.switched()).toBe("https://third.example.com");
    fake.control.release();
    expect(entries().slice(7)).toEqual([{ ...server, action: "environment changed", from: "studio.example.com", to: "third.example.com" }]);

    // --- a change from none (the first start): from "none"
    const noneLines: string[] = [];
    const none = fakeControl({ recent: [] });
    const first = await serve(() => "STRATEGY_BASE_URL=https://unused.example.com\n", none.control, (l) => noneLines.push(l));
    started = none.checkStarted();
    pending = call(first.port, { method: "POST", path: "/api/environment", headers: { host: first.own, origin: first.origin, "content-type": "application/json" }, body: JSON.stringify({ url: "https://next.example.com" }) });
    await started;
    none.answer({ ok: true });
    expect((await pending).status).toBe(200);
    const firstEntries = readFileSync(first.auditFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(firstEntries.map(({ at: _at, ...rest }) => rest)).toEqual([{ ...server, action: "environment changed", from: "none", to: "next.example.com" }]);
    expect(noneLines).toEqual(["[environment] changed from none to next.example.com"]);

    // --- the lines are on nobody's audit page, and the text typed is nowhere: not in the file, not on the console
    const log = new AuditLog(app.auditFile);
    expect(log.readFor("server")).toHaveLength(8);
    expect(log.readFor("someone")).toEqual([]);
    const all = readFileSync(app.auditFile, "utf8") + lines.join("\n");
    for (const word of [secret, "user:", "evil", "?k=", "http://"]) expect(all, word).not.toContain(word);

    // --- an audit write that fails never stops the route: logged by its error's class, the answer as before
    const brokenLines: string[] = [];
    const broken = await serve(() => "STRATEGY_BASE_URL=https://studio.example.com\n", fakeControl({ url: "https://studio.example.com", recent: [] }).control, (l) => brokenLines.push(l));
    mkdirSync(broken.auditFile);
    const refusedHere = await call(broken.port, { method: "POST", path: "/api/environment", headers: { host: broken.own, origin: broken.origin, "content-type": "application/json" }, body: JSON.stringify({ url: `http://${secret}` }) });
    expect(refusedHere.status).toBe(400);
    expect(refusedHere.json).toEqual({ code: "address" });
    expect(brokenLines).toEqual(["[environment] the audit line was not written (Error)", "[environment] refused an address (address)"]);
  });
});
