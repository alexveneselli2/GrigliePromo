// The template stays generic (H4, D-013): no name that belongs to the app may appear in the template's files.
// The app's names come from its own files: src/app.config.ts, the SQL of its golden questions (the quoted model and
// column names, and text values) and its domain skills. A failure names the file and the word: move that content to
// src/app.config.ts, src/app/ or the domain skill, or make the template read the name from the app config.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appConfig } from "../src/app.config.js";
import { ME } from "../src/approvals/email.js";
import { loadGolden } from "../src/evals/golden.js";
import { appModels, appMosaic } from "../src/mosaic/sourced.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// The template's files. The app's code goes in src/app.config.ts and src/app/; its pages in public/assets/views.js and
// views.css (and any other file of its own in public/assets/), which the shell loads.
const TEMPLATE = [
  "src",
  "scripts",
  "public/index.html",
  "public/welcome.html",
  "public/check.html",
  "public/assets/app.css",
  "public/assets/shell.js",
  "public/assets/typeahead.js",
  "public/assets/history-table.js",
  "public/assets/history-table.d.ts",
  "public/assets/environment.js",
  "vitest.config.ts",
  // the skills that must name nothing of an app; mia-new-app, kit-harvest, render-deploy and strategy-mcp-auth name the
  // kit's reference app on purpose, as its worked example
  ".claude/skills/mia-ui",
  ".claude/skills/docker-deploy",
  // the Library REST skill (F-163, F-164): written from the first app that read Strategy's metadata, for any app
  ".claude/skills/strategy-rest-api",
  ".claude/skills/mia-new-app/assets/versioned-table.sql",
  "runtime-skills/mosaic-analyst",
  // the desktop app's window and its page bridge (F-229): the app's name comes from the program's executable, never
  // from the source
  "portable/desktop",
  // the Windows program (F-229): its name is the executable's, given by the builder from the app config
  "portable/windows",
  // the package's launcher (F-229, T145): the app's name comes from the app config
  "portable/start.mjs",
  // the installer's script (F-229, T146): the app's name, slug and program come from the builder's defines
  "portable/installer.nsi",
  // the single exe's script (F-229, T147): the app's name, slug, program and build come from the builder's defines
  "portable/launcher.nsi",
  // the desktop-app skill, its Windows half (F-229, T149): it names the sister app it came from, never this one
  ".claude/skills/desktop-app",
  // the demo-video toolkit and its skill (kit v0.6): the app's own scenes and cards live in its own places
  "demo-video",
  ".claude/skills/demo-video",
];
const APP = ["src/app.config.ts", "src/app"];
// Text files by their extension, and the container's files by their name (kit v0.5.2: the docker-deploy skill's assets)
const TEXT = /(\.(ts|js|html|css|md|sql|sh|cs|csproj|manifest|config|mjs|nsi)|(^|\/)Dockerfile|(^|\/)\.dockerignore)$/;
// Column names that are plain words the template also uses for itself, such as the id of a page element
const COMMON_WORDS = ['"status"'];
// Words the template owns: "me" is the kit's email recipient for the signed-in person (src/approvals/email.ts), so a
// test user called "me" does not leak when the template names that recipient
const KIT_WORDS = [`"${ME}"`, `'${ME}'`];

function files(path: string): string[] {
  const full = join(ROOT, path);
  if (APP.includes(path)) return [];
  // the toolkit's installed packages and its recordings are not the template's text
  if (/(^|\/)(node_modules|frames|clips|vault|vault-restored-[^/]*)$/.test(path)) return [];
  if (statSync(full).isFile()) return TEXT.test(path) ? [path] : [];
  return readdirSync(full).flatMap((name) => files(join(path, name)));
}

/** What gives the app away: each entry is the exact text searched for. */
function appNames(): string[] {
  const names = new Set<string>([
    appConfig.id,
    appConfig.name,
    ...Object.values(appConfig.ui).map((ui) => ui.appName),
    appConfig.oauthClientName,
    appConfig.keychainService,
    appConfig.cookiePrefix,
    ...(appMosaic() ? [appMosaic()!.project] : []),
    ...appModels(),
    ...appConfig.brand.line.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 5),
    ...Object.values(appConfig.testUsers).map((u) => u.strategyUser),
    ...Object.keys(appConfig.testUsers).flatMap((id) => [`"${id}"`, `'${id}'`]),
    ...(appConfig.runtimeSkills as readonly string[]).filter((s) => s !== "mosaic-analyst"),
  ]);
  for (const q of loadGolden().questions) for (const n of sqlNames(q.sql)) names.add(n);
  return [...names].filter((n) => !COMMON_WORDS.includes(n) && !KIT_WORDS.includes(n));
}

