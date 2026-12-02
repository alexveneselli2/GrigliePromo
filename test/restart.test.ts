// The in-process restart on another Strategy environment (D-042, spec 09, F-224): src/web/runtime.ts on a free port,
// with a test config, a temporary data folder and an OAuth that has discovered nothing, so revoking a session's tokens
// calls nothing. The check and the Library calls go to a fake Strategy that records every URL; nothing signs in.
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, request, type ClientRequest, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadWebSettings, parseConfig, type Config } from "../src/config.js";
import { EnvironmentStore } from "../src/web/environment.js";
import { startWeb, type WebRuntime } from "../src/web/runtime.js";
import type { AppModule } from "../src/web/server.js";
import { SESSION_COOKIE } from "../src/web/session.js";

const A = "https://first.example";
const B = "https://second.example:8443";
const MCP = "/collaboration/mcp/mosaic";

/** A port nobody listens on now */
async function freePort(): Promise<number> {
  const s = createServer();
  s.listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  const port = (s.address() as AddressInfo).port;
  await new Promise((r) => s.close(r));
  return port;
}

/** A fake Strategy: every host answers the Mosaic MCP's metadata for itself, except those told to refuse, and Library's
 *  userInfo; every URL is recorded */
function fakeStrategy(refused: string[] = []) {
  const urls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    urls.push(url.href);
    if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
      if (refused.includes(url.origin)) return new Response("<html>not here</html>", { status: 404, headers: { "content-type": "text/html" } });
      return Response.json({ resource: `${url.origin}${MCP}`, authorization_servers: [`${url.origin}/collaboration`] });
    }
    if (url.pathname.endsWith("/api/sessions/userInfo")) return Response.json({ id: "U1", fullName: "Someone" });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  return { impl, urls };
}

/** A test app: one route that reads Library as the person and names the config's addresses */
const whereModule: AppModule = {
  routes(app, h) {
    app.get(
      "/api/where",
      h.api("where", async (_req, res, s) => {
        const me = await h.library(s, "where").userInfo();
        res.json({ base: h.config.strategyBaseUrl, mcp: h.config.mosaicMcpUrl, user: me.id });
      }),
    );
  },
};

type Answer = { status: number; headers: IncomingHttpHeaders; json: Record<string, unknown> | undefined };

/** One raw request on its own connection (no pool), with exactly the headers given */
function call(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, agent: false, method: o.method ?? "GET", path: o.path, headers: { ...(o.body !== undefined ? { "content-length": String(Buffer.byteLength(o.body)) } : {}), ...o.headers } },
      (r) => {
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
          resolve({ status: r.statusCode!, headers: r.headers, json });
        });
      },
    );
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

