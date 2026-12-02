// The shell's menu (D-040): the sidebar, the default, or the top menu an app asks for with `nav: "top"` in its config
// (/api/me's `app.nav`, F-222). shell.js runs in a vm context, its page a stub of the elements it touches: the pure
// functions with no page at all; renderStatic, renderSidebar, renderTabs and wireShell's listeners on the stub. An app
// that does not ask for the top menu, or has two modules, draws the sidebar exactly as before (test/fixtures/sidebar-one-module.json, as in
// test/shell-globals.test.ts).
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Section = { name: string; icon?: string; label?: string; group?: string; shared?: boolean };
type Me = { app?: { nav?: string } } | null;

const code = readFileSync(new URL("../public/assets/shell.js", import.meta.url), "utf8");
const fixture = JSON.parse(readFileSync(new URL("./fixtures/sidebar-one-module.json", import.meta.url), "utf8")) as Record<"noGroup", { sidebar: string; bell: string }>;

const UI = { navMain: "Main", navApprovals: "Drafts", navAudit: "Audit", navGovernance: "Governance", checkTitle: "Identity check", home: "Home", stores: "Stores", plan: "Plan", people: "People <all>", grp: "Group", second: "Second" };
const ONE: Section[] = [{ name: "home", icon: "home", label: "home" }, { name: "stores", icon: "tag", label: "stores" }, { name: "plan", icon: "chart", label: "plan" }];
const TWO: Section[] = [...ONE.slice(0, 2), { name: "plan", icon: "chart", label: "plan", group: "second" }];

/** The pure functions, with no page */
const pure = runInContext(`${code}\n;({ navModeOf, topTabsHtml, navSheetHtml, accountMenuHtml, icon })`, createContext({})) as {
  navModeOf(me: Me, sections: Section[]): "top" | "side";
  topTabsHtml(sections: Section[], active: string, ui: Record<string, string>, pending?: number | null): string;
  navSheetHtml(sections: Section[], active: string, ui: Record<string, string>, pending: number | null, pill: string): string;
  accountMenuHtml(me: unknown, ui: Record<string, string>, top: boolean): string;
  icon(name: string): string;
};

type El = { innerHTML: string; textContent: string; title: string; hidden: boolean; dataset: Record<string, string>; offsetHeight: number; classes: Set<string>; props: Record<string, string>; attrs: Record<string, string>; onclick?: (e: unknown) => void };
type Key = { key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean };
/** Whether a media query of max-width and min-width parts holds at a window `width` px wide */
const fits = (query: string, width: number) => [...query.matchAll(/\((max|min)-width: (\d+)px\)/g)].every(([, side, n]) => (side === "max" ? width <= Number(n) : width >= Number(n)));
/** shell.js on a stub page: each element it asks for by ID, the document's body and root, the listeners wireShell adds;
 *  `nav` the app config's menu, `kept` what this browser remembers (localStorage), `width` the window's width (no media
 *  query matches when it is not given); `resize` changes it and tells the media queries' listeners whose answer changed */
