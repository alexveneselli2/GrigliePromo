// The desktop bridge's contract (kit: portable/desktop/bridge.js and the shell's host hooks, F-229): what a desktop app
// (the Windows app; the bridge is one file for every platform, so its Mac cases stay) may rely on. bridge.js, copied as
// it is from the kit app it was written in (the F-159, F-160 and F-170 it cites are that app's findings, not this
// repo's), runs in a vm context with a small fake page:
// the sidebar's page, or the top menu's, whose tabs' bar sits under the header, outside it (F-226). The shell's hooks
// (Shell.navigation, Shell.command, the mia:* events) run from public/assets/shell.js itself, in a vm context with three
// objects; the search's fold as a host's look folds it (T141) on a stub page with wireShell's listeners, the media
// queries at a given width and the search button's computed display.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const bridgeCode = readFileSync(new URL("../portable/desktop/bridge.js", import.meta.url), "utf8").trim();
const shellCode = readFileSync(new URL("../public/assets/shell.js", import.meta.url), "utf8");
const ORIGIN = "http://127.0.0.1:3000";

type Msg = Record<string, unknown> & { type: string };
type Bridge = { command(name: string, arg?: unknown): boolean; setWindow(state: Record<string, unknown>): boolean; dragTest(x: number, y: number): boolean; state(): Record<string, unknown> };

const MAC = { origin: ORIGIN, platform: "mac", css: "/* mac */", insets: { left: 78, right: 0 }, titlebar: 28, restore: true };
// As the Windows app writes it (portable/windows/MainForm.cs BridgeSource): caption buttons on the right, a top edge
// that resizes the window
const WINDOWS = { origin: ORIGIN, platform: "windows", css: "/* windows */", insets: { left: 0, right: 184 }, titlebar: 32, resizeEdge: 5, restore: true };

/** A fake element that `closest` finds by the selectors it and its ancestors answer to, one by one, as the browser would */
type Fake = { closest(sel: string): Fake | null };
function fake(...answersTo: string[]): Fake {
  const el: Fake = { closest: (sel) => (sel.split(",").some((s) => answersTo.includes(s.trim())) ? el : null) };
  return el;
}

/**
 * The top menu's page (app config nav "top", F-226): a 48 px header (.topbar) holding the brand's link, the search, the
 * search's own button, the top bar's chip, EN/IT, MIA Assistant's button and the account; and under it, outside the
 * header, the tabs' bar (#topnav, 48 to 88 px). The x positions are the fake's own, left to right.
 */
function topMenu() {
  const el = {
    empty: fake(),
    edge: fake(),
    brand: fake("a"),
    search: fake("input", ".search"),
    searchButton: fake("button"),
    pill: fake(),
    lang: fake("button", ".seg"),
    langGroup: fake(".seg"),
    assistant: fake("button"),
    account: fake("button", ".avatar"),
    tab: fake("a"),
    tabsEmpty: fake(),
    content: fake(),
  };
  const inHeader = [el.empty, el.edge, el.brand, el.search, el.searchButton, el.pill, el.lang, el.langGroup, el.assistant, el.account];
  const header = { getBoundingClientRect: () => ({ top: 0, bottom: 48, height: 48 }), contains: (e: unknown) => inHeader.includes(e as Fake) };
  const at = (x: number, y: number) => {
    if (y > 88) return el.content;
    if (y > 48) return x < 200 ? el.tab : el.tabsEmpty;
    if (y < 5) return el.edge;
    const row: [number, Fake][] = [[120, el.brand], [400, el.empty], [700, el.search], [740, el.searchButton], [820, el.pill], [880, el.lang], [890, el.langGroup], [900, el.lang], [1020, el.assistant], [1060, el.account]];
    return row.find(([right]) => x < right)?.[1] ?? el.empty;
  };
  return { el, header, at };
}

