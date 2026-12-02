// The portable builder's pure parts (scripts/portable.ts, D-041, D-044): which committed files go into the package, how a
// setting is written into its settings.env so that dotenv reads it back unchanged, the command line's options, the PE
// checks of the Windows program and the program-alone build (F-229), the Windows modes (--win, --variant), the
// installer's script with the window program and its compile check on a dummy payload (T146), the single exe's script,
// its folder key, path budget and file name (T147), the server's stop under a desktop host (the launcher's stdin
// and main.ts's SIGTERM, T145), and PORTABLE.md, the single exe's README and the window's Help (T148). Importing the
// script must not build anything: its main runs only when the script itself is the program (process.argv[1]). Nothing
// here needs Docker.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { describe, expect, it } from "vitest";
import { exeFileName, hostOnly, identity, nsisCheck, options, pathBudget, payloadHash, peInfo, quoted, underHome, unpackKey, wanted } from "../scripts/portable.js";
import { appConfig } from "../src/app.config.js";

describe("the portable package's files (wanted)", () => {
  it("takes what the server needs: the manifest with its lock, the pages, the runtime skills, the golden questions", () => {
    for (const p of [
      "package.json",
      "package-lock.json",
      "public/index.html",
      "public/welcome.html",
      "public/assets/app.css",
      "public/assets/shell.js",
      "runtime-skills/mosaic-analyst/SKILL.md",
      "evals/golden-questions.yaml",
      "src/config.ts",
      "src/web/main.ts",
      "src/app.config.ts",
      "src/app/module.ts",
    ]) {
      expect(wanted(p), p).toBe(true);
    }
  });

  it("never takes local fixtures, tests or the developer tools", () => {
    for (const p of [
      "src/app/fixtures/library/search.json",
      "src/app/fixtures/README.md",
      "src/app/module.test.ts",
      "src/web/server.test.ts",
      "test/server.test.ts",
      "test/fake-mosaic.ts",
      "src/dev/keychain.ts",
      "src/dev/stored-login.ts",
      "src/app/video/scenes.mjs",
      "src/app/video/cards.json",
    ]) {
      expect(wanted(p), p).toBe(false);
    }
  });

  it("never takes the build's own files, the secrets, the data folder or anything outside its places", () => {
    for (const p of [
      ".env.local",
      "var/audit.jsonl",
      "db/schema.sql",
      "scripts/portable.ts",
      "portable/start.mjs",
      "evals/reports/run.json",
      "docs/findings.md",
      "CLAUDE.md",
      "tsconfig.json",
      "demo-video/record.mjs",
      "demo-video/frames/ask/000001.jpg",
    ]) {
      expect(wanted(p), p).toBe(false);
    }
  });

  it("leaves out Finder's copies and .DS_Store, even in the places it takes", () => {
    expect(wanted("public/assets/app 2.css")).toBe(false);
    expect(wanted("src/web/server 2.ts")).toBe(false);
    expect(wanted("public/.DS_Store")).toBe(false);
    expect(wanted("runtime-skills/.DS_Store")).toBe(false);
  });
});

describe("a setting written into settings.env (quoted)", () => {
  const readBack = (v: string) => dotenv.parse(`K=${quoted(v)}\n`).K;

  it("writes a plain value bare, and dotenv reads it back", () => {
    for (const v of ["https://env.example.com/MicroStrategyLibrary", "3010", "claude-sonnet-5-5", "2.5", "sk-test_ABC-123"]) {
      expect(quoted(v)).toBe(v);
      expect(readBack(v)).toBe(v);
    }
  });

  it("puts a value with a space, #, a double quote, a backquote or a backslash in single quotes, read back unchanged", () => {
    for (const v of ["two words", "a#b", 'say "hi"', "a`b", "C:\\Users\\data", "x \\n y"]) {
      expect(quoted(v)).toBe(`'${v}'`);
      expect(readBack(v)).toBe(v);
    }
  });

  it("puts a value with an apostrophe (and no double quote or backslash) in double quotes, read back unchanged", () => {
    for (const v of ["it's", "l'ambiente di prova", "a'b#c"]) {
      expect(quoted(v)).toBe(`"${v}"`);
      expect(readBack(v)).toBe(v);
    }
  });

  it("refuses a value that holds both quote kinds, or an apostrophe with a backslash", () => {
    expect(() => quoted(`it's "quoted"`)).toThrow(/both quote kinds/);
    expect(() => quoted("it's C:\\data")).toThrow(/both quote kinds/);
  });
});

/** A hand-made Windows program's headers: an MZ stub, the PE signature, the COFF header, an optional header (PE32+ or
 *  PE32) with its data directories, one section holding a resource directory with `named` named entries, then `ids`. */
function fakePe(o: { machine: number; subsystem: number; plus: boolean; named?: number; ids: number[]; noResources?: boolean }): Buffer {
  const b = Buffer.alloc(0x600);
  b.writeUInt16LE(0x5a4d, 0);
  const pe = 0x80;
  b.writeUInt32LE(pe, 0x3c);
  b.writeUInt32LE(0x4550, pe);
  b.writeUInt16LE(o.machine, pe + 4);
  b.writeUInt16LE(1, pe + 6);
  const dirsAt = o.plus ? 112 : 96;
  const optionalSize = dirsAt + 16 * 8;
  b.writeUInt16LE(optionalSize, pe + 20);
  const opt = pe + 24;
  b.writeUInt16LE(o.plus ? 0x20b : 0x10b, opt);
  b.writeUInt16LE(o.subsystem, opt + 68);
  const rva = 0x2000;
  if (!o.noResources) b.writeUInt32LE(rva, opt + dirsAt + 2 * 8);
  // One section, .rsrc: virtual address 0x2000, 0x200 bytes at file offset 0x400
  const sh = opt + optionalSize;
  b.write(".rsrc", sh, "latin1");
  b.writeUInt32LE(0x200, sh + 8);
  b.writeUInt32LE(rva, sh + 12);
  b.writeUInt32LE(0x200, sh + 16);
  b.writeUInt32LE(0x400, sh + 20);
  const root = 0x400;
  const named = o.named ?? 0;
  b.writeUInt16LE(named, root + 12);
  b.writeUInt16LE(o.ids.length, root + 14);
  // A named entry's first field is an offset to its name with the high bit set: never taken for a type ID
  for (let k = 0; k < named; k++) b.writeUInt32LE(0x80000100 + k * 0x10, root + 16 + k * 8);
  o.ids.forEach((id, k) => b.writeUInt32LE(id, root + 16 + (named + k) * 8));
  return b;
}

