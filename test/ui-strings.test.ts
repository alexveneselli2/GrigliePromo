// The strings the shell reads exist in every language of the app (F-150). The shell falls back to "" for a missing one,
// so nothing fails: the text goes blank (Approvals' "Saved", the foot control's name). Not every app needs every
// string: the module switcher's only with two modules or more, Export's only when a page exports, "Saved" only with a
// write-back. The app's own scripts (public/assets, not the kit's) say which features it uses.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appConfig } from "../src/app.config.js";
import { appModule } from "../src/app/module.js";
import { appMosaic } from "../src/mosaic/sourced.js";

const ASSETS = new URL("../public/assets/", import.meta.url);
// The kit's own scripts; every other .js file in public/assets is the app's
const KIT_SCRIPTS = ["shell.js", "typeahead.js", "history-table.js", "environment.js"];

/** The Strategy environment's strings (D-042, spec 09): public/assets/environment.js and the account menu (envMenu) */
export const ENVIRONMENT_STRINGS = [
  "envLine",
  "envChange",
  "envAddress",
  "envUse",
  "envCancel",
  "envRecent",
  "envNeeded",
  "envChecking",
  "envConnecting",
  "envErrAddress",
  "envErrUnreachable",
  "envErrNotStrategy",
  "envErrBusy",
  "envErrOrigin",
  "envErrFailed",
  "envMenu",
];

/** The embedded Strategy dashboard's strings (kit v0.6, F-248): the shell's viewStrategyDashboard */
export const DASHBOARD_STRINGS = [
  "strategySubtitle",
  "strategyHint",
  "strategyOpen",
  "strategyReload",
  "strategyConnect",
  "strategyReconnect",
  "strategyConnectTitle",
  "strategyConnectBody",
  "strategyConnecting",
  "strategyConnectingBody",
  "strategyBlocked",
  "strategyNone",
];

/** The strings the shell needs, given what the app uses */
export function neededStrings(use: { writeBack: boolean; modules: boolean; exports: boolean; libraryReads?: boolean; topNav?: boolean; environment?: boolean; dashboard?: boolean }): string[] {
  return [
    // every app: the collapse control at the sidebar's foot, and the menu button that opens the sidebar below 860 px
    "sidebarCollapse",
    "sidebarExpand",
    "menu",
    ...(use.writeBack ? ["saved"] : []),
    ...(use.modules ? ["moduleCaption", "moduleKeys", "switchModule"] : []),
    ...(use.exports ? ["export", "exportDone"] : []),
    // an app without Mosaic whose read-only tools read Library: the panel counts their reads (F-168)
    ...(use.libraryReads ? ["reads"] : []),
    // an app under the top menu (D-040, F-222): the account menu's first line and its wrong-account hint
    ...(use.topNav ? ["acctSignedIn", "acctHint"] : []),
    // an app not hosted (D-042, F-224): the welcome page's environment, its refusals and the account menu's item
    ...(use.environment ? ENVIRONMENT_STRINGS : []),
    // an app that embeds a Strategy dashboard (kit v0.6, F-248): its page, the connect card and the login window's states
    ...(use.dashboard ? DASHBOARD_STRINGS : []),
  ];
}

const appScripts = readdirSync(ASSETS)
  .filter((f) => f.endsWith(".js") && !KIT_SCRIPTS.includes(f))
  .map((f) => readFileSync(new URL(f, ASSETS), "utf8"))
  .join("\n");
const use = {
  writeBack: Object.values(appModule.actions ?? {}).some((a) => Boolean(a.writeBack)),
  // a section with a group makes a second module (F-131, F-135)
  modules: /\bgroup:\s*["'`]/.test(appScripts),
  exports: /\bexportButton\(/.test(appScripts),
  libraryReads: !appMosaic() && Boolean(appModule.readTools),
  // the app config asks for the top menu (`nav: "top"`, read by the server as shellNav does)
  topNav: (appConfig as { nav?: unknown }).nav === "top",
  // the environment is offered whenever the app is not hosted, which only its settings say: every app needs its strings
  environment: true,
  // a section whose view is the shell's embedded Strategy dashboard (kit v0.6)
  dashboard: /\bviewStrategyDashboard\b/.test(appScripts),
};
const shellJs = readFileSync(new URL("shell.js", ASSETS), "utf8");

describe("the shell's strings", () => {
  it("are listed by need: three for every app, the rest only with the feature", () => {
    expect(neededStrings({ writeBack: false, modules: false, exports: false })).toEqual(["sidebarCollapse", "sidebarExpand", "menu"]);
    expect(neededStrings({ writeBack: true, modules: true, exports: true })).toHaveLength(9);
    expect(neededStrings({ writeBack: false, modules: false, exports: false, libraryReads: true })).toEqual(["sidebarCollapse", "sidebarExpand", "menu", "reads"]);
  });

  it("the embedded dashboard needs its strings, each one read by the shell", () => {
    const base = ["sidebarCollapse", "sidebarExpand", "menu"];
    expect(neededStrings({ writeBack: false, modules: false, exports: false, dashboard: true })).toEqual([...base, ...DASHBOARD_STRINGS]);
    for (const k of DASHBOARD_STRINGS) expect(shellJs, k).toMatch(new RegExp(`\\bui\\.${k}\\b`));
  });

  it("the top menu needs the account's two strings", () => {
    const base = ["sidebarCollapse", "sidebarExpand", "menu"];
    expect(neededStrings({ writeBack: false, modules: false, exports: false, topNav: true })).toEqual([...base, "acctSignedIn", "acctHint"]);
    expect(neededStrings({ writeBack: false, modules: false, exports: false, topNav: false })).toEqual(base);
    expect(neededStrings({ writeBack: true, modules: true, exports: true, libraryReads: true, topNav: true })).toHaveLength(12);
    // the shell reads both, and only for the top menu's account button and menu
    for (const k of ["acctSignedIn", "acctHint"]) expect(shellJs, k).toMatch(new RegExp(`\\bui\\.${k}\\b`));
    // an app under the top menu needs them in every language (the test below); one under the sidebar needs neither
    expect(neededStrings({ ...use, topNav: false })).not.toContain("acctHint");
  });

  it.each(appConfig.languages)("are all in the app's %s strings", (lang) => {
    const ui = (appConfig.ui as Record<string, Record<string, unknown>>)[lang] ?? {};
    const missing = neededStrings(use).filter((k) => typeof ui[k] !== "string" || !(ui[k] as string).trim());
    expect(missing, `add these to appConfig.ui.${lang}: the shell shows them`).toEqual([]);
  });
});