/** A page of the given kind on the given origin, with the bridge injected; `transport` picks WebKit's or WebView2's; `top` draws the top menu's page */
function page(opts: { origin?: string; kind?: "app" | "welcome"; transport?: "webkit" | "webview2"; shell?: unknown; stored?: Record<string, string>; hash?: string; lateRoot?: boolean; config?: Record<string, unknown>; top?: boolean; border?: string | (() => string) } = {}) {
  const top = opts.top ? topMenu() : null;
  const posted: Msg[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const docListeners: Record<string, ((e: unknown) => void)[]> = {};
  const props: Record<string, string> = {};
  const dataset: Record<string, string> = {};
  const appended: { id?: string; textContent?: string }[] = [];
  const created: { id?: string; textContent?: string }[] = [];
  const local = new Map(Object.entries(opts.stored ?? {}));
  const session = new Map<string, string>();
  const topbar = { getBoundingClientRect: () => ({ top: 0, bottom: 52, height: 52 }), contains: (el: unknown) => el === topbarEmpty || el === searchBox || el === topbarEdge };
  const topbarEmpty = { closest: () => null };
  const searchBox = { closest: (sel: string) => (sel.includes(".search") ? searchBox : null) };
  const kind = opts.kind ?? "app";
  const location = { origin: opts.origin ?? ORIGIN, pathname: "/", hash: opts.hash ?? "" };
  const win: Record<string, unknown> = {};
  const transport = opts.transport === "webview2"
    ? { chrome: { webview: { postMessage: (m: Msg) => posted.push(m) } } }
    : { webkit: { messageHandlers: { miaDesktop: { postMessage: (m: Msg) => posted.push(m) } } } };
  const observers: (() => void)[] = [];
  const rootElement = { dataset, style: { setProperty: (k: string, v: string) => (props[k] = v) }, appendChild: (el: { id?: string }) => appended.push(el) };
  const topbarEdge = { closest: () => null };
  const doc: Record<string, unknown> = {};
  Object.assign(win, transport, {
    location,
    MutationObserver: class {
      constructor(private f: () => void) {}
      observe() { observers.push(this.f); }
      disconnect() {}
    },
    document: Object.assign(doc, {
      readyState: "complete",
      documentElement: opts.lateRoot ? null : rootElement,
      createElement: () => {
        const el = {};
        created.push(el);
        return el;
      },
      getElementById: (id: string) => (id === "shell" && kind === "app" ? { classList: { contains: () => false } } : appended.find((e) => e.id === id) ?? null),
      querySelector: (sel: string) => (sel === ".topbar" && kind === "app" ? (top?.header ?? topbar) : sel === ".welcome" && kind === "welcome" ? {} : null),
      elementFromPoint: (x: number, y: number) => (top ? top.at(x, y) : y > 52 ? { closest: () => null } : x > 300 ? searchBox : topbarEmpty),
      addEventListener: (t: string, f: (e: unknown) => void) => (docListeners[t] ??= []).push(f),
      body: {},
    }),
    addEventListener: (t: string, f: (e: unknown) => void) => (listeners[t] ??= []).push(f),
    getComputedStyle: () => ({ paddingLeft: "96px", fontFamily: "-apple-system", borderBottomWidth: typeof opts.border === "function" ? opts.border() : opts.border }),
    localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => local.set(k, v) },
    sessionStorage: { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => session.set(k, v) },
    setTimeout: (f: () => void) => (f(), 0),
    clearTimeout: () => {},
  });
  win.window = win;
  win.top = win;
  if (opts.shell) win.Shell = opts.shell;
  const ctx = createContext(win);
  const config = opts.config ?? MAC;
  runInContext(`${bridgeCode}(${JSON.stringify(config)});`, ctx);
  const fire = (t: string, detail?: unknown, extra: Record<string, unknown> = {}) => (listeners[t] ?? []).forEach((f) => f({ detail, ...extra }));
  const press = (y: number, target: unknown, detail = 1) => (docListeners.mousedown ?? []).forEach((f) => f({ button: 0, clientY: y, target, detail }));
  /** <html> appears (a host that ran the bridge before it existed) */
  const appearRoot = () => {
    doc.documentElement = rootElement;
    observers.forEach((f) => f());
  };
  return { appearRoot, ctx, win, posted, dataset, props, appended, created, fire, press, location, local, session, topbarEmpty, topbarEdge, searchBox, top: top?.el, api: win.miaDesktop as Bridge | undefined };
}