describe("the Windows program's PE checks (peInfo, F-229)", () => {
  it("peInfo reads a Windows program's processor, subsystem and resource types", () => {
    // The program as the builder wants it: x64, the GUI subsystem, the icon (3, 14), the version (16), the manifest (24)
    expect(peInfo(fakePe({ machine: 0x8664, subsystem: 2, plus: true, ids: [3, 14, 16, 24] }))).toEqual({ machine: 0x8664, subsystem: 2, resources: [3, 14, 16, 24] });
    // A named type first (a WebView2 or .NET resource, say): only the IDs after it are the types
    expect(peInfo(fakePe({ machine: 0x8664, subsystem: 2, plus: true, named: 2, ids: [3, 16] })).resources).toEqual([3, 16]);
    // A console program, and one for ARM64: told apart by the fields the builder checks
    expect(peInfo(fakePe({ machine: 0x8664, subsystem: 3, plus: true, ids: [16] })).subsystem).toBe(3);
    expect(peInfo(fakePe({ machine: 0xaa64, subsystem: 2, plus: true, ids: [3] })).machine).toBe(0xaa64);
    // A 32-bit program (PE32, as NSIS's stub is): its data directories sit 16 bytes earlier, still read right
    expect(peInfo(fakePe({ machine: 0x14c, subsystem: 2, plus: false, ids: [3, 14, 16, 24] }))).toEqual({ machine: 0x14c, subsystem: 2, resources: [3, 14, 16, 24] });
    // No resource directory: no types, so the builder names every missing one
    expect(peInfo(fakePe({ machine: 0x8664, subsystem: 2, plus: true, ids: [3], noResources: true })).resources).toEqual([]);
  });

  it("refuses a file that is not a Windows program", () => {
    expect(() => peInfo(Buffer.from("#!/bin/sh\necho not a program\n".padEnd(0x100, " ")))).toThrow(/no MZ header/);
    const noPe = fakePe({ machine: 0x8664, subsystem: 2, plus: true, ids: [] });
    noPe.writeUInt32LE(0, 0x80);
    expect(() => peInfo(noPe)).toThrow(/no PE header/);
    expect(() => peInfo(Buffer.alloc(4))).toThrow(/no MZ header/);
  });
});

describe("the builder's options and the program alone (--host-only, F-229)", () => {
  const home = "/Users/someone";

  it("builds the package by default, on the app's port, into the packages folder under the home folder", () => {
    const slug = appConfig.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    expect(options([], home)).toMatchObject({ port: 3000, out: `${home}/${slug}-packages`, hostOnly: false });
    expect(options(["--port", "3020", "--out", "/elsewhere/pkgs"], home)).toMatchObject({ port: 3020, out: "/elsewhere/pkgs", hostOnly: false });
    expect(() => options(["--port", "70000"], home)).toThrow(/--port/);
  });

  it("the program alone is built with no settings and no package", () => {
    // --host-only needs an --out of its own, under the home folder (Colima shares only it): never the person's packages
    expect(() => options(["--host-only"], home)).toThrow(/--host-only needs an --out/);
    expect(() => options(["--host-only", "--out", "/private/tmp/check"], home)).toThrow(/under the home folder/);
    expect(() => options(["--host-only", "--out", home], home)).toThrow(/under the home folder/);
    expect(options(["--host-only", "--out", `${home}/pkgs/.check`], home)).toMatchObject({ out: `${home}/pkgs/.check`, hostOnly: true });

    // The build gets a work folder and gives back the program's folder; what lands in --out is that folder alone,
    // named after the app, in place of an older one, with nothing of the work folder left
    const out = mkdtempSync(join(tmpdir(), "host-only-"));
    try {
      mkdirSync(join(out, appConfig.name));
      writeFileSync(join(out, appConfig.name, "old.txt"), "an older build");
      const seen: string[][] = [];
      const made = hostOnly(out, appConfig.name, "2026-12-01-abc1234", (work, name, version) => {
        seen.push([...readdirSync(work), name, version]);
        const host = join(work, "host-out");
        mkdirSync(join(host, "desktop"), { recursive: true });
        for (const f of [`${name}.exe`, `${name}.exe.config`, "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll", "desktop/bridge.js", "desktop/windows.css"]) writeFileSync(join(host, f), "");
        return host;
      });
      // The build saw an empty work folder: no sources staged, no settings.env, no package
      expect(seen).toEqual([[appConfig.name, "2026-12-01-abc1234"]]);
      expect(made).toBe(join(out, appConfig.name));
      expect(readdirSync(out)).toEqual([appConfig.name]);
      expect(readdirSync(made).sort()).toEqual([`${appConfig.name}.exe`, `${appConfig.name}.exe.config`, "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll", "desktop"].sort());
      expect(existsSync(join(made, "old.txt"))).toBe(false);
      expect(statSync(out).isDirectory()).toBe(true);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }

    // A failed build leaves nothing behind, not even its work folder
    const out2 = mkdtempSync(join(tmpdir(), "host-only-"));
    try {
      expect(() => hostOnly(out2, appConfig.name, "v", () => { throw new Error("dotnet build failed"); })).toThrow(/dotnet build failed/);
      expect(readdirSync(out2)).toEqual([]);
    } finally {
      rmSync(out2, { recursive: true, force: true });
    }

    // The builder's own order (read from its text: main cannot run here): the program-alone branch returns before any
    // setting is read from .env.local or any source is listed for the package
    const main = readFileSync(new URL("../scripts/portable.ts", import.meta.url), "utf8").split("async function main()")[1]!;
    const branch = main.indexOf("if (o.hostOnly)");
    expect(branch).toBeGreaterThan(0);
    expect(main.indexOf("return;", branch)).toBeLessThan(main.indexOf("settingsText("));
    expect(main.indexOf("return;", branch)).toBeLessThan(main.indexOf('"ls-files"'));
    expect(main.indexOf("settingsText(")).toBeGreaterThan(branch);
    // And the .NET container is given the program's sources and an empty output folder only, the name and version as
    // environment variables, never in the shell's text
    const build = readFileSync(new URL("../scripts/portable.ts", import.meta.url), "utf8").split("function windowsApp(")[1]!.split("\n}\n")[0]!;
    expect(build).toContain("`${src}:/src:ro`");
    expect(build).not.toMatch(/settings\.env|ENV_FILE|\.env\.local/);
    expect(build).toMatch(/-p:AssemblyName="\$MIA_NAME"/);
  });
});

/** An NSIS script's lines as makensis would keep them with `defined` set: each `!ifdef`/`!ifndef` … `!else` … `!endif`
 *  block resolved (nested blocks included), the directives themselves dropped. Only what the scripts here use. */
function nsisWith(script: string, defined: readonly string[]): string {
  const kept: string[] = [];
  const stack: { on: boolean }[] = [];
  const active = () => stack.every((f) => f.on);
  for (const line of script.split("\n")) {
    const m = /^\s*!(ifdef|ifndef|else|endif)\b\s*(\S*)/.exec(line);
    if (!m) {
      if (active()) kept.push(line);
      continue;
    }
    if (m[1] === "ifdef" || m[1] === "ifndef") stack.push({ on: defined.includes(m[2]!) === (m[1] === "ifdef") });
    else if (m[1] === "else") stack[stack.length - 1]!.on = !stack[stack.length - 1]!.on;
    else stack.pop();
  }
  expect(stack, "every !ifdef is closed").toEqual([]);
  return kept.join("\n");
}

/** A section's or function's lines, from its opening line to its end */
function block(script: string, open: string, end: string): string {
  const at = script.indexOf(open);
  expect(at, open).toBeGreaterThanOrEqual(0);
  return script.slice(at, script.indexOf(end, at) + end.length);
}

