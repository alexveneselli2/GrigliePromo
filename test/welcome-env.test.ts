// The welcome page's Strategy environment (D-042, spec 09, F-224): public/assets/environment.js draws the line, the form
// and the refusals and gives the page's next state; public/welcome.html only follows it. environment.js runs in a vm
// context with no page (only the browser's URL); welcome.html's own script runs on a stub page with a fake fetch, a fake timer and a fake clock,
// so nothing here reaches a server. The strings are this test's own, not an app's.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

/** The names a classic script declares at its top level, as test/shell-globals.test.ts reads them */
function topLevelNames(code: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(/^(?:async\s+)?(?:function\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var|class)\s+([A-Za-z_$][\w$]*))/gm)) out.add((m[1] ?? m[2])!);
  return [...out].sort();
}

const envJs = readFileSync(new URL("../public/assets/environment.js", import.meta.url), "utf8");
const welcomeHtml = readFileSync(new URL("../public/welcome.html", import.meta.url), "utf8");
/** welcome.html's own script (the one with no src), its four-space indent taken off */
const inline = /<script>([\s\S]*?)<\/script>/.exec(welcomeHtml)![1]!.replace(/^ {4}/gm, "");

const UI: Record<string, string> = {
  envLine: "Env: {host}",
  envChange: "Change",
  envAddress: "Address",
  envUse: "Connect",
  envCancel: "Cancel",
  envRecent: "Used before",
  envNeeded: "Which environment?",
  envChecking: "Checking {host}…",
  envConnecting: "Connecting to {host}…",
  envErrAddress: "https:// and the host name only",
  envErrUnreachable: "{host} did not answer",
  envErrNotStrategy: "{host} answered, but not as Strategy with Mosaic (HTTP {status})",
  envErrBusy: "Another change of environment is under way. Try again in a moment.",
  envErrOrigin: "Only from this page",
  envErrFailed: "Not changed",
  envMenu: "Change environment",
};

type Err = { code: string; host?: string; status?: number };
type State = { shown: boolean; host: string | null; recent: string[]; needed: boolean; open: boolean; typed: string | null; phase: string; target: string | null; awaited: string | null; error: Err | null; since: number; effect: string | null };
type Ev = { type: string; [k: string]: unknown };
const env = runInContext(`${envJs}\n;({ envStart, envNext, envLineHtml, envFormHtml, envErrorText, envRefusal, envHost, envPollMs, envFlowHtml, envEyebrow })`, createContext({ URL })) as {
  envStart(env: unknown, hash: string): State;
  envNext(state: State, ev: Ev): State;
  envLineHtml(state: State, ui: Record<string, string>): string;
  envFormHtml(state: State, ui: Record<string, string>): string;
  envErrorText(error: unknown, ui: Record<string, string>): string;
  envRefusal(body: unknown, host: string | null): Err;
  envHost(text: string): string;
  envPollMs: number;
  envFlowHtml(ui: Record<string, string>, app: unknown): string;
  envEyebrow(app: unknown): string;
};
const drawn = (s: State) => env.envLineHtml(s, UI) + env.envFormHtml(s, UI);
/** Connect's button as drawn, and whether it is disabled */
const connect = (html: string) => /<button type="submit"[^>]*>/.exec(html)?.[0] ?? "";
const run = (s: State, ...evs: Ev[]) => evs.reduce((st, ev) => env.envNext(st, ev), s);

type Fn = (e: unknown) => void;
type El = { id: string; innerHTML: string; textContent: string; hidden: boolean; value: string; dataset: Record<string, string>; on: Record<string, Fn[]> };
type Answer = { status: number; body?: unknown } | "down";

/** welcome.html on a stub page: /api/welcome answers `welcome`, then each poll takes the next of `polls`; the POST
 *  takes `post`. The page's timers wait until `tick()`, and the clock moves only when the test says */