describe("the desktop bridge (portable/desktop/bridge.js)", () => {
  it("on another origin (Strategy's and the company's sign-in pages) is inert: no look, no message, a fixed miaDesktop that does nothing", () => {
    const p = page({ origin: "https://studio.strategy.com" });
    expect(p.posted).toEqual([]);
    expect(p.dataset.desktop).toBeUndefined();
    expect(p.appended).toEqual([]);
    expect(p.api).toMatchObject({ inert: true });
    expect(p.api!.command("go", "#/list")).toBe(false);
    expect(p.api!.setWindow({ active: true })).toBe(false);
    expect(p.api!.state()).toBeNull();
    // A page there cannot put its own miaDesktop in its place for the host to call (F-160)
    expect(runInContext(`try { Object.defineProperty(window, "miaDesktop", { value: { command: () => true } }); "redefined" } catch { "refused" }`, p.ctx)).toBe("refused");
    expect(p.api!.command("go", "#/list")).toBe(false);
  });

  it("on its own origin sets the look before the page is parsed and says hello, then which page it is", () => {
    const p = page();
    expect(p.dataset.desktop).toBe("mac");
    expect(p.props["--desktop-inset-left"]).toBe("78px");
    expect(p.props["--desktop-inset-right"]).toBe("0px");
    expect(p.appended).toEqual([expect.objectContaining({ id: "mia-desktop-style", textContent: "/* mac */" })]);
    expect(p.posted.map((m) => m.type)).toEqual(["page", "hello"]);
    expect(p.posted[0]).toEqual({ type: "page", kind: "app", topbar: 52, title: undefined });
  });

  it("waits for <html> when the host runs it before the page exists (WebView2 may), and talks to the host meanwhile", () => {
    const p = page({ lateRoot: true, transport: "webview2" });
    expect(p.posted.map((m) => m.type)).toEqual(["page", "hello"]);
    expect(p.dataset.desktop).toBeUndefined();
    p.appearRoot();
    expect(p.dataset.desktop).toBe("mac");
    expect(p.props["--desktop-inset-left"]).toBe("78px");
    expect(p.appended).toHaveLength(1);
  });

  it("speaks WebView2's transport when there is no WebKit (a Windows app)", () => {
    const p = page({ transport: "webview2" });
    expect(p.posted.map((m) => m.type)).toEqual(["page", "hello"]);
  });

  it("passes the shell's events on as counts and flags only, never their other fields", () => {
    const p = page();
    p.posted.length = 0;
    p.fire("mia:drafts", { pending: 3, title: "A draft's title" });
    p.fire("mia:answer", { ok: true, text: "An answer" });
    expect(p.posted).toEqual([{ type: "drafts", pending: 3 }, { type: "answer", ok: true }]);
  });

  it("runs the shell's commands, and answers false with a shell that has no hooks", () => {
    const calls: unknown[][] = [];
    const p = page({ shell: { command: (n: string, a: unknown) => (calls.push([n, a]), n === "go"), navigation: () => ({ modules: [] }) } });
    expect(p.api!.command("go", "#/list")).toBe(true);
    expect(p.api!.command("nope")).toBe(false);
    expect(calls).toEqual([["go", "#/list"], ["nope", undefined]]);
    expect(page().api!.command("go", "#/list")).toBe(false);
  });

  it("sends the navigation when the shell starts and whenever the sidebar is drawn", () => {
    const nav = { modules: [{ key: "navMain", label: "Main", current: true, pages: [{ route: "#/list", label: "List" }] }], shared: [], active: "#/list", pending: 0 };
    const p = page({ shell: { command: () => true, navigation: () => nav } });
    p.posted.length = 0;
    p.fire("mia:started");
    p.fire("mia:navigation");
    expect(p.posted).toEqual([{ type: "started" }, { type: "navigation", nav }, { type: "navigation", nav }]);
  });

  it("tells the host again which page it is when the back-forward cache gives the page back, and only then (F-160)", () => {
    const nav = { modules: [], shared: [], active: "#/list", pending: 0 };
    const p = page({ shell: { command: () => true, navigation: () => nav } });
    p.posted.length = 0;
    p.fire("pageshow", undefined, { persisted: false });
    expect(p.posted).toEqual([]);
    p.fire("pageshow", undefined, { persisted: true });
    expect(p.posted).toEqual([{ type: "page", kind: "app", topbar: 52, title: undefined }, { type: "navigation", nav }]);
  });

  it("reopens the last page once per window after the shell starts, and remembers each page of the shell", () => {
    const p = page({ shell: { command: () => true, navigation: () => null }, stored: { "mia-desktop-last-page": "#/reports" }, hash: "#/list" });
    p.fire("mia:started");
    expect(p.location.hash).toBe("#/reports");
    p.location.hash = "#/list";
    p.fire("mia:started");
    expect(p.location.hash).toBe("#/list");
    p.location.hash = "#/people";
    p.fire("hashchange");
    expect(p.local.get("mia-desktop-last-page")).toBe("#/people");
    // A record's route (its ID) never goes to disk: the shell keeps records in the tab's session only
    p.location.hash = "#/account/0011234567ABCDE";
    p.fire("hashchange");
    expect(p.local.get("mia-desktop-last-page")).toBe("#/people");
  });

  it("moves the window from the top bar's empty parts only; a double click there is the title bar's", () => {
    const p = page();
    p.posted.length = 0;
    p.press(20, p.topbarEmpty);
    p.press(20, p.topbarEmpty, 2);
    p.press(20, p.searchBox);
    p.press(200, p.topbarEmpty);
    expect(p.posted).toEqual([{ type: "drag" }, { type: "titlebarDoubleClick" }]);
    expect(p.api!.dragTest(100, 20)).toBe(true);
    expect(p.api!.dragTest(400, 20)).toBe(false);
    expect(p.api!.dragTest(100, 80)).toBe(false);
  });

  it("takes the window's state: inactive dims, full screen drops the insets", () => {
    const p = page();
    p.api!.setWindow({ active: false, fullscreen: true });
    expect(p.dataset.windowActive).toBe("0");
    expect(p.dataset.fullscreen).toBe("1");
    expect(p.props["--desktop-inset-left"]).toBe("0px");
  });
});