describe("the builder's Windows modes and the installer with the window (--win, --variant, --nsis-check, T146)", () => {
  const home = "/Users/someone";
  const slug = appConfig.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  it("the builder's options: the default build, the installer with the window, D-041's browser installer, a variant on its own port", () => {
    // The default is the single exe (D-044 B; D-041's browser installer until T147), into the packages folder
    expect(options([], home)).toMatchObject({ win: "exe", variant: undefined, id: { name: appConfig.name, slug }, port: 3000, out: `${home}/${slug}-packages`, hostOnly: false, nsisCheck: false });
    // The compile check takes the same default
    expect(options(["--nsis-check", "--out", `${home}/pkgs/.check`], home)).toMatchObject({ nsisCheck: true, win: "exe" });
    expect(identity()).toEqual({ name: appConfig.name, slug });
    // The single exe is built now, asked for by name too; an unknown mode names the ones there are
    expect(options(["--win", "exe"], home)).toMatchObject({ win: "exe", out: `${home}/${slug}-packages` });
    expect(() => options(["--win", "native"], home)).toThrow(/^--win: installer .* or browser/);

    // The installer with the window: the same package, the program built in Docker inside the output folder, so that
    // folder must be under the home folder (Colima shares only it)
    expect(options(["--win", "installer"], home)).toMatchObject({ win: "installer", id: { name: appConfig.name, slug }, port: 3000, out: `${home}/${slug}-packages` });
    expect(options(["--win", "installer", "--out", `${home}/pkgs`], home)).toMatchObject({ win: "installer", out: `${home}/pkgs` });
    expect(() => options(["--win", "installer", "--out", "/private/tmp/pkgs"], home)).toThrow(/--win installer: --out must be under the home folder/);
    // D-041's browser installer needs no Docker for the program: any --out
    expect(options(["--win", "browser", "--out", "/elsewhere/pkgs", "--port", "3020"], home)).toMatchObject({ win: "browser", out: "/elsewhere/pkgs", port: 3020 });

    // A variant: "<Name> <Word>", its own slug (so its own file name and Installed apps entry) and folders (the
    // program's follow its name), on a port of its own; the packages folder is the same, the file name differs
    expect(options(["--win", "installer", "--variant", "Dev", "--port", "3030"], home)).toMatchObject({
      win: "installer",
      variant: "Dev",
      port: 3030,
      id: { name: `${appConfig.name} Dev`, slug: `${slug}-dev`, variant: "Dev" },
      out: `${home}/${slug}-packages`,
    });
    expect(identity("Test")).toEqual({ name: `${appConfig.name} Test`, slug: `${slug}-test`, variant: "Test" });
    // The single exe, the default, takes a variant on its own port too
    expect(options(["--variant", "Dev", "--port", "3030"], home)).toMatchObject({ win: "exe", variant: "Dev", port: 3030, id: { name: `${appConfig.name} Dev`, slug: `${slug}-dev`, variant: "Dev" } });
    expect(() => options(["--win", "installer", "--variant", "Dev"], home)).toThrow(/--variant needs a --port of its own, not the app's \(3000\)/);
    expect(() => options(["--win", "installer", "--variant", "Dev", "--port", "3000"], home)).toThrow(/--port of its own/);
    for (const bad of ["dev", "D", "Dev Two", "Dev-2", "0.5", "Abcdefghijklmnopq"]) {
      expect(() => options(["--win", "installer", "--variant", bad, "--port", "3030"], home), bad).toThrow(/^--variant: one word/);
    }
    // The browser installer's launcher keeps its data in the app config's folder, the person's own: no variant there
    expect(() => options(["--win", "browser", "--variant", "Dev", "--port", "3030"], home)).toThrow(/--variant needs --win installer/);
    // The program alone may be a variant's (no server, so no port); it still needs its own --out under the home folder
    expect(options(["--host-only", "--variant", "Dev", "--out", `${home}/pkgs/.check`], home)).toMatchObject({ hostOnly: true, id: { name: `${appConfig.name} Dev` } });

    // The compile check: an --out of its own, never the person's packages; one check at a time
    expect(() => options(["--win", "installer", "--nsis-check"], home)).toThrow(/--nsis-check needs an --out of its own/);
    expect(options(["--win", "installer", "--nsis-check", "--out", `${home}/pkgs/.check`], home)).toMatchObject({ nsisCheck: true, win: "installer", hostOnly: false, out: `${home}/pkgs/.check` });
    expect(options(["--win", "installer", "--variant", "Dev", "--nsis-check", "--out", `${home}/pkgs/.check`], home)).toMatchObject({ nsisCheck: true, id: { name: `${appConfig.name} Dev` } });
    expect(() => options(["--host-only", "--nsis-check", "--out", `${home}/pkgs/.check`], home)).toThrow(/one at a time/);
    expect(options(["--win", "exe", "--nsis-check", "--out", `${home}/pkgs/.check`], home)).toMatchObject({ nsisCheck: true, win: "exe" });

    // The builder hands the installer the program (HOST_DIR, EXE) only for --win installer, and builds the program
    // only for a window build (the installer, and the single exe), under the identity's name; the sources stay git's
    // tracked files and "-modified" ignores untracked ones (the local fixtures would make every build modified)
    const main = readFileSync(new URL("../scripts/portable.ts", import.meta.url), "utf8").split("async function main()")[1]!;
    expect(main).toContain('const host = o.win === "browser" ? undefined : windowsApp(work, id.name, version);');
    expect(main).toContain("...(host ? { HOST_DIR: `@${relative(work, host)}`, EXE: `${id.name}.exe` } : {}),");
    expect(main).toContain("APP_NAME: id.name,");
    expect(main).toContain("APP_SLUG: id.slug,");
    expect(main).toContain("const name = `${id.slug}-${version}-${T.label}`;");
    expect(main).toContain('run("git", ["ls-files", "--cached"])');
    expect(main).toContain('run("git", ["status", "--porcelain", "--untracked-files=no"])');
    expect(main).not.toContain("--others");
    // The program is built before the package, and so before its settings.env, is staged
    expect(main.indexOf("windowsApp(")).toBeLessThan(main.indexOf('writeFileSync(join(dir, "settings.env")'));
  });

  it("the installer starts the window program and its uninstaller removes Start with Windows", () => {
    const nsi = readFileSync(new URL("../portable/installer.nsi", import.meta.url), "utf8");
    const window = nsisWith(nsi, ["HOST_DIR"]);
    const browser = nsisWith(nsi, []);

    // Both: the person's own rights, the per-person folder, nothing of the person's settings, data or sign-in touched
    for (const s of [window, browser]) {
      expect(s).toMatch(/^RequestExecutionLevel user$/m);
      expect(s).toContain('InstallDir "$LOCALAPPDATA\\Programs\\${APP_NAME}"');
      expect(s).not.toMatch(/\$APPDATA|WebView2"|RMDir \/r "\$LOCALAPPDATA/);
    }

    // With the program (--win installer): its files beside the package, the shortcuts and the finish page start it
    const startApp = block(window, "Function StartApp", "FunctionEnd");
    expect(startApp).toContain(`Exec '"$INSTDIR\\\${EXE}"'`);
    expect(startApp).not.toContain("ExecShell");
    const install = block(window, 'Section "Install"', "SectionEnd");
    expect(install).toContain('File /r /x .DS_Store "${HOST_DIR}/*"');
    expect(install).toContain('File /r /x .DS_Store "${SRC_DIR}/*"');
    expect(install).toContain('CreateShortcut "$SMPROGRAMS\\${APP_NAME}.lnk" "$INSTDIR\\${EXE}"');
    expect(install).toContain('CreateShortcut "$DESKTOP\\${APP_NAME}.lnk" "$INSTDIR\\${EXE}"');
    expect(install).not.toContain("node.exe\" '\"$INSTDIR\\app\\start.mjs");
    // An update or the uninstaller waits for a running program, which holds its file (opened for writing, never renamed)
    const wait = block(window, "!macro WaitUntilClosed", "!macroend");
    expect(wait).toContain('FileOpen $0 "$INSTDIR\\${EXE}" a');
    expect(wait).toContain('Delete "$INSTDIR\\app\\runtime\\node.exe"');
    expect(wait).toMatch(/MessageBox MB_RETRYCANCEL.*notification area.*Quit.*IDRETRY retry\n\s*Abort/);

    // The uninstaller: Start with Windows' value removed (whoever set it), then the program's files, the folder only if empty
    const uninstall = block(window, 'Section "Uninstall"', "SectionEnd");
    expect(nsi).toContain('!define RUN_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Run"');
    expect(uninstall).toContain('DeleteRegValue HKCU "${RUN_KEY}" "${APP_NAME}"');
    for (const f of ["${EXE}", "${EXE}.config", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", "WebView2Loader.dll"]) expect(uninstall).toContain(`Delete "$INSTDIR\\${f}"`);
    for (const d of ["app", "desktop", "runtimes"]) expect(uninstall).toContain(`RMDir /r "$INSTDIR\\${d}"`);
    expect(uninstall).toMatch(/^\s*RMDir "\$INSTDIR"$/m);
    for (const s of [install, uninstall]) expect(s).toContain("!insertmacro WaitUntilClosed");
    expect(uninstall.indexOf("!insertmacro WaitUntilClosed")).toBeLessThan(uninstall.indexOf("RMDir /r"));

    // Without it (--win browser, D-041's): the launcher in a minimised window, which opens the browser; no program
    expect(block(browser, "Function StartApp", "FunctionEnd")).toContain('ExecShell "" "$SMPROGRAMS\\${APP_NAME}.lnk"');
    expect(browser).not.toContain("${EXE}");
    expect(browser).not.toContain("${HOST_DIR}");
    expect(block(browser, 'Section "Install"', "SectionEnd")).toContain('CreateShortcut "$SMPROGRAMS\\${APP_NAME}.lnk" "$INSTDIR\\app\\runtime\\node.exe" \'"$INSTDIR\\app\\start.mjs"\'');
    // Its uninstaller removes Start with Windows too: an installed program may have set it before
    expect(block(browser, 'Section "Uninstall"', "SectionEnd")).toContain('DeleteRegValue HKCU "${RUN_KEY}" "${APP_NAME}"');
  });

  it("the compile check runs makensis on a dummy payload only: one text file, no package, no settings.env, nothing left", async () => {
    const version = "2026-12-01-abc1234";
    const listed = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((p) => p.split("\\").join("/")).sort();
    for (const win of ["installer", "browser"] as const) {
      const out = mkdtempSync(join(tmpdir(), "nsis-check-"));
      try {
        const seen: { files: string[]; defines: Record<string, string>; script: string; readme: string }[] = [];
        const line = await nsisCheck(out, win, identity("Dev"), version, async (work, defines, script) => {
          seen.push({ files: listed(work), defines, script, readme: readFileSync(join(work, "payload", "README.txt"), "utf8") });
          // What makensis writes: NSIS's 32-bit stub, a GUI program with its icon and manifest
          writeFileSync(join(work, "out.exe"), fakePe({ machine: 0x14c, subsystem: 2, plus: false, ids: [3, 14, 24] }));
        });
        expect(seen).toHaveLength(1);
        const [{ files, defines, script, readme }] = seen as [(typeof seen)[0]];
        expect(script).toBe("installer.nsi");
        expect(readme).toMatch(/^A dummy payload/);
        expect(files).toEqual(win === "installer" ? ["AppIcon.ico", "host", "host/README.txt", "installer.nsi", "payload", "payload/README.txt"] : ["AppIcon.ico", "installer.nsi", "payload", "payload/README.txt"]);
        expect(files.join(" ")).not.toMatch(/settings\.env|node_modules|runtime|\.exe/);
        expect(defines).toEqual({
          APP_NAME: `${appConfig.name} Dev`,
          APP_SLUG: `${slug}-dev`,
          VERSION: version,
          SRC_DIR: "@payload",
          ICON: "@AppIcon.ico",
          SIZE_KB: "1",
          OUT_FILE: "@out.exe",
          ...(win === "installer" ? { HOST_DIR: "@host", EXE: `${appConfig.name} Dev.exe` } : {}),
        });
        expect(line).toMatch(/^makensis: 0 errors\. installer\.nsi, .*: \d+ KB, machine 0x14c, GUI, resources 3, 14, 24; the dummy payload removed$/);
        expect(readdirSync(out)).toEqual([]);
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    }

    // A failed compile, or a result that is not a GUI program with its icon and manifest, fails the check and leaves nothing
    const out = mkdtempSync(join(tmpdir(), "nsis-check-"));
    try {
      await expect(nsisCheck(out, "installer", identity(), version, async () => { throw new Error("makensis in Docker failed (tar 0, docker 1)"); })).rejects.toThrow(/makensis in Docker failed/);
      await expect(nsisCheck(out, "installer", identity(), version, async (work) => writeFileSync(join(work, "out.exe"), fakePe({ machine: 0x14c, subsystem: 2, plus: false, ids: [24] })))).rejects.toThrow(/without resources 3, 14/);
      await expect(nsisCheck(out, "browser", identity(), version, async (work) => writeFileSync(join(work, "out.exe"), fakePe({ machine: 0x14c, subsystem: 3, plus: false, ids: [3, 14, 24] })))).rejects.toThrow(/not a Windows GUI program/);
      expect(readdirSync(out)).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }

    // The builder's own order (read from its text: main cannot run here): the compile check returns before any setting
    // is read from .env.local or any source is listed for the package
    const main = readFileSync(new URL("../scripts/portable.ts", import.meta.url), "utf8").split("async function main()")[1]!;
    const branch = main.indexOf("if (o.nsisCheck)");
    expect(branch).toBeGreaterThan(0);
    expect(main.indexOf("await nsisCheck(", branch)).toBeLessThan(main.indexOf("return;", branch));
    expect(main.indexOf("return;", branch)).toBeLessThan(main.indexOf("settingsText("));
    expect(main.indexOf("return;", branch)).toBeLessThan(main.indexOf('"ls-files"'));
  });
});

/** An NSIS script's lines without its comments (";" lines), so a word in a comment never passes or fails a case */
const nsisCode = (script: string) => script.split("\n").filter((l) => !/^[ \t]*;/.test(l)).join("\n");
/** Where a line matching `re` (multiline) starts: the first one, or with `last` the last one */
function lineAt(text: string, re: RegExp, last = false): number {
  const all = [...text.matchAll(new RegExp(re.source, "gm"))].map((m) => m.index!);
  expect(all.length, String(re)).toBeGreaterThan(0);
  return last ? all[all.length - 1]! : all[0]!;
}

describe("the single exe (portable/launcher.nsi, unpackKey, pathBudget, exeFileName, T147)", () => {
  const slug = appConfig.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  it("the single exe unpacks once per build into a folder of its own, marks it complete last, removes the other builds' folders and installs nothing", async () => {
    const nsi = nsisCode(readFileSync(new URL("../portable/launcher.nsi", import.meta.url), "utf8"));

    // Nothing installed: the person's own rights, no folder to choose, no uninstaller, no shortcut, no registry write
    for (const line of ["Unicode true", "ManifestDPIAware true", "RequestExecutionLevel user", "SetCompressor /SOLID lzma", "CRCCheck on", "AllowSkipFiles off", "Page instfiles", "ShowInstDetails nevershow", "AutoCloseWindow true"]) {
      expect(nsi, line).toMatch(new RegExp(`^${line}$`, "m"));
    }
    expect(nsi).not.toMatch(/WriteReg|DeleteReg|WriteINIStr|WriteUninstaller|CreateShortcut|InstallDir|MUI_|Section "Uninstall"|Function un\./);
    expect(nsi.match(/^[ \t]*Page\s.*$/gm)).toEqual(["Page instfiles"]);
    // The builder's defines, every one used
    for (const d of ["APP_NAME", "APP_SLUG", "VERSION", "KEY", "SRC_DIR", "HOST_DIR", "EXE", "ICON", "OUT_FILE"]) expect(nsi, d).toContain(`\${${d}}`);
    // The app's icon and its version: the date's numbers, the full version in its text, the name Task Manager shows
    expect(nsi).toMatch(/^Icon "\$\{ICON\}"$/m);
    expect(nsi).toContain('VIProductVersion "${V_YEAR}.${V_MONTH_N}.${V_DAY_N}.0"');
    expect(nsi).toContain('!searchparse "${VERSION}" "" V_YEAR "-" V_MONTH "-" V_DAY "-"');
    for (const k of ["ProductName", "FileDescription"]) expect(nsi).toContain(`VIAddVersionKey /LANG=\${LANG_ENGLISH} "${k}" "\${APP_NAME}"`);
    for (const k of ["ProductVersion", "FileVersion"]) expect(nsi).toContain(`VIAddVersionKey /LANG=\${LANG_ENGLISH} "${k}" "\${VERSION}"`);
    // The System plugin (the mutex in .onInit) reserved before the first File: a later start never decompresses the payload
    const firstFile = lineAt(nsi, /^[ \t]*File\s/);
    expect(lineAt(nsi, /^ReserveFile \/plugin System\.dll$/)).toBeLessThan(firstFile);

    // Both languages' two texts, by Windows' display language
    for (const lang of ["English", "Italian"]) expect(nsi).toContain(`LoadLanguageFile "\${NSISDIR}\\Contrib\\Language files\\${lang}.nlf"`);
    for (const key of ["Preparing", "OtherRunning"]) for (const lang of ["ENGLISH", "ITALIAN"]) expect(nsi).toMatch(new RegExp(`^LangString ${key} \\$\\{LANG_${lang}\\} ".*\\$\\{APP_NAME\\}.*"$`, "m"));
    expect(nsi).toContain('LangString Preparing ${LANG_ENGLISH} "Preparing ${APP_NAME}, first start only${U+2026}"');
    expect(nsi).toContain('LangString Preparing ${LANG_ITALIAN} "Preparazione di ${APP_NAME}, solo al primo avvio${U+2026}"');

    const init = block(nsi, "Function .onInit", "FunctionEnd");
    // The build's own folder, under the person's local app data: %LOCALAPPDATA%\<name>\app\<key>
    expect(init).toContain('StrCpy $Root "$LOCALAPPDATA\\${APP_NAME}\\app"');
    expect(init).toContain('StrCpy $Folder "$Root\\${KEY}"');
    // One launcher at a time: the mutex, waited for 10 minutes at most, before anything is looked at
    const mutex = init.indexOf(`System::Call 'kernel32::CreateMutexW(p 0, i 0, t "Local\\mia-launch-\${APP_SLUG}") p .r0'`);
    expect(mutex).toBeGreaterThan(0);
    expect(init).toContain("System::Call 'kernel32::WaitForSingleObject(p r0, i 600000) i .r1'");
    expect(init).not.toContain("CloseHandle");
    // Another build's program, or an installed copy's, running: said with Retry or Cancel, never taken over
    const asked = init.indexOf('MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(OtherRunning)" IDRETRY check');
    expect(asked).toBeGreaterThan(mutex);
    expect(init.slice(asked)).toMatch(/IDRETRY check\n\s*Quit\n/);
    expect(init.slice(mutex, asked)).toContain('Push "$LOCALAPPDATA\\Programs\\${APP_NAME}\\${EXE}"');
    // A program runs when it cannot be opened for writing; a missing one is not running and is never created
    const running = block(nsi, "Function Running", "FunctionEnd");
    expect(running.indexOf('IfFileExists "$0" 0 free')).toBeGreaterThan(0);
    expect(running.indexOf('IfFileExists "$0" 0 free')).toBeLessThan(running.indexOf('FileOpen $1 "$0" a'));

    // The other builds' loop: never ".", ".." (the whole app folder, cookies included) or its own key, a folder whose
    // program runs left alone, the marker deleted before the folder
    const loopAt = init.indexOf("clean:");
    expect(loopAt).toBeGreaterThan(asked);
    const loop = init.slice(loopAt, init.indexOf("cleaned:", loopAt));
    expect(loop).toContain('FindFirst $R0 $R1 "$Root\\*"');
    const removed = loop.indexOf('RMDir /r "$Root\\$R1"');
    for (const skip of ['StrCmp $R1 "" cleaned', 'StrCmp $R1 "." nextBuild', 'StrCmp $R1 ".." nextBuild', 'StrCmp $R1 "${KEY}" nextBuild', 'StrCmp $R3 "1" nextBuild']) {
      expect(loop.indexOf(skip), skip).toBeGreaterThan(0);
      expect(loop.indexOf(skip), skip).toBeLessThan(removed);
    }
    expect(loop.indexOf('Delete "$Root\\$R1\\.complete"')).toBeGreaterThan(loop.indexOf("Call Running"));
    expect(loop.indexOf('Delete "$Root\\$R1\\.complete"')).toBeLessThan(removed);
    expect(nsi.match(/RMDir \/r "\$Root\\\$R1"/g)).toHaveLength(1);
    // The marker there: the program started from its folder at once, the launcher quits with no window of its own
    const marked = init.indexOf('IfFileExists "$Folder\\.complete" 0 unpack');
    expect(marked).toBeGreaterThan(loopAt);
    expect(init.slice(marked)).toMatch(/IfFileExists "\$Folder\\\.complete" 0 unpack\n\s*SetOutPath "\$Folder"\n\s*Exec '"\$Folder\\\$\{EXE\}"'\n\s*Quit\n\s*unpack:\n/);

    // Otherwise: the folder removed, the program and the package unpacked, the marker written last, then the program
    const section = block(nsi, "\nSection\n", "SectionEnd");
    const at = (re: RegExp, last = false) => lineAt(section, re, last);
    expect(at(/^[ \t]*DetailPrint "\$\(Preparing\)"$/)).toBeLessThan(at(/^[ \t]*File\s/));
    expect(at(/^[ \t]*RMDir \/r "\$Folder"$/)).toBeLessThan(at(/^[ \t]*File\s/));
    expect(section).toContain('File /r /x .DS_Store "${HOST_DIR}/*"');
    expect(section).toMatch(/SetOutPath "\$Folder\\app"\n\s*File \/r \/x \.DS_Store "\$\{SRC_DIR\}\/\*"/);
    const marker = at(/^[ \t]*FileOpen \$0 "\$Folder\\\.complete" w$/);
    expect(marker).toBeGreaterThan(at(/^[ \t]*File\s/, true));
    expect(at(/^[ \t]*FileWrite \$0 "\$\{VERSION\}"$/)).toBeGreaterThan(marker);
    const exec = at(/^[ \t]*Exec '"\$Folder\\\$\{EXE\}"'$/);
    expect(exec).toBeGreaterThan(at(/^[ \t]*FileClose \$0$/));
    // A marker that cannot be written is never followed by the program: the next start unpacks again
    expect(section.slice(marker, exec)).toMatch(/IfErrors failed[\s\S]*IfErrors failed/);
    expect(section.slice(exec)).toMatch(/Return\n[\s\S]*failed:\n\s*Delete "\$Folder\\\.complete"\n\s*Abort\n/);

    // Its compile check: launcher.nsi on a dummy program and package, the build's key from their hash, the result a
    // GUI program with its icon, manifest and version; nothing left
    const version = "2026-12-01-abc1234-modified";
    const listed = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((p) => p.split("\\").join("/")).sort();
    const out = mkdtempSync(join(tmpdir(), "nsis-check-"));
    try {
      const seen: { files: string[]; defines: Record<string, string>; script: string; key: string }[] = [];
      const line = await nsisCheck(out, "exe", identity("Dev"), version, async (work, defines, script) => {
        seen.push({ files: listed(work), defines, script, key: unpackKey(version, payloadHash(join(work, "host"), join(work, "payload"))) });
        writeFileSync(join(work, "out.exe"), fakePe({ machine: 0x14c, subsystem: 2, plus: false, ids: [3, 14, 16, 24] }));
      });
      const [{ files, defines, script, key }] = seen as [(typeof seen)[0]];
      expect(script).toBe("launcher.nsi");
      expect(files).toEqual(["AppIcon.ico", "host", "host/README.txt", "launcher.nsi", "payload", "payload/README.txt"]);
      expect(key).toMatch(/^2026-12-01-abc1234-[0-9a-f]{6}$/);
      expect(defines).toEqual({
        APP_NAME: `${appConfig.name} Dev`,
        APP_SLUG: `${slug}-dev`,
        VERSION: version,
        KEY: key,
        SRC_DIR: "@payload",
        HOST_DIR: "@host",
        EXE: `${appConfig.name} Dev.exe`,
        ICON: "@AppIcon.ico",
        OUT_FILE: "@out.exe",
      });
      expect(line).toMatch(/^makensis: 0 errors\. launcher\.nsi, the single exe: \d+ KB, machine 0x14c, GUI, resources 3, 14, 16, 24; the dummy payload removed$/);
      // Without its version resource the single exe is refused (the installer has none and needs none)
      await expect(nsisCheck(out, "exe", identity(), version, async (work) => writeFileSync(join(work, "out.exe"), fakePe({ machine: 0x14c, subsystem: 2, plus: false, ids: [3, 14, 24] })))).rejects.toThrow(/launcher\.nsi compiled without resources 16/);
      expect(readdirSync(out)).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }

    // The builder (read from its text: main cannot run here): the exe's --out under the home folder is checked before
    // any setting is read; its program built first; the path budget checked before makensis runs on launcher.nsi; the
    // file written under its own name, readable by its owner only
    const main = readFileSync(new URL("../scripts/portable.ts", import.meta.url), "utf8").split("async function main()")[1]!;
    const homeCheck = main.indexOf('if (o.win === "exe" && !underHome(o.out)) throw');
    expect(homeCheck).toBeGreaterThan(0);
    expect(homeCheck).toBeLessThan(main.indexOf("settingsText("));
    const exe = main.slice(main.indexOf('if (o.win === "exe" && host) {'));
    expect(exe.indexOf("const key = unpackKey(version, payloadHash(host, dir));")).toBeGreaterThan(0);
    expect(exe.indexOf("pathBudget(")).toBeLessThan(exe.indexOf("await makensis("));
    expect(exe).toMatch(/await makensis\([\s\S]*KEY: key,[\s\S]*HOST_DIR: `@\$\{relative\(work, host\)\}`,[\s\S]*"launcher\.nsi",\n\s*\);/);
    expect(exe).toContain("const file = join(o.out, exeFileName(id.slug, version));");
    expect(exe.indexOf("chmodSync(file, 0o600);")).toBeGreaterThan(exe.indexOf("renameSync(join(work, \"out.exe\"), file);"));
    expect(underHome("/Users/someone/pkgs", "/Users/someone")).toBe(true);
    expect(underHome("/Users/someone", "/Users/someone")).toBe(false);
    expect(underHome("/elsewhere/pkgs", "/Users/someone")).toBe(false);
  });

  it("a build's folder key, its path budget and its file name", () => {
    const hash = "0a1b2c3d4e5f".padEnd(64, "9");
    // The key: the version's date and commit (never "-modified", which the marker keeps), and 6 hex of the payload's hash
    expect(unpackKey("2026-12-01-abc1234", hash)).toBe("2026-12-01-abc1234-0a1b2c");
    expect(unpackKey("2026-12-01-abc1234-modified", hash)).toBe("2026-12-01-abc1234-0a1b2c");
    expect(unpackKey("2026-12-01-abc1234", `ffffff${hash.slice(6)}`)).toBe("2026-12-01-abc1234-ffffff");
    expect(() => unpackKey("v1", hash)).toThrow(/not <date>-<commit>/);
    expect(() => unpackKey("2026-12-01-abc1234-dirty", hash)).toThrow(/not <date>-<commit>/);
    expect(() => unpackKey("2026-12-01-abc1234", "not-hex")).toThrow(/not hex/);

    // The path budget: C:\Users\ and a 20-character user name, \AppData\Local\<name>\app\<key>\app\, then the path
    // inside the package; 259 characters at most
    const key = unpackKey("2026-12-01-abc1234", hash);
    const name = "Abcdef Ghij";
    expect(pathBudget(114, name, key)).toEqual({ prefix: 90, total: 204, margin: 55 });
    expect(pathBudget(169, name, key)).toEqual({ prefix: 90, total: 259, margin: 0 });
    expect(() => pathBudget(170, name, key)).toThrow(/260 characters|170 .*past Windows' 259/);
    // A variant's longer name leaves less room
    expect(pathBudget(114, `${name} Dev`, key)).toEqual({ prefix: 94, total: 208, margin: 51 });

    // The file name: the slug, the version ("-modified" included), Windows x64, no "-setup"
    expect(exeFileName(slug, "2026-12-01-abc1234")).toBe(`${slug}-2026-12-01-abc1234-windows-x64.exe`);
    expect(exeFileName(slug, "2026-12-01-abc1234-modified")).toBe(`${slug}-2026-12-01-abc1234-modified-windows-x64.exe`);
    expect(exeFileName(identity("Dev").slug, "2026-12-01-abc1234")).toBe(`${slug}-dev-2026-12-01-abc1234-windows-x64.exe`);

    // The payload's hash, as the files land: the program's at their paths, the package's under app/; the same files
    // give the same hash in any order of writing; a byte, a name or a file moved between the two gives another
    const root = mkdtempSync(join(tmpdir(), "payload-"));
    try {
      const make = (dir: string, files: Record<string, string>) => {
        for (const [p, text] of Object.entries(files)) {
          mkdirSync(join(root, dir, p, ".."), { recursive: true });
          writeFileSync(join(root, dir, p), text);
        }
        return join(root, dir);
      };
      const hash1 = payloadHash(make("h1", { "App.exe": "program", "desktop/bridge.js": "bridge" }), make("p1", { "start.mjs": "start", "settings.env": "PORT=1" }));
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
      expect(payloadHash(make("h2", { "desktop/bridge.js": "bridge", "App.exe": "program" }), make("p2", { "settings.env": "PORT=1", "start.mjs": "start" }))).toBe(hash1);
      expect(payloadHash(make("h3", { "App.exe": "program", "desktop/bridge.js": "bridgf" }), make("p3", { "start.mjs": "start", "settings.env": "PORT=1" }))).not.toBe(hash1);
      expect(payloadHash(make("h4", { "App.exe": "program", "desktop/bridge2.js": "bridge" }), make("p4", { "start.mjs": "start", "settings.env": "PORT=1" }))).not.toBe(hash1);
      expect(payloadHash(make("h5", { "App.exe": "program", "desktop/bridge.js": "bridge", "start.mjs": "start" }), make("p5", { "settings.env": "PORT=1" }))).not.toBe(hash1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/** The source files of a folder, tests and the app's recorded answers left out. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return path.endsWith(join("app", "fixtures")) ? [] : sources(path);
    return /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [path] : [];
  });
}

/** Runs `script` in a child Node with `env`, waits for its "ready", closes its stdin, and tells how it ended within `ms`
 *  (not ended: killed when `ms` is up). */
function closeStdin(script: string, env: Record<string, string>, ms: number): Promise<{ ended: boolean; code: number | null; out: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ["-e", script], { env: { PATH: process.env.PATH ?? "", ...env }, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    let timer: NodeJS.Timeout | undefined;
    child.on("error", fail);
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      if (!timer && out.includes("ready\n")) {
        child.stdin.end();
        timer = setTimeout(() => {
          child.kill("SIGKILL");
          done({ ended: false, code: null, out });
        }, ms);
      }
    });
    // "close", not "exit": it comes after the child's stdout has ended, so the exit handler's line is in `out`; after
    // the kill above, the promise is already settled
    child.on("close", (code) => {
      if (!timer) return fail(new Error(`the child ended before it was ready: ${out}`));
      clearTimeout(timer);
      done({ ended: true, code, out });
    });
  });
}

describe("the server's stop under a desktop host (portable/start.mjs, src/web/main.ts, F-229)", () => {
  it("the server stops when the window closes its stdin, its exit handlers run; without the desktop host the launcher still opens the browser", async () => {
    const start = readFileSync(new URL("../portable/start.mjs", import.meta.url), "utf8");
    const main = readFileSync(new URL("../src/web/main.ts", import.meta.url), "utf8");

    // start.mjs: the desktop host is MIA_PORTABLE_HOST=desktop, and only then is stdin read, its end or error the stop
    const hostLine = start.match(/^const desktopHost = .*$/m)?.[0];
    expect(hostLine).toBe('const desktopHost = process.env.MIA_PORTABLE_HOST === "desktop";');
    const blockAt = start.indexOf("if (desktopHost) {");
    expect(blockAt).toBeGreaterThan(0);
    const block = start.slice(blockAt, start.indexOf("\n}\n", blockAt) + 2);
    expect(block).toContain('process.stdin.on("end", stop);');
    expect(block).toContain('process.stdin.on("error", stop);');
    expect(block).toContain("process.stdin.resume();");
    // The stop is the server's own SIGTERM; before main.ts has loaded (no listener) the process exits at once
    expect(block).toContain('if (!process.emit("SIGTERM", "SIGTERM")) process.exit(0);');
    expect(start.replace(block, "")).not.toContain("process.stdin");
    // It is wired before the server is loaded, so a window closed during the start-up stops it too
    expect(blockAt).toBeLessThan(start.indexOf('await import("./src/web/main.js")'));

    // Without the desktop host nothing changes: the browser installer's launcher still opens the browser, both times
    // (the app already running, then once it answers), and a desktop host never gets a browser
    expect(start).toMatch(/^const opensBrowser = installed && process\.platform === "win32" && !desktopHost;$/m);
    const [beforeAny, ...underOpens] = start.split("if (opensBrowser) {");
    expect(beforeAny).not.toMatch(/openBrowser\(url\);/);
    expect(underOpens).toHaveLength(2);
    expect(underOpens.map((part) => part.includes("openBrowser(url);"))).toEqual([true, true]);

    // main.ts takes SIGTERM once, with process.exit, so the exit handlers run (the Agent SDK's stop of the Claude Code
    // processes a turn started); it is the only listener for the signal in src/, and it is there before the server starts
    const listeners = sources(fileURLToPath(new URL("../src", import.meta.url))).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/process\.(on|once|addListener|prependListener|prependOnceListener)\(\s*["']SIGTERM["']/g)].map(() => file),
    );
    expect(listeners.map((f) => f.split(/[\\/]/).slice(-3).join("/"))).toEqual(["src/web/main.ts"]);
    const sigterm = main.match(/^process\.once\("SIGTERM".*$/m)?.[0];
    expect(sigterm).toBe('process.once("SIGTERM", () => process.exit(0));');
    expect(main.indexOf(sigterm!)).toBeLessThan(main.indexOf("await startWeb("));

    // The two pieces as they are, run in a child Node that a timer keeps alive as a server would: stdin closed, the
    // exit handlers run and it ends with 0 well within 3 s, with no kill
    const exitHandler = 'process.on("exit", (code) => process.stdout.write("exit handlers ran " + code + "\\n"));';
    const alive = 'setInterval(() => {}, 1000); process.stdout.write("ready\\n");';
    const withServer = [exitHandler, hostLine, block, sigterm, alive].join("\n");
    const stopped = await closeStdin(withServer, { MIA_PORTABLE_HOST: "desktop" }, 3000);
    expect(stopped).toEqual({ ended: true, code: 0, out: "ready\nexit handlers ran 0\n" });
    // Before main.ts has loaded (no SIGTERM listener yet), the end of stdin exits at once, the exit handlers still run
    const early = await closeStdin([exitHandler, hostLine, block, alive].join("\n"), { MIA_PORTABLE_HOST: "desktop" }, 3000);
    expect(early).toEqual({ ended: true, code: 0, out: "ready\nexit handlers ran 0\n" });
    // Without the desktop host, the end of stdin stops nothing: the browser installer's console window keeps it running
    const browser = await closeStdin(withServer, {}, 1000);
    expect(browser.ended).toBe(false);
  }, 15000);
});

describe("PORTABLE.md, the single exe's README and the window's Help (T148, D-044)", () => {
  const doc = readFileSync(new URL("../PORTABLE.md", import.meta.url), "utf8");
  const name = appConfig.name;
  const id = identity();
  // The doc's sections by their "## " headings, so a claim is checked where the person looks for it
  const section = (title: string) => {
    const at = doc.indexOf(`\n## ${title}\n`);
    expect(at, `PORTABLE.md has a section "${title}"`).toBeGreaterThan(0);
    const next = doc.indexOf("\n## ", at + 4);
    return doc.slice(at, next < 0 ? undefined : next);
  };
  const program = readdirSync(fileURLToPath(new URL("../portable/windows", import.meta.url)))
    .filter((f) => f.endsWith(".cs"))
    .map((f) => readFileSync(new URL(`../portable/windows/${f}`, import.meta.url), "utf8"))
    .join("\n");

  it("PORTABLE.md tells how to start, update, move and remove the single exe, says it has never run on Windows, and that the exe is never sent to the customer", () => {
    // What it is: the single exe's file name as the builder writes it, a window of its own, nothing installed
    expect(doc).toContain(exeFileName(id.slug, "<date>-<commit>"));
    expect(doc).toContain("window of its own");
    expect(doc).toMatch(/installs nothing/);
    // Never run on Windows: said near the top, and again in the limits, with the checklist for the first run
    expect(doc.slice(0, doc.indexOf("\n## "))).toContain("has never run on Windows");
    expect(section("Limits")).toContain("Never run on Windows yet");
    expect(doc).toContain("desktop-app skill's Windows checklist");
    // The secret: in the exe and in what it unpacks
    expect(doc).toContain("**The exe holds a secret.**");
    expect(doc.slice(0, doc.indexOf("\n## "))).toMatch(/folder it unpacks itself into/);

    // Starting it: SmartScreen, the first start's line as launcher.nsi says it in English, where it unpacks, later
    // starts at once, another version running
    const start = section("Starting it");
    expect(start).toContain("More info, Run anyway");
    const nsi = readFileSync(new URL("../portable/launcher.nsi", import.meta.url), "utf8");
    const preparing = /^LangString Preparing \$\{LANG_ENGLISH\} "(.*)"$/m.exec(nsi)?.[1];
    expect(preparing).toBeDefined();
    expect(start).toContain(preparing!.replace("${APP_NAME}", name).replace("${U+2026}", "…"));
    expect(start).toContain(`%LOCALAPPDATA%\\${name}`);
    expect(start).toMatch(/Later starts .* at once/s);
    expect(start).toContain("Retry");
    // The window: its title bar, its … menu, the tray icon, Ask MIA from anywhere, Help in Notepad
    const win = section("The window");
    for (const s of ["Its title bar is the app's header", "The … menu", "notification area", "Ctrl+Alt+M", "F1", "Notepad"]) expect(win).toContain(s);
    // Signing in, another environment included (D-042); exports in Downloads, print landscape
    expect(section("Signing in")).toMatch(/another Strategy environment/);
    expect(section("Exports and printing")).toMatch(/Downloads[\s\S]*landscape/);
    // The WebView2 runtime and what happens without it
    expect(section("The WebView2 runtime")).toMatch(/Without WebView2[\s\S]*Open in\s+Browser/);

    // Update, move, pin, Start with Windows
    const update = section("A new version");
    expect(update).toMatch(/quit it first, then Retry/);
    expect(update).toMatch(/removes the older versions' folders/);
    expect(update).toContain("**Moving or renaming the exe** changes nothing");
    expect(update).toMatch(/pin the \.exe itself/);
    expect(update).toMatch(/A pin taken from the running window[\s\S]*stops working/);
    expect(update).toContain("**Start with Windows**");

    // Removing it: Remove App Files with and without its box, by hand (Start with Windows off first), PowerShell blocked
    const remove = section("Removing it");
    expect(remove).toContain("**Remove App Files…**");
    expect(remove).toContain(`%LOCALAPPDATA%\\${name}\\app`);
    expect(remove).toContain(`%APPDATA%\\${name}`);
    expect(remove).toContain(`%LOCALAPPDATA%\\${name}\\WebView2`);
    expect(remove).toMatch(/PowerShell is blocked/);
    expect(remove).toMatch(/\*\*By hand:\*\* first turn off Start with Windows/);
    expect(remove).toMatch(/\.exe is yours to delete/);
    // Coming from the installer: uninstall it, the settings stay; one copy at a time on the same port
    const installer = section("Coming from the installer");
    expect(installer).toMatch(/uninstall it from Installed apps[\s\S]*settings and data[\s\S]*stay/);
    expect(installer).toContain(`port ${options([]).port}`);

    // The customer: never this exe nor its folder; no customer build yet (no option for one, D-044)
    const customer = section("For the customer");
    expect(customer).toContain("**Never send this exe, nor its unpacked folder.**");
    expect(customer).toMatch(/Claude API key/);
    expect(customer).toMatch(/not made yet/);

    // Building it: every option named is one the builder takes, and the defaults it prints
    const building = section("Building it");
    expect(building).toContain("colima start");
    expect(building).toContain("npm run portable");
    const builder = readFileSync(new URL("../scripts/portable.ts", import.meta.url), "utf8");
    const flags = [...new Set([...building.matchAll(/--[a-z][a-z-]+/g)].map((m) => m[0]))];
    expect(flags.sort()).toEqual(["--host-only", "--nsis-check", "--out", "--port", "--variant", "--win"]);
    for (const f of flags) expect(builder, f).toMatch(new RegExp(`(value|includes)\\("${f}"\\)`));
    expect(options([]).win).toBe("exe");
    expect(building).toContain("`--win exe` (the default)");
    expect(building).toContain(exeFileName(id.slug, "<date>-<commit>"));
    for (const s of ["mcr.microsoft.com/dotnet/sdk:10.0", "mia-nuget", "mia-nsis", "SHASUMS256.txt", "260 characters", "warnings\nas errors"]) expect(building).toContain(s);

    // The window's labels quoted as the program has them
    const labels: [string, string][] = [
      [`"Start ${name} when I sign in to Windows"`, `"Start " + Env.AppName + " when I sign in to Windows"`],
      ['"Use the standard Windows title bar"', '"Use the standard Windows title bar"'],
      ['"Reopen the last page after signing in"', '"Reopen the last page after signing in"'],
      ['"Remove and Quit"', '"Remove and Quit"'],
      ['"Also\nremove my settings, data and sign-in (an installed copy shares them)"', '"Also remove my settings, data and sign-in (an installed copy shares them)"'],
      ['"Get the WebView2 Runtime"', '"Get the WebView2 Runtime"'],
      [`**"Something already answers on port ${options([]).port}"**`, '"Something already answers on port " + server.Port'],
      ["Show It", '"Show It"'],
      [`${name} Menu…`, `Env.AppName + " Menu…"`],
      [`${name} Help (F1`, `Env.AppName + " Help", ShowHelp, "F1"`],
      ["Print in Portrait… (Ctrl+Shift+P)", '"Print in Portrait…", () => PrintPage(false), "Ctrl+Shift+P"'],
      ["Edit Server Settings…", '"Edit Server Settings…"'],
      ["Show Data Folder", '"Show Data Folder"'],
    ];
    for (const [inDoc, inCode] of labels) {
      expect(doc, inDoc).toContain(inDoc);
      expect(program, inCode).toContain(inCode);
    }
    // Under the top menu there is no sidebar to toggle
    if ((appConfig as { nav?: unknown }).nav === "top") expect(doc).not.toContain("Toggle Sidebar");

    // Plain text for Notepad (the package's README.md, the window's Help): no table, no HTML, short lines
    expect(doc).not.toMatch(/^\|/m);
    expect(doc).not.toContain("<!--");
    expect(Math.max(...doc.split("\n").map((l) => l.length))).toBeLessThanOrEqual(120);
    // The builder copies it into the package as README.md, which the window opens as its Help
    expect(builder).toContain('copyFileSync(join(REPO, "PORTABLE.md"), join(dir, "README.md"));');
    expect(program).toContain('Path.Combine(pkg, "README.md")');
  });
});
