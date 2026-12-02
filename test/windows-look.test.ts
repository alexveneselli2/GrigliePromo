// The Windows look under the top menu (kit: portable/desktop/windows.css, F-229): the window's header is the title bar,
// its caption buttons take its right end, and the header's folds follow the room they leave. Read on the stylesheets'
// text, not rendered: whether each control fits at each fold in Windows' own font is the PC checklist's (D-044).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const windowsCss = read("portable/desktop/windows.css");
const appCss = read("public/assets/app.css");
const shellJs = read("public/assets/shell.js");

type Rule = { at: string[]; selectors: string[]; decls: Record<string, string> };
/** A stylesheet's rules, each with the at-rules it sits in (outermost first), its selectors and its declarations */
function rules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const walk = (from: number, at: string[]): number => {
    let i = from;
    while (i < text.length) {
      const open = text.indexOf("{", i), close = text.indexOf("}", i);
      if (close !== -1 && (open === -1 || close < open)) return close + 1;
      if (open === -1) return text.length;
      const prelude = text.slice(i, open).trim();
      if (prelude.startsWith("@")) { i = walk(open + 1, [...at, prelude]); continue; }
      const end = text.indexOf("}", open);
      const decls: Record<string, string> = {};
      for (const d of text.slice(open + 1, end).split(";")) {
        const c = d.indexOf(":");
        if (c > 0) decls[d.slice(0, c).trim()] = d.slice(c + 1).trim();
      }
      out.push({ at, selectors: prelude.split(",").map((s) => s.trim().replace(/\s+/g, " ")), decls });
      i = end + 1;
    }
    return i;
  };
  walk(0, []);
  return out;
}
const WIN = 'html[data-desktop="windows"]';
const TOP = 'body[data-nav="top"]';
const win = rules(windowsCss);
const app = rules(appCss);
/** The rules of a block: under exactly the at-rule given (or none) */
const inBlock = (list: Rule[], at: string | null) => list.filter((r) => (at === null ? r.at.length === 0 : r.at.length === 1 && r.at[0] === at));
/** app.css's rule as the window's top-menu block writes it: under html[data-desktop="windows"] and the top menu */
const asWindow = (sel: string) => (sel.startsWith(TOP) ? `${WIN} ${sel}` : `${WIN} ${TOP} ${sel}`);
/** Rough specificity: ids, then classes, attributes and pseudo-classes, then elements and pseudo-elements */
const specificity = (sel: string) => {
  const ids = (sel.match(/#[\w-]+/g) ?? []).length;
  const pseudoEl = (sel.match(/::[\w-]+/g) ?? []).length;
  const cls = (sel.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length + (sel.replace(/::[\w-]+/g, "").match(/:[\w-]+/g) ?? []).length;
  const els = (sel.replace(/\[[^\]]+\]/g, "").match(/(^|[\s>+~])[a-z][\w-]*/g) ?? []).length + pseudoEl;
  return ids * 10000 + cls * 100 + els;
};
/** A length expression of the opened search's rule, worked out at a window `w` CSS px wide with caption buttons `inset` px */
const evalLength = (expr: string, w: number, inset: number) => {
  const js = expr
    .replace(/var\(--desktop-inset-right, 0px\)/g, String(inset))
    .replace(/100vw/g, String(w))
    .replace(/50%/g, String(w / 2))
    .replace(/(\d+)px/g, "$1")
    .replace(/calc\(/g, "(")
    .replace(/min\(/g, "Math.min(");
  expect(js, expr).toMatch(/^[\d\s.+\-*/(),Mathmin]+$/);
  return Number(new Function(`return ${js};`)());
};

describe("the Windows look under the top menu (T141, D-044)", () => {
  it("in the Windows window under the top menu the header's folds follow the room the caption buttons leave, the opened search keeps clear of them, the tabs' bar is opaque; nothing outside the window's look", () => {
    // --- nothing outside the window's look: every selector of windows.css is under html[data-desktop="windows"], and
    // app.css has none of it, so a browser sees no change
    expect(win.length).toBeGreaterThan(10);
    for (const r of win) for (const s of r.selectors) expect(s, s).toMatch(/^html\[data-desktop="windows"\]/);
    expect(appCss).not.toContain("data-desktop");
    // the kit's own part (the font, the title bar, the resizing edge, the sidebar's fade) is kept
    expect(windowsCss).toContain(`${WIN}:has(#shell) {\n  --top: 48px;`);
    expect(windowsCss).toContain(`${WIN} .topbar {\n  padding-right: calc(12px + var(--desktop-inset-right, 0px));`);
    expect(windowsCss).toContain(`${WIN}[data-window-active="0"] .sidebar a.on::before { background: var(--border-strong); }`);

    // --- the top menu's block: every selector under the window's look and the top menu, so an app with the sidebar
    // keeps the kit's Windows look as it was
    const start = windowsCss.indexOf("/* ==== The top menu in the window (F-229): start");
    const end = windowsCss.indexOf("/* ==== The top menu in the window: end */");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const block = rules(windowsCss.slice(start, end));
    const kit = rules(windowsCss.slice(0, start));
    expect(block.length + kit.length).toBe(win.length);
    for (const r of kit) for (const s of r.selectors) expect(s, s).not.toContain("data-nav");
    for (const r of block) for (const s of r.selectors) expect(s, s).toMatch(/^html\[data-desktop="windows"\](\[data-window-active="0"\])? body\[data-nav="top"\] /);

    // --- the header is a size container, named for its folds
    expect(inBlock(block, null).find((r) => r.selectors.join() === `${WIN} ${TOP} .topbar`)?.decls).toEqual({ container: "mia-header / inline-size" });

    // --- the folds: each of app.css's header folds under the top menu is repeated as a container query on the header's
    // content width, with the same declarations: the account's and MIA Assistant's at the media width less the header's
    // padding at that width; the search's at 970 px of content (the look after M5d), not 1180 - 36, which left the box
    // an icon in an empty header at the usual window sizes
    const pad = (at: string | null) => {
      const p = inBlock(app, at).filter((r) => r.selectors.includes(".topbar") && r.decls.padding).at(-1)?.decls.padding ?? "";
      return Number(/^0 (\d+)px$/.exec(p)![1]!);
    };
    expect(pad(null)).toBe(18);
    const SEARCH = 970;
    const folds = [
      // the search: its box hidden, its button shown, the box opened over the header
      { media: 1180, owns: (s: string) => s.includes(".search"), width: SEARCH },
      // the account: its avatar only
      { media: 960, owns: (s: string) => s.includes(".acct") },
      // MIA Assistant's button: its icon only (app.css's rule also narrows the header's padding, which a container query
      // cannot do, since it styles the header's content only, and hides the box, which the 970 px fold already does)
      { media: 600, owns: (s: string) => s.includes("#assistant-toggle") },
    ];
    for (const f of folds) {
      const at = `@media (max-width: ${f.media}px)`;
      const padding = app.some((r) => r.at[0] === at && r.selectors.includes(".topbar") && r.decls.padding) ? pad(at) : pad(null);
      const width = f.width ?? f.media - 2 * padding;
      const fold = inBlock(block, `@container mia-header (max-width: ${width}px)`);
      const wanted = app.filter((r) => r.at.length === 1 && r.at[0] === at && r.selectors.every(f.owns));
      expect(wanted.length, at).toBeGreaterThan(0);
      expect(fold.length, `${width}px`).toBe(wanted.length);
      for (const r of wanted) {
        const mine = fold.find((m) => m.selectors.join() === r.selectors.map(asWindow).join());
        expect(mine?.decls, r.selectors.join()).toEqual(r.decls);
      }
    }
    // the widths: the search's 970 px, then the build notes' 960 − 36 and 600 − 24
    expect(block.filter((r) => r.at.length).map((r) => r.at[0])).toEqual(expect.arrayContaining(["@container mia-header (max-width: 970px)", "@container mia-header (max-width: 924px)", "@container mia-header (max-width: 576px)"]));
    expect(windowsCss).not.toContain("(max-width: 1144px)");
    // the search's fold: the box shows in more windows than at 1180 − 36, folds before the account's name does, and a
    // window at 100% with its caption buttons (184 px) folds it within 16 px of where a browser of the same width does
    const inset = 184;
    expect(SEARCH).toBeLessThan(1180 - 2 * pad(null));
    expect(SEARCH).toBeGreaterThan(960 - 2 * pad(null));
    expect(SEARCH + 2 * pad(null) + inset - 1180).toBeGreaterThanOrEqual(0);
    expect(SEARCH + 2 * pad(null) + inset - 1180).toBeLessThanOrEqual(16);
    // the box can shrink in the room left (app.css: flex 1, its input 100% wide), so a wider header gets a narrower box,
    // never an overflow
    expect(app.find((r) => r.at.length === 0 && r.selectors.join() === ".search")?.decls).toMatchObject({ flex: "1", "max-width": "560px" });
    expect(app.find((r) => r.at.length === 0 && r.selectors.join() === ".search input")?.decls.width).toBe("100%");
    // every rule that folds the box shows its button, in app.css and here, and nothing hides the button while the box
    // is open over the header (the shell reads the fold from it)
    for (const list of [app, win]) {
      for (const r of list.filter((x) => x.selectors.some((s) => s.endsWith(`${TOP} .search`)) && x.decls.display === "none")) {
        expect(list.some((x) => x.at.join() === r.at.join() && x.selectors.some((s) => s.endsWith(".search-btn")) && x.decls.display === "grid"), r.at.join()).toBe(true);
      }
      expect(list.filter((x) => x.selectors.some((s) => s.includes("search-open") && s.endsWith(".search-btn")))).toEqual([]);
    }

    // --- the opened search at any width: centred in the room left of the caption buttons, 12 px clear of them and of
    // the window's left edge; after the container's copy of app.css's rule, which it overrides (same selector, later)
    const opened = `${WIN} ${TOP} .topbar.search-open .search`;
    const anyWidth = inBlock(block, null).filter((r) => r.selectors.join() === opened);
    expect(anyWidth).toHaveLength(1);
    const { left = "", width = "" } = anyWidth[0]!.decls;
    expect(left).toBe("calc(50% - var(--desktop-inset-right, 0px) / 2)");
    expect(width).toBe("min(560px, calc(100vw - 24px - var(--desktop-inset-right, 0px)))");
    // the last rule with that selector is the any-width one, so it overrides the container's copy
    const lastOpened = block.filter((r) => r.selectors.join() === opened).at(-1);
    expect(lastOpened?.at).toEqual([]);
    expect(block.filter((r) => r.selectors.join() === opened).map((r) => r.at.join())).toEqual(["@container mia-header (max-width: 970px)", ""]);
    // centred by the folded rule's translate(-50%, -50%), in app.css and the container's copy alike
    expect(app.find((r) => r.selectors.join() === `${TOP} .topbar.search-open .search`)?.decls.transform).toBe("translate(-50%, -50%)");
    for (const [w, inset] of [[900, 184], [1000, 184], [1200, 147], [1358, 184], [1100, 230], [700, 184], [1180, 0]] as const) {
      const l = evalLength(left, w, inset), wd = evalLength(width, w, inset);
      expect(l + wd / 2, `${w} px, ${inset} px`).toBeLessThanOrEqual(w - inset - 12);
      expect(l - wd / 2, `${w} px, ${inset} px`).toBeGreaterThanOrEqual(12);
      expect(wd).toBeLessThanOrEqual(560);
    }

    // --- the tabs' bar: opaque, over app.css's translucent rule and its effects' forms
    const bar = inBlock(block, null).find((r) => r.selectors.join() === `${WIN} ${TOP} .topnav`);
    expect(bar?.decls).toEqual({ background: "var(--bg)", "backdrop-filter": "none", "-webkit-backdrop-filter": "none" });
    const translucent = app.filter((r) => r.selectors.some((s) => s.endsWith(`${TOP} .topnav`)) && r.decls.background);
    expect(translucent.length).toBeGreaterThan(1);
    for (const r of translucent) for (const s of r.selectors) expect(specificity(`${WIN} ${TOP} .topnav`), s).toBeGreaterThan(specificity(s));

    // --- a window in the background: the current tab's icon and underline fade, as the sidebar's selection does
    const faded = (sel: string) => block.find((r) => r.selectors.join() === `${WIN}[data-window-active="0"] ${TOP} ${sel}`)?.decls;
    expect(faded(".topnav a.on svg.i")).toEqual({ color: "var(--muted)" });
    expect(faded(".topnav a.on::after")).toEqual({ background: "var(--border-strong)" });

    // --- the header's controls are 36 px high at most in its 48 px (the look after M5d): EN/IT's group 2 px lower than
    // app.css's (its 3 px padding, 38 px), the search's box 4 px lower (its 9 px padding, 40 px), its icon and key hint
    // moved up with it; nothing else of them changes
    const appRule = (sel: string) => app.find((r) => r.at.length === 0 && r.selectors.join() === sel)?.decls ?? {};
    const mine = (sel: string) => inBlock(block, null).find((r) => r.selectors.join() === `${WIN} ${TOP} ${sel}`)?.decls;
    expect(appRule(".seg").padding).toBe("3px");
    expect(appRule(".seg button").padding).toBe("5px 11px");
    expect(mine(".topbar .seg")).toEqual({ padding: "2px", "border-radius": "11px" });
    expect(appRule(".search input").padding).toBe("9px 44px 9px 38px");
    expect(mine(".search input")).toEqual({ "padding-top": "7px", "padding-bottom": "7px" });
    expect(appRule(".search svg.i").top).toBe("10px");
    expect(mine(".search svg.i")).toEqual({ top: "8px" });
    expect(appRule(".search kbd").top).toBe("8px");
    expect(mine(".search kbd")).toEqual({ top: "6px" });

    // --- the app's name beside its mark at any width the header has room for (the look after M5d): over app.css's 860 px
    // rule, which leaves the name to a browser's tab (the window has no title bar text); it gives way first, with an
    // ellipsis, and goes at 399 px of content or less
    const hides = app.filter((r) => r.selectors.includes(".brand b") && r.decls.display === "none");
    expect(hides.map((r) => r.at.join())).toEqual(["@media (max-width: 860px)"]);
    expect(mine(".brand")).toEqual({ flex: "0 1 auto", "min-width": "0" });
    expect(mine(".brand b")).toEqual({ display: "block", "min-width": "0", overflow: "hidden", "text-overflow": "ellipsis", "white-space": "nowrap" });
    expect(specificity(`${WIN} ${TOP} .brand b`)).toBeGreaterThan(specificity(".brand b"));
    for (const r of app.filter((x) => x.selectors.some((s2) => s2.endsWith(".brand")) && x.decls["min-width"])) for (const s2 of r.selectors) expect(specificity(`${WIN} ${TOP} .brand`), s2).toBeGreaterThan(specificity(s2));
    const gone = inBlock(block, "@container mia-header (max-width: 399px)");
    expect(gone.map((r) => [r.selectors.join(), r.decls])).toEqual([[`${WIN} ${TOP} .brand b`, { display: "none" }]]);
    // the container rule comes after the any-width one it overrides (same selector)
    const order = block.filter((r) => r.selectors.join() === `${WIN} ${TOP} .brand b`).map((r) => r.at.join());
    expect(order).toEqual(["", "@container mia-header (max-width: 399px)"]);

    // --- the shell reads the fold from the search's own button too, where the page computes styles, and an open
    // search closes on a resize after which the button is gone, as it does when the media query stops matching
    expect(shellJs).toMatch(/const topFolded = \(query\) => S\.nav === "top" && \(matchMedia\(query\)\.matches\s*\|\| \(query === SEARCH_FOLD && typeof getComputedStyle === "function" && Boolean\(\$\("search-btn"\)\) && getComputedStyle\(\$\("search-btn"\)\)\.display !== "none"\)\);/);
    expect(shellJs).toContain(`window.addEventListener("resize", () => { if (foldOpen("search-btn") && !topFolded(SEARCH_FOLD)) searchOver(false); });`);
    expect(shellJs).toContain(`matchMedia(SEARCH_FOLD).addEventListener("change", (m) => { if (!m.matches && !topFolded(SEARCH_FOLD)) searchOver(false); });`);

    // --- the mia-ui skill tells an app's author about the window
    const skill = read(".claude/skills/mia-ui/SKILL.md");
    const section = skill.slice(skill.indexOf("### In a desktop app's window"));
    expect(section.length).toBeLessThan(skill.length);
    for (const w of ["--desktop-inset-right", "mia-header", "#search-btn", "#topnav", "760 px"]) expect(section, w).toContain(w);
  });
});