/** POST /api/environment as the app's own page sends it */
function change(port: number, url: string): Promise<Answer> {
  return call(port, {
    method: "POST",
    path: "/api/environment",
    headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

const runtimes: WebRuntime[] = [];
afterEach(async () => {
  for (const r of runtimes.splice(0)) await r.stop();
});

async function start(o: { settingsUrl?: string; clientId?: string; refused?: string[] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "mia-restart-"));
  const port = await freePort();
  const settings: Config = parseConfig(
    `STRATEGY_BASE_URL=${o.settingsUrl ?? A}\nPORT=${port}\nMIA_DATA_DIR=${dataDir}\n${o.clientId ? `STRATEGY_OAUTH_CLIENT_ID=${o.clientId}\n` : ""}`,
  );
  const strategy = fakeStrategy(o.refused);
  const lines: string[] = [];
  const store = new EnvironmentStore(dataDir, (l) => lines.push(l));
  const web = await startWeb({
    settings,
    store,
    log: (l) => lines.push(l),
    fetch: strategy.impl,
    appModule: whereModule,
    exit: (code) => {
      throw new Error(`exit ${code}`);
    },
    deps: { mosaic: null, workspaceRoot: join(dataDir, "workspaces") },
  });
  runtimes.push(web);
  /** a session signed in on the live store, as a login would leave it */
  const signIn = () => {
    const { oauth, sessions } = web.current();
    const auth = oauth.newSession();
    auth.saveTokens({ access_token: "AT-test", refresh_token: "RT-test", token_type: "Bearer", expires_in: 3600 });
    const s = sessions.create({ auth, identity: { source: "id_token", name: undefined, username: "someone", email: undefined, subject: undefined, claimNames: [] } });
    return { s, cookie: `${SESSION_COOKIE}=${s.id}` };
  };
  const get = (path: string, cookie?: string) => call(port, { path, headers: { host: `127.0.0.1:${port}`, ...(cookie ? { cookie } : {}) } });
  return { web, port, store, strategy, lines, signIn, get, dataDir };
}

/** A keep-alive connection, open on the server: its socket, and whether it has closed */
async function keepAlive(port: number) {
  const req: ClientRequest = request({ host: "127.0.0.1", port, path: "/healthz", headers: { host: `127.0.0.1:${port}`, connection: "keep-alive" } });
  const socket = await new Promise<Socket>((resolve, reject) => {
    req.on("socket", resolve);
    req.on("error", reject);
    req.end();
  });
  await new Promise<void>((resolve) => req.on("response", (r) => (r.resume(), r.on("end", resolve))));
  let closed = false;
  const gone = new Promise<void>((resolve) => socket.once("close", () => ((closed = true), resolve())));
  /** whether the socket has closed, waiting at most `ms` for it */
  const closedWithin = (ms: number) => Promise.race([gone.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(closed), ms))]);
  return { socket, closed: () => closed, closedWithin };
}

