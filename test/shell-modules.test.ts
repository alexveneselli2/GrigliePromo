// The shell's modules (F-135): a module is a sidebar group; the pure functions behind the switcher, the record tabs, the
// search's order and the Alt+digit keys, run from public/assets/shell.js itself in a vm context (it touches no page at
// load). An app with one module keeps the sidebar, the tabs and the search exactly as before.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Section = { name: string; icon?: string; label?: string; group?: string; shared?: boolean };
type Records = Record<string, { section: string }>;
type Tab = { key: string; kind: string; id: string };
type Module = { key: string; sections: string[] };
type Shell = {
  modulesOf(sections: Section[]): Module[];
  moduleOfRoute(route: { name: string; arg?: string }, sections: Section[], records: Records): string | null;
  moduleTarget(key: string, modules: Module[], lastPage: Record<string, string>, lastSection: Record<string, string>, tabs: Tab[]): string | null;
  tabsOfModule(key: string, tabs: Tab[], sections: Section[], records: Records): Tab[];
  groupHits<H extends { group?: string }>(hits: H[], current: string, modules: Module[]): (H | { heading: string })[];
  moduleKey(e: { altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; code?: string }, modules: Module[]): string | null;
  moduleListHtml(mods: Module[], current: string, ui: Record<string, string>, purposeOf?: (key: string) => string, iconOf?: (m: Module) => string): string;
  sideToggleState(mini: boolean, ui: Record<string, string>, key: string): { chev: string; text: string; label: string; expanded: boolean };
};

const code = readFileSync(new URL("../public/assets/shell.js", import.meta.url), "utf8");
const shell = runInContext(`${code}\n;({ modulesOf, moduleOfRoute, moduleTarget, tabsOfModule, groupHits, moduleKey, moduleListHtml, sideToggleState })`, createContext({})) as Shell;

const ONE: Section[] = [{ name: "home" }, { name: "stores" }, { name: "plan" }];
const TWO: Section[] = [
  { name: "list" },
  { name: "add" },
  { name: "people", shared: true },
  { name: "mine", group: "navSecond" },
  { name: "all", group: "navSecond" },
];
const RECORDS: Records = { item: { section: "list" }, deal: { section: "mine" }, person: { section: "all" } };
const tab = (kind: string, id: string): Tab => ({ key: `${kind}:${id}`, kind, id });

describe("modules", () => {
  it("an app with no group has one module, every section in it", () => {
    expect(shell.modulesOf(ONE)).toEqual([{ key: "navMain", sections: ["home", "stores", "plan"] }]);
  });
  it("the sections with no group are the first module; a shared section belongs to none", () => {
    expect(shell.modulesOf(TWO)).toEqual([
      { key: "navMain", sections: ["list", "add"] },
      { key: "navSecond", sections: ["mine", "all"] },
    ]);
  });
  it("a route's module is its section's, a record's its section's; a shared page has none", () => {
    expect(shell.moduleOfRoute({ name: "add" }, TWO, RECORDS)).toBe("navMain");
    expect(shell.moduleOfRoute({ name: "all" }, TWO, RECORDS)).toBe("navSecond");
    expect(shell.moduleOfRoute({ name: "deal", arg: "D1" }, TWO, RECORDS)).toBe("navSecond");
    expect(shell.moduleOfRoute({ name: "item", arg: "I1" }, TWO, RECORDS)).toBe("navMain");
    expect(shell.moduleOfRoute({ name: "people" }, TWO, RECORDS)).toBeNull();
    expect(shell.moduleOfRoute({ name: "approvals" }, TWO, RECORDS)).toBeNull();
    expect(shell.moduleOfRoute({ name: "audit" }, TWO, RECORDS)).toBeNull();
  });
});

describe("switching module", () => {
  const mods = shell.modulesOf(TWO);
  it("goes to the module's last section", () => {
    expect(shell.moduleTarget("navSecond", mods, {}, { navSecond: "all" }, [])).toBe("#/all");
    expect(shell.moduleTarget("navSecond", mods, { navSecond: "#/all" }, {}, [])).toBe("#/all");
  });
  it("goes back to a record while its tab is open, else to the module's last section", () => {
    const open = [tab("deal", "D 1")];
    expect(shell.moduleTarget("navSecond", mods, { navSecond: "#/deal/D%201" }, { navSecond: "mine" }, open)).toBe("#/deal/D%201");
    expect(shell.moduleTarget("navSecond", mods, { navSecond: "#/deal/D%201" }, { navSecond: "all" }, [])).toBe("#/all");
  });
  it("goes to the first section with nothing remembered, or a remembered section the module no longer has", () => {
    expect(shell.moduleTarget("navSecond", mods, {}, {}, [])).toBe("#/mine");
    expect(shell.moduleTarget("navMain", mods, { navMain: "#/gone" }, { navMain: "gone" }, [])).toBe("#/list");
    expect(shell.moduleTarget("navThird", mods, {}, {}, [])).toBeNull();
  });
});