describe("the desktop bridge on Windows (F-170)", () => {
  it("speaks WebView2's transport and sets the Windows look: caption buttons' room on the right, the resizing edge", () => {
    const p = page({ transport: "webview2", config: WINDOWS });
    expect(p.posted.map((m) => m.type)).toEqual(["page", "hello"]);
    expect(p.dataset.desktop).toBe("windows");
    expect(p.props["--desktop-inset-left"]).toBe("0px");
    expect(p.props["--desktop-inset-right"]).toBe("184px");
    expect(p.props["--desktop-resize-edge"]).toBe("5px");
    expect(p.appended).toEqual([expect.objectContaining({ id: "mia-desktop-style", textContent: "/* windows */" })]);
  });

  it("is inert on another site there too", () => {
    const p = page({ origin: "https://login.microsoftonline.com", transport: "webview2", config: WINDOWS });
    expect(p.posted).toEqual([]);
    expect(p.dataset.desktop).toBeUndefined();
    expect(p.api).toMatchObject({ inert: true });
  });

  it("a press on the top bar's top edge resizes the window; below it the empty parts move it, as on a Mac", () => {
    const p = page({ transport: "webview2", config: WINDOWS });
    p.posted.length = 0;
    p.press(2, p.topbarEdge);
    p.press(20, p.topbarEmpty);
    p.press(20, p.topbarEmpty, 2);
    p.press(2, p.topbarEdge, 2);
    p.press(20, p.searchBox);
    expect(p.posted).toEqual([{ type: "drag", edge: "top" }, { type: "drag" }, { type: "titlebarDoubleClick" }, { type: "titlebarDoubleClick" }]);
  });

  it("has no resizing edge on a Mac, nor in full screen", () => {
    const mac = page();
    mac.posted.length = 0;
    mac.press(2, mac.topbarEmpty);
    expect(mac.posted).toEqual([{ type: "drag" }]);
    expect(mac.props["--desktop-resize-edge"]).toBe("0px");
    const p = page({ transport: "webview2", config: WINDOWS });
    p.api!.setWindow({ fullscreen: true });
    p.posted.length = 0;
    p.press(2, p.topbarEdge);
    expect(p.posted).toEqual([{ type: "drag" }]);
    expect(p.props["--desktop-resize-edge"]).toBe("0px");
    expect(p.props["--desktop-inset-right"]).toBe("0px");
  });

  it("takes new insets from the host (the zoom changed the caption buttons' room), and full screen still drops them", () => {
    const p = page({ transport: "webview2", config: WINDOWS });
    expect(p.api!.setWindow({ insets: { left: 0, right: 230 } })).toBe(true);
    expect(p.props["--desktop-inset-right"]).toBe("230px");
    expect(p.api!.state().insets).toEqual({ left: 0, right: 230 });
    p.api!.setWindow({ fullscreen: true });
    expect(p.props["--desktop-inset-right"]).toBe("0px");
    p.api!.setWindow({ fullscreen: false });
    expect(p.props["--desktop-inset-right"]).toBe("230px");
    p.api!.setWindow({ insets: { left: -4, right: "x" } });
    expect(p.props["--desktop-inset-right"]).toBe("0px");
  });

  it("sets the paper for the next print, landscape or portrait, and nothing else", () => {
    const p = page({ transport: "webview2", config: WINDOWS });
    p.api!.setWindow({ print: "landscape" });
    const paper = p.appended.find((e) => e.id === "mia-desktop-print");
    expect(paper?.textContent).toBe("@page { size: landscape; }");
    p.api!.setWindow({ print: "portrait" });
    expect(p.appended.filter((e) => e.id === "mia-desktop-print")).toHaveLength(1);
    expect(paper?.textContent).toBe("@page { size: portrait; }");
    p.api!.setWindow({ print: "a3; } body { display: none" });
    expect(paper?.textContent).toBe("@page { size: portrait; }");
  });
});

