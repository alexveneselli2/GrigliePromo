// The shell and the app's pages share one page (F-118, F-150): public/assets/shell.js and the app's classic scripts
// (views.js, and any other file of the app's that is not an ES module) declare their top-level names in one global
// scope, so a `const` of the same name stops the whole of the app's script and a `function` of the same name silently
// replaces the shell's. And an app with one module keeps the sidebar it had: with no group, the HTML of kit v0.5's
// shell; with every section in one group, the HTML of F-131's (F4), the first shell with groups (F-135's gate, from
// the session's sidebar-compare.mjs, now a test with its fixture).
import { readdirSync, readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const ASSETS = new URL("../public/assets/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, ASSETS), "utf8");

/** The names a classic script declares at its top level (a declaration at the start of a line) */
export function topLevelNames(code: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(/^(?:async\s+)?(?:function\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var|class)\s+([A-Za-z_$][\w$]*))/gm)) out.add((m[1] ?? m[2])!);
  return [...out].sort();
}

/** An ES module (loaded with import()) has its own scope: it cannot clash with the shell */
const isModule = (code: string) => /^export\s/m.test(code);

describe("the shell's global names", () => {
  const shell = topLevelNames(read("shell.js"));

  it("are read from shell.js", () => {
    expect(shell).toContain("renderSidebar");
    expect(shell).toContain("fitFacts");
    expect(topLevelNames("const a = 1;\n  const inner = 2;\nfunction b() {}\nasync function c() {}\nlet d;\nclass E {}")).toEqual(["E", "a", "b", "c", "d"]);
  });

  it("are not declared again by any classic script of the app's in public/assets (F-118)", () => {
    const clashes = readdirSync(ASSETS)
      .filter((f) => f.endsWith(".js") && f !== "shell.js")
      .flatMap((f) => {
        const code = read(f);
        if (isModule(code)) return [];
        return topLevelNames(code).filter((n) => shell.includes(n)).map((n) => `${f}: ${n}`);
      });
    expect(clashes, "rename these in the app's script: the shell declares them").toEqual([]);
  });

  it("avoid the plain words an app's page would use for its own (F-150)", () => {
    const plain = ["store", "keep", "modules", "narrow", "data", "list", "rows", "items", "state", "config", "user", "page", "view", "cache"];
    expect(shell.filter((n) => plain.includes(n))).toEqual([]);
  });
});

describe("the sidebar of an app with one module (F-135)", () => {
  const fixture = JSON.parse(readFileSync(new URL("./fixtures/sidebar-one-module.json", import.meta.url), "utf8")) as Record<"noGroup" | "oneGroup", { sidebar: string; bell: string }>;
  const UI = { navMain: "Main", navApprovals: "Drafts", navAudit: "Audit", navGovernance: "Governance", checkTitle: "Identity check", home: "Home", stores: "Stores", plan: "Plan", grp: "Group" };
  const draw = (sections: unknown[]) => {
    const els: Record<string, unknown> = {};
    const el = () => ({ innerHTML: "", title: "", classList: { toggle() {} }, setAttribute() {}, style: { setProperty() {} }, querySelectorAll: () => [] });
    const ctx = createContext({ document: { getElementById: (id: string) => (els[id] ??= el()) }, sessionStorage: { getItem: () => null, setItem() {} }, localStorage: { getItem: () => null, setItem() {} } });
    return runInContext(
      `${read("shell.js")}
;S.ui = ${JSON.stringify(UI)};
S.route = { name: "stores" }; S.drafts = [{ status: "pending" }, { status: "pending" }];
Shell.sections = ${JSON.stringify(sections)}; Shell.records = {};
renderSidebar(); ({ sidebar: document.getElementById("sidebar").innerHTML, bell: document.getElementById("bell").innerHTML })`,
      ctx,
    ) as { sidebar: string; bell: string };
  };

  it("with no group, draws exactly kit v0.5's sidebar", () => {
    expect(draw([{ name: "home", icon: "home", label: "home" }, { name: "stores", icon: "tag", label: "stores" }, { name: "plan", icon: "chart", label: "plan" }])).toEqual(fixture.noGroup);
  });

  it("with every section in one group, draws exactly F-131's sidebar (no switcher)", () => {
    const html = draw([{ name: "home", icon: "home", label: "home", group: "grp" }, { name: "stores", icon: "tag", label: "stores", group: "grp" }]);
    expect(html).toEqual(fixture.oneGroup);
    expect(html.sidebar).not.toContain("modbtn");
  });
});
