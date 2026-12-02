// The Strategy environment chosen in the app (D-042, spec 09, F-224): the address rule, the file in the data folder that
// keeps the choice and the addresses used before, which address the server uses, and the web's settings loader.
// Every call passes its own file and `env`, so neither .env.local nor the developer's shell changes anything.
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig, loadWebSettings, parseConfig, withEnvironment } from "../src/config.js";
import {
  CHECK_BODY_MAX,
  CHECK_TIMEOUT_MS,
  checkStrategy,
  ENVIRONMENT_FILE,
  EnvironmentStore,
  environmentUrl,
  RECENT_MAX,
  resolveEnvironment,
} from "../src/web/environment.js";

const NO_FILE = "/nonexistent/.env.local";

describe("the Strategy environment chosen in the app (D-042)", () => {
  it("an environment is https and a host only, a port allowed; it is kept in the data folder with the ones used before and wins over the settings' address, which alone counts under PUBLIC_URL", () => {
    // --- the address rule: kept as its origin
    expect(environmentUrl("https://studio.example.com")).toEqual({ ok: true, url: "https://studio.example.com" });
    expect(environmentUrl("  https://Studio.EXAMPLE.com/  ")).toEqual({ ok: true, url: "https://studio.example.com" });
    expect(environmentUrl("HTTPS://studio.example.com")).toEqual({ ok: true, url: "https://studio.example.com" });
    expect(environmentUrl("https://studio.example.com:8443")).toEqual({ ok: true, url: "https://studio.example.com:8443" });
    expect(environmentUrl("https://studio.example.com:443")).toEqual({ ok: true, url: "https://studio.example.com" });
    const secret = "pa55-not-a-real-secret";
    for (const text of [
      "http://studio.example.com",
      "ftp://studio.example.com",
      "studio.example.com",
      "https://studio.example.com/MicroStrategyLibrary",
      "https://studio.example.com/.",
      "https://studio.example.com/a/..",
      "https://studio.example.com//",
      "https://studio.example.com?",
      "https://studio.example.com?x=1",
      "https://studio.example.com#",
      "https://studio.example.com#top",
      `https://user:${secret}@studio.example.com`,
      "https://@studio.example.com",
      "https:\\\\studio.example.com",
      "https:studio.example.com",
      "https://studio.exa\tmple.com",
      "https://studio.example.com:99999",
      "https://",
      "",
      "   ",
      `https://${"a".repeat(3000)}.example.com`,
      undefined,
      null,
      42,
      { url: "https://studio.example.com" },
    ]) {
      const out = environmentUrl(text);
      expect(out, String(text)).toEqual({ ok: false, code: "address" });
      expect(JSON.stringify(out)).not.toContain(secret);
    }

    // --- the store: nothing chosen in a new data folder; a choice, then the ones used before, newest first
    const dir = join(mkdtempSync(join(tmpdir(), "mia-env-")), "data");
    const lines: string[] = [];
    const store = new EnvironmentStore(dir, (l) => lines.push(l));
    expect(store.file).toBe(join(dir, ENVIRONMENT_FILE));
    expect(store.chosen()).toBeUndefined();
    expect(store.recent()).toEqual([]);
    store.choose("https://a.example.com", "https://studio.example.com");
    expect(store.chosen()).toBe("https://a.example.com");
    // the address it leaves (the settings' own) right after it, so going back needs no typing
    expect(store.recent()).toEqual(["https://a.example.com", "https://studio.example.com"]);
    expect(JSON.parse(readFileSync(store.file, "utf8"))).toEqual({ url: "https://a.example.com", recent: ["https://a.example.com", "https://studio.example.com"] });
    if (process.platform !== "win32") expect(statSync(store.file).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual([ENVIRONMENT_FILE]); // written through a temporary file and a rename
    // back to where it came from: no doubles, the one it leaves second
    store.choose("https://studio.example.com", "https://a.example.com");
    expect(store.recent()).toEqual(["https://studio.example.com", "https://a.example.com"]);
    // kept in its origin form; at most five, newest first
    for (const h of ["b", "c", "d", "e"]) store.choose(`https://${h.toUpperCase()}.example.com/`, store.chosen());
    expect(store.recent()).toHaveLength(RECENT_MAX);
    expect(store.recent()).toEqual(["https://e.example.com", "https://d.example.com", "https://c.example.com", "https://b.example.com", "https://studio.example.com"]);
    // an address it leaves that the rule refuses (a settings address on http) is not kept; a refused choice throws, naming nothing
    store.choose("https://f.example.com:8443", "http://old.example.com");
    expect(store.recent()[0]).toBe("https://f.example.com:8443");
    expect(store.recent()).not.toContain("http://old.example.com");
    expect(() => store.choose(`https://x.example.com/${secret}`)).toThrow();
    try {
      store.choose(`https://x.example.com/${secret}`);
    } catch (e) {
      expect(String(e)).not.toContain(secret);
    }
    expect(store.chosen()).toBe("https://f.example.com:8443");
    // a new store on the same folder (the next process, after a restart or an update) finds the choice
    const again = new EnvironmentStore(dir, (l) => lines.push(l));
    expect(again.chosen()).toBe("https://f.example.com:8443");
    expect(again.recent()).toEqual(store.recent());
    expect(lines).toEqual([]);

    // --- a file that does not parse, or that holds an address the rule refuses, is ignored whole: one line naming the file
    for (const content of [`{ "url": "https://a.example.com", ${secret}`, JSON.stringify({ url: `http://${secret}.example.com`, recent: [] }), JSON.stringify({ url: "https://a.example.com", recent: [`https://a.example.com/${secret}`] }), JSON.stringify({ url: "https://a.example.com", recent: "https://a.example.com" }), JSON.stringify([secret])]) {
      const bad = mkdtempSync(join(tmpdir(), "mia-env-bad-"));
      writeFileSync(join(bad, ENVIRONMENT_FILE), content);
      const said: string[] = [];
      const s = new EnvironmentStore(bad, (l) => said.push(l));
      expect(s.chosen()).toBeUndefined();
      expect(s.recent()).toEqual([]);
      expect(said).toHaveLength(1);
      expect(said[0]).toContain(join(bad, ENVIRONMENT_FILE));
      expect(said[0]).not.toContain(secret);
      // a new choice writes a whole, valid file over it
      s.choose("https://a.example.com");
      expect(s.chosen()).toBe("https://a.example.com");
      expect(s.recent()).toEqual(["https://a.example.com"]);
      expect(said).toHaveLength(1);
    }

    // a file the rule accepts but written by hand (not in its kept form, doubled) is read in its kept form, with no line
    const byHand = mkdtempSync(join(tmpdir(), "mia-env-hand-"));
    writeFileSync(join(byHand, ENVIRONMENT_FILE), JSON.stringify({ url: "https://A.example.com/", recent: ["https://A.example.com/", "https://a.example.com:443", "https://b.example.com"] }));
    const handSaid: string[] = [];
    const hand = new EnvironmentStore(byHand, (l) => handSaid.push(l));
    expect(hand.chosen()).toBe("https://a.example.com");
    expect(hand.recent()).toEqual(["https://a.example.com", "https://b.example.com"]);
    hand.recent().push("https://mutated.example.com");
    expect(hand.recent()).toEqual(["https://a.example.com", "https://b.example.com"]);
    expect(new EnvironmentStore(join(byHand, "none")).recent()).toEqual([]);
    expect(handSaid).toEqual([]);

    // --- which address the server uses: the chosen one, then the settings', then none; under PUBLIC_URL the settings' alone
    expect(resolveEnvironment({ hosted: false, settingsUrl: "https://studio.example.com", chosen: "https://a.example.com" })).toEqual({ url: "https://a.example.com", source: "chosen", offered: true });
    expect(resolveEnvironment({ hosted: false, settingsUrl: "https://studio.example.com", chosen: undefined })).toEqual({ url: "https://studio.example.com", source: "settings", offered: true });
    expect(resolveEnvironment({ hosted: false, settingsUrl: undefined, chosen: "https://a.example.com" })).toEqual({ url: "https://a.example.com", source: "chosen", offered: true });
    expect(resolveEnvironment({ hosted: false, settingsUrl: undefined, chosen: undefined })).toEqual({ url: undefined, source: "none", offered: true });
    expect(resolveEnvironment({ hosted: true, settingsUrl: "https://studio.example.com", chosen: "https://a.example.com" })).toEqual({ url: "https://studio.example.com", source: "settings", offered: false });

    // --- the web's settings: STRATEGY_BASE_URL optional unless PUBLIC_URL is set; the platform's variables read when any is set
    const installed = loadWebSettings(NO_FILE, { MIA_DATA_DIR: dir, PATH: "/usr/bin" });
    expect(installed.strategyBaseUrl).toBe("");
    expect(installed.mosaicMcpUrl).toBe("");
    expect(installed.hosted).toBe(false);
    expect(installed.dataDir).toBe(dir);
    expect(loadWebSettings(NO_FILE, { STRATEGY_BASE_URL: "https://studio.example.com", PORT: "3999" }).mosaicMcpUrl).toBe("https://studio.example.com/collaboration/mcp/mosaic");
    expect(() => loadWebSettings(NO_FILE, { PUBLIC_URL: "https://mia.example.com" })).toThrow(/STRATEGY_BASE_URL/);
    expect(loadWebSettings(NO_FILE, { PUBLIC_URL: "https://mia.example.com", STRATEGY_BASE_URL: "https://studio.example.com" }).hosted).toBe(true);
    expect(() => loadWebSettings(NO_FILE, { PATH: "/usr/bin", MIA_DATA_DIR: "  " })).toThrow(/Missing/);
    // the scripts' loader is unchanged: it still needs the address
    expect(() => loadConfig(NO_FILE, { MIA_DATA_DIR: dir })).toThrow(/Missing/);
    // a file with no address
    const envFile = join(dir, "settings.env");
    writeFileSync(envFile, "PORT=3998\nSTRATEGY_OAUTH_CLIENT_ID=client-of-the-settings\n");
    const fromFile = loadWebSettings(envFile, {});
    expect(fromFile.strategyBaseUrl).toBe("");
    expect(fromFile.port).toBe(3998);
    expect(() => parseConfig("PORT=3998\n")).toThrow(/STRATEGY_BASE_URL/);

    // --- the config on an address: the Mosaic URL follows it; the administrator's client ID only on the settings' own
    const settings = parseConfig("STRATEGY_BASE_URL=https://Studio.example.com\nSTRATEGY_OAUTH_CLIENT_ID=client-of-the-settings\n");
    const onA = withEnvironment(settings, "https://a.example.com", settings.strategyBaseUrl);
    expect(onA.strategyBaseUrl).toBe("https://a.example.com");
    expect(onA.mosaicMcpUrl).toBe("https://a.example.com/collaboration/mcp/mosaic");
    expect(onA.oauthClientId).toBeUndefined();
    expect(onA.oauthRedirectUri).toBe(settings.oauthRedirectUri);
    expect(settings.oauthClientId).toBe("client-of-the-settings"); // never changed: the base of every later change
    const back = withEnvironment(settings, "https://studio.example.com", settings.strategyBaseUrl);
    expect(back.oauthClientId).toBe("client-of-the-settings");
    expect(back.mosaicMcpUrl).toBe("https://studio.example.com/collaboration/mcp/mosaic");
    const none = withEnvironment(fromFile, undefined, undefined);
    expect([none.strategyBaseUrl, none.mosaicMcpUrl, none.oauthClientId]).toEqual(["", "", undefined]);
    expect(existsSync(join(dir, ENVIRONMENT_FILE))).toBe(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("the check reads the Mosaic MCP's OAuth metadata on the typed host only: no redirect followed, a short timeout, a capped body, a code and a status, never Strategy's words", async () => {
    const HOST = "https://studio.example.com";
    const MOSAIC_PRM = `${HOST}/.well-known/oauth-protected-resource/collaboration/mcp/mosaic`;
    const ROOT_PRM = `${HOST}/.well-known/oauth-protected-resource`;
    const secret = "sk-live-0000-not-a-real-token";
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const metadata = (resource: string) => ({
      resource,
      authorization_servers: [`${HOST}/collaboration`],
      scopes_supported: ["offline_access", "openid", "mcp:stream", "email", "profile"],
    });
    type Answer = Response | ((init: RequestInit) => Promise<Response>) | Error;
    /** A fake fetch that answers in order and records each URL and init it was called with */
    const fakeFetch = (...answers: Answer[]) => {
      const calls: { url: string; init: RequestInit }[] = [];
      const impl = (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), init: init ?? {} });
        const a = answers.shift();
        if (a === undefined) throw new Error("an unexpected call");
        if (a instanceof Error) throw a;
        if (typeof a === "function") return a(init ?? {});
        return a;
      }) as typeof fetch;
      return { impl, calls };
    };
    const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    // a generous timer for the answers that come at once, so a busy test run cannot turn them into a timeout; the
    // timeout cases below shorten it
    let timer = 2000;
    const check = async (expected: unknown, urls: string[], ...answers: Answer[]) => {
      const f = fakeFetch(...answers);
      const out = await checkStrategy(HOST, f.impl, timer);
      expect(out).toEqual(expected);
      expect(f.calls.map((c) => c.url)).toEqual(urls);
      for (const c of f.calls) {
        // anonymous, on the typed host only, no redirect followed, a timer of its own
        expect(new URL(c.url).origin).toBe(HOST);
        expect(c.init.method).toBe("GET");
        expect(c.init.redirect).toBe("manual");
        expect(c.init.credentials).toBe("omit");
        expect(c.init.signal).toBeInstanceOf(AbortSignal);
        const headers = new Headers(c.init.headers);
        expect([...headers.keys()]).toEqual(["mcp-protocol-version"]);
      }
      expect(JSON.stringify(out)).not.toContain(secret);
      return { out, calls: f.calls };
    };

    expect(CHECK_TIMEOUT_MS).toBe(5000);
    expect(CHECK_BODY_MAX).toBe(64 * 1024);

    // --- a Strategy with Mosaic: the path-inserted document names the Mosaic MCP; one GET
    await check({ ok: true }, [MOSAIC_PRM], json(metadata(`${HOST}/collaboration/mcp/mosaic`)));
    // the typed port is kept, and the resource must name it
    {
      const f = fakeFetch(json(metadata("https://studio.example.com:8443/collaboration/mcp/mosaic")));
      expect(await checkStrategy("https://studio.example.com:8443", f.impl, timer)).toEqual({ ok: true });
      expect(f.calls.map((c) => c.url)).toEqual(["https://studio.example.com:8443/.well-known/oauth-protected-resource/collaboration/mcp/mosaic"]);
      const g = fakeFetch(json(metadata(`${HOST}/collaboration/mcp/mosaic`)));
      expect(await checkStrategy("https://studio.example.com:8443", g.impl, timer)).toEqual({ ok: false, code: "not-strategy", status: 200 });
    }
    // a 404, then the root, which on Strategy names the agent MCP: refused, as the login would refuse it (F-011)
    await check(
      { ok: false, code: "not-strategy", status: 200 },
      [MOSAIC_PRM, ROOT_PRM],
      new Response(`not found ${secret}`, { status: 404 }),
      json(metadata(`${HOST}/collaboration/mcp/agent`)),
    );
    // a 404, then a root naming the host's /collaboration: the MCP path is under it, so the login takes it
    await check({ ok: true }, [MOSAIC_PRM, ROOT_PRM], new Response(null, { status: 404 }), json(metadata(`${HOST}/collaboration`)));
    // a 401 is not ok and under 500 too: the root is read
    await check({ ok: true }, [MOSAIC_PRM, ROOT_PRM], new Response(null, { status: 401 }), json(metadata(`${HOST}/collaboration/mcp/mosaic`)));
    // a 404 on both: not Strategy, with the root's status
    await check({ ok: false, code: "not-strategy", status: 404 }, [MOSAIC_PRM, ROOT_PRM], new Response(null, { status: 404 }), new Response(null, { status: 404 }));
    // a 500: no second GET
    await check({ ok: false, code: "not-strategy", status: 500 }, [MOSAIC_PRM], new Response(`stack trace ${secret}`, { status: 500 }));
    await check({ ok: false, code: "not-strategy", status: 503 }, [MOSAIC_PRM], new Response(null, { status: 503 }));
    // a 302 to another host: not followed, and no root GET after it
    await check(
      { ok: false, code: "not-strategy", status: 302 },
      [MOSAIC_PRM],
      new Response(null, { status: 302, headers: { location: "https://elsewhere.example.net/.well-known/oauth-protected-resource" } }),
    );
    // a redirect on the root GET fails the check the same way
    await check(
      { ok: false, code: "not-strategy", status: 307 },
      [MOSAIC_PRM, ROOT_PRM],
      new Response(null, { status: 404 }),
      new Response(null, { status: 307, headers: { location: `${HOST}/login` } }),
    );
    // a 200 HTML page (a sign-in page, a portal): not JSON, and a 200 on the first GET is not followed by the root
    await check(
      { ok: false, code: "not-strategy", status: 200 },
      [MOSAIC_PRM],
      new Response(`<!doctype html><title>Sign in</title><p>${secret}</p>`, { status: 200, headers: { "content-type": "text/html" } }),
    );
    // JSON naming another resource: another host, a sibling path, a path above /collaboration, then no resource at all
    for (const resource of [
      "https://elsewhere.example.net/collaboration/mcp/mosaic",
      "http://studio.example.com/collaboration/mcp/mosaic",
      `${HOST}/collaboration/mcp/mosaic-other`,
      `${HOST}/collaboration/mcp/agent`,
      `${HOST}/other`,
    ]) {
      await check({ ok: false, code: "not-strategy", status: 200 }, [MOSAIC_PRM], json({ ...metadata(resource), error_description: secret }));
    }
    await check({ ok: false, code: "not-strategy", status: 200 }, [MOSAIC_PRM], json({ authorization_servers: [`${HOST}/collaboration`] }));
    await check({ ok: false, code: "not-strategy", status: 200 }, [MOSAIC_PRM], json({ resource: "not a url" }));
    // the right resource in a document the SDK's metadata schema refuses (an authorization server that is no URL)
    await check(
      { ok: false, code: "not-strategy", status: 200 },
      [MOSAIC_PRM],
      json({ ...metadata(`${HOST}/collaboration/mcp/mosaic`), authorization_servers: ["not a url"] }),
    );
    await check({ ok: false, code: "not-strategy", status: 200 }, [MOSAIC_PRM], json([metadata(`${HOST}/collaboration/mcp/mosaic`)]));
    await check({ ok: false, code: "not-strategy", status: 204 }, [MOSAIC_PRM], new Response(null, { status: 204 }));

    // --- a body past the cap: reading stops at 64 KB, on a stream that would never end
    {
      let pulls = 0;
      let cancelled = false;
      const endless = new ReadableStream<Uint8Array>({
        pull(c) {
          pulls += 1;
          c.enqueue(new TextEncoder().encode(`{"resource":"${HOST}/collaboration/mcp/mosaic","pad":"${"x".repeat(16 * 1024)}`));
        },
        cancel() {
          cancelled = true;
        },
      });
      await check({ ok: false, code: "not-strategy", status: 200 }, [MOSAIC_PRM], new Response(endless, { status: 200 }));
      expect(pulls).toBeLessThanOrEqual(Math.ceil(CHECK_BODY_MAX / (16 * 1024)) + 2);
      expect(cancelled).toBe(true);
    }
    // a valid document padded just past the cap is refused too; one that declares a length past the cap is not read
    await check(
      { ok: false, code: "not-strategy", status: 200 },
      [MOSAIC_PRM],
      json({ ...metadata(`${HOST}/collaboration/mcp/mosaic`), pad: "x".repeat(CHECK_BODY_MAX) }),
    );
    {
      // a valid Mosaic document behind a declared length past the cap: refused, so its body was not read
      let cancelled = false;
      const declared = new Response(
        new ReadableStream<Uint8Array>({
          pull(c) {
            c.enqueue(new TextEncoder().encode(JSON.stringify(metadata(`${HOST}/collaboration/mcp/mosaic`))));
            c.close();
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200, headers: { "content-length": String(CHECK_BODY_MAX + 1) } },
      );
      await check({ ok: false, code: "not-strategy", status: 200 }, [MOSAIC_PRM], declared);
      expect(cancelled).toBe(true);
    }

    // --- a timeout: no answer within the time given, the GET aborted
    timer = 60;
    {
      let aborted = false;
      const hang = (init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException(`aborted ${secret}`, "AbortError"));
          });
        });
      const started = Date.now();
      await check({ ok: false, code: "unreachable" }, [MOSAIC_PRM], hang);
      expect(aborted).toBe(true);
      expect(Date.now() - started).toBeLessThan(2000);
    }
    // a fetch that ignores its signal is timed out all the same
    await check({ ok: false, code: "unreachable" }, [MOSAIC_PRM], () => new Promise<Response>(() => {}));
    // headers in time, then a body that stalls: the timer bounds the body too, and the stream is cancelled
    {
      let cancelled = false;
      const stalled = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"resource":'));
        },
        cancel() {
          cancelled = true;
        },
      });
      await check({ ok: false, code: "unreachable" }, [MOSAIC_PRM], new Response(stalled, { status: 200 }));
      expect(cancelled).toBe(true);
    }

    // --- a DNS failure, a refused connection, a TLS error: unreachable, with none of the error's words; no second GET
    const dns = new TypeError("fetch failed", { cause: new Error(`getaddrinfo ENOTFOUND studio.example.com ${secret}`) });
    await check({ ok: false, code: "unreachable" }, [MOSAIC_PRM], dns);
    await check({ ok: false, code: "unreachable" }, [MOSAIC_PRM], new Error(`self-signed certificate ${secret}`));
    // a failure on the root GET after a 404 is unreachable too
    await check({ ok: false, code: "unreachable" }, [MOSAIC_PRM, ROOT_PRM], new Response(null, { status: 404 }), new TypeError("fetch failed"));

    // --- an address the rule refuses is never fetched
    for (const bad of ["http://studio.example.com", "https://studio.example.com/path", `https://user:${secret}@studio.example.com`]) {
      const f = fakeFetch();
      const thrown = await checkStrategy(bad, f.impl, 60).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(thrown).toBeInstanceOf(Error);
      expect(String((thrown as Error).message)).not.toContain(secret);
      expect(f.calls).toEqual([]);
    }

    // --- nothing went to the console: Strategy's words are never logged
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });
});