describe("the in-process restart (D-042, spec 09)", () => {
  it("a change restarts the app in-process on the same port: every session signed out, the OAuth client, Mosaic and Library on the new host", async () => {
    const t = await start({ clientId: "admin-registered-client" });
    const first = t.web.current();
    expect(first.config.strategyBaseUrl).toBe(A);
    expect(first.oauth.options.mcpUrl).toBe(`${A}${MCP}`);
    // the administrator's client ID belongs to the settings' address
    expect(first.oauth.client).toEqual({ client_id: "admin-registered-client" });
    expect((await t.get("/api/welcome")).json?.environment).toEqual({ host: "first.example", recent: [], offered: true, needed: false });

    // a signed-in session on the old environment, its end watched; a keep-alive connection open on the old server
    const old = t.signIn();
    const ended: string[] = [];
    first.sessions.onEnd((s) => ended.push(s.id));
    expect((await t.get("/api/where", old.cookie)).json).toEqual({ base: A, mcp: `${A}${MCP}`, user: "U1" });
    const conn = await keepAlive(t.port);
    expect(conn.closed()).toBe(false);

    // the switch itself, as the route hands it over once the choice is saved
    t.strategy.urls.length = 0;
    expect(t.web.control.claim()).toBe(true);
    t.web.control.choose(B);
    await t.web.control.switchTo(B);
    const second = t.web.current();

    // the keep-alive connection was closed; the old session is gone, its tokens dropped and its onEnd run
    expect(await conn.closedWithin(2000)).toBe(true);
    expect(old.s.data.auth.signedIn).toBe(false);
    expect(old.s.data.auth.tokens()).toBeUndefined();
    expect(ended).toEqual([old.s.id]);
    expect(first.sessions.size).toBe(0);
    expect((await t.get("/api/where", old.cookie)).status).toBe(401);
    expect((await t.get("/api/me", old.cookie)).status).toBe(401);
    // no revocation went anywhere: the old OAuth had discovered nothing
    expect(t.strategy.urls).toEqual([]);

    // the same port, the new host named, the lock released once the new server listened
    expect(second.server).not.toBe(first.server);
    expect(second.config.port).toBe(t.port);
    expect((await t.get("/api/welcome")).json?.environment).toEqual({ host: "second.example:8443", recent: [B, A], offered: true, needed: false });
    expect(t.web.control.current()).toEqual({ url: B, source: "chosen" });
    expect(t.web.control.claim()).toBe(true);
    t.web.control.release();

    // a new config, OAuth and session store: Mosaic and Library on the new origin, no client and no discovery yet
    expect(second.config.strategyBaseUrl).toBe(B);
    expect(second.config.mosaicMcpUrl).toBe(`${B}${MCP}`);
    expect(second.config.oauthClientId).toBeUndefined();
    expect(second.oauth).not.toBe(first.oauth);
    expect(second.oauth.options.mcpUrl).toBe(`${B}${MCP}`);
    expect(second.oauth.client).toBeUndefined();
    expect(second.oauth.discovery).toBeUndefined();
    expect(second.sessions).not.toBe(first.sessions);
    const fresh = t.signIn();
    expect((await t.get("/api/where", fresh.cookie)).json).toEqual({ base: B, mcp: `${B}${MCP}`, user: "U1" });
    expect(t.strategy.urls.length).toBeGreaterThan(0);
    expect(t.strategy.urls.every((u) => new URL(u).origin === B)).toBe(true);
    // the settings are the base of every change: never changed themselves
    expect(first.config.strategyBaseUrl).toBe(A);

    // and back (A→B→A): the same again, with the settings' client ID back on the settings' address
    t.web.control.claim();
    t.web.control.choose(A);
    await t.web.control.switchTo(A);
    const third = t.web.current();
    expect(fresh.s.data.auth.signedIn).toBe(false);
    expect((await t.get("/api/where", fresh.cookie)).status).toBe(401);
    expect(third.config.port).toBe(t.port);
    expect(third.oauth.options.mcpUrl).toBe(`${A}${MCP}`);
    expect(third.oauth.client).toEqual({ client_id: "admin-registered-client" });
    expect(third.oauth.discovery).toBeUndefined();
    expect((await t.get("/api/welcome")).json?.environment).toMatchObject({ host: "first.example", recent: [A, B] });
    expect(t.store.chosen()).toBe(A);

    // stop() frees the port
    await t.web.stop();
    runtimes.splice(runtimes.indexOf(t.web), 1);
    const again = createServer();
    again.listen(t.port, "127.0.0.1");
    await new Promise((r) => again.once("listening", r));
    await new Promise((r) => again.close(r));
  }, 20_000);

  it("through the route: a checked address restarts the app; a refused check never reaches the switch", async () => {
    const t = await start({ refused: ["https://not-strategy.example"] });
    const first = t.web.current();
    const old = t.signIn();

    // refused: 502 with a code and a status, nothing saved, the same server, the session still signed in
    const refused = await change(t.port, "https://not-strategy.example");
    expect(refused.status).toBe(502);
    expect(refused.json).toEqual({ code: "not-strategy", status: 404 });
    expect(t.web.current()).toBe(first);
    expect(t.store.chosen()).toBeUndefined();
    expect(old.s.data.auth.signedIn).toBe(true);
    expect((await t.get("/api/me", old.cookie)).status).toBe(200);
    expect(t.web.control.current()).toEqual({ url: A, source: "settings" });

    // accepted: 200 with the host; the page's poll of /api/welcome names the new host once the new server answers
    t.strategy.urls.length = 0;
    const ok = await change(t.port, B);
    expect(ok.status).toBe(200);
    expect(ok.json).toEqual({ host: "second.example:8443" });
    // the check read the typed host only
    expect(t.strategy.urls.every((u) => new URL(u).origin === B)).toBe(true);
    let host: unknown;
    for (let i = 0; i < 100 && host !== "second.example:8443"; i++) {
      host = await t
        .get("/api/welcome")
        .then((a) => (a.json?.environment as { host?: unknown } | undefined)?.host)
        .catch(() => undefined);
      if (host !== "second.example:8443") await new Promise((r) => setTimeout(r, 20));
    }
    expect(host).toBe("second.example:8443");
    expect(t.web.current()).not.toBe(first);
    expect(t.store.chosen()).toBe(B);
    expect(old.s.data.auth.signedIn).toBe(false);
    expect((await t.get("/api/me", old.cookie)).status).toBe(401);

    // the lock was released once the new server listened: the same address again is "same", not "busy"
    const same = await change(t.port, B);
    expect(same.status).toBe(200);
    expect(same.json).toEqual({ same: true });
    // the console lines name hosts only
    expect(t.lines.some((l) => l.includes("restarted on second.example:8443, from first.example"))).toBe(true);
  }, 20_000);

  it("starts on the chosen address over the settings', and offers nothing under PUBLIC_URL", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "mia-restart-"));
    const store = new EnvironmentStore(dataDir, () => {});
    store.choose(B, A);
    const port = await freePort();
    const local = await startWeb({
      settings: parseConfig(`STRATEGY_BASE_URL=${A}\nPORT=${port}\nMIA_DATA_DIR=${dataDir}\nSTRATEGY_OAUTH_CLIENT_ID=admin-registered-client\n`),
      store,
      log: () => {},
      fetch: fakeStrategy().impl,
      deps: { mosaic: null, workspaceRoot: join(dataDir, "workspaces") },
    });
    runtimes.push(local);
    expect(local.current().config.strategyBaseUrl).toBe(B);
    expect(local.current().oauth.client).toBeUndefined();
    expect(local.control.current()).toEqual({ url: B, source: "chosen" });
    expect(local.control.offered).toBe(true);
    await local.stop();
    runtimes.pop();

    const hostedPort = await freePort();
    const hosted = await startWeb({
      settings: parseConfig(`STRATEGY_BASE_URL=${A}\nPUBLIC_URL=https://app.example\nPORT=${hostedPort}\nMIA_DATA_DIR=${dataDir}\n`),
      store,
      log: () => {},
      fetch: fakeStrategy().impl,
      deps: { mosaic: null, workspaceRoot: join(dataDir, "workspaces") },
    });
    runtimes.push(hosted);
    // the file is not read: the settings' address only, never offered, and no switch
    expect(hosted.current().config.strategyBaseUrl).toBe(A);
    expect(hosted.control.offered).toBe(false);
    expect(hosted.control.recent()).toEqual([]);
    await expect(Promise.resolve().then(() => hosted.control.switchTo(B))).rejects.toThrow();
    expect(hosted.current().config.strategyBaseUrl).toBe(A);
  }, 20_000);

  it("starts with no environment at all, asks for one, and a change from none restarts on it", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "mia-restart-"));
    const port = await freePort();
    const file = join(dataDir, "settings.env");
    writeFileSync(file, `PORT=${port}\nMIA_DATA_DIR=${dataDir}\n`);
    const store = new EnvironmentStore(dataDir, () => {});
    const web = await startWeb({
      settings: loadWebSettings(file, {}),
      store,
      log: () => {},
      fetch: fakeStrategy().impl,
      deps: { mosaic: null, workspaceRoot: join(dataDir, "workspaces") },
    });
    runtimes.push(web);
    expect(web.current().config.strategyBaseUrl).toBe("");
    expect(web.control.current()).toEqual({ url: undefined, source: "none" });
    const get = (path: string) => call(port, { path, headers: { host: `127.0.0.1:${port}` } });
    expect((await get("/api/welcome")).json?.environment).toEqual({ host: null, recent: [], offered: true, needed: true });

    expect(web.control.claim()).toBe(true);
    web.control.choose(B);
    await web.control.switchTo(B);
    expect(web.current().config.mosaicMcpUrl).toBe(`${B}${MCP}`);
    expect(web.control.current()).toEqual({ url: B, source: "chosen" });
    expect((await get("/api/welcome")).json?.environment).toEqual({ host: "second.example:8443", recent: [B], offered: true, needed: false });
  }, 20_000);
});