function page(nav: string | undefined, sections: Section[], kept: Record<string, string> = {}, width?: number) {
  const els: Record<string, unknown> = {};
  // the elements given the focus, in order
  const focused: unknown[] = [];
  const el = (): unknown => {
    const classes = new Set<string>(), props: Record<string, string> = {}, attrs: Record<string, string> = {};
    return {
      innerHTML: "", textContent: "", title: "", hidden: false, placeholder: "", dataset: {}, offsetHeight: 0, classes, props, attrs,
      style: { setProperty: (k: string, v: string) => { props[k] = v; } },
      classList: { toggle: (c: string, on?: boolean) => { const add = on ?? !classes.has(c); if (add) classes.add(c); else classes.delete(c); return add; }, add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
      setAttribute: (k: string, v: string) => { attrs[k] = v; }, getAttribute: (k: string) => attrs[k] ?? null,
      addEventListener() {}, querySelector: () => el(), querySelectorAll: () => [], closest: () => el(), nextElementSibling: { textContent: "" },
      focus() { focused.push(this); }, blur() {}, select() {},
    };
  };
  els.topnav = { ...(el() as object), hidden: true };
  const body = { dataset: {} as Record<string, string> };
  const warnings: string[] = [];
  const on: Record<string, Array<(e: unknown) => void>> = {};
  const listen = (type: string, fn: (e: unknown) => void) => { (on[type] ??= []).push(fn); };
  const document = { getElementById: (id: string) => (els[id] ??= el()), querySelector: () => el(), body, documentElement: { lang: "", dataset: {} }, title: "", querySelectorAll: () => [], addEventListener: listen };
  const local = new Map(Object.entries(kept));
  const store = { getItem: () => null, setItem() {} };
  const localStorage = { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => { local.set(k, v); } };
  class Observer { observe() {} }
  let wide = width;
  const media: Array<{ query: string; fn: (m: { matches: boolean }) => void }> = [];
  const matches = (query: string) => (wide === undefined ? false : fits(query, wide));
  const matchMedia = (query: string) => ({ matches: matches(query), addEventListener: (_: string, fn: (m: { matches: boolean }) => void) => { media.push({ query, fn }); } });
  const resize = (to: number) => {
    const was = media.map((m) => matches(m.query));
    wide = to;
    media.forEach((m, i) => { if (matches(m.query) !== was[i]) m.fn({ matches: matches(m.query) }); });
  };
  const ctx = createContext({
    document, sessionStorage: store, localStorage, console: { warn: (m: string) => warnings.push(m) },
    window: { addEventListener: listen }, location: { hash: "" }, matchMedia,
    MutationObserver: Observer, ResizeObserver: Observer, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  });
  runInContext(code, ctx);
  const me = { userId: "U1", person: null, app: { ...(nav === undefined ? {} : { nav }), mosaic: false, chatAvailable: true, brand: { mark: "M" } } };
  runInContext(`S.ui = ${JSON.stringify(UI)}; S.app = {}; S.me = ${JSON.stringify(me)}; S.route = { name: "stores" }; S.drafts = [{ status: "pending" }, { status: "pending" }]; Shell.sections = ${JSON.stringify(sections)}; Shell.records = {};`, ctx);
  const run = (js: string) => runInContext(js, ctx);
  const get = (id: string) => els[id] as El | undefined;
  /** A key pressed on the page, outside any field: whether the shell took it (preventDefault) */
  const press = (k: Key) => { let taken = false; for (const fn of on.keydown ?? []) fn({ ctrlKey: false, metaKey: false, altKey: false, code: "", ...k, target: el(), preventDefault: () => { taken = true; }, stopPropagation() {} }); return taken; };
  /** A click on the page that reached the document: its target's `closest` answers the selectors `inside` names */
  const click = (inside: (sel: string) => boolean = () => false) => { for (const fn of on.click ?? []) fn({ target: { closest: (sel: string) => (inside(sel) ? el() : null) }, stopPropagation() {} }); };
  return { run, get, body, warnings, press, local, focused, click, on, resize };
}

describe("the top menu (T97, D-040)", () => {
  it("the top menu: tabs from the sections in order, the current one marked; two modules keep the sidebar; an unknown or side menu draws the sidebar as before", () => {
    // --- which menu: the top menu only when asked for, with one module
    expect(pure.navModeOf({ app: { nav: "top" } }, ONE)).toBe("top");
    expect(pure.navModeOf({ app: { nav: "top" } }, [...ONE, { name: "people", icon: "id", label: "people", shared: true }])).toBe("top");
    expect(pure.navModeOf({ app: { nav: "top" } }, TWO)).toBe("side");
    for (const me of [null, {}, { app: {} }, { app: { nav: "side" } }, { app: { nav: "Top" } }, { app: { nav: "other" } }]) expect(pure.navModeOf(me, ONE)).toBe("side");

    // --- the tabs: each section in order, shared ones included, its icon and label; the current one marked
    const sections = [...ONE, { name: "people", icon: "id", label: "people", shared: true }];
    const html = pure.topTabsHtml(sections, "stores", UI, 2);
    const tabs = html.split("<a ").slice(1);
    expect(tabs.map((t) => /href="#\/([a-z]+)"/.exec(t)?.[1])).toEqual(["home", "stores", "plan", "people", "approvals"]);
    expect(tabs[0]).toBe(`href="#/home">${pure.icon("home")}<span>Home</span></a>`);
    expect(tabs[1]).toBe(`href="#/stores" class="on" aria-current="page">${pure.icon("tag")}<span>Stores</span></a>`);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(tabs[3]).toContain("<span>People &lt;all&gt;</span>");
    // an app with approvals: Approvals after its sections, the pending count as its badge (none at 0)
    expect(tabs[4]).toBe(`href="#/approvals">${pure.icon("check")}<span>Drafts</span><span class="badge">2</span></a>`);
    expect(pure.topTabsHtml(sections, "approvals", UI, 0).split("<a ").at(-1)).toBe(`href="#/approvals" class="on" aria-current="page">${pure.icon("check")}<span>Drafts</span></a>`);
    expect(pure.topTabsHtml(sections, "home", UI, null)).not.toContain("approvals");

    // --- on the page under the top menu: the body marked, the tabs shown and drawn on each page; the bell kept
    const top = page("top", ONE);
    top.run("renderStatic(); renderSidebar();");
    expect(top.body.dataset.nav).toBe("top");
    expect(top.get("topnav")!.hidden).toBe(false);
    expect(top.get("topnav")!.innerHTML).toBe(pure.topTabsHtml(ONE, "stores", UI, 2));
    expect(top.get("bell")!.innerHTML).toBe(fixture.noGroup.bell);
    top.run(`S.route = { name: "plan" }; renderSidebar();`);
    expect(top.get("topnav")!.innerHTML).toContain('<a href="#/plan" class="on" aria-current="page">');
    expect(top.warnings).toEqual([]);

    // --- two modules keep the sidebar, with one console warning however often the page is drawn
    const two = page("top", TWO);
    two.run("renderStatic(); renderSidebar(); renderStatic();");
    const twoSide = page(undefined, TWO);
    twoSide.run("renderStatic(); renderSidebar();");
    expect(two.get("sidebar")!.innerHTML).toContain('id="modbtn"');
    expect(two.get("sidebar")!.innerHTML).toBe(twoSide.get("sidebar")!.innerHTML);
    expect(two.body.dataset.nav).toBeUndefined();
    expect(two.get("topnav")!.hidden).toBe(true);
    expect(two.get("topnav")!.innerHTML).toBe("");
    expect(two.warnings).toHaveLength(1);
    expect(two.warnings[0]).toContain("2");

    // --- an unknown or side menu: kit v0.5's sidebar and bell, exactly; no mark, no tabs, no warning
    for (const nav of [undefined, "side", "other"]) {
      const side = page(nav, ONE);
      const drawn = side.run(`renderStatic(); renderSidebar(); ({ sidebar: document.getElementById("sidebar").innerHTML, bell: document.getElementById("bell").innerHTML })`);
      expect(drawn).toEqual(fixture.noGroup);
      expect(side.body.dataset.nav).toBeUndefined();
      expect(side.get("topnav")!.hidden).toBe(true);
      expect(side.get("topnav")!.innerHTML).toBe("");
      expect(side.warnings).toEqual([]);
    }
    // and before /api/me answers (S.me null), as test/shell-globals.test.ts draws it
    const early = page(undefined, ONE);
    expect(early.run(`S.me = null; renderSidebar(); ({ sidebar: document.getElementById("sidebar").innerHTML, bell: document.getElementById("bell").innerHTML })`)).toEqual(fixture.noGroup);
    expect(early.get("topnav")!.innerHTML).toBe("");
  });
});

describe("what the top menu leaves out (T98, D-040)", () => {
  /** The shell as Shell.start draws it: the listeners, the sidebar as this browser left it, the static text, the page */
  const start = (nav: string | undefined) => {
    const p = page(nav, ONE, { "mia-side": "mini" });
    p.run(`wireShell(); if (localStorage.getItem(SIDE_KEY) === "mini") $("shell").classList.add("side-mini"); renderStatic(); renderSidebar(); renderTabs();`);
    p.get("tabs")!.offsetHeight = 41;
    return p;
  };
  const RECORD = `Shell.records = { item: { section: "stores", icon: "tag", label: (id) => "Item " + id } };`;

  it("under the top menu the sidebar, its toggle and ⌘\\ are left out, and the strip of record tabs shows only while a record is open", () => {
    // --- the sidebar and the control at its foot: hidden and empty, whatever this browser remembered of the sidebar
    const top = start("top");
    expect(top.get("sidebar")!.hidden).toBe(true);
    expect(top.get("sidebar")!.innerHTML).toBe("");
    expect(top.get("side-toggle")!.hidden).toBe(true);
    expect(top.get("side-toggle")!.innerHTML).toBe("");
    expect(top.get("shell")!.classes.has("side-mini")).toBe(false);
    expect(top.local.get("mia-side")).toBe("mini");
    // drawn again on a new page or language: still left out, the tabs and the bell drawn
    top.run(`S.route = { name: "plan" }; renderStatic(); renderSidebar();`);
    expect(top.get("sidebar")!.innerHTML).toBe("");
    expect(top.get("side-toggle")!.hidden).toBe(true);
    expect(top.get("topnav")!.innerHTML).toContain('<a href="#/plan" class="on" aria-current="page">');
    expect(top.get("bell")!.innerHTML).toBe(fixture.noGroup.bell);
    // --- Ctrl+\\ (⌘\\ on a Mac) is not the shell's: no collapse, the key left to the browser
    expect(top.press({ key: "\\", code: "Backslash", ctrlKey: true })).toBe(false);
    expect(top.get("shell")!.classes.has("side-mini")).toBe(false);
    expect(top.local.get("mia-side")).toBe("mini");
    // --- the menu button opens no sidebar sheet (T102 gives it the top menu's)
    top.get("menu-btn")!.onclick!({ stopPropagation() {} });
    expect(top.get("shell")!.classes.has("nav-open")).toBe(false);
    expect(top.get("menu-btn")!.attrs["aria-expanded"]).toBeUndefined();

    // --- the strip of record tabs: none open, none shown, and nothing for a sticky toolbar to sit under
    top.run(RECORD);
    top.run(`S.route = { name: "stores" }; S.tabs = []; renderTabs();`);
    expect(top.get("tabs")!.hidden).toBe(true);
    expect(top.get("tabs")!.innerHTML).toBe("");
    expect(top.get("main")!.props["--tabs-h"]).toBe("0px");
    // a record open: the strip as today, its height for the sticky tops
    top.run(`S.route = { name: "item", arg: "7" }; S.tabs = [{ key: "item:7", kind: "item", id: "7" }]; renderTabs();`);
    expect(top.get("tabs")!.hidden).toBe(false);
    expect(top.get("tabs")!.innerHTML).toContain('<a href="#/item/7" class="on">');
    expect(top.get("tabs")!.innerHTML).toContain("Item 7");
    expect(top.get("main")!.props["--tabs-h"]).toBe("41px");
    // back on a section page with the record's tab still open: the strip stays, to go back to it
    top.run(`S.route = { name: "plan" }; renderTabs();`);
    expect(top.get("tabs")!.hidden).toBe(false);
    expect(top.get("tabs")!.innerHTML).toContain('href="#/item/7"');
    expect(top.get("main")!.props["--tabs-h"]).toBe("41px");
    // its last tab closed: the strip goes
    top.run(`var closers = [{ dataset: { close: "item:7" } }]; $("tabs").querySelectorAll = () => closers; renderTabs(); closers[0].onclick({ preventDefault() {}, stopPropagation() {} });`);
    expect(top.run("S.tabs")).toEqual([]);
    expect(top.get("tabs")!.hidden).toBe(true);
    expect(top.get("tabs")!.innerHTML).toBe("");
    expect(top.get("main")!.props["--tabs-h"]).toBe("0px");

    // --- under the sidebar, as before: the sidebar and its control drawn, collapsed as remembered, Ctrl+\\ and the sheet
    const side = start(undefined);
    expect(side.get("sidebar")!.hidden).toBe(false);
    expect(side.get("sidebar")!.innerHTML).toBe(fixture.noGroup.sidebar);
    expect(side.get("side-toggle")!.hidden).toBe(false);
    expect(side.get("shell")!.classes.has("side-mini")).toBe(true);
    expect(side.press({ key: "\\", code: "Backslash", ctrlKey: true })).toBe(true);
    expect(side.get("shell")!.classes.has("side-mini")).toBe(false);
    expect(side.local.get("mia-side")).toBe("full");
    side.get("menu-btn")!.onclick!({ stopPropagation() {} });
    expect(side.get("shell")!.classes.has("nav-open")).toBe(true);
    // and the strip always, with no record open: its section's tab and its height
    side.run(`S.section = "stores"; S.tabs = []; renderTabs();`);
    expect(side.get("tabs")!.hidden).toBe(false);
    expect(side.get("tabs")!.innerHTML).toBe('<a href="#/stores" class="on">Stores</a>');
    expect(side.get("main")!.props["--tabs-h"]).toBe("41px");
  });
});

describe("the account menu (T101, D-040)", () => {
  const ACCT = { signedInAs: "Strategy user", mosaicRunsAs: "Mosaic runs as", signOut: "Sign out", acctSignedIn: "Signed in to Strategy as", acctHint: "Not you? Sign out here and in Library, then sign in again." };
  const ui = { ...UI, ...ACCT };
  // a long ID: never more than its first four characters on the page; a name with a character to escape
  const ID = "ABCDEF0123456789", PERSON = "Rossi, Anna <B>", NAME = "Anna <B> Rossi";
  const named = { userId: ID, person: PERSON, app: { mosaic: false } };
  const unnamed = { userId: ID, person: null, app: { mosaic: false } };
  const mosaic = { mosaicUser: "WXYZ9876543210", person: null, app: {} };
  const CHECK = `<a href="/check" id="menu-check">${pure.icon("id")}Identity check</a>`;
  const SIGNOUT = `<form method="post" action="/auth/logout"><button type="submit" id="menu-signout">${pure.icon("logout")}Sign out</button></form>`;

  /** The shell as Shell.start draws it, the account menu closed as index.html has it */
  const start = (nav: string | undefined, sections: Section[], me: object) => {
    const p = page(nav, sections);
    p.run(`S.ui = ${JSON.stringify(ui)}; S.me = ${JSON.stringify({ ...me, app: { ...(me as { app: object }).app, ...(nav === undefined ? {} : { nav }), chatAvailable: true, brand: { mark: "M" } } })}; $("menu").hidden = true; wireShell(); renderStatic(); renderSidebar();`);
    return p;
  };
  const avatar = (p: ReturnType<typeof page>) => p.get("avatar")! as El & { className?: string };

  it("the account menu under the top menu: the name, the Strategy user, the wrong-account hint, Identity check, Audit log and Sign out; under the sidebar as before", () => {
    // --- under the sidebar, kit v0.5's menu, byte for byte: who (the name over the Strategy user line), Identity check,
    // Sign out; the audit log stays in the sidebar
    expect(pure.accountMenuHtml(named, ui, false)).toBe(`<div class="who" id="menu-who"><strong>Anna &lt;B&gt; Rossi</strong><br><span class="muted">Strategy user ABCD…</span></div>${CHECK}${SIGNOUT}`);
    expect(pure.accountMenuHtml(unnamed, ui, false)).toBe(`<div class="who" id="menu-who">Strategy user ABCD…</div>${CHECK}${SIGNOUT}`);
    expect(pure.accountMenuHtml(mosaic, ui, false)).toBe(`<div class="who" id="menu-who">Mosaic runs as WXYZ…</div>${CHECK}${SIGNOUT}`);

    // --- under the top menu: "Signed in to Strategy as", the name, the Strategy user line, the hint; then Identity check,
    // Audit log, a rule and Sign out (a POST, as before)
    const AUDIT = `<a href="#/audit" id="menu-audit">${pure.icon("shield")}Audit</a>`;
    const HINT = `<div class="who-hint">Not you? Sign out here and in Library, then sign in again.</div>`;
    expect(pure.accountMenuHtml(named, ui, true)).toBe(`<div class="who" id="menu-who"><div class="who-l">Signed in to Strategy as</div><strong>Anna &lt;B&gt; Rossi</strong><span class="muted">Strategy user ABCD…</span>${HINT}</div>${CHECK}${AUDIT}<hr>${SIGNOUT}`);
    // the name not known yet: the Strategy user line alone; an app with Mosaic says who Mosaic runs as
    expect(pure.accountMenuHtml(unnamed, ui, true)).toBe(`<div class="who" id="menu-who"><div class="who-l">Signed in to Strategy as</div><span class="muted">Strategy user ABCD…</span>${HINT}</div>${CHECK}${AUDIT}<hr>${SIGNOUT}`);
    expect(pure.accountMenuHtml(mosaic, ui, true)).toContain('<span class="muted">Mosaic runs as WXYZ…</span>');
    for (const me of [named, unnamed, mosaic]) for (const top of [true, false]) {
      expect(pure.accountMenuHtml(me, ui, top)).not.toContain("ABCDE");
      expect(pure.accountMenuHtml(me, ui, top)).not.toContain("WXYZ9");
    }

    // --- on the page under the top menu: the button holds the initials, the name and a caret, is named in full for the
    // widths that show the initials only, and says whether its menu is open
    const top = start("top", ONE, named);
    const btn = avatar(top);
    expect(btn.className).toBe("acct");
    expect(btn.innerHTML).toBe('<span class="avatar" aria-hidden="true">AR</span><span class="acct-name">Anna &lt;B&gt; Rossi</span><span class="caret" aria-hidden="true">▾</span>');
    expect(btn.attrs["aria-label"]).toBe(`Signed in to Strategy as ${NAME}`);
    expect(btn.attrs["aria-expanded"]).toBe("false");
    expect(btn.title).toBe(NAME);
    expect(top.get("menu")!.innerHTML).toBe(pure.accountMenuHtml(named, ui, true));
    // the name not known yet: the ID's first two characters, no name, the Strategy user line as its name
    const early = start("top", ONE, unnamed);
    expect(avatar(early).innerHTML).toBe('<span class="avatar" aria-hidden="true">AB</span><span class="caret" aria-hidden="true">▾</span>');
    expect(avatar(early).attrs["aria-label"]).toBe("Signed in to Strategy as Strategy user ABCD…");
    for (const p of [top, early]) for (const text of [avatar(p).innerHTML, avatar(p).attrs["aria-label"]!, avatar(p).title, p.get("menu")!.innerHTML]) expect(text).not.toContain("ABC" + "DE");

    // --- the button opens it; Esc closes it, the focus back on the button
    btn.onclick!({ stopPropagation() {} });
    expect(top.get("menu")!.hidden).toBe(false);
    expect(btn.attrs["aria-expanded"]).toBe("true");
    top.press({ key: "Escape" });
    expect(top.get("menu")!.hidden).toBe(true);
    expect(btn.attrs["aria-expanded"]).toBe("false");
    expect(top.focused.at(-1)).toBe(btn);
    // Esc with the menu closed moves no focus
    const n = top.focused.length;
    top.press({ key: "Escape" });
    expect(top.focused).toHaveLength(n);
    // the button closes it again
    btn.onclick!({ stopPropagation() {} });
    btn.onclick!({ stopPropagation() {} });
    expect(top.get("menu")!.hidden).toBe(true);
    expect(btn.attrs["aria-expanded"]).toBe("false");

    // --- a click outside closes it: the focus back on the button when the click left it nowhere, and left alone when
    // it went to another control
    btn.onclick!({ stopPropagation() {} });
    top.run("document.activeElement = document.body;");
    top.click();
    expect(top.get("menu")!.hidden).toBe(true);
    expect(btn.attrs["aria-expanded"]).toBe("false");
    expect(top.focused.at(-1)).toBe(btn);
    btn.onclick!({ stopPropagation() {} });
    top.run(`document.activeElement = { tagName: "INPUT" };`);
    const m = top.focused.length;
    top.click();
    expect(top.get("menu")!.hidden).toBe(true);
    expect(btn.attrs["aria-expanded"]).toBe("false");
    expect(top.focused).toHaveLength(m);
    // a click inside that is no link leaves it open; the Audit log link closes it behind it, and so does a new page
    btn.onclick!({ stopPropagation() {} });
    top.click((sel) => sel === "#menu");
    expect(top.get("menu")!.hidden).toBe(false);
    top.click((sel) => sel === "#menu" || sel === "a");
    expect(top.get("menu")!.hidden).toBe(true);
    expect(btn.attrs["aria-expanded"]).toBe("false");
    btn.onclick!({ stopPropagation() {} });
    // the window's hashchange listeners but the router's (render, which needs a whole page)
    for (const fn of top.on.hashchange ?? []) if (fn.name !== "render") fn({});
    expect(top.get("menu")!.hidden).toBe(true);
    expect(btn.attrs["aria-expanded"]).toBe("false");
    // drawn again (a new language) while open: the button still says so
    btn.onclick!({ stopPropagation() {} });
    top.run("renderStatic();");
    expect(btn.attrs["aria-expanded"]).toBe("true");

    // --- under the sidebar, and with two modules under nav "top" (the sidebar kept): the avatar and the menu as before
    for (const [nav, sections] of [[undefined, ONE], ["side", ONE], ["top", TWO]] as const) {
      const side = start(nav, sections, named);
      const b = avatar(side);
      expect(b.className).toBeUndefined();
      expect(b.textContent).toBe("AR");
      expect(b.innerHTML).toBe("");
      expect(b.title).toBe(NAME);
      expect(b.attrs).toEqual({});
      expect(side.get("menu")!.innerHTML).toBe(pure.accountMenuHtml(named, ui, false));
      // it opens and closes as before: no aria-expanded, no focus moved
      b.onclick!({ stopPropagation() {} });
      expect(side.get("menu")!.hidden).toBe(false);
      side.press({ key: "Escape" });
      expect(side.get("menu")!.hidden).toBe(true);
      b.onclick!({ stopPropagation() {} });
      side.run("document.activeElement = document.body;");
      side.click();
      expect(side.get("menu")!.hidden).toBe(true);
      b.onclick!({ stopPropagation() {} });
      side.click((sel) => sel === "#menu" || sel === "a");
      expect(side.get("menu")!.hidden).toBe(false);
      expect(b.attrs).toEqual({});
      expect(side.focused).toEqual([]);
    }
  });
});

describe("the account menu's Change environment (T123, D-042)", () => {
  const ENV = { envLine: "Environment: {host}", envMenu: "Change environment <now>" };
  const ui = { ...UI, signedInAs: "Strategy user", mosaicRunsAs: "Mosaic runs as", signOut: "Sign out", acctSignedIn: "Signed in to Strategy as", acctHint: "Not you?", ...ENV };
  const CHECK = `<a href="/check" id="menu-check">${pure.icon("id")}Identity check</a>`;
  const AUDIT = `<a href="#/audit" id="menu-audit">${pure.icon("shield")}Audit</a>`;
  const SIGNOUT = `<form method="post" action="/auth/logout"><button type="submit" id="menu-signout">${pure.icon("logout")}Sign out</button></form>`;
  /** The environment's line and its item, as the menu draws them just above Sign out (`host` already escaped) */
  const CHANGE = (host: string) => `<div class="muted" id="menu-env" style="padding:6px 10px 2px;font-size:12px">Environment: ${host}</div>` +
    `<form method="post" action="/auth/logout?then=environment"><button type="submit" id="menu-envchange">${pure.icon("swap")}Change environment &lt;now&gt;</button></form>`;
  const base = { userId: "ABCDEF0123456789", person: "Rossi, Anna", app: { mosaic: false } };
  const withEnv = (environment: unknown) => ({ ...base, app: { ...base.app, environment } });
  type Store = Map<string, string>;
  /** a sessionStorage that keeps what is set, as a browser tab does */
  const sessionOf = (store: Store) => ({ getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });

  it("the account menu offers Change environment, which signs out to the welcome page, only when /api/me says the environment can change; otherwise as before; tabs of another environment are dropped", async () => {
    // --- offered: under either menu, the host and Change environment just above Sign out; Change environment is the
    // sign-out's POST with `then=environment` (the server ends it on the welcome page's form)
    const offered = withEnv({ host: "studio.example.com:8443", offered: true });
    expect(pure.accountMenuHtml(offered, ui, false)).toBe(`<div class="who" id="menu-who"><strong>Anna Rossi</strong><br><span class="muted">Strategy user ABCD…</span></div>${CHECK}${CHANGE("studio.example.com:8443")}${SIGNOUT}`);
    expect(pure.accountMenuHtml(offered, ui, true)).toBe(`<div class="who" id="menu-who"><div class="who-l">Signed in to Strategy as</div><strong>Anna Rossi</strong><span class="muted">Strategy user ABCD…</span><div class="who-hint">Not you?</div></div>${CHECK}${AUDIT}<hr>${CHANGE("studio.example.com:8443")}${SIGNOUT}`);
    // the host is escaped like every other value
    expect(pure.accountMenuHtml(withEnv({ host: "a<b>&c", offered: true }), ui, true)).toContain("Environment: a&lt;b&gt;&amp;c</div>");

    // --- not offered (hosted), no environment, or anything but `offered: true`: the menu byte for byte as before
    for (const top of [false, true]) {
      const before = pure.accountMenuHtml(base, ui, top);
      expect(before).not.toContain("menu-env");
      for (const environment of [undefined, null, {}, { host: "studio.example.com", offered: false }, { host: "studio.example.com" }, { host: "studio.example.com", offered: "yes" }]) {
        expect(pure.accountMenuHtml(withEnv(environment), ui, top), JSON.stringify(environment)).toBe(before);
      }
    }

    // --- on the page: the menu drawn from /api/me under either menu
    for (const nav of [undefined, "top"]) {
      const p = page(nav, ONE);
      p.run(`S.ui = ${JSON.stringify(ui)}; S.me = ${JSON.stringify({ ...offered, app: { ...offered.app, ...(nav ? { nav } : {}), chatAvailable: true, brand: { mark: "M" } } })}; $("chips").children = []; renderStatic();`);
      expect(p.get("menu")!.innerHTML).toBe(pure.accountMenuHtml(offered, ui, nav === "top"));
      expect(p.get("menu")!.innerHTML).toContain('action="/auth/logout?then=environment"');
    }

    // --- the tabs' host: kept unless both are known and differ
    const kept = runInContext(`${code}\n;tabsKeptFor`, createContext({})) as (stored: unknown, host: unknown) => boolean;
    for (const [stored, host] of [[null, null], [null, "b.example.com"], ["a.example.com", undefined], ["a.example.com", null], ["a.example.com", "a.example.com"]]) expect(kept(stored, host), `${stored} ${host}`).toBe(true);
    expect(kept("a.example.com", "b.example.com")).toBe(false);
    expect(kept("a.example.com", "a.example.com:8443")).toBe(false);

    /** Shell.start in a browser tab whose sessionStorage holds `stored`, /api/me naming `environment`: what is kept after */
    const boot = async (stored: Record<string, string>, environment?: unknown) => {
      const p = page(undefined, ONE);
      const store: Store = new Map(Object.entries(stored));
      const g = p.run("globalThis") as { fetch: unknown; sessionStorage: unknown };
      g.sessionStorage = sessionOf(store);
      const me = { userId: "U1", person: null, app: { approvals: false, mosaic: false, chatAvailable: true, brand: { mark: "M" }, lang: "en", languages: ["en", "it"], ui: { ...UI, ...ENV }, ...(environment === undefined ? {} : { environment }) } };
      g.fetch = async (path: string) => ({ ok: true, status: 200, json: async () => (path === "/api/me" ? me : path === "/api/app" ? {} : { drafts: [], actions: {} }) });
      p.run(`S.me = null; Shell.views = { home() {} }; Shell.records = { obj: { section: "home", icon: "tag", label: (id) => id } }; $("chips").children = []; Shell.start();`);
      await new Promise((done) => setTimeout(done, 0));
      return { store, tabs: p.run("S.tabs.map((t) => t.id)") as string[] };
    };
    const TABS = JSON.stringify([{ key: "obj:ID1", kind: "obj", id: "ID1" }]);
    const PAGES = JSON.stringify({ navMain: "#/obj/ID1" });
    const kept0 = { "mia-tabs": TABS, "mia-module-pages": PAGES, "mia-module": JSON.stringify("navMain") };

    // the tabs of another environment: dropped, with the last pages; the new host kept; the module (a name) stays
    const moved = await boot({ ...kept0, "mia-env-host": JSON.stringify("a.example.com") }, { host: "b.example.com", offered: true });
    expect(moved.tabs).toEqual([]);
    expect(moved.store.get("mia-tabs")).toBe("[]");
    expect(moved.store.has("mia-module-pages")).toBe(false);
    expect(moved.store.get("mia-module")).toBe(JSON.stringify("navMain"));
    expect(moved.store.get("mia-env-host")).toBe(JSON.stringify("b.example.com"));
    // the same environment: kept
    const same = await boot({ ...kept0, "mia-env-host": JSON.stringify("a.example.com") }, { host: "a.example.com", offered: true });
    expect(same.tabs).toEqual(["ID1"]);
    expect(same.store.get("mia-module-pages")).toBe(PAGES);
    // tabs kept before /api/me named an environment: kept, and the host stored from now on
    const first = await boot(kept0, { host: "a.example.com", offered: true });
    expect(first.tabs).toEqual(["ID1"]);
    expect(first.store.get("mia-env-host")).toBe(JSON.stringify("a.example.com"));
    // with no environment in /api/me: nothing stored or dropped differently, even beside a host kept earlier
    for (const stored of [kept0, { ...kept0, "mia-env-host": JSON.stringify("a.example.com") }]) {
      const plain = await boot(stored);
      expect(plain.tabs).toEqual(["ID1"]);
      expect(plain.store.get("mia-module-pages")).toBe(PAGES);
      expect(plain.store.get("mia-env-host")).toBe(stored["mia-env-host" as keyof typeof stored]);
    }
  });
});

describe("the folded top bar (T102, D-040)", () => {
  const ui = { ...UI, menu: "Menu <m>", search: "Search…", syntheticData: "read-only" };
  /** The shell as Shell.start draws it in a window `width` px wide, with a search; the menu, the sheet and the search
   *  closed as index.html has them (each button's aria-expanded "false") */
  const start = (nav: string | undefined, width: number, search = true) => {
    const p = page(nav, ONE, {}, width);
    p.run(`S.ui = ${JSON.stringify(ui)}; ${search ? "Shell.search = () => Promise.resolve([]);" : ""} $("menu").hidden = true; $("navsheet").hidden = true;
      for (const id of ["menu-btn", "search-btn"]) $(id).setAttribute("aria-expanded", "false");
      wireShell(); renderStatic(); renderSidebar();`);
    return p;
  };
  const toggle = (p: ReturnType<typeof page>, id: string) => p.get(id)!.onclick!({ stopPropagation() {} });
  // the bar marked open (under the sidebar the shell never touches it)
  const searchOpen = (p: ReturnType<typeof page>) => Boolean(p.get("topbar")?.classes.has("search-open"));

  it("the folded menu and the folded search open from their buttons, ⌘K and /, and close on Esc and a click outside with the focus back", () => {
    // --- the sheet's HTML: the tabs as the bar draws them, then the top bar's chip, escaped; no chip when it has no text
    const tabs = pure.topTabsHtml(ONE, "stores", UI, 2);
    expect(pure.navSheetHtml(ONE, "stores", UI, 2, "read <only>")).toBe(`${tabs}<div class="sheet-foot"><span class="chip today">read &lt;only&gt;</span></div>`);
    expect(pure.navSheetHtml(ONE, "stores", UI, 2, "")).toBe(tabs);
    expect(pure.navSheetHtml(ONE, "stores", UI, null, "")).toBe(pure.topTabsHtml(ONE, "stores", UI, null));

    // --- at 700 px under the top menu: both buttons named in the person's language, the sheet drawn with the chip
    const top = start("top", 700);
    const menuBtn = top.get("menu-btn")!, searchBtn = top.get("search-btn")!, sheet = top.get("navsheet")!;
    expect(menuBtn.attrs["aria-label"]).toBe("Menu <m>");
    expect(menuBtn.attrs["aria-controls"]).toBe("navsheet");
    expect(sheet.attrs["aria-label"]).toBe("Menu <m>");
    expect(searchBtn.attrs["aria-label"]).toBe("Search…");
    expect(searchBtn.title).toBe("Search… (Ctrl+K)");
    expect(searchBtn.hidden).toBe(false);
    expect(sheet.innerHTML).toBe(pure.navSheetHtml(ONE, "stores", ui, 2, "read-only"));
    expect(top.get("today")!.textContent).toBe("read-only");
    // drawn again on a new page: the current tab follows
    top.run(`S.route = { name: "plan" }; renderSidebar();`);
    expect(sheet.innerHTML).toBe(pure.navSheetHtml(ONE, "plan", ui, 2, "read-only"));
    expect(sheet.hidden).toBe(true);

    // --- the menu button opens the sheet, the focus on its current tab; Esc closes it, the focus back on the button
    const tabOn = { focus() { top.focused.push(tabOn); } };
    (sheet as unknown as { querySelector(s: string): unknown }).querySelector = (s: string) => (s === "a.on" ? tabOn : null);
    toggle(top, "menu-btn");
    expect(sheet.hidden).toBe(false);
    expect(menuBtn.attrs["aria-expanded"]).toBe("true");
    expect(top.focused.at(-1)).toBe(tabOn);
    top.press({ key: "Escape" });
    expect(sheet.hidden).toBe(true);
    expect(menuBtn.attrs["aria-expanded"]).toBe("false");
    expect(top.focused.at(-1)).toBe(menuBtn);
    // Esc with nothing open moves no focus
    let n = top.focused.length;
    top.press({ key: "Escape" });
    expect(top.focused).toHaveLength(n);
    // the button closes it again
    toggle(top, "menu-btn");
    toggle(top, "menu-btn");
    expect(sheet.hidden).toBe(true);
    expect(menuBtn.attrs["aria-expanded"]).toBe("false");
    // a click outside closes it: the focus back on the button when the click left it nowhere, left alone when it went
    // to another control; a click inside that is no link leaves it open; a link in it, or a new page, closes it
    toggle(top, "menu-btn");
    top.run("document.activeElement = document.body;");
    top.click();
    expect(sheet.hidden).toBe(true);
    expect(top.focused.at(-1)).toBe(menuBtn);
    toggle(top, "menu-btn");
    top.run(`document.activeElement = { tagName: "INPUT" };`);
    n = top.focused.length;
    top.click();
    expect(sheet.hidden).toBe(true);
    expect(menuBtn.attrs["aria-expanded"]).toBe("false");
    expect(top.focused.at(-1)).toBe(tabOn);
    expect(top.focused).toHaveLength(n);
    top.run("document.activeElement = document.body;");
    toggle(top, "menu-btn");
    top.click((sel) => sel === "#navsheet");
    expect(sheet.hidden).toBe(false);
    top.click((sel) => sel === "#navsheet" || sel === "a");
    expect(sheet.hidden).toBe(true);
    expect(menuBtn.attrs["aria-expanded"]).toBe("false");
    toggle(top, "menu-btn");
    for (const fn of top.on.hashchange ?? []) if (fn.name !== "render") fn({});
    expect(sheet.hidden).toBe(true);
    // a window widened past 760 px closes it: the tabs are back in the bar
    toggle(top, "menu-btn");
    top.resize(900);
    expect(sheet.hidden).toBe(true);
    expect(menuBtn.attrs["aria-expanded"]).toBe("false");
    // where the bar does not fold the tabs, the button (hidden by app.css) opens nothing
    toggle(top, "menu-btn");
    expect(sheet.hidden).toBe(true);
    expect(menuBtn.attrs["aria-expanded"]).toBe("false");
    top.resize(700);

    // --- the search's button opens the box over the bar, focused; Esc closes it, the focus back on the button
    toggle(top, "search-btn");
    expect(searchOpen(top)).toBe(true);
    expect(searchBtn.attrs["aria-expanded"]).toBe("true");
    expect(top.focused.at(-1)).toBe(top.get("search"));
    top.press({ key: "Escape" });
    expect(searchOpen(top)).toBe(false);
    expect(searchBtn.attrs["aria-expanded"]).toBe("false");
    expect(top.get("results")!.hidden).toBe(true);
    expect(top.focused.at(-1)).toBe(searchBtn);
    // Ctrl+K (⌘K on a Mac) and "/" open it and focus the box, as they focus the box today
    expect(top.press({ key: "k", ctrlKey: true })).toBe(true);
    expect(searchOpen(top)).toBe(true);
    expect(top.focused.at(-1)).toBe(top.get("search"));
    top.press({ key: "Escape" });
    expect(top.press({ key: "/" })).toBe(true);
    expect(searchOpen(top)).toBe(true);
    expect(searchBtn.attrs["aria-expanded"]).toBe("true");
    expect(top.focused.at(-1)).toBe(top.get("search"));
    // a click in the box leaves it open; one outside closes it, the focus back on the button when it went nowhere
    top.click((sel) => sel === ".search");
    expect(searchOpen(top)).toBe(true);
    top.click();
    expect(searchOpen(top)).toBe(false);
    expect(top.focused.at(-1)).toBe(searchBtn);
    // "/" while typing in a field is the field's
    top.run(`document.activeElement = { tagName: "INPUT" };`);
    expect(top.press({ key: "/" })).toBe(false);
    expect(searchOpen(top)).toBe(false);
    top.run("document.activeElement = document.body;");
    // the button closes it again; a hit opened, a new page or a window widened past 1180 px closes it too
    toggle(top, "search-btn");
    toggle(top, "search-btn");
    expect(searchOpen(top)).toBe(false);
    toggle(top, "search-btn");
    top.run("openHit(0);");
    expect(searchOpen(top)).toBe(false);
    toggle(top, "search-btn");
    for (const fn of top.on.hashchange ?? []) if (fn.name !== "render") fn({});
    expect(searchOpen(top)).toBe(false);
    toggle(top, "search-btn");
    top.resize(1300);
    expect(searchOpen(top)).toBe(false);
    expect(searchBtn.attrs["aria-expanded"]).toBe("false");
    top.resize(700);

    // --- one fold at a time: the sheet closes the search and the account menu, and the other way round
    toggle(top, "search-btn");
    toggle(top, "menu-btn");
    expect(searchOpen(top)).toBe(false);
    expect(sheet.hidden).toBe(false);
    top.press({ key: "k", ctrlKey: true });
    expect(sheet.hidden).toBe(true);
    expect(searchOpen(top)).toBe(true);
    toggle(top, "avatar");
    expect(searchOpen(top)).toBe(false);
    expect(top.get("menu")!.hidden).toBe(false);
    toggle(top, "menu-btn");
    expect(top.get("menu")!.hidden).toBe(true);
    expect(sheet.hidden).toBe(false);
    top.press({ key: "Escape" });

    // --- at 1000 px the tabs are in the bar: the search still folds, the menu button opens nothing
    const mid = start("top", 1000);
    toggle(mid, "menu-btn");
    expect(mid.get("navsheet")!.hidden).toBe(true);
    toggle(mid, "search-btn");
    expect(searchOpen(mid)).toBe(true);
    // at 1300 px the bar is whole: Ctrl+K and "/" focus the box in the bar, as today, and fold nothing
    const wide = start("top", 1300);
    expect(wide.press({ key: "k", ctrlKey: true })).toBe(true);
    expect(wide.press({ key: "/" })).toBe(true);
    expect(wide.focused.at(-1)).toBe(wide.get("search"));
    expect(searchOpen(wide)).toBe(false);
    expect(wide.get("search-btn")!.attrs["aria-expanded"]).toBe("false");
    // an app with no search has no search button, and its keys open nothing
    const none = start("top", 700, false);
    expect(none.get("search-btn")!.hidden).toBe(true);
    toggle(none, "search-btn");
    none.press({ key: "/" });
    expect(searchOpen(none)).toBe(false);

    // --- under the sidebar, as before: the menu button opens the sidebar's sheet, the top menu's sheet and the search's
    // button are left alone, and the keys focus the box
    const side = start(undefined, 700);
    expect(side.get("menu-btn")!.attrs).toEqual({ "aria-expanded": "false" });
    expect(side.get("search-btn")!.attrs).toEqual({ "aria-expanded": "false" });
    expect(side.get("navsheet")!.innerHTML).toBe("");
    toggle(side, "menu-btn");
    expect(side.get("shell")!.classes.has("nav-open")).toBe(true);
    expect(side.get("navsheet")!.hidden).toBe(true);
    toggle(side, "search-btn");
    expect(side.press({ key: "k", ctrlKey: true })).toBe(true);
    expect(searchOpen(side)).toBe(false);
    expect(side.get("search-btn")!.attrs["aria-expanded"]).toBe("false");
    expect(side.focused.at(-1)).toBe(side.get("search"));
    side.press({ key: "Escape" });
    expect(side.get("topbar")).toBeUndefined();
    expect(side.get("shell")!.classes.has("nav-open")).toBe(false);
    expect(side.get("menu-btn")!.attrs["aria-expanded"]).toBe("false");
  });

  // T139 (D-044, F-229): a desktop host's search command, Shell.command("search"), runs what ⌘K runs
  it("the search command opens the folded search over the header, as ⌘K does", () => {
    const command = (p: ReturnType<typeof page>, name: string) => p.run(`Shell.command(${JSON.stringify(name)})`) as boolean;
    // --- before wireShell has run there is no search to open, though the app has one
    const bare = page("top", ONE, {}, 1000);
    bare.run(`S.ui = ${JSON.stringify(ui)}; Shell.search = () => Promise.resolve([]);`);
    expect(command(bare, "search")).toBe(false);
    expect(bare.focused).toEqual([]);

    // --- at 1000 px under the top menu the box is folded: the command opens it over the header, focused, as Ctrl+K does
    const top = start("top", 1000);
    const keyed = start("top", 1000);
    expect(command(top, "search")).toBe(true);
    expect(keyed.press({ key: "k", ctrlKey: true })).toBe(true);
    for (const p of [top, keyed]) {
      expect(searchOpen(p)).toBe(true);
      expect(p.get("search-btn")!.attrs["aria-expanded"]).toBe("true");
      expect(p.focused.at(-1)).toBe(p.get("search"));
    }
    // asked again while open, it keeps it open and focused; Esc closes it, the focus back on the search's button
    expect(command(top, "search")).toBe(true);
    expect(searchOpen(top)).toBe(true);
    expect(top.focused.at(-1)).toBe(top.get("search"));
    top.press({ key: "Escape" });
    expect(searchOpen(top)).toBe(false);
    expect(top.focused.at(-1)).toBe(top.get("search-btn"));
    // one fold at a time, as with Ctrl+K: an open sheet (at 700 px) closes behind it
    top.resize(700);
    toggle(top, "menu-btn");
    expect(top.get("navsheet")!.hidden).toBe(false);
    expect(command(top, "search")).toBe(true);
    expect(top.get("navsheet")!.hidden).toBe(true);
    expect(searchOpen(top)).toBe(true);

    // --- at 1300 px the box is in the header: the command focuses it and folds nothing, as Ctrl+K does
    const wide = start("top", 1300);
    expect(command(wide, "search")).toBe(true);
    expect(wide.focused.at(-1)).toBe(wide.get("search"));
    expect(searchOpen(wide)).toBe(false);
    expect(wide.get("search-btn")!.attrs["aria-expanded"]).toBe("false");
    // an app with no search: nothing to open
    const none = start("top", 1000, false);
    expect(command(none, "search")).toBe(false);
    expect(searchOpen(none)).toBe(false);
    // the top menu has no sidebar to toggle
    expect(command(top, "sidebar")).toBe(false);
    expect(top.get("shell")!.classes.has("side-mini")).toBe(false);

    // --- under the sidebar, as before: the command focuses the box, and the sidebar command collapses the sidebar
    const side = start(undefined, 1000);
    expect(command(side, "search")).toBe(true);
    expect(side.focused.at(-1)).toBe(side.get("search"));
    expect(side.get("topbar")).toBeUndefined();
    expect(command(side, "sidebar")).toBe(true);
    expect(side.get("shell")!.classes.has("side-mini")).toBe(true);

    // --- the top menu's tabs, drawn again, tell a host that listens (mia:navigation); with none listening nothing breaks
    top.run(`globalThis.heard = []; CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init.detail; } }; window.dispatchEvent = (e) => heard.push(e.type);`);
    top.run(`S.route = { name: "plan" }; renderSidebar();`);
    expect(top.run("heard")).toEqual(["mia:navigation"]);
  });
});

describe("no Approvals with nothing to approve (T103, D-040)", () => {
  type Answer = Record<string, unknown>;
  /** fetch on the stub page: each call's path kept in `calls`, its answer from `answer(path)` */
  const serve = (p: ReturnType<typeof page>, answer: (path: string) => Answer) => {
    const calls: string[] = [];
    (p.run("globalThis") as { fetch: unknown }).fetch = async (path: string) => { calls.push(path); return { ok: true, status: 200, json: async () => answer(path) }; };
    return calls;
  };
  /** The promises the page started (the drafts' read, /api/me's) run to their end */
  const settle = () => new Promise((done) => setTimeout(done, 0));
  // the Approvals link as kit v0.5's sidebar draws it, with its badge (two pending drafts)
  const LINK = `<a href="#/approvals" class="">${pure.icon("check")}<span>Drafts</span><span class="badge">2</span></a>`;
  const oneGroup = (JSON.parse(readFileSync(new URL("./fixtures/sidebar-one-module.json", import.meta.url), "utf8")) as Record<"oneGroup", { sidebar: string }>).oneGroup;
  /** The shell drawn with /api/me's `approvals` as given (undefined: not said) */
  const drawn = (nav: string | undefined, sections: Section[], approvals?: boolean) => {
    const p = page(nav, sections);
    p.run(`${approvals === undefined ? "" : `S.me.app.approvals = ${approvals};`} $("chips").children = []; renderStatic(); renderSidebar();`);
    return p;
  };

  it("an app with no approval action and no email has no Approvals entry, bell, badge or route under either menu; with approvals, or before /api/me answers, the shell draws them as before", async () => {
    // --- the signal: false only when /api/me says so; unknown means shown
    const has = runInContext(`${code}\n;hasApprovals`, createContext({})) as (me: unknown) => boolean;
    for (const me of [null, undefined, {}, { app: {} }, { app: { approvals: true } }, { app: { approvals: null } }]) expect(has(me)).toBe(true);
    expect(has({ app: { approvals: false } })).toBe(false);

    // --- under the sidebar: kit v0.5's sidebar with exactly its Approvals link left out; the bell hidden, with no dot
    expect(fixture.noGroup.sidebar.split(LINK)).toHaveLength(2);
    const side = drawn(undefined, ONE, false);
    expect(side.get("sidebar")!.innerHTML).toBe(fixture.noGroup.sidebar.replace(LINK, ""));
    expect(side.get("bell")!.hidden).toBe(true);
    expect(side.get("bell")!.innerHTML).toBe("");
    // every section in one group: Governance keeps the audit log and the identity check, and no Approvals
    expect(oneGroup.sidebar.split(LINK)).toHaveLength(2);
    const grouped = drawn(undefined, ONE.slice(0, 2).map((s) => ({ ...s, group: "grp" })), false);
    expect(grouped.get("sidebar")!.innerHTML).toBe(oneGroup.sidebar.replace(LINK, ""));
    // a shared section stays in Governance, with the audit log and the identity check
    const shared = drawn(undefined, [...ONE, { name: "people", icon: "id", label: "people", shared: true }], false);
    const governance = shared.get("sidebar")!.innerHTML.split('<div class="sec">Governance</div>')[1]!;
    expect(governance.match(/href="[^"]+"/g)).toEqual(['href="#/people"', 'href="#/audit"', 'href="/check"']);
    // two modules: the block every module shows keeps the shared sections, the audit log and the identity check
    const two = drawn(undefined, [...TWO, { name: "people", icon: "id", label: "people", shared: true }], false);
    const block = /<div class="shared">(.*)<\/div>$/.exec(two.get("sidebar")!.innerHTML)?.[1] ?? "";
    expect(block.match(/href="[^"]+"/g)).toEqual(['href="#/people"', 'href="#/audit"', 'href="/check"']);
    expect(two.get("bell")!.hidden).toBe(true);

    // --- under the top menu: no Approvals tab, in the bar or the menu button's sheet, and no bell
    const top = drawn("top", ONE, false);
    expect(top.get("topnav")!.innerHTML).toBe(pure.topTabsHtml(ONE, "stores", UI, null));
    expect(top.get("navsheet")!.innerHTML).toBe(pure.navSheetHtml(ONE, "stores", UI, null, ""));
    expect(top.get("bell")!.hidden).toBe(true);
    expect(top.get("bell")!.innerHTML).toBe("");
    // no drafts badge and no Approvals anywhere the shell draws its menu
    for (const p of [side, grouped, shared, two, top]) {
      for (const id of ["sidebar", "topnav", "navsheet", "bell"]) {
        expect(p.get(id)?.innerHTML ?? "").not.toContain("approvals");
        expect(p.get(id)?.innerHTML ?? "").not.toMatch(/badge|dot/);
      }
    }

    // --- the address #/approvals draws the first section, its tab or link the current one
    for (const p of [side, top]) {
      p.run(`var drew = []; Shell.views = { home: (arg) => drew.push(["home", arg]), stores: () => drew.push(["stores"]) }; location.hash = "#/approvals"; render();`);
      expect(p.run("drew")).toEqual([["home", undefined]]);
      expect(p.run("S.route")).toEqual({ name: "home", arg: undefined });
      expect(p.run("S.section")).toBe("home");
    }
    expect(side.get("sidebar")!.innerHTML).toContain('<a href="#/home" class="on">');
    expect(top.get("topnav")!.innerHTML).toContain('<a href="#/home" class="on" aria-current="page">');
    expect(top.get("tabs")!.hidden).toBe(true);

    // --- a draft MIA Assistant saved redraws nothing and reads nothing
    const calls = serve(side, () => ({ drafts: [{ status: "pending" }], actions: {} }));
    side.get("sidebar")!.innerHTML = "as it was";
    side.run("chatDraftSaved();");
    await settle();
    expect(calls).toEqual([]);
    expect(side.get("sidebar")!.innerHTML).toBe("as it was");

    // --- start-up: the drafts' read stays, since it is the read that learns the person's Strategy user, then /api/me is
    // read again and the name appears; the app's views still hear of the drafts
    const boot = page(undefined, ONE);
    const meOf = (person: string | null) => ({ userId: "U1", person, app: { approvals: false, mosaic: false, chatAvailable: true, brand: { mark: "M" }, lang: "en", languages: ["en", "it"], ui: UI } });
    let mes = 0;
    const booted = serve(boot, (path) => path === "/api/me" ? meOf(mes++ ? "Rossi, Anna" : null) : path === "/api/app" ? {} : { drafts: [], actions: {} });
    boot.run(`var heard = []; S.me = null; Shell.views = { home() {} }; Shell.onDrafts = (d) => heard.push(d); $("chips").children = []; Shell.start();`);
    await settle();
    expect(booted).toEqual(["/api/me", "/api/app", "/api/drafts?lang=en", "/api/me"]);
    expect(boot.run("heard")).toEqual([[]]);
    expect(boot.get("avatar")!.textContent).toBe("AR");
    expect(boot.get("avatar")!.title).toBe("Anna Rossi");
    expect(boot.get("sidebar")!.innerHTML).not.toContain("approvals");
    expect(boot.get("bell")!.hidden).toBe(true);

    // --- with approvals: the sidebar and the bell of kit v0.5, exactly, and nothing hidden
    for (const p of [drawn(undefined, ONE, true), drawn(undefined, ONE)]) {
      expect(p.get("sidebar")!.innerHTML).toBe(fixture.noGroup.sidebar);
      expect(p.get("bell")!.innerHTML).toBe(fixture.noGroup.bell);
      expect(p.get("bell")!.hidden).toBe(false);
    }
    // and before /api/me answers (S.me null), as test/shell-globals.test.ts draws it
    const early = page(undefined, ONE);
    expect(early.run(`S.me = null; renderSidebar(); ({ sidebar: document.getElementById("sidebar").innerHTML, bell: document.getElementById("bell").innerHTML })`)).toEqual(fixture.noGroup);
    // under the top menu with approvals: the Approvals tab with its badge, and the bell, as T97 draws them
    const topWith = drawn("top", ONE, true);
    expect(topWith.get("topnav")!.innerHTML).toBe(pure.topTabsHtml(ONE, "stores", UI, 2));
    expect(topWith.get("bell")!.innerHTML).toBe(fixture.noGroup.bell);
    expect(topWith.get("bell")!.hidden).toBe(false);
    // the Approvals page is drawn at its address, and a draft MIA Assistant saved reads the drafts and redraws
    const sideWith = drawn(undefined, ONE, true);
    sideWith.run(`S.drafts = []; Shell.views = { home() {} }; location.hash = "#/approvals"; render();`);
    expect(sideWith.run("S.route")).toEqual({ name: "approvals", arg: undefined });
    expect(sideWith.run("S.section")).toBe("approvals");
    await settle();
    const reads = serve(sideWith, () => ({ drafts: [{ status: "pending" }, { status: "pending" }, { status: "pending" }], actions: {} }));
    sideWith.run("chatDraftSaved();");
    await settle();
    expect(reads).toEqual(["/api/drafts?lang=it"]);
    expect(sideWith.get("sidebar")!.innerHTML).toContain('<span class="badge">3</span>');
    expect(sideWith.get("bell")!.innerHTML).toBe(`${pure.icon("bell")}<span class="dot">3</span>`);
  });
});

/** app.css and its top-menu block's marks, read by T99's and T100's tests */
const app = readFileSync(new URL("../public/assets/app.css", import.meta.url), "utf8");
const START = '/* ==== The top menu (F-222): start.';
const END = "/* ==== The top menu: end */";
type Rule = { media: string | null; selectors: string[]; body: string };
/** A stylesheet's rules, comments out: each with the at-rule around it (one level, as app.css nests) */
const rules = (css: string): Rule[] => {
  const out: Rule[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const walk = (src: string, media: string | null) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open < 0) break;
      const head = src.slice(i, open).trim();
      let depth = 1, j = open + 1;
      for (; j < src.length && depth > 0; j++) depth += src[j] === "{" ? 1 : src[j] === "}" ? -1 : 0;
      const body = src.slice(open + 1, j - 1);
      if (head.startsWith("@")) walk(body, head);
      else out.push({ media, selectors: head.split(",").map((s) => s.trim()), body: body.trim() });
      i = j;
    }
  };
  walk(text, null);
  return out;
};
const decl = (body: string, prop: string) => new RegExp(`(?:^|;)\\s*${prop}:\\s*([^;]+);`).exec(body)?.[1]?.trim();

describe("the top menu's layout (T99, D-040)", () => {
  it("app.css draws the top menu under body[data-nav=top] only: no sidebar column at any width, the tabs, the pill down to 760 px; the sidebar's rules unchanged", () => {
    // --- one marked block, at the end of the sheet's own rules; nothing of the top menu outside it
    const start = app.indexOf(START), end = app.indexOf(END);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(app.indexOf(START, start + 1)).toBe(-1);
    const before = app.slice(0, start), block = app.slice(start, end);
    const after = app.slice(end + END.length);
    for (const word of ["data-nav", ".topnav", ".acct", ".search-btn", ".navsheet"]) {
      expect(before).not.toContain(word);
      expect(after).not.toContain(word);
    }
    const own = rules(block);
    expect(own.length).toBeGreaterThan(10);
    // every selector, each part of a list, under the top menu's mark or a class only the top menu draws; the mark alone
    // only where it sets the bar's token (T126, D-043)
    for (const r of own) for (const s of r.selectors) expect(s.startsWith('body[data-nav="top"] ') || s === 'body[data-nav="top"]' || /\.(topnav|acct|search-btn|navsheet)\b/.test(s), s).toBe(true);
    // the block sets one token, the tabs' bar's height (--nav-h), on the mark itself and nowhere else: --canvas and the
    // rest stay as the sheet's :root has them
    for (const r of own.filter((x) => x.selectors.includes('body[data-nav="top"]'))) expect(r.selectors).toEqual(['body[data-nav="top"]']);
    expect([...block.matchAll(/(?:^|[;{\s])(--[\w-]+)\s*:/g)].map((m) => m[1])).toEqual(["--nav-h", "--nav-h"]);
    for (const r of own.filter((x) => /(^|[;{\s])--[\w-]+\s*:/.test(x.body))) expect(r.selectors).toEqual(['body[data-nav="top"]']);

    // --- the grid: two columns, the page and MIA Assistant's, never the sidebar's, at the base and under 1200 px, where
    // the panel lies over the page; each of the sidebar's grid rules outweighed by one under the mark
    expect(block).not.toContain("var(--side)");
    const grids = own.filter((r) => decl(r.body, "grid-template-columns"));
    for (const r of grids) expect(decl(r.body, "grid-template-columns")).toMatch(/^minmax\(0, 1fr\) (var\(--assistant\)|0)$/);
    const sidebarGrids = rules(before).filter((r) => decl(r.body, "grid-template-columns") && r.selectors.some((s) => /^\.shell\b/.test(s)));
    expect(sidebarGrids.length).toBeGreaterThanOrEqual(3);
    for (const r of sidebarGrids) {
      for (const s of r.selectors.filter((x) => /^\.shell\b/.test(x))) {
        const mine = grids.find((g) => g.media === r.media && g.selectors.includes(`body[data-nav="top"] ${s}`));
        expect(mine, `${r.media ?? "base"} ${s}`).toBeDefined();
      }
    }
    const at = (media: string | null, sel: string) => own.find((r) => r.media === media && r.selectors.includes(sel))?.body ?? "";
    expect(decl(at(null, 'body[data-nav="top"] .shell'), "grid-template-columns")).toBe("minmax(0, 1fr) var(--assistant)");
    expect(decl(at(null, 'body[data-nav="top"] .shell.no-assistant'), "grid-template-columns")).toBe("minmax(0, 1fr) 0");
    expect(decl(at("@media (max-width: 1200px)", 'body[data-nav="top"] .shell'), "grid-template-columns")).toBe("minmax(0, 1fr) 0");
    expect(decl(at("@media (max-width: 1200px)", 'body[data-nav="top"] .shell.no-assistant'), "grid-template-columns")).toBe("minmax(0, 1fr) 0");
    expect(decl(at(null, 'body[data-nav="top"] .main'), "grid-column")).toBe("1");
    expect(decl(at(null, 'body[data-nav="top"] .assistant'), "grid-column")).toBe("2");
    // the brand keeps no sidebar's width
    expect(decl(at(null, 'body[data-nav="top"] .brand'), "min-width")).toBe("0");

    // --- the tabs: the bar's height, 44 px targets, the current one underlined in the accent
    expect(decl(at(null, ".topnav"), "display")).toBe("flex");
    expect(decl(at(null, ".topnav"), "align-self")).toBe("stretch");
    const tab = at(null, ".topnav a");
    expect(decl(tab, "min-height")).toBe("44px");
    expect(decl(tab, "min-width")).toBe("44px");
    expect(decl(tab, "position")).toBe("relative");
    const under = at(null, ".topnav a.on::after");
    expect(decl(under, "background")).toBe("var(--accent)");
    expect(decl(under, "position")).toBe("absolute");
    expect(decl(under, "bottom")).toBe("-1px");
    expect(decl(at(null, ".topnav a.on svg.i"), "color")).toBe("var(--accent)");
    expect(decl(at(null, ".topnav a:focus-visible"), "outline")).toMatch(/var\(--accent\)/);

    // --- the chip of the top bar: the 860 px rule hides it under the sidebar; under the top menu it shows down to 760 px
    expect(before).toMatch(/@media \(max-width: 860px\) \{[^\n]*\.chip\.today \{ display: none; \}/);
    const pill = own.find((r) => r.selectors.includes('body[data-nav="top"] .top-right .chip.today'));
    expect(pill?.media).toBe("@media (min-width: 761px) and (max-width: 860px)");
    expect(decl(pill!.body, "display")).toBe("inline-flex");
    // and in the menu button's sheet, where the narrow bar puts it, whatever the 860 px rule says
    expect(decl(at(null, ".navsheet .chip.today"), "display")).toBe("inline-flex");

    // --- the sidebar's rules keep their text, before the block
    for (const line of [
      ".shell { display: grid; grid-template-columns: var(--side) minmax(0, 1fr) var(--assistant); padding-top: var(--top); height: 100vh; }",
      ".shell.no-assistant { grid-template-columns: var(--side) minmax(0, 1fr) 0; }",
      ".shell.no-assistant .assistant { display: none; }",
      ".sidebar { padding: 16px 12px; overflow-y: auto; border-right: 1px solid var(--border); }",
      ".sidebar { padding-bottom: 66px; }",
      ".main { grid-column: 2; overflow-y: auto; background: var(--canvas); scroll-behavior: smooth; container-type: inline-size; display: flex; flex-direction: column; }",
      ".assistant { grid-column: 3; border-left: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; background: linear-gradient(180deg, var(--bg) 0%, var(--warm) 100%); }",
      "@media (max-width: 1200px) { .shell { grid-template-columns: var(--side) minmax(0, 1fr) 0; } .assistant { position: fixed; right: 0; top: var(--top); bottom: 0; width: min(420px, 100vw); box-shadow: var(--shadow-lg); z-index: 15; } .record { grid-template-columns: 1fr; } }",
      "@media (max-width: 860px) { :root { --side: 0px; } .sidebar { display: none; } .brand { min-width: 0; } .brand b { display: none; } .two, .halves { grid-template-columns: 1fr; } .view { padding: 18px 16px 32px; } .tabs { padding: 8px 16px; } .chip.today { display: none; } }",
      "@media (max-width: 860px) {\n  .menu-btn { display: grid; }\n  .sidebar.mods { display: none; }\n  .shell.nav-open .sidebar { display: block; position: fixed; left: 0; top: var(--top); bottom: 0; width: min(300px, 86vw); z-index: 40; background: var(--canvas); box-shadow: var(--shadow-lg); }\n  .shell.nav-open .sidebar.mods { display: flex; }\n}",
      "@media (max-width: 860px) { .side-toggle { display: none; } .sidebar { padding-bottom: 16px; } }",
    ]) {
      expect(before, line).toContain(line);
      expect(app.indexOf(line)).toBeLessThan(start);
    }
  });
});

describe("the narrow top bar and the MIA Assistant button's hooks (T100, D-040)", () => {
  /** A simple selector's weight: IDs, classes with attributes and pseudo-classes, element names */
  const weight = (sel: string): [number, number, number] => {
    const bare = sel.replace(/\[[^\]]*\]/g, "[]").replace(/::[\w-]+/g, " x");
    return [
      (bare.match(/#[\w-]+/g) ?? []).length,
      (bare.match(/\.[\w-]+|\[\]|:[\w-]+/g) ?? []).length,
      (bare.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length,
    ];
  };
  const heavier = (a: string, b: string) => {
    const [x, y] = [weight(a), weight(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i]! > y[i]!;
  };

  it("the top bar folds at 1180, 960 and 760 px, and an app can lift or hide the MIA Assistant button", () => {
    const start = app.indexOf(START), end = app.indexOf(END);
    const before = app.slice(0, start), block = app.slice(start, end);
    const own = rules(block);
    const find = (media: string | null, sel: string) => own.findIndex((r) => r.media === media && r.selectors.includes(sel));
    const at = (media: string | null, sel: string) => own[find(media, sel)]?.body ?? "";
    const M1180 = "@media (max-width: 1180px)", M960 = "@media (max-width: 960px)", M760 = "@media (max-width: 760px)";
    const OPEN = 'body[data-nav="top"] .topbar.search-open .search';

    // --- from 1181 px the bar is whole: what the block hides, it hides at 1180 px and below only (the search's button and
    // the menu button, which the whole bar has no use for, at every width; the search's key hint while the box holds text,
    // at every width, T130; the sheet wider than 760 px)
    const hidden = own.filter((r) => decl(r.body, "display") === "none").flatMap((r) => r.selectors.map((s) => `${r.media ?? "base"} | ${s}`));
    expect(hidden.sort()).toEqual([
      `${M1180} | body[data-nav="top"] .search`,
      `${M760} | body[data-nav="top"] .top-right .chip.today`,
      `${M760} | body[data-nav="top"] .topnav`,
      `${M960} | .acct .acct-name`,
      `${M960} | .acct .caret`,
      `@media (max-width: 600px) | ${OPEN} kbd`,
      `@media (min-width: 761px) | body[data-nav="top"] .navsheet`,
      '@media print | body[data-nav="top"] .topnav',
      'base | body[data-nav="top"] .menu-btn',
      'base | body[data-nav="top"] .search input:not(:placeholder-shown) ~ kbd',
      "base | .search-btn",
    ].sort());

    // --- at 1180 px and below: the search is an icon button, and the box opens over the bar while the bar is marked open
    expect(decl(at(M1180, 'body[data-nav="top"] .search-btn'), "display")).toBe("grid");
    expect(heavier('body[data-nav="top"] .search-btn', ".search-btn")).toBe(true);
    const open = at(M1180, OPEN);
    expect(decl(open, "display")).toBe("block");
    expect(decl(open, "position")).toBe("absolute");
    expect(decl(open, "z-index")).toBe("30");
    expect(decl(open, "width")).toBe("min(560px, calc(100vw - 24px))");
    // the open box outweighs the fold and the kit's own 600 px rule, which hides the box under the sidebar
    expect(heavier(OPEN, 'body[data-nav="top"] .search')).toBe(true);
    expect(before).toMatch(/@media \(max-width: 600px\) \{[^\n]*\.search \{ display: none; \}/);
    expect(heavier(OPEN, ".search")).toBe(true);
    expect(decl(at(M1180, `${OPEN} input`), "background")).toBe("var(--bg)");
    // the open mark is the top menu's alone
    expect(before).not.toContain("search-open");
    expect(app.slice(end)).not.toContain("search-open");

    // --- at 960 px and below: the account button keeps its avatar, nothing hides it or the button
    expect(decl(at(M960, ".acct .acct-name"), "display")).toBe("none");
    expect(decl(at(M960, ".acct .caret"), "display")).toBe("none");
    expect(decl(at(M960, ".acct"), "padding-right")).toBe("2px");
    expect(own.some((r) => r.selectors.some((s) => /\.acct( \.avatar)?$/.test(s)) && decl(r.body, "display") === "none")).toBe(false);

    // --- at 760 px and below: the tabs and the pill leave the bar for the menu button's sheet, which shows the pill
    expect(decl(at(M760, 'body[data-nav="top"] .topnav'), "display")).toBe("none");
    expect(heavier('body[data-nav="top"] .topnav', ".topnav")).toBe(true);
    // the menu button: shown again, after the rule of equal weight that hides it at every width
    const showMenu = find(M760, 'body[data-nav="top"] .menu-btn');
    expect(decl(own[showMenu]!.body, "display")).toBe("grid");
    expect(showMenu).toBeGreaterThan(find(null, 'body[data-nav="top"] .menu-btn'));
    // the pill: kept down to 761 px by T99's rule, the first with its selector; hidden at 760 px, after it
    const pill = 'body[data-nav="top"] .top-right .chip.today';
    expect(own.find((r) => r.selectors.includes(pill))?.media).toBe("@media (min-width: 761px) and (max-width: 860px)");
    expect(find(M760, pill)).toBeGreaterThan(find("@media (min-width: 761px) and (max-width: 860px)", pill));
    expect(decl(at(null, ".navsheet .chip.today"), "display")).toBe("inline-flex");
    expect(decl(at("@media (min-width: 761px)", 'body[data-nav="top"] .navsheet'), "display")).toBe("none");

    // --- the MIA Assistant button: the kit's rules keep their text, and the rule that shows it with the panel closed is
    // still the first `~ .fab` rule (src/app/report-css.test.ts)
    expect(app).toContain("\n.fab { position: fixed; right: 22px; bottom: 22px; width: 56px; height: 56px;");
    expect(app).toContain("\n.shell.no-assistant ~ .fab { display: grid; }\n");
    expect(/\n([^{}\n]*~ \.fab) \{ display: grid; \}/.exec(app)?.[1]).toBe(".shell.no-assistant ~ .fab");
    // the two hooks: outside the top menu's block, under either menu; the lift after the kit's own rule, which it outweighs
    // by order at equal weight
    const all = rules(app);
    const fabAt = (sel: string) => all.findIndex((r) => r.media === null && r.selectors.length === 1 && r.selectors[0] === sel && (decl(r.body, "bottom") ?? "").includes("--fab-lift"));
    const lift = fabAt(".fab");
    expect(lift).toBeGreaterThan(all.findIndex((r) => r.selectors.includes(".fab") && decl(r.body, "bottom") === "22px"));
    const bottom = decl(all[lift]!.body, "bottom")!;
    expect(bottom).toBe("calc(22px + var(--fab-lift, 0px))");
    // unset, the lift is 0px, a length: the button sits where it did; a bare 0 would void the calc()
    expect(bottom.replace(/var\(--fab-lift, ([^)]+)\)/, "$1")).toBe("calc(22px + 0px)");
    expect(app).not.toMatch(/--fab-lift\s*:/);
    const OFF = 'body[data-fab="off"] .shell ~ .fab';
    const off = all.findIndex((r) => r.selectors.includes(OFF));
    expect(decl(all[off]!.body, "display")).toBe("none");
    expect(all[off]!.media).toBeNull();
    expect(heavier(OFF, ".shell.no-assistant ~ .fab")).toBe(true);
    expect(app.indexOf(OFF)).toBeGreaterThan(app.indexOf(".shell.no-assistant ~ .fab { display: grid; }"));
    for (const hook of ["--fab-lift", "data-fab"]) {
      expect(app.indexOf(hook)).toBeLessThan(start);
      expect(block).not.toContain(hook);
    }
    // nothing else in app.css reads either hook: an app that sets neither sees no change
    expect(all.filter((r) => /fab-lift|data-fab/.test(r.selectors.join(",") + r.body))).toHaveLength(2);
  });
});

describe("the tabs' bar under the header (T126, D-043)", () => {
  /** A simple selector's weight, as T100's: IDs, classes with attributes and pseudo-classes, element names */
  const weight = (sel: string): number[] => {
    const bare = sel.replace(/\[[^\]]*\]/g, "[]").replace(/::[\w-]+/g, " x");
    return [(bare.match(/#[\w-]+/g) ?? []).length, (bare.match(/\.[\w-]+|\[\]|:[\w-]+/g) ?? []).length, (bare.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length];
  };
  const heavier = (a: string, b: string) => {
    const [x, y] = [weight(a), weight(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i]! > y[i]!;
  };

  it("under the top menu the tabs sit on a bar of their own under the header, full width and fixed with it; the header keeps its 60 px; the bar folds away at 760 px; print has no bar and no top gap; an app with the sidebar draws as before", () => {
    const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
    const start = app.indexOf(START), end = app.indexOf(END);
    const before = app.slice(0, start), block = app.slice(start, end), after = app.slice(end + END.length);
    const own = rules(block), kit = rules(before);
    const at = (media: string | null, sel: string) => own.find((r) => r.media === media && r.selectors.includes(sel))?.body ?? "";
    const kitAt = (media: string | null, sel: string) => kit.find((r) => r.media === media && r.selectors.length === 1 && r.selectors[0] === sel)?.body ?? "";
    const TOP = 'body[data-nav="top"]', BAR = `${TOP} .topnav`, SHELL = `${TOP} .shell`;
    const M760 = "@media (max-width: 760px)", PRINT = "@media print";

    // --- the markup: #topnav out of the header, just after it and before the sheet; its id, class and hidden kept
    const NAV = '<nav class="topnav" id="topnav" hidden></nav>';
    expect(index.split(NAV)).toHaveLength(2);
    const header = index.slice(index.indexOf('<header class="topbar" id="topbar">'), index.indexOf("</header>"));
    expect(header.length).toBeGreaterThan(0);
    expect(header).not.toContain("topnav");
    const nav = index.indexOf(NAV);
    expect(nav).toBeGreaterThan(index.indexOf("</header>"));
    expect(nav).toBeLessThan(index.indexOf('<nav class="navsheet" id="navsheet" hidden></nav>'));
    expect(nav).toBeLessThan(index.indexOf('<div class="shell" id="shell">'));
    // only comments between the header's end and the bar
    expect(index.slice(index.indexOf("</header>") + "</header>".length, nav).replace(/<!--[\s\S]*?-->/g, "").trim()).toBe("");

    // --- the header keeps its rules and its 60 px; the block draws no header height or top
    expect(before).toContain("--top: 60px;");
    const topbar = kitAt(null, ".topbar");
    expect(decl(topbar, "height")).toBe("var(--top)");
    expect(decl(topbar, "position")).toBe("fixed");
    expect(decl(topbar, "z-index")).toBe("20");
    for (const r of own.filter((x) => x.selectors.some((s) => /\.topbar$/.test(s)))) {
      for (const prop of ["height", "top", "inset", "z-index"]) expect(decl(r.body, prop), `${r.selectors.join(", ")} ${prop}`).toBeUndefined();
    }

    // --- the token: 48 px, and 0px (a length, for the calc()s that read it) where the bar folds away
    expect(decl(at(null, TOP), "--nav-h")).toBe("48px");
    expect(decl(at(M760, TOP), "--nav-h")).toBe("0px");
    expect(own.findIndex((r) => r.media === M760 && r.selectors.includes(TOP))).toBeGreaterThan(own.findIndex((r) => r.media === null && r.selectors.includes(TOP)));

    // --- the bar: fixed under the header, full width, --nav-h high, under the header's z-index, a border of its own
    const bar = at(null, BAR);
    expect(decl(bar, "position")).toBe("fixed");
    expect(decl(bar, "top")).toBe("var(--top)");
    expect(decl(bar, "left")).toBe("0");
    expect(decl(bar, "right")).toBe("0");
    expect(decl(bar, "height")).toBe("var(--nav-h)");
    expect(Number(decl(bar, "z-index"))).toBe(19);
    expect(Number(decl(bar, "z-index"))).toBeLessThan(Number(decl(topbar, "z-index")));
    expect(decl(bar, "border-bottom")).toBe("1px solid var(--border)");
    // the header's surface: the same translucent background and blur
    for (const prop of ["background", "backdrop-filter", "-webkit-backdrop-filter"]) expect(decl(bar, prop), prop).toBe(decl(topbar, prop));
    // the first tab's icon 18 px from the edge, under the brand's mark: the bar's padding and the tab's own
    const px = (v: string | undefined) => Number(/^0 (\d+)px$/.exec(v ?? "")?.[1]);
    expect(px(decl(bar, "padding")) + px(decl(at(null, ".topnav a"), "padding"))).toBe(18);
    expect(px(decl(topbar, "padding"))).toBe(18);
    // the tabs keep their look (T99): the bar's height, 44 px targets, the accent at the bar's foot
    expect(decl(at(null, ".topnav"), "display")).toBe("flex");
    expect(decl(at(null, ".topnav a"), "min-height")).toBe("44px");
    expect(decl(at(null, ".topnav a.on::after"), "bottom")).toBe("-1px");

    // --- effects off and subtle: the header's own forms, on the bar, outweighing the bar's rule
    for (const mode of ["off", "subtle"]) {
      const sel = `[data-effects="${mode}"] ${BAR}`;
      const rule = own.find((r) => r.media === null && r.selectors.includes(sel));
      expect(rule, sel).toBeDefined();
      expect(rule!.body).toBe(kitAt(null, `[data-effects="${mode}"] .topbar`));
      expect(decl(rule!.body, "background")).toBe("var(--bg)");
      expect(decl(rule!.body, "backdrop-filter")).toBe("none");
      expect(heavier(sel, BAR)).toBe(true);
    }

    // --- the page starts under both bars at every width: one padding, at the base, read from the two tokens
    const pads = own.filter((r) => r.selectors.includes(SHELL) && decl(r.body, "padding-top"));
    expect(pads.map((r) => [r.media, decl(r.body, "padding-top")])).toEqual([[null, "calc(var(--top) + var(--nav-h))"], [PRINT, "0"]]);
    expect(heavier(SHELL, ".shell")).toBe(true);
    // the grid's rule stays the first with its selector (T99's checks read it)
    expect(own.findIndex((r) => r.selectors.includes(SHELL))).toBe(own.findIndex((r) => r.selectors.includes(SHELL) && decl(r.body, "grid-template-columns")));

    // --- at 760 px and below the bar folds away: hidden, its height 0px, the menu button's sheet holds its tabs
    expect(decl(at(M760, BAR), "display")).toBe("none");
    expect(heavier(BAR, ".topnav")).toBe(true);
    expect(decl(at(M760, `${TOP} .menu-btn`), "display")).toBe("grid");
    expect(decl(at("@media (min-width: 761px)", `${TOP} .navsheet`), "display")).toBe("none");

    // --- print: no bar and no gap; the kit's print rule keeps its text, and the block's outweighs it as its padding does
    expect(before).toContain("@media print { .topbar, .sidebar, .side-toggle, .modlist, .assistant, .fab, .tabs { display: none; } .shell { display: block; padding: 0; height: auto; } .main, body { background: #fff; } }");
    expect(decl(at(PRINT, BAR), "display")).toBe("none");
    expect(decl(at(PRINT, SHELL), "padding-top")).toBe("0");
    const printAt = own.findIndex((r) => r.media === PRINT && r.selectors.includes(SHELL));
    expect(printAt).toBeGreaterThan(own.findIndex((r) => r.media === null && r.selectors.includes(SHELL) && decl(r.body, "padding-top")));

    // --- an app with the sidebar: the token and the bar's rules are the top menu's alone, #topnav stays hidden
    expect(before).toContain("[hidden] { display: none !important; }");
    for (const part of [before, after]) {
      expect(part).not.toContain("--nav-h");
      expect(part).not.toContain(".topnav");
    }
    for (const r of own.filter((x) => /--nav-h\s*:/.test(x.body) || decl(x.body, "position") === "fixed" && x.selectors.some((s) => s.includes(".topnav")))) {
      for (const s of r.selectors) expect(s.startsWith(TOP) || s.includes(` ${TOP}`), s).toBe(true);
    }
    expect(before).toContain(".shell { display: grid; grid-template-columns: var(--side) minmax(0, 1fr) var(--assistant); padding-top: var(--top); height: 100vh; }");
    // the sheet keeps its place under the header: shown only where the bar is folded away
    expect(decl(at(null, ".navsheet"), "top")).toBe("calc(var(--top) + 4px)");
  });
});

describe("what follows the tabs' bar (T127, D-043)", () => {
  /** A simple selector's weight, as T100's: IDs, classes with attributes and pseudo-classes, element names */
  const weight = (sel: string): number[] => {
    const bare = sel.replace(/\[[^\]]*\]/g, "[]").replace(/::[\w-]+/g, " x");
    return [(bare.match(/#[\w-]+/g) ?? []).length, (bare.match(/\.[\w-]+|\[\]|:[\w-]+/g) ?? []).length, (bare.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length];
  };
  const heavier = (a: string, b: string) => {
    const [x, y] = [weight(a), weight(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i >= 0 && x[i]! > y[i]!;
  };

  it("what sits under the top menu's bar follows its height: MIA Assistant's panel and an embed start under it; the main area's sticky tops, footers and 820 px rule need nothing", () => {
    const start = app.indexOf(START), end = app.indexOf(END);
    const before = app.slice(0, start), block = app.slice(start, end);
    const own = rules(block), kit = rules(before);
    const TOP = 'body[data-nav="top"]', M1200 = "@media (max-width: 1200px)";
    const at = (media: string | null, sel: string) => own.find((r) => r.media === media && r.selectors.includes(sel))?.body ?? "";

    // --- MIA Assistant's panel: in its grid column above 1200 px, under the shell's top padding (both bars); at 1200 px
    // and below it lies over the page, fixed, and starts under both bars, not under the header alone as the kit's rule
    // (the sidebar's, its text kept) has it; --nav-h is 0px where the bar folds away, so there it is the header's line
    const kitPanel = kit.find((r) => r.media === M1200 && r.selectors.length === 1 && r.selectors[0] === ".assistant")!;
    expect(decl(kitPanel.body, "position")).toBe("fixed");
    expect(decl(kitPanel.body, "top")).toBe("var(--top)");
    expect(before).toContain("@media (max-width: 1200px) { .shell { grid-template-columns: var(--side) minmax(0, 1fr) 0; } .assistant { position: fixed; right: 0; top: var(--top); bottom: 0; width: min(420px, 100vw); box-shadow: var(--shadow-lg); z-index: 15; } .record { grid-template-columns: 1fr; } }");
    const panel = at(M1200, `${TOP} .assistant`);
    expect(panel).toBe("top: calc(var(--top) + var(--nav-h));");
    expect(heavier(`${TOP} .assistant`, ".assistant")).toBe(true);
    // wider, the block's own panel rule places it in the grid and sets no top or position of its own
    expect(decl(at(null, `${TOP} .assistant`), "grid-column")).toBe("2");
    for (const prop of ["top", "position"]) expect(decl(at(null, `${TOP} .assistant`), prop), prop).toBeUndefined();
    // the panel lies under the tabs' bar, which lies under the header
    expect(Number(decl(kitPanel.body, "z-index"))).toBeLessThan(Number(decl(at(null, `${TOP} .topnav`), "z-index")));

    // --- an embed: the window less both bars and the page's 150 px, where the kit's rule takes the header's alone
    const kitEmbed = kit.find((r) => r.media === null && r.selectors.length === 1 && r.selectors[0] === ".embed")!;
    expect(decl(kitEmbed.body, "height")).toBe("calc(100vh - var(--top) - 150px)");
    expect(at(null, `${TOP} .embed`)).toBe("height: calc(100vh - var(--top) - var(--nav-h) - 150px);");
    expect(heavier(`${TOP} .embed`, ".embed")).toBe(true);

    // --- every rule of the sheet that reads the header's height, sorted: the header itself, the two bars' own rules, the
    // sheet (shown only where the bar is folded away, --nav-h 0px), the sidebar's (never drawn under the top menu), and
    // under the mark the two that follow the tabs' bar; none else
    const readers = rules(app).filter((r) => /var\(--top\b/.test(r.body)).flatMap((r) => r.selectors.map((s) => `${r.media ?? "base"} | ${s}`));
    expect(readers.sort()).toEqual([
      "@media (max-width: 860px) | .shell.nav-open .sidebar",
      `${M1200} | .assistant`,
      `${M1200} | ${TOP} .assistant`,
      "base | .embed",
      "base | .modlist",
      "base | .navsheet",
      "base | .shell",
      "base | .topbar",
      `base | ${TOP} .embed`,
      `base | ${TOP} .shell`,
      `base | ${TOP} .topnav`,
    ].sort());
    // what reads the tabs' bar's height is under the mark, in the block
    const navReaders = rules(app).filter((r) => /var\(--nav-h\b/.test(r.body));
    expect(navReaders.length).toBe(4);
    for (const r of navReaders) for (const s of r.selectors) expect(s.startsWith(`${TOP} `), s).toBe(true);

    // --- the main area needs nothing: the shell is the window's height (border-box) with its top padding for both bars,
    // so the main area, the scrolling grid cell, starts under both and ends at the window's foot; the block sets nothing
    // on it but its column
    expect(before).toContain("* { box-sizing: border-box; }");
    expect(decl(kit.find((r) => r.media === null && r.selectors[0] === ".shell" && r.selectors.length === 1)!.body, "height")).toBe("100vh");
    expect(own.filter((r) => r.media === null && r.selectors.includes(`${TOP} .shell`)).map((r) => decl(r.body, "padding-top")).filter(Boolean)).toEqual(["calc(var(--top) + var(--nav-h))"]);
    for (const r of own.filter((x) => x.selectors.some((s) => /\.shell\b/.test(s)))) for (const prop of ["height", "min-height", "max-height"]) expect(decl(r.body, prop), `${r.selectors.join(", ")} ${prop}`).toBeUndefined();
    const main = kit.find((r) => r.media === null && r.selectors.length === 1 && r.selectors[0] === ".main")!.body;
    expect(decl(main, "overflow-y")).toBe("auto");
    // its 820 px rule (an app's container query on it) asks its width, which the bars do not change
    expect(decl(main, "container-type")).toBe("inline-size");
    const mains = own.filter((r) => r.selectors.some((s) => /\.main\b/.test(s)));
    expect(mains.map((r) => [r.media, r.body])).toEqual([[null, "grid-column: 1;"]]);
    // what sticks in it sticks to its own edges: the strip of record tabs at its top (0), whose height the shell sets on
    // the main area for the tops under it (--tabs-h), and an app's footers at its bottom; no sticky rule reads a bar's
    // height
    expect(decl(kit.find((r) => r.media === null && r.selectors.length === 1 && r.selectors[0] === ".tabs")!.body, "position")).toBe("sticky");
    expect(decl(kit.find((r) => r.media === null && r.selectors.length === 1 && r.selectors[0] === ".tabs")!.body, "top")).toBe("0");
    const shell = readFileSync(new URL("../public/assets/shell.js", import.meta.url), "utf8");
    expect(shell).toContain('$("main").style.setProperty("--tabs-h", `${strip ? $("tabs").offsetHeight : 0}px`);');
    expect(shell).not.toContain("--nav-h");
    for (const r of rules(app).filter((x) => decl(x.body, "position") === "sticky")) expect(r.body, r.selectors.join(", ")).not.toMatch(/var\(--(?:top|nav-h)\b/);

    // --- the mia-ui skill says the two bars, the token and what reads it
    const skill = readFileSync(new URL("../.claude/skills/mia-ui/SKILL.md", import.meta.url), "utf8");
    const top = skill.slice(skill.indexOf("\n## The top menu (F-222)"), skill.indexOf("\n## ", skill.indexOf("\n## The top menu (F-222)") + 4));
    for (const s of ["--nav-h", "48px", "calc(var(--top) + var(--nav-h))", "var(--nav-h, 0px)", "--tabs-h"]) expect(top, s).toContain(s);
  });
});

describe("the search's key hint and the identity check's name (T130, D-043)", () => {
  /** public/check.html's script on a stub page: /api/me and /api/identity-check answer `me` and `check`; what the page
   *  wrote in each element by ID, and the items it appended to the user's list */
  async function checkPage(me: unknown, check: unknown) {
    const html = readFileSync(new URL("../public/check.html", import.meta.url), "utf8");
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)![1]!;
    type Node = { textContent: string; hidden: boolean; className: string; disabled: boolean; children: Node[]; [k: string]: unknown };
    const node = (): Node => {
      const n: Node = {
        textContent: "", hidden: false, className: "", disabled: false, children: [],
        append: (...c: Node[]) => { n.children.push(...c); }, replaceChildren: (...c: Node[]) => { n.children = c; },
        remove() {}, closest: () => node(), addEventListener() {},
      };
      return n;
    };
    const els: Record<string, Node> = {};
    const document = {
      getElementById: (id: string) => (els[id] ??= node()), querySelectorAll: () => [], createElement: () => node(),
      documentElement: { lang: "", dataset: {} }, title: "", cookie: "",
    };
    const answers: Record<string, unknown> = { "/api/me": me, "/api/identity-check": check };
    const fetch = async (path: string) => ({ status: 200, ok: true, json: async () => answers[path] });
    runInContext(script, createContext({ document, fetch, location: { href: "" }, Intl, Date, setTimeout }));
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    return els;
  }
  const UI_CHECK = { checkTitle: "Identity check", appName: "App", signedInAs: "Strategy user", signOut: "Sign out", rerun: "Run again", run: "Run", expected: "Expected", mustNotAppear: "Must not appear", outcome: "Outcome", tokenClaims: "Claims", noClaims: "none", tokenValidUntil: "Valid until", running: "Running…", error: "Error" };
  const ID = "0123456789ABCDEF0123456789ABCDEF";

  it("the search box drops its key hint while it holds text under the top menu, and the identity check names the person as the account menu does", async () => {
    // --- the hint: one rule in the top menu's block, at every width (folded or whole), hides the key hint while the box
    // holds text; the placeholder shows only while the box is empty
    const start = app.indexOf(START), end = app.indexOf(END);
    const before = app.slice(0, start), block = app.slice(start, end), after = app.slice(end + END.length);
    const HINT = 'body[data-nav="top"] .search input:not(:placeholder-shown) ~ kbd';
    const hint = rules(block).filter((r) => r.selectors.includes(HINT));
    expect(hint).toHaveLength(1);
    expect(hint[0]!.media).toBeNull();
    expect(hint[0]!.selectors).toEqual([HINT]);
    expect(decl(hint[0]!.body, "display")).toBe("none");
    // nothing in the block shows the hint again: the open folded box's own rule (600 px and below) hides it too
    for (const r of rules(block).filter((x) => x.selectors.some((sel) => /\bkbd$/.test(sel)))) expect(decl(r.body, "display"), r.selectors.join(", ")).toBe("none");
    // the hint follows the box in the same parent, so `~` reaches it; the shell gives the box its placeholder, without
    // which :placeholder-shown never holds
    const index = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
    expect(index).toMatch(/<div class="search">[^]*?<input id="search" type="search"[^>]*><kbd>/);
    expect(code).toContain('$("search").placeholder = ui.search;');
    // the sidebar's search is unchanged: its hint's rule keeps its text, and nothing outside the block reads the placeholder
    expect(before).toContain(".search kbd { position: absolute; right: 12px; top: 8px; border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 6px; padding: 0 6px; font: 11px Arial; color: var(--muted); background: var(--bg); }");
    expect(before + after).not.toContain("placeholder-shown");

    // --- the identity check: the shell's rule, the same line in both files
    const rule = /\nconst personName = [^\n]+\n/.exec(code)![0].trim();
    const check = readFileSync(new URL("../public/check.html", import.meta.url), "utf8");
    expect(check).toContain(`    ${rule}\n`);
    // an app without a Mosaic model: Library's "Last, First" as "First Last", with the full Strategy user ID kept
    const lib = await checkPage(
      { app: { lang: "en", languages: ["en", "it"], langCookie: "c", mosaic: false, uiAll: { en: UI_CHECK } }, user: { source: "none" }, person: "Lovelace, Ada", userId: ID },
      { library: { userId: ID, name: "Lovelace, Ada" }, durationMs: 40 },
    );
    expect(lib.verdict!.textContent).toBe(`✓ Ada Lovelace · ${ID}`);
    expect(lib["mosaic-user"]!.textContent).toBe(ID);
    expect(lib.who!.textContent).toBe(ID);
    // with no name, the ID alone, as before
    const bare = await checkPage(
      { app: { lang: "en", languages: ["en"], langCookie: "c", mosaic: false, uiAll: { en: UI_CHECK } }, user: {}, person: null, userId: ID },
      { library: { userId: ID, name: null }, durationMs: 40 },
    );
    expect(bare.verdict!.textContent).toBe(`✓ ${ID}`);
    // the token's own name, where the sign-in gave one, by the same rule; any other form of a name as it is
    const named = await checkPage(
      { app: { lang: "en", languages: ["en"], langCookie: "c", mosaic: false, uiAll: { en: UI_CHECK } }, user: { name: "Lovelace, Ada", source: "id_token" }, userId: ID },
      { library: { userId: ID, name: "Ada Lovelace" }, durationMs: 40 },
    );
    expect(named.who!.textContent).toBe("Ada Lovelace");
    expect(named.user!.children.map((c) => c.textContent)).toEqual(["Name", "Ada Lovelace", "Claims", "id_token", "Valid until", "–"]);
    expect(named.verdict!.textContent).toBe(`✓ Ada Lovelace · ${ID}`);

    // --- the mia-ui skill says both, with the welcome page's lines of M5c (F-226)
    const skill = readFileSync(new URL("../.claude/skills/mia-ui/SKILL.md", import.meta.url), "utf8");
    for (const s of [HINT, "personName", "full Strategy user ID", "envFlowHtml(ui, app)", "envEyebrow(app)", "Used before:", "its hint (`#hint`) with it"]) expect(skill, s).toContain(s);
  });
});

describe("the mia-ui skill (T104, D-040)", () => {
  // The skill is how the next app learns the option (F-222, F-223): it reads what the shell and app.css do
  const skill = readFileSync(new URL("../.claude/skills/mia-ui/SKILL.md", import.meta.url), "utf8");
  const section = (title: string) => {
    const at = skill.indexOf(`\n## ${title}`);
    expect(at, title).toBeGreaterThan(0);
    const next = skill.indexOf("\n## ", at + 4);
    return skill.slice(at, next < 0 ? undefined : next);
  };

  it("the mia-ui skill documents the top menu option with the sidebar the default, the --fab-lift and data-fab hooks, and Approvals hidden with nothing to approve", () => {
    for (const s of ['nav: "top"', "--fab-lift", "data-fab", "approvals: false"]) expect(skill, s).toContain(s);
    const top = section("The top menu (F-222)");
    // the option, one module only, the sidebar the default
    expect(top).toContain('nav: "top"');
    expect(top).toMatch(/sidebar is the default/);
    expect(top).toMatch(/two modules or more keep the sidebar/i);
    // the account menu, its two strings, the folds at their widths
    for (const s of ["acctSignedIn", "acctHint", "1180 px", "960 px", "760 px", "#navsheet", "#search-btn"]) expect(top, s).toContain(s);
    // the MIA Assistant button's hooks, under either menu, with the units the calc() needs
    expect(top).toContain("--fab-lift");
    expect(top).toContain('body[data-fab="off"]');
    expect(top).toMatch(/bare `?0`? /);
    // Approvals hidden with nothing to approve, under either menu: a signal of /api/me, not a setting of the app config
    const none = section("No Approvals with nothing to approve (F-223)");
    expect(none).toContain("approvals: false");
    expect(none).toMatch(/under either menu/);
    expect(none).toMatch(/not a setting of the app config/);
    // the shell's table no longer promises Approvals and the bell to every app
    expect(section("The shell")).toMatch(/F-223/);
  });
});