describe("the desktop bridge under the top menu (F-226, F-229)", () => {
  it("under the top menu the header is the title bar: its height alone is told, its empty parts move the window, the tabs' bar and the header's controls never do", () => {
    const p = page({ transport: "webview2", config: WINDOWS, top: true });
    const t = p.top!;
    // The host hears the header's height, not the header and the tabs' bar under it: its merged title bar is the header
    expect(p.posted[0]).toEqual({ type: "page", kind: "app", topbar: 48, title: undefined });
    expect(p.api!.state().topbar).toBe(48);

    // The header's empty parts and the top bar's chip move the window; a double click there is the title bar's
    p.posted.length = 0;
    p.press(20, t.empty);
    p.press(20, t.pill);
    p.press(20, t.empty, 2);
    expect(p.posted).toEqual([{ type: "drag" }, { type: "drag" }, { type: "titlebarDoubleClick" }]);
    // Its top 5 px resize the window, as on any page under the merged frame
    p.posted.length = 0;
    p.press(2, t.edge);
    p.press(4, t.empty);
    expect(p.posted).toEqual([{ type: "drag", edge: "top" }, { type: "drag", edge: "top" }]);

    // The header's controls stay the page's: the brand's link, the search and its button, EN/IT (its buttons and the room
    // between them), MIA Assistant, the account
    p.posted.length = 0;
    for (const control of [t.brand, t.search, t.searchButton, t.lang, t.langGroup, t.assistant, t.account]) {
      p.press(20, control);
      p.press(20, control, 2);
    }
    // The tabs' bar under the header is never a title bar: neither a tab nor its empty part, a click or a double click
    for (const tabs of [t.tab, t.tabsEmpty]) {
      p.press(60, tabs);
      p.press(60, tabs, 2);
    }
    p.press(120, t.content);
    expect(p.posted).toEqual([]);

    // What the look checks with dragTest, at the same points
    expect(p.api!.dragTest(300, 20)).toBe(true);
    expect(p.api!.dragTest(800, 20)).toBe(true);
    for (const x of [60, 500, 720, 850, 885, 950, 1040]) expect(p.api!.dragTest(x, 20), `the control at x ${x}`).toBe(false);
    expect(p.api!.dragTest(100, 60)).toBe(false);
    expect(p.api!.dragTest(600, 60)).toBe(false);
    expect(p.api!.dragTest(600, 120)).toBe(false);
  });
});