/**
 * The names a golden query gives away: its quoted columns and models, and its text values of 4 characters or more.
 * A value that is one lowercase word ('import', 'edit') is looked for with its quotes (F-130): bare, the English word
 * is everywhere in the template's code.
 */
export function sqlNames(sql: string): string[] {
  const out: string[] = [];
  for (const m of sql.matchAll(/"([^"]+)"/g)) out.push(`"${m[1]}"`);
  for (const m of sql.matchAll(/'([^']+)'/g)) {
    const v = m[1]!;
    if (v.length < 4 || /^[\d\s.,:/-]+$/.test(v)) continue;
    out.push(/^[a-z]+$/.test(v) ? `'${v}'` : v);
  }
  return out;
}

describe("a golden query's names", () => {
  it("are its quoted names and its text values; a one-word lowercase value keeps its quotes (F-130)", () => {
    expect(sqlNames(`SELECT "a b" FROM "M" WHERE "k" = 'import' AND "s" = 'Roma Centro' AND "d" >= '2026-11-01' AND "c" = 'ab'`)).toEqual([
      '"a b"',
      '"M"',
      '"k"',
      '"s"',
      '"d"',
      '"c"',
      "'import'",
      "Roma Centro",
    ]);
  });
});

describe("the template holds no name of the app", () => {
  const names = appNames();
  const scanned = TEMPLATE.flatMap(files);

  it("has names to look for, and files to look in", () => {
    // An app without a Mosaic model (F-158) has no project, model or golden SQL to give away: its id, names, Keychain
    // service, cookie prefix, brand, test users and domain skill are still there
    expect(names.length).toBeGreaterThanOrEqual(appMosaic() ? 9 : 5);
    expect(scanned.length).toBeGreaterThan(15);
  });

  it("looks in the container's files too: the scripts, the Dockerfile and .dockerignore (kit v0.5.2)", () => {
    const docker = scanned.filter((f) => f.includes("docker-deploy")).map((f) => f.split("/").at(-1)).sort();
    expect(docker).toEqual([".dockerignore", "DEPLOY.md", "Dockerfile", "SKILL.md", "deploy.sh", "docker-entrypoint.sh", "package.sh"]);
  });

  it.each(TEMPLATE)("%s", (path) => {
    const found = files(path).flatMap((file) => {
      const text = readFileSync(join(ROOT, file), "utf8");
      return names.filter((n) => text.includes(n)).map((n) => `${relative(".", file)}: ${n}`);
    });
    expect(found, "app-specific names in template files: move them to the app's own files").toEqual([]);
  });
});


describe("the desktop app's template files", () => {
  // M5d's files join the scan as each task brings them (F-229): the bridge (T140); the Windows look, the program's
  // sources, start.mjs, the installer's and the launcher's scripts and the desktop-app skill come with their tasks, and
  // this case grows by adding them, never by dropping one
  it("are scanned: the program's sources, the bridge and the Windows look, the launcher, the skill", () => {
    const scanned = TEMPLATE.flatMap(files);
    expect(scanned).toEqual(
      expect.arrayContaining([
        "portable/desktop/bridge.js",
        "portable/desktop/windows.css",
        ...["Chrome", "Dialogs", "Env", "MainForm", "Native", "Policy", "Program", "QuickAsk", "Server", "SettingsForm", "Tray"].map((f) => `portable/windows/${f}.cs`),
        "portable/windows/MiaDesktop.csproj",
        "portable/windows/app.manifest",
        "portable/windows/App.config",
        "portable/windows/tests/PolicyTests.cs",
        "portable/windows/tests/PolicyTests.csproj",
        "portable/start.mjs",
        "portable/installer.nsi",
        "portable/launcher.nsi",
        ".claude/skills/desktop-app/SKILL.md",
      ]),
    );
  });
});

describe("the docker-deploy skill's scripts (kit v0.5.2)", () => {
  // An app copies them to its root and runs them as they are: a copy that lost its mode fails at "./deploy.sh"
  it.skipIf(process.platform === "win32").each(["deploy.sh", "package.sh", "docker-entrypoint.sh"])("%s is executable", (name) => {
    expect(statSync(join(ROOT, ".claude/skills/docker-deploy/assets", name)).mode & 0o111).not.toBe(0);
  });
});