async function welcomePage(welcome: unknown, opts: { hash?: string; post?: Answer; polls?: Answer[] } = {}) {
  const els = new Map<string, El>();
  // what the page asked to focus, by the id or the [data-env] it found it with (the stub draws no page, so this is the
  // page's request, not the browser's focus)
  const focused: string[] = [];
  const el = (id: string): El => {
    let e = els.get(id);
    if (!e) {
      const made: El = { id, innerHTML: "", textContent: "", hidden: false, value: "", dataset: {}, on: {} };
      e = Object.assign(made, {
        classList: { toggle() {} },
        addEventListener: (t: string, f: Fn) => (made.on[t] ??= []).push(f),
        contains: () => false,
        // the selectors the page's drawing looks up: `#id`, and `[data-env="…"]` as an element of that name
        querySelector: (sel: string) => (/^#[\w-]+$/.test(sel) ? el(sel.slice(1)) : /^\[data-env="[\w-]+"\]$/.test(sel) ? el(sel) : null),
        focus() {
          focused.push(id);
        },
      });
      els.set(id, e);
    }
    return e;
  };
  const fetched: Array<{ url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }> = [];
  const polls = [...(opts.polls ?? [])];
  const answer = (a: Answer | undefined) =>
    a === "down" || a === undefined
      ? Promise.reject(new TypeError("Failed to fetch"))
      : Promise.resolve({ ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => (a.body === undefined ? Promise.reject(new SyntaxError("no JSON")) : a.body) });
  let first = true;
  const fetch = (url: string, init?: { method?: string }) => {
    fetched.push({ url, init: init as never });
    if (url === "/api/welcome" && first) {
      first = false;
      return answer({ status: 200, body: welcome });
    }
    if (url === "/api/welcome") return answer(polls.shift());
    if (url === "/api/environment" && init?.method === "POST") return answer(opts.post);
    return answer({ status: 404 });
  };
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const clock = { now: 1_000 };
  const reloads: string[] = [];
  const location = { hash: opts.hash ?? "", pathname: "/", search: "", reload: () => reloads.push(location.pathname + location.search + location.hash) };
  const windowOn: Record<string, Fn[]> = {};
  const ctx = createContext({
    URL,
    document: { getElementById: el, querySelectorAll: () => [], documentElement: { lang: "" }, title: "", cookie: "", activeElement: null },
    fetch,
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    Date: { now: () => clock.now },
    location,
    history: { replaceState: (_s: unknown, _t: string, url: string) => { const u = new URL(url, "http://127.0.0.1"); location.pathname = u.pathname; location.search = u.search; location.hash = u.hash; } },
    window: { addEventListener: (t: string, f: Fn) => (windowOn[t] ??= []).push(f) },
  });
  runInContext(envJs, ctx);
  runInContext(inline, ctx);
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  await settle();
  const fire = async (id: string, type: string, e: Record<string, unknown>) => {
    for (const f of el(id).on[type] ?? []) f({ preventDefault() {}, ...e });
    await settle();
  };
  const click = (action: string, more: Record<string, string> = {}) => fire("env", "click", { target: { closest: () => ({ dataset: { env: action, ...more } }) } });
  return {
    el,
    focused,
    fetched,
    timers,
    clock,
    reloads,
    location,
    settle,
    click,
    connect: async (text: string) => {
      el("env-url").value = text;
      await fire("env", "submit", {});
    },
    /** runs the timers due now, as the page's 500 ms wait ending */
    tick: async () => {
      const due = timers.splice(0);
      for (const t of due) t.fn();
      await settle();
      return due.map((t) => t.ms);
    },
    hashchange: async (hash: string) => {
      location.hash = hash;
      for (const f of windowOn.hashchange ?? []) f({});
      await settle();
    },
  };
}

const app = { brand: { mark: "M", line: "Line" }, lang: "en", langCookie: "lang", languages: ["en"], hosted: false, uiAll: { en: { ...UI, appName: "App", welcomeLead: "", welcomeLogin: "Log in", welcomeLoginHint: "", welcomeFooter: "", welcomeFeatures: [], assistant: "", toApprove: "" } } };
const offered = (more: Record<string, unknown> = {}) => ({ app, environment: { host: "a.example.com", recent: ["https://a.example.com", "https://old.example.com:8443"], offered: true, needed: false, ...more } });

describe("the welcome page's environment, drawn (T122a)", () => {
  it("the welcome page names the environment with Change, asks for one before Log in at the first start, says a refused address in words with a status only, and draws nothing of it under PUBLIC_URL", async () => {
    // environment.js is a classic script sharing welcome.html's scope: its names all start with env and touch no page
    // at load, and none is one of the page's own (a clash would stop the page's script)
    expect(welcomeHtml.indexOf('<script src="/assets/environment.js"></script>')).toBeGreaterThan(-1);
    expect(welcomeHtml.indexOf('<script src="/assets/environment.js"></script>')).toBeLessThan(welcomeHtml.indexOf("<script>"));
    expect(envJs).not.toMatch(/^export\s/m);
    const own = topLevelNames(envJs);
    expect(own.length).toBeGreaterThan(5);
    expect(own.filter((n) => !n.startsWith("env"))).toEqual([]);
    expect(topLevelNames(inline).filter((n) => own.includes(n))).toEqual([]);
    expect(envJs).not.toMatch(/\bdocument\.|\bwindow\.|\blocalStorage\b|\bsessionStorage\b|\bfetch\(/);
    // the login button stays a plain link (test/server.test.ts)
    expect(welcomeHtml).toContain('href="/auth/login"');

    // --- with no `environment`, not offered, or hosted: nothing
    for (const e of [undefined, null, "x", { host: "a.example.com", offered: false, needed: false, recent: [] }]) {
      const s = env.envStart(e, "#environment");
      expect(s.shown).toBe(false);
      expect(drawn(s)).toBe("");
    }

    // --- offered: the line under Log in, Change, the form closed
    const s = env.envStart(offered().environment, "");
    expect(s.open).toBe(false);
    const line = env.envLineHtml(s, UI);
    expect(line).toContain("<span>Env: a.example.com</span> · ");
    expect(line).toMatch(/<button type="button" class="env-change" data-env="change" aria-expanded="false" aria-controls="env-form">Change<\/button>/);
    expect(env.envFormHtml(s, UI)).toBe("");
    // Change opens the form: a labelled field with the current address, the addresses used before, Connect and Cancel
    const open = env.envNext(s, { type: "open" });
    const form = env.envFormHtml(open, UI);
    expect(env.envLineHtml(open, UI)).toContain('aria-expanded="true"');
    expect(form).toContain('<label for="env-url">Address</label>');
    expect(form).toMatch(/<input id="env-url"[^>]* value="https:\/\/a\.example\.com" list="env-recent"/);
    expect(form).toContain('<datalist id="env-recent"><option value="https://a.example.com"></option><option value="https://old.example.com:8443"></option></datalist>');
    expect(connect(form)).toBe('<button type="submit" class="btn primary small" data-env="use">');
    expect(form).toContain('data-env="cancel">Cancel</button>');
    expect(form).toContain('<p class="env-msg" id="env-msg" role="status" aria-live="polite"></p>');
    // #environment opens it at load; Cancel closes it
    expect(env.envStart(offered().environment, "#environment").open).toBe(true);
    expect(env.envNext(open, { type: "cancel" }).open).toBe(false);
    // with no current address and nothing used before: https:// and no list
    const bare = env.envNext(env.envStart({ host: null, recent: [], offered: true, needed: false }, ""), { type: "open" });
    expect(env.envFormHtml(bare, UI)).toMatch(/value="https:\/\/" aria-describedby="env-msg"/);
    expect(env.envFormHtml(bare, UI)).not.toContain("datalist");
    // an address used before is escaped, never markup
    const hostile = env.envNext(env.envStart({ host: "a.example.com", recent: ['https://x"><img src=x onerror=alert(1)>', 3], offered: true, needed: false }, ""), { type: "open" });
    expect(env.envFormHtml(hostile, UI)).toContain('<option value="https://x&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"></option></datalist>');
    expect(env.envFormHtml(hostile, UI)).not.toContain("<img");

    // --- the first start: the question in the line's place, the form open, no Cancel
    const first = env.envStart({ host: null, recent: [], offered: true, needed: true }, "");
    expect(first.open).toBe(true);
    expect(env.envLineHtml(first, UI)).toBe('<p class="env-needed" id="env-needed">Which environment?</p>');
    expect(env.envFormHtml(first, UI)).not.toContain("data-env=\"cancel\"");
    expect(env.envNext(first, { type: "cancel" })).toBe(first);

    // --- a refusal in words, by its code; a status only as a whole number; never the server's text
    const said = (body: unknown) => env.envErrorText(env.envRefusal(body, "b.example.com"), UI);
    expect(said({ code: "address" })).toBe("https:// and the host name only");
    expect(said({ code: "unreachable" })).toBe("b.example.com did not answer");
    expect(said({ code: "not-strategy", status: 404 })).toBe("b.example.com answered, but not as Strategy with Mosaic (HTTP 404)");
    expect(said({ code: "busy" })).toBe("Another change of environment is under way. Try again in a moment.");
    expect(said({ code: "origin" })).toBe("Only from this page");
    expect(said({ code: "failed" })).toBe("Not changed");
    // no status, or one that is not a whole number: the brackets go, no "undefined" and no placeholder
    for (const status of [undefined, "500 <b>secret</b>", 4.5, null, 99999]) {
      const t = said({ code: "not-strategy", status });
      expect(t).toBe("b.example.com answered, but not as Strategy with Mosaic");
      expect(t).not.toMatch(/undefined|null|secret|\{|HTTP/);
    }
    // a code the page does not know, a body with words, or no body: the page's own "not changed"
    for (const body of [{ code: "ERR001", message: "secret words" }, { message: "secret words" }, null, "secret words"]) expect(said(body)).toBe("Not changed");
    expect(JSON.stringify(env.envRefusal({ code: "not-strategy", status: 404, message: "secret words", detail: "x" }, "b.example.com"))).toBe('{"code":"not-strategy","host":"b.example.com","status":404}');
    // the host named is the one typed, read on the page; an error drawn in the form is escaped
    expect(env.envHost(" https://B.Example.com:8443/x ")).toBe("b.example.com:8443");
    expect(env.envHost("not an address")).toBe("not an address");
    const typedBad = run(open, { type: "submit", text: "https://<b>.example.com" }, { type: "answer", status: 502, body: { code: "unreachable" }, now: 1 });
    expect(env.envFormHtml(typedBad, UI)).not.toContain("<b>");

    // --- on the page: with no `environment`, nothing drawn and Log in shown, as today
    const plain = await welcomePage({ app });
    expect(plain.el("env").hidden).toBe(true);
    expect(plain.el("env").innerHTML).toBe("");
    expect(plain.el("login").hidden).toBe(false);
    // hosted: nothing, even if the server sent an environment
    const hosted = await welcomePage({ app: { ...app, hosted: true }, environment: { host: "a.example.com", recent: [], offered: true, needed: false } }, { hash: "#environment" });
    expect(hosted.el("env").hidden).toBe(true);
    expect(hosted.el("env").innerHTML).toBe("");
    // not offered: nothing
    const notOffered = await welcomePage(offered({ offered: false }));
    expect(notOffered.el("env").innerHTML).toBe("");
    // offered: the line, Log in shown; Change opens the form
    const page = await welcomePage(offered());
    expect(page.el("env").hidden).toBe(false);
    expect(page.el("env").innerHTML).toContain("Env: a.example.com");
    expect(page.el("env").innerHTML).not.toContain("<form");
    expect(page.el("login").hidden).toBe(false);
    await page.click("change");
    expect(page.el("env").innerHTML).toContain('<form class="env-form"');
    await page.click("cancel");
    expect(page.el("env").innerHTML).not.toContain("<form");
    // the first start: the question, the form open, Log in hidden
    const start = await welcomePage(offered({ host: null, recent: [], needed: true }));
    expect(start.el("env").innerHTML).toContain("Which environment?");
    expect(start.el("env").innerHTML).toContain('<form class="env-form"');
    expect(start.el("login").hidden).toBe(true);
  });
});

describe("the welcome page's environment, in motion (T122b)", () => {
  it("Connect checks, then waits for the restart and reloads on the new host; a refusal or a busy server leaves the page on the old one with Connect enabled", async () => {
    const open = env.envNext(env.envStart(offered().environment, ""), { type: "open" });

    // --- Connect: "Checking {host}…" with Connect disabled and the field read-only; a second Connect meanwhile is ignored
    const checking = env.envNext(open, { type: "submit", text: "https://b.example.com/" });
    expect(checking).toMatchObject({ phase: "checking", target: "b.example.com", effect: "post", typed: "https://b.example.com/" });
    expect(env.envFormHtml(checking, UI)).toContain(">Checking b.example.com…</p>");
    expect(connect(env.envFormHtml(checking, UI))).toContain(" disabled");
    expect(env.envFormHtml(checking, UI)).toMatch(/<input id="env-url"[^>]* readonly>/);
    expect(env.envNext(checking, { type: "submit", text: "https://c.example.com" })).toBe(checking);
    expect(env.envNext(checking, { type: "cancel" })).toBe(checking);

    // --- the same address: the form closes, nothing restarts
    const same = env.envNext(checking, { type: "answer", status: 200, body: { same: true }, now: 1 });
    expect(same).toMatchObject({ phase: "idle", open: false, effect: null, error: null });

    // --- a change: "Connecting to {host}…", then a poll every 500 ms, a failed one waited out, until /api/welcome names
    // the new host; then a reload
    const connecting = env.envNext(checking, { type: "answer", status: 200, body: { host: "b.example.com" }, now: 1_000 });
    expect(connecting).toMatchObject({ phase: "connecting", target: "b.example.com", awaited: "b.example.com", effect: "poll", since: 1_000 });
    // the page names the host typed, never the answer's text, which is only what the poll waits for
    const odd = env.envNext(checking, { type: "answer", status: 200, body: { host: "<i>other</i>" }, now: 1_000 });
    expect(env.envFormHtml(odd, UI)).toContain(">Connecting to b.example.com…</p>");
    expect(env.envFormHtml(odd, UI)).not.toContain("other");
    expect(env.envNext(odd, { type: "poll", host: "b.example.com", now: 1_500 }).effect).toBe("poll");
    expect(env.envNext(odd, { type: "poll", host: "<i>other</i>", now: 1_500 }).effect).toBe("reload");
    expect(env.envFormHtml(connecting, UI)).toContain(">Connecting to b.example.com…</p>");
    expect(connect(env.envFormHtml(connecting, UI))).toContain(" disabled");
    expect(env.envPollMs).toBe(500);
    const waited = run(connecting, { type: "poll", host: null, now: 1_500 }, { type: "poll", host: "a.example.com", now: 2_000 });
    expect(waited).toMatchObject({ phase: "connecting", effect: "poll" });
    expect(env.envNext(waited, { type: "poll", host: "b.example.com", now: 2_500 }).effect).toBe("reload");
    // after 20 s with no new host: "did not answer", the form back with Connect enabled
    const late = run(connecting, { type: "poll", host: null, now: 20_999 }, { type: "poll", host: "a.example.com", now: 21_000 });
    expect(late).toMatchObject({ phase: "idle", open: true, effect: null, error: { code: "unreachable", host: "b.example.com" } });
    expect(env.envFormHtml(late, UI)).toContain('<p class="env-msg err" id="env-msg" role="status" aria-live="polite">b.example.com did not answer</p>');
    expect(connect(env.envFormHtml(late, UI))).not.toContain("disabled");
    // a poll or an answer out of turn changes nothing
    expect(env.envNext(open, { type: "poll", host: "b.example.com", now: 1 })).toBe(open);
    expect(env.envNext(open, { type: "answer", status: 200, body: { host: "b.example.com" }, now: 1 })).toBe(open);

    // --- 400, 403, 409, 502 and anything else: their words, Connect enabled again, the typed address kept
    const cases: Array<[number, unknown, string]> = [
      [400, { code: "address" }, "https:// and the host name only"],
      [403, { code: "origin" }, "Only from this page"],
      [409, { code: "busy" }, "Another change of environment is under way. Try again in a moment."],
      [502, { code: "not-strategy", status: 401 }, "b.example.com answered, but not as Strategy with Mosaic (HTTP 401)"],
      [502, { code: "unreachable" }, "b.example.com did not answer"],
      [500, { code: "failed" }, "Not changed"],
      [404, undefined, "Not changed"],
      [200, { message: "secret words" }, "Not changed"],
    ];
    for (const [status, body, words] of cases) {
      const after = env.envNext(checking, { type: "answer", status, body, now: 1 });
      expect(after, String(status)).toMatchObject({ phase: "idle", open: true, effect: null, typed: "https://b.example.com/" });
      const html = env.envFormHtml(after, UI);
      expect(html).toContain(`>${words.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)}</p>`);
      expect(connect(html)).not.toContain("disabled");
      expect(html).not.toContain("secret");
    }
    expect(env.envNext(checking, { type: "failed" })).toMatchObject({ phase: "idle", error: { code: "failed" } });

    // --- on the page: Connect posts the typed address as JSON, waits out a failed poll and the old host, then reloads
    // on the new one, without #environment
    const page = await welcomePage(offered(), { hash: "#environment", post: { status: 200, body: { host: "b.example.com" } }, polls: ["down", { status: 200, body: { app, environment: { host: "a.example.com" } } }, { status: 200, body: { app, environment: { host: "b.example.com" } } }] });
    expect(page.el("env").innerHTML).toContain('<form class="env-form"');
    await page.connect("https://b.example.com");
    const post = page.fetched.find((f) => f.url === "/api/environment")!;
    expect(post.init).toEqual({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: "https://b.example.com" }) });
    expect(page.el("env").innerHTML).toContain("Connecting to b.example.com…");
    // a poll that changes nothing leaves the drawn block alone (the field, its caret and the focus)
    page.el("env").innerHTML = "untouched";
    expect(await page.tick()).toEqual([500]);
    expect(page.el("env").innerHTML).toBe("untouched");
    page.clock.now += 500;
    expect(page.reloads).toEqual([]);
    expect(await page.tick()).toEqual([500]);
    expect(page.reloads).toEqual([]);
    expect(await page.tick()).toEqual([500]);
    expect(page.reloads).toEqual(["/"]);
    expect(page.timers).toEqual([]);
    expect(page.fetched.filter((f) => f.url === "/api/welcome")).toHaveLength(4);

    // --- a busy server: its words, Connect enabled, no restart awaited, no reload
    const busy = await welcomePage(offered(), { post: { status: 409, body: { code: "busy" } } });
    await busy.click("change");
    await busy.connect("https://b.example.com");
    expect(busy.el("env").innerHTML).toContain("Another change of environment is under way. Try again in a moment.");
    expect(connect(busy.el("env").innerHTML)).not.toContain("disabled");
    expect(busy.timers).toEqual([]);
    expect(busy.reloads).toEqual([]);
    // a refused check: its status in words; the POST itself failing: the page's own words
    const refused = await welcomePage(offered(), { hash: "#environment", post: { status: 502, body: { code: "not-strategy", status: 404, message: "secret words" } } });
    await refused.connect("https://b.example.com");
    expect(refused.el("env").innerHTML).toContain("b.example.com answered, but not as Strategy with Mosaic (HTTP 404)");
    expect(refused.el("env").innerHTML).not.toContain("secret");
    const down = await welcomePage(offered(), { hash: "#environment", post: "down" });
    await down.connect("https://b.example.com");
    expect(down.el("env").innerHTML).toContain(">Not changed</p>");
    expect(connect(down.el("env").innerHTML)).not.toContain("disabled");
    // the restart never names the new host: after 20 s, "did not answer" and the form back
    const lost = await welcomePage(offered(), { hash: "#environment", post: { status: 200, body: { host: "b.example.com" } }, polls: Array(50).fill("down") });
    await lost.connect("https://b.example.com");
    for (let i = 0; i < 41 && lost.timers.length; i++) {
      lost.clock.now += 500;
      await lost.tick();
    }
    expect(lost.el("env").innerHTML).toContain("b.example.com did not answer");
    expect(connect(lost.el("env").innerHTML)).not.toContain("disabled");
    expect(lost.timers).toEqual([]);
    expect(lost.reloads).toEqual([]);

    // --- #environment in the address opens the form, also once the page is open
    const later = await welcomePage(offered());
    expect(later.el("env").innerHTML).not.toContain("<form");
    await later.hashchange("#environment");
    expect(later.el("env").innerHTML).toContain('<form class="env-form"');
  });
});

describe("the welcome page's flow and hint (T128, D-043 B 3 and 7)", () => {
  it("the welcome page's flow names only the steps the app has, and the first start shows no hint for the Log in it hides", async () => {
    const ui = { ...UI, assistant: "Assistant <x>", toApprove: "To approve" };
    // --- the strip: an app with Mosaic and approvals, or a server that does not say (an older one, a stub), draws it
    // byte for byte as the page drew it before T128
    const whole = '<div class="flow"><span>Strategy SSO</span>→<span>Mosaic</span>→<span>Assistant &lt;x&gt;</span>→<span>To approve</span></div>';
    for (const a of [undefined, null, {}, { mosaic: true, approvals: true }, { mosaic: "yes", approvals: 1 }]) expect(env.envFlowHtml(ui, a)).toBe(whole);
    // without Mosaic, without approvals, without both: the step goes and its arrow with it
    expect(env.envFlowHtml(ui, { mosaic: false, approvals: true })).toBe('<div class="flow"><span>Strategy SSO</span>→<span>Assistant &lt;x&gt;</span>→<span>To approve</span></div>');
    expect(env.envFlowHtml(ui, { mosaic: true, approvals: false })).toBe('<div class="flow"><span>Strategy SSO</span>→<span>Mosaic</span>→<span>Assistant &lt;x&gt;</span></div>');
    expect(env.envFlowHtml(ui, { mosaic: false, approvals: false })).toBe('<div class="flow"><span>Strategy SSO</span>→<span>Assistant &lt;x&gt;</span></div>');
    // the eyebrow: "Strategy" only for an app that says it has no Mosaic model
    expect(env.envEyebrow({ mosaic: false })).toBe("Strategy");
    for (const a of [undefined, null, {}, { mosaic: true }]) expect(env.envEyebrow(a)).toBe("Strategy Mosaic");
    // the page draws both from environment.js: the strip's steps are no longer written in welcome.html, and the
    // eyebrow's markup keeps today's words for the moment before /api/welcome answers
    expect(inline).toContain("envFlowHtml(ui, has)");
    expect(inline).toContain("envEyebrow(has)");
    expect(inline).not.toContain("<span>Mosaic</span>");
    expect(welcomeHtml).toContain('<div class="eyebrow pill-tag" id="eyebrow">Strategy Mosaic</div>');

    // --- on the page
    const withUi = (more: Record<string, unknown>) => ({ ...app, ...more, uiAll: { en: { ...app.uiAll.en, assistant: "Assistant <x>", toApprove: "To approve", welcomeLoginHint: "Your SSO" } } });
    // an app with both, or a server that does not say: the whole strip, "Strategy Mosaic"
    for (const a of [withUi({ mosaic: true, approvals: true }), withUi({})]) {
      const page = await welcomePage({ app: a });
      expect(page.el("features").innerHTML).toBe(whole);
      expect(page.el("eyebrow").textContent).toBe("Strategy Mosaic");
    }
    // an app with neither: no Mosaic, no To approve, "Strategy"
    const bare = await welcomePage({ app: withUi({ mosaic: false, approvals: false }) });
    expect(bare.el("features").innerHTML).toBe('<div class="flow"><span>Strategy SSO</span>→<span>Assistant &lt;x&gt;</span></div>');
    expect(bare.el("eyebrow").textContent).toBe("Strategy");

    // --- the hint under Log in goes with it: hidden at the first start, shown otherwise
    const plain = await welcomePage({ app: withUi({}) });
    expect(plain.el("hint").textContent).toBe("Your SSO");
    expect(plain.el("login").hidden).toBe(false);
    expect(plain.el("hint").hidden).toBe(false);
    const line = await welcomePage({ app: withUi({}), environment: { host: "a.example.com", recent: [], offered: true, needed: false } });
    expect(line.el("login").hidden).toBe(false);
    expect(line.el("hint").hidden).toBe(false);
    const first = await welcomePage({ app: withUi({}), environment: { host: null, recent: [], offered: true, needed: true } });
    expect(first.el("login").hidden).toBe(true);
    expect(first.el("hint").hidden).toBe(true);
    // hosted: no environment drawn, Log in and its hint shown
    const hosted = await welcomePage({ app: withUi({ hosted: true }), environment: { host: null, recent: [], offered: true, needed: true } });
    expect(hosted.el("login").hidden).toBe(false);
    expect(hosted.el("hint").hidden).toBe(false);
  });
});

describe("the welcome page's form, focused and with the addresses used before (T129, D-043 B 4 and 5)", () => {
  it("the form takes the focus when the page opens on it, and shows the addresses used before as buttons that fill the field", async () => {
    // --- drawn: under the field, "Used before" and one button per address used before, named with its address, after
    // the field's row and its list (which stays), before the status line; each a plain button, so Connect stays the
    // form's one submit
    const open = env.envNext(env.envStart(offered().environment, ""), { type: "open" });
    const form = env.envFormHtml(open, UI);
    // (the look after M5c: the address in use, a.example.com, first in `recent`, is no button, since the field already
    // holds it; each button keeps its place in `recent` as its id and `data-i`)
    const picks =
      '<div class="env-recent" role="group" aria-labelledby="env-recent-label"><span id="env-recent-label">Used before</span>' +
      '<button type="button" class="env-pick" id="env-pick-1" data-env="pick" data-i="1">https://old.example.com:8443</button></div>';
    expect(form).toContain(picks);
    expect(form.indexOf("</datalist>")).toBeLessThan(form.indexOf(picks));
    expect(form.indexOf(picks)).toBeLessThan(form.indexOf('<p class="env-msg'));
    expect(form.match(/type="submit"/g)).toHaveLength(1);
    // the old one-line hint is gone, and the field names nothing that is not there
    expect(form).not.toContain("env-hint");
    expect(form).toMatch(/<input id="env-url"[^>]* list="env-recent" aria-describedby="env-msg">/);
    // with no address used before, nothing more is drawn
    const bare = env.envNext(env.envStart({ host: "a.example.com", recent: [], offered: true, needed: false }, ""), { type: "open" });
    expect(env.envFormHtml(bare, UI)).not.toMatch(/env-recent|env-pick|Used before/);
    const first = env.envStart({ host: null, recent: [], offered: true, needed: true }, "");
    expect(env.envFormHtml(first, UI)).not.toMatch(/env-recent|env-pick/);
    // an address is escaped, never markup, in the button as in the list
    const hostile = env.envNext(env.envStart({ host: "a.example.com", recent: ['https://x"><img src=x onerror=alert(1)>'], offered: true, needed: false }, ""), { type: "open" });
    expect(env.envFormHtml(hostile, UI)).toContain('data-i="0">https://x&quot;&gt;&lt;img src=x onerror=alert(1)&gt;</button>');
    expect(env.envFormHtml(hostile, UI)).not.toContain("<img");

    // --- a pick fills the field, as typing would: no check, no POST; Connect still does that
    const picked = env.envNext(open, { type: "pick", index: 1 });
    expect(picked).toMatchObject({ typed: "https://old.example.com:8443", phase: "idle", effect: null, open: true });
    expect(env.envFormHtml(picked, UI)).toMatch(/<input id="env-url"[^>]* value="https:\/\/old\.example\.com:8443" list="env-recent"/);
    // a place with no address, a form closed, or a check under way: nothing changes, and the buttons are disabled
    for (const index of [2, -1, 0.5, "0", undefined]) expect(env.envNext(open, { type: "pick", index })).toBe(open);
    const closed = env.envStart(offered().environment, "");
    expect(env.envNext(closed, { type: "pick", index: 0 })).toBe(closed);
    const checking = env.envNext(open, { type: "submit", text: "https://b.example.com" });
    expect(env.envNext(checking, { type: "pick", index: 1 })).toBe(checking);
    expect(env.envFormHtml(checking, UI)).not.toContain('id="env-pick-0"');
    expect(env.envFormHtml(checking, UI)).toContain('id="env-pick-1" data-env="pick" data-i="1" disabled>');

    // --- on the page: opened on the form, by #environment (the account menu's Change environment) or at the first
    // start, the focus goes to the address field
    const fromMenu = await welcomePage(offered(), { hash: "#environment" });
    expect(fromMenu.el("env").innerHTML).toContain('<form class="env-form"');
    expect(fromMenu.focused).toEqual(["env-url"]);
    const firstStart = await welcomePage(offered({ host: null, recent: [], needed: true }));
    expect(firstStart.focused).toEqual(["env-url"]);
    // a plain load, with the form closed, takes no focus; nor does a hosted app, which draws no form
    const plain = await welcomePage(offered());
    expect(plain.focused).toEqual([]);
    const hosted = await welcomePage({ app: { ...app, hosted: true }, environment: { host: "a.example.com", recent: [], offered: true, needed: true } }, { hash: "#environment" });
    expect(hosted.focused).toEqual([]);
    // Change, as before, focuses the field too
    await plain.click("change");
    expect(plain.focused).toEqual(["env-url"]);

    // --- a click on an address used before puts it in the field and the focus on Connect; nothing is posted until
    // Connect is pressed
    const page = await welcomePage(offered(), { hash: "#environment", post: { status: 409, body: { code: "busy" } } });
    expect(page.el("env").innerHTML).toContain(picks);
    await page.click("pick", { i: "1" });
    expect(page.el("env").innerHTML).toMatch(/<input id="env-url"[^>]* value="https:\/\/old\.example\.com:8443"/);
    expect(page.focused.at(-1)).toBe('[data-env="use"]');
    expect(page.fetched.filter((f) => f.url === "/api/environment")).toEqual([]);
    await page.connect(String(page.el("env").innerHTML.match(/<input id="env-url"[^>]* value="([^"]*)"/)?.[1]));
    expect(page.fetched.filter((f) => f.url === "/api/environment").map((f) => f.init?.body)).toEqual([JSON.stringify({ url: "https://old.example.com:8443" })]);
  });
});

describe("the addresses used before, without the one in use (the look after M5c)", () => {
  it("the buttons leave out the address in use, which the field already holds; the list and the others keep their place", async () => {
    // after one change of environment: the new address first, the one it left right after it (environment.ts choose)
    const changed = { host: "b.example.com", recent: ["https://b.example.com", "https://a.example.com", "https://b.example.com:8443"], offered: true, needed: false };
    const open = env.envNext(env.envStart(changed, ""), { type: "open" });
    const form = env.envFormHtml(open, UI);
    // the field holds the address in use; the buttons offer the others only, each by its place in `recent`; another port
    // on the same name is another address
    expect(form).toMatch(/<input id="env-url"[^>]* value="https:\/\/b\.example\.com" list="env-recent"/);
    expect([...form.matchAll(/<button type="button" class="env-pick" id="env-pick-(\d)" data-env="pick" data-i="(\d)">([^<]*)<\/button>/g)].map((m) => [m[1], m[2], m[3]])).toEqual([
      ["1", "1", "https://a.example.com"],
      ["2", "2", "https://b.example.com:8443"],
    ]);
    expect(form).not.toContain(">https://b.example.com</button>");
    // the field's list keeps every address, as before
    expect(form).toContain('<datalist id="env-recent"><option value="https://b.example.com"></option><option value="https://a.example.com"></option><option value="https://b.example.com:8443"></option></datalist>');
    // a pick still fills the field with the address at its place
    expect(env.envNext(open, { type: "pick", index: 1 })).toMatchObject({ typed: "https://a.example.com", effect: null });

    // only the address in use was used before: no "Used before:" at all
    const alone = env.envNext(env.envStart({ ...changed, recent: ["https://b.example.com"] }, ""), { type: "open" });
    expect(env.envFormHtml(alone, UI)).not.toMatch(/env-pick|Used before/);
    expect(env.envFormHtml(alone, UI)).toContain('<datalist id="env-recent">');
    // the first start has no address in use: every address used before is offered
    const first = env.envStart({ host: null, recent: ["https://b.example.com", "https://a.example.com"], offered: true, needed: true }, "");
    expect(env.envFormHtml(first, UI).match(/class="env-pick"/g)).toHaveLength(2);

    // on the page, reached at #environment after the change: one button, a.example.com's, which fills the field
    const page = await welcomePage({ app, environment: changed }, { hash: "#environment" });
    const html = String(page.el("env").innerHTML);
    expect(html.match(/class="env-pick"/g)).toHaveLength(2);
    expect(html).not.toContain(">https://b.example.com</button>");
    await page.click("pick", { i: "1" });
    expect(page.el("env").innerHTML).toMatch(/<input id="env-url"[^>]* value="https:\/\/a\.example\.com"/);
    expect(page.focused.at(-1)).toBe('[data-env="use"]');
  });
});