describe("the caption buttons above the header's line (the look after M5d)", () => {
  it("tells the host the header's height above its bottom border, so the caption buttons, as tall, leave the line drawn under them", () => {
    // app.css's header: 48 px with its 1 px bottom border (box-sizing: border-box), as the window's look makes it
    const p = page({ transport: "webview2", config: WINDOWS, top: true, border: "1px" });
    expect(p.posted[0]).toEqual({ type: "page", kind: "app", topbar: 47, title: undefined });
    expect(p.api!.state().topbar).toBe(47);
    // a border drawn thinner at a zoom (0.8 px) still leaves whole pixels, and no border, or a style the page cannot
    // compute, the whole header
    expect(page({ transport: "webview2", config: WINDOWS, top: true, border: "0.8px" }).api!.state().topbar).toBe(47);
    expect(page({ transport: "webview2", config: WINDOWS, top: true, border: "0px" }).api!.state().topbar).toBe(48);
    expect(page({ transport: "webview2", config: WINDOWS, top: true }).api!.state().topbar).toBe(48);
    const failing = page({ transport: "webview2", config: WINDOWS, top: true, border: () => { throw new Error("no styles"); } });
    expect(failing.posted[0]).toEqual({ type: "page", kind: "app", topbar: 48, title: undefined });
    // the sidebar's page the same way (its 52 px fake header with a 1 px line)
    expect(page({ transport: "webview2", config: WINDOWS, border: "1px" }).api!.state().topbar).toBe(51);
    // the program draws its caption buttons that tall at the page's zoom, rounded down so that rounding never covers
    // the line (portable/windows/MainForm.cs, LayoutCaptions)
    const form = readFileSync(new URL("../portable/windows/MainForm.cs", import.meta.url), "utf8");
    const layout = form.slice(form.indexOf("void LayoutCaptions()"), form.indexOf("protected override void OnResize"));
    expect(layout).toContain("var height = Math.Max(32, topbar * web.ZoomFactor);");
    expect(layout).toContain("var h = (int)Math.Floor(height * scale);");
    expect(layout).not.toMatch(/Math\.(Round|Ceiling)\(height/);
  });
});

describe("the shell's host hooks (public/assets/shell.js)", () => {
  type Hooks = { hostEvent(t: string, d?: unknown): void; Shell: { sections: Record<string, unknown>[]; search?: unknown; navigation(): unknown; command(n: string, a?: unknown): boolean }; S: Record<string, unknown> };
  function shell() {
    const events: { type: string; detail: unknown }[] = [];
    const location = { hash: "" };
    class CustomEvent { constructor(public type: string, public init: { detail: unknown }) {} }
    const ctx = createContext({ window: { dispatchEvent: (e: CustomEvent) => events.push({ type: e.type, detail: e.init.detail }) }, CustomEvent, location });
    const h = runInContext(`${shellCode}\n;({ hostEvent, Shell, S })`, ctx) as Hooks;
    return { h, events, location };
  }

  it("fires mia:* events on window with the detail given", () => {
    const { h, events } = shell();
    h.hostEvent("drafts", { pending: 2 });
    expect(events).toEqual([{ type: "mia:drafts", detail: { pending: 2 } }]);
    // in a browser no host listens, and a page with no window event at all is not stopped by one
    const bare = runInContext(`${shellCode}\n;hostEvent`, createContext({ window: {} })) as (t: string) => void;
    expect(() => bare("started")).not.toThrow();
  });

  it("lists the modules and their pages, then the shared pages, as labels and routes, with the menu's layout and whether there are approvals", () => {
    const { h } = shell();
    h.Shell.sections.push({ name: "list", label: "navList" }, { name: "people", label: "navPeople", shared: true }, { name: "mine", label: "navMine", group: "navSecond" });
    Object.assign(h.S, { ui: { navList: "List", navPeople: "People", navMine: "Mine", navMain: "Main", navSecond: "Second", navApprovals: "Approvals", navAudit: "Audit" }, module: "navSecond", route: { name: "mine" }, drafts: [{ status: "pending" }, { status: "approved" }] });
    expect(h.Shell.navigation()).toEqual({
      modules: [
        { key: "navMain", label: "Main", current: false, pages: [{ route: "#/list", label: "List" }] },
        { key: "navSecond", label: "Second", current: true, pages: [{ route: "#/mine", label: "Mine" }] },
      ],
      shared: [{ route: "#/approvals", label: "Approvals" }, { route: "#/people", label: "People" }, { route: "#/audit", label: "Audit" }],
      active: "#/mine",
      pending: 1,
      layout: "side",
      approvals: true,
    });
  });

  it("under the top menu with nothing to approve: no Approvals among the shared pages, no sidebar to toggle, no search before the shell is wired", () => {
    const { h } = shell();
    h.Shell.sections.push({ name: "list", label: "navList" }, { name: "detail", label: "navDetail" }, { name: "help", label: "navHelp", shared: true });
    Object.assign(h.S, {
      ui: { navList: "List", navDetail: "Detail", navHelp: "Help", navMain: "Main", navApprovals: "Approvals", navAudit: "Audit" },
      me: { app: { nav: "top", approvals: false } },
      nav: "top",
      route: { name: "detail" },
      drafts: [],
    });
    expect(h.Shell.navigation()).toEqual({
      modules: [{ key: "navMain", label: "Main", current: true, pages: [{ route: "#/list", label: "List" }, { route: "#/detail", label: "Detail" }] }],
      shared: [{ route: "#/help", label: "Help" }, { route: "#/audit", label: "Audit" }],
      active: "#/detail",
      pending: 0,
      layout: "top",
      approvals: false,
    });
    // the top menu has no sidebar: the command does not apply, whatever its argument
    expect(h.Shell.command("sidebar")).toBe(false);
    expect(h.Shell.command("sidebar", true)).toBe(false);
    // the app has a search, but the shell has not been wired yet (wireShell hands the search over): nothing to open
    h.Shell.search = () => Promise.resolve([]);
    expect(h.Shell.command("search")).toBe(false);
    // and an app with no search never has one to open
    h.Shell.search = undefined;
    expect(h.Shell.command("search")).toBe(false);
    // with approvals, or before /api/me answers, Approvals is listed as before
    h.S.me = { app: { nav: "top", approvals: true } };
    expect((h.Shell.navigation() as { shared: unknown[]; approvals: boolean }).shared[0]).toEqual({ route: "#/approvals", label: "Approvals" });
    h.S.me = null;
    expect((h.Shell.navigation() as { approvals: boolean }).approvals).toBe(true);
  });

  it("commands: nothing before the shell has started, a route only as #/…, an unknown name never", () => {
    const { h, location } = shell();
    expect(h.Shell.command("go", "#/list")).toBe(false);
    h.S.ui = {};
    expect(h.Shell.command("go", "javascript:alert(1)")).toBe(false);
    expect(h.Shell.command("go", "#/list")).toBe(true);
    expect(location.hash).toBe("#/list");
    expect(h.Shell.command("module", "nope")).toBe(false);
    expect(h.Shell.command("ask", "  ")).toBe(false);
    expect(h.Shell.command("approve")).toBe(false);
  });

  // T141 (F-229): a host's look (the Windows window's container queries) folds the search by the header's own width,
  // which no media query reads; the shell reads the fold from whether the search's button is displayed too, where the
  // page computes styles. A stub page with wireShell's listeners: `width` the window's width for the media queries,
  // `shown` the button's computed display (null: no getComputedStyle, as T102's page)
  function folding(nav: "top" | "side", width: number, shown: string | null, search = true) {
    const els: Record<string, Record<string, unknown>> = {};
    const focused: unknown[] = [];
    const el = (id = ""): Record<string, unknown> => {
      const classes = new Set<string>(), attrs: Record<string, string> = {};
      return {
        id, hidden: false, value: "", innerHTML: "", dataset: {}, classes, attrs, style: { setProperty() {} },
        classList: { toggle: (c: string, on?: boolean) => { const add = on ?? !classes.has(c); if (add) classes.add(c); else classes.delete(c); return add; }, add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
        setAttribute: (k: string, v: string) => { attrs[k] = v; }, getAttribute: (k: string) => attrs[k] ?? null,
        addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], closest: () => null,
        focus() { focused.push(this); }, blur() {}, select() {},
      };
    };
    const on: Record<string, Array<(e: unknown) => void>> = {};
    const listen = (type: string, fn: (e: unknown) => void) => { (on[type] ??= []).push(fn); };
    const document = { getElementById: (id: string) => (els[id] ??= el(id)), querySelector: () => el(), querySelectorAll: () => [], addEventListener: listen, body: { dataset: {} }, documentElement: { dataset: {} } };
    let wide = width;
    const display = { now: shown };
    const media: Array<{ query: string; fn: (m: { matches: boolean }) => void }> = [];
    const matches = (q: string) => [...q.matchAll(/\((max|min)-width: (\d+)px\)/g)].every(([, side, n]) => (side === "max" ? wide <= Number(n) : wide >= Number(n)));
    const matchMedia = (query: string) => ({ matches: matches(query), addEventListener: (_: string, fn: (m: { matches: boolean }) => void) => { media.push({ query, fn }); } });
    class Observer { observe() {} }
    const globals: Record<string, unknown> = { document, window: { addEventListener: listen }, location: { hash: "" }, matchMedia, MutationObserver: Observer, ResizeObserver: Observer, requestAnimationFrame: () => 0, cancelAnimationFrame() {} };
    // the button's display as the page's stylesheets compute it; [hidden] (an app with no search) is display: none
    if (shown !== null) globals.getComputedStyle = (e: { id: string; hidden: boolean }) => ({ display: e.id !== "search-btn" ? "block" : e.hidden ? "none" : display.now });
    const ctx = createContext(globals);
    runInContext(shellCode, ctx);
    runInContext(`S.nav = ${JSON.stringify(nav)}; S.ui = {}; ${search ? "Shell.search = () => Promise.resolve([]);" : ""} $("search-btn").hidden = ${!search}; $("menu").hidden = true; $("navsheet").hidden = true;
      for (const id of ["menu-btn", "search-btn"]) $(id).setAttribute("aria-expanded", "false"); wireShell();`, ctx);
    const folded = () => runInContext("topFolded(SEARCH_FOLD)", ctx) as boolean;
    const open = () => els.topbar?.classes instanceof Set && (els.topbar.classes as Set<string>).has("search-open");
    const ctrlK = () => (on.keydown ?? []).forEach((f) => f({ key: "k", ctrlKey: true, metaKey: false, altKey: false, target: el(), preventDefault() {} }));
    /** The window resized to `to` px, the button's display then `now`: the media queries' listeners whose answer changed, then the resize event */
    const resize = (to: number, now: string | null = display.now) => {
      const was = media.map((m) => matches(m.query));
      wide = to;
      display.now = now;
      media.forEach((m, i) => { if (matches(m.query) !== was[i]) m.fn({ matches: matches(m.query) }); });
      (on.resize ?? []).forEach((f) => f({}));
    };
    return { folded, open, ctrlK, resize, focused, els };
  }

  it("the search counts as folded when a host's look shows its button, and as before in a browser", () => {
    // --- a browser as T102's page: no computed style, the media query alone (1180 px and below)
    expect(folding("top", 1000, null).folded()).toBe(true);
    expect(folding("top", 1300, null).folded()).toBe(false);
    // a browser that computes styles: app.css shows the button exactly where the media query matches, the same answer
    expect(folding("top", 1000, "grid").folded()).toBe(true);
    expect(folding("top", 1300, "none").folded()).toBe(false);

    // --- the window at 1300 px: the media query does not match, but the header's container query folds the box and
    // shows its button. The search counts as folded: Ctrl+K opens it over the header, focused
    const host = folding("top", 1300, "grid");
    expect(host.folded()).toBe(true);
    host.ctrlK();
    expect(host.open()).toBe(true);
    expect(host.els["search-btn"]?.attrs).toMatchObject({ "aria-expanded": "true" });
    expect(host.focused.at(-1)).toBe(host.els.search);
    // a resize with the button still shown (the header still too narrow for the box) keeps it open, and so does a
    // window widened past the media query's 1180 px while the container query still folds the box
    host.resize(1250);
    expect(host.open()).toBe(true);
    const across = folding("top", 1100, "grid");
    across.ctrlK();
    expect(across.open()).toBe(true);
    across.resize(1300);
    expect(across.open()).toBe(true);
    // a resize after which the button is gone (the box is back in the header) closes it, as the media query's change does
    host.resize(1440, "none");
    expect(host.open()).toBe(false);
    expect(host.folded()).toBe(false);
    // the box in the header: Ctrl+K focuses it, nothing opens over the header
    host.ctrlK();
    expect(host.open()).toBe(false);
    expect(host.focused.at(-1)).toBe(host.els.search);

    // --- in a browser, widening past 1180 px closes the open search as before (the button is no longer displayed)
    const browser = folding("top", 1000, "grid");
    browser.ctrlK();
    expect(browser.open()).toBe(true);
    browser.resize(1300, "none");
    expect(browser.open()).toBe(false);
    const plain = folding("top", 1000, null);
    plain.ctrlK();
    expect(plain.open()).toBe(true);
    plain.resize(1300);
    expect(plain.open()).toBe(false);

    // --- an app with no search: its button is [hidden], never displayed, so nothing counts as folded and nothing opens
    const none = folding("top", 1300, "grid", false);
    expect(none.folded()).toBe(false);
    none.ctrlK();
    expect(none.open()).toBe(false);

    // --- under the sidebar the search never folds, whatever a look shows
    const side = folding("side", 1000, "grid");
    expect(side.folded()).toBe(false);
    side.ctrlK();
    expect(side.open()).toBe(false);
    expect(side.focused.at(-1)).toBe(side.els.search);
  });
});