describe("record tabs", () => {
  const tabs = [tab("item", "I1"), tab("deal", "D1"), tab("person", "P1")];
  it("show the current module's records only, the others kept", () => {
    expect(shell.tabsOfModule("navMain", tabs, TWO, RECORDS).map((t) => t.key)).toEqual(["item:I1"]);
    expect(shell.tabsOfModule("navSecond", tabs, TWO, RECORDS).map((t) => t.key)).toEqual(["deal:D1", "person:P1"]);
  });
  it("show every record in an app with one module", () => {
    const records: Records = { item: { section: "stores" }, deal: { section: "plan" } };
    expect(shell.tabsOfModule("navMain", [tab("item", "I1"), tab("deal", "D1")], ONE, records)).toHaveLength(2);
  });
});

describe("the top bar's search", () => {
  const mods = shell.modulesOf(TWO);
  const hits = [{ label: "a", group: "navMain" }, { label: "b", group: "navSecond" }, { label: "c" }, { label: "d", group: "navSecond" }];
  it("lists the current module's hits first, then each other module's under its name", () => {
    expect(shell.groupHits(hits, "navSecond", mods)).toEqual([{ label: "b", group: "navSecond" }, { label: "c" }, { label: "d", group: "navSecond" }, { heading: "navMain" }, { label: "a", group: "navMain" }]);
    expect(shell.groupHits(hits, "navMain", mods)).toEqual([{ label: "a", group: "navMain" }, { label: "c" }, { heading: "navSecond" }, { label: "b", group: "navSecond" }, { label: "d", group: "navSecond" }]);
  });
  it("keeps the hits as they come in an app with one module", () => {
    expect(shell.groupHits(hits, "navMain", shell.modulesOf(ONE))).toEqual(hits);
  });
});

describe("Alt (⌥) + digit (CS-D-042)", () => {
  const mods = shell.modulesOf(TWO);
  it("switches to the nth module", () => {
    expect(shell.moduleKey({ altKey: true, code: "Digit1" }, mods)).toBe("navMain");
    expect(shell.moduleKey({ altKey: true, code: "Digit2" }, mods)).toBe("navSecond");
  });
  it("leaves every other key alone: no Alt, Alt with ⌘ or Ctrl (the browser's tab keys), a module that does not exist, one module", () => {
    expect(shell.moduleKey({ code: "Digit1" }, mods)).toBeNull();
    expect(shell.moduleKey({ altKey: true, metaKey: true, code: "Digit1" }, mods)).toBeNull();
    expect(shell.moduleKey({ altKey: true, ctrlKey: true, code: "Digit1" }, mods)).toBeNull();
    expect(shell.moduleKey({ altKey: true, code: "Digit3" }, mods)).toBeNull();
    expect(shell.moduleKey({ altKey: true, code: "KeyA" }, mods)).toBeNull();
    expect(shell.moduleKey({ altKey: true, code: "Digit1" }, shell.modulesOf(ONE))).toBeNull();
  });
});

describe("the module list (UX batch 4)", () => {
  const mods = shell.modulesOf(TWO);
  const ui = { navMain: "Main", navSecond: "Second", moduleKeys: "{first}–{last} switch from anywhere" };
  const purposes: Record<string, string> = { navMain: "What the first module is for", navSecond: "And <the second>" };
  const html = shell.moduleListHtml(mods, "navSecond", ui, (k) => purposes[k] ?? "", () => "board");
  const items = html.split("<button").slice(1);
  it("gives each module its name, its one-line purpose and its key, in order", () => {
    expect(items).toHaveLength(2);
    expect(items[0]).toContain("<b>Main</b>");
    expect(items[0]).toContain("<small>What the first module is for</small>");
    expect(items[0]).toContain("<kbd>Alt+1</kbd>");
    expect(items[1]).toContain("<kbd>Alt+2</kbd>");
    expect(items[1]).toContain("And &lt;the second&gt;");
  });
  it("ticks the current module, a radio item of a menu", () => {
    expect(items[1]).toContain('class="on"');
    expect(items[1]).toContain('aria-checked="true"');
    expect(items[0]).toContain('aria-checked="false"');
    expect(html.match(/class="tick"/g)).toHaveLength(2);
  });
  it("ends with how to switch from anywhere, the keys as the platform writes them", () => {
    expect(html).toContain('<div class="modlist-foot">Alt+1–Alt+2 switch from anywhere</div>');
    expect(shell.moduleListHtml(mods, "navMain", { navMain: "Main", navSecond: "Second" })).not.toContain("modlist-foot");
  });
  it("is the same at any number of modules: one item each", () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ name: `s${i}`, group: i ? `navG${i}` : undefined }));
    expect(shell.moduleListHtml(shell.modulesOf(six), "navG3", {}).split("<button").length - 1).toBe(6);
  });
});

describe("the collapse control at the sidebar's foot (UX batch 4)", () => {
  const ui = { sidebarCollapse: "Collapse sidebar", sidebarExpand: "Expand sidebar" };
  it("open: « with its name and key; the sidebar expanded", () => {
    expect(shell.sideToggleState(false, ui, "Ctrl+\\")).toEqual({ chev: "«", text: "Collapse sidebar", label: "Collapse sidebar (Ctrl+\\)", expanded: true });
  });
  it("collapsed: » named for what it does now", () => {
    expect(shell.sideToggleState(true, ui, "Ctrl+\\")).toEqual({ chev: "»", text: "Collapse sidebar", label: "Expand sidebar (Ctrl+\\)", expanded: false });
  });
});
