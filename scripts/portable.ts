// npm run portable -- [--win exe|installer|browser] [--variant <Word> --port <port>] [--port 3000] [--out <folder>]
// npm run portable -- --host-only --out <folder under the home folder>
// npm run portable -- --win exe|installer|browser --nsis-check --out <scratch folder>
// The Windows x64 app, ported from PSD Desk's builder (CS-D-055, D-041, D-044), Windows only: the app's committed
// sources compiled to JavaScript (esbuild, as tsx does at run time), its production dependencies installed for Windows
// x64 (the Agent SDK's claude.exe among them), the official Node 22 runtime (checked against nodejs.org's
// SHASUMS256.txt), the launcher (portable/start.mjs) and the settings: .env.local's settings for a loopback run on
// <port>, secrets included (ANTHROPIC_API_KEY, and DATABASE_URL when set). Built with NSIS (makensis, or Debian's in
// Docker: the local image mia-nsis, fed through a tar stream). The result is a secret: written outside the repository
// and outside iCloud's folders (by default ~/<app>-packages), readable by its owner only, never sent by mail. Secrets are
// reported masked. Only files git tracks are packaged: untracked files (local fixtures among them) never go in.
// --win picks what the person gets (F-229): exe (the default, D-044: one file that installs nothing; on its first start
// it unpacks the Windows program and the package into %LOCALAPPDATA%\<name>\app\<key>, portable/launcher.nsi, and
// shows the app in a window of its own), installer (the same program and package, installed: PSD Desk's native) or
// browser (D-041's installer, whose launcher opens the browser). --variant <Word> builds "<Name> <Word>", another app
// beside the person's own: its own file name, folders, data, settings and sign-in (the program's folders follow its
// name), on a --port of its own.
// --host-only builds the Windows program alone (portable/windows, WinForms and WebView2 on .NET Framework 4.8, ported
// from PSD Desk, F-229), with Microsoft's .NET SDK in Docker (see windowsApp()): its decisions' tests run first, then the
// build with warnings as errors, then the PE checks. It reads no .env.local and stages no package and no settings.env.
// --nsis-check compiles the NSIS script of the --win build (launcher.nsi for exe, installer.nsi otherwise) with a dummy
// payload (one text file: no package, no settings.env, no program) and lists the result, then removes it: the script's
// compile check, with no secret near it.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
// esbuild comes with tsx (a dev dependency): the same compiler that runs the sources today
import { build } from "esbuild";
import { appConfig } from "../src/app.config.js";
import { ENV_FILE, mask, parseConfig } from "../src/config.js";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const LAUNCHERS = join(REPO, "portable");
const NODE_DIST = "https://nodejs.org/dist/latest-v22.x/";
const T = { label: "windows-x64", node: "win-x64", os: "win32", cpu: "x64" } as const;
// The app's port, as PORT in .env.example and .claude/launch.json (mia-new-app step 1 sets all three)
const DEFAULT_PORT = 3000;

// The settings carried over from .env.local; PUBLIC_URL and MIA_LISTEN_HOST never: the package is loopback only
const CARRIED = ["STRATEGY_BASE_URL", "ANTHROPIC_API_KEY", "DATABASE_URL", "MIA_ORCHESTRATOR_MODEL", "MIA_ANALYST_MODEL", "MIA_MAX_BUDGET_USD", "STRATEGY_OAUTH_CLIENT_ID"] as const;

/** What the server needs: its sources (no tests, no developer tools, no local fixtures), pages, runtime skills, the
 *  golden questions it loads at start, and the manifest with its lock. Never var/, .env.local or db/. */
export function wanted(path: string): boolean {
  if (/(^|\/)[^/]* 2\.[^/]*$/.test(path) || path.endsWith(".DS_Store")) return false;
  if (path === "package.json" || path === "package-lock.json" || path === "evals/golden-questions.yaml") return true;
  if (path.startsWith("public/") || path.startsWith("runtime-skills/")) return true;
  if (path.startsWith("src/app/fixtures/")) return false;
  // the demo video's scenes and cards (demo-video skill): a developer's tool, not the server's
  if (path.startsWith("src/app/video/")) return false;
  return path.startsWith("src/") && !path.startsWith("src/dev/") && !path.endsWith(".test.ts");
}

const slug = appConfig.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const run = (cmd: string, argv: string[], cwd = REPO) => execFileSync(cmd, argv, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const filesUnder = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((p) => p.split("\\").join("/"));

/** A dotenv value written so that dotenv.parse reads it back unchanged. */
export function quoted(v: string): string {
  if (/^[^\s#'"`\\]+$/.test(v)) return v;
  if (!v.includes("'")) return `'${v}'`;
  if (!v.includes('"') && !v.includes("\\")) return `"${v}"`;
  throw new Error("A setting holds both quote kinds: write it by hand in your own settings.env");
}

/** What `--win` builds for Windows: the single exe (D-044, the default: the Windows program and the package in one
 *  file that installs nothing), the installer with the Windows program (the app in a window of its own), or D-041's
 *  installer, whose launcher opens the browser. */
export type WinBuild = "exe" | "installer" | "browser";
const WIN_BUILDS: readonly WinBuild[] = ["exe", "installer", "browser"];

/** The app's identity on Windows: its name (the program's file name, so also its folders in %APPDATA% and
 *  %LOCALAPPDATA%, and its install folder) and its slug (the package's file name, its Installed apps entry). A variant
 *  ("Dev", "Test") is another app beside the person's own: its own name, so its own data, settings and sign-in. */
export interface Identity {
  name: string;
  slug: string;
  variant?: string;
}
export function identity(variant?: string): Identity {
  if (!variant) return { name: appConfig.name, slug };
  return { name: `${appConfig.name} ${variant}`, slug: `${slug}-${variant.toLowerCase()}`, variant };
}

export interface Options {
  port: number;
  out: string;
  /** the Windows program alone (portable/windows), no package: no settings, no secret (the C# tasks' check) */
  hostOnly: boolean;
  /** what the Windows package is: the single exe, the installer with the window, or D-041's browser installer */
  win: WinBuild;
  /** another app beside the person's own (--variant Dev), on a port of its own */
  variant: string | undefined;
  id: Identity;
  /** makensis on the script with a dummy payload, and nothing else (the scripts' compile check) */
  nsisCheck: boolean;
}

/** A folder inside the home folder, which Docker (Colima) shares with its containers (F-228) */
export function underHome(out: string, home = homedir()): boolean {
  return resolve(out).startsWith(`${resolve(home)}/`);
}

/** The command line's options. Pure: nothing is read or written. */
export function options(argv: readonly string[], home = homedir()): Options {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const port = Number(value("--port") ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port: a number from 1 to 65535");
  const hostOnly = argv.includes("--host-only");
  const nsisCheck = argv.includes("--nsis-check");
  if (hostOnly && nsisCheck) throw new Error("--host-only and --nsis-check are two checks: one at a time");
  const win = (value("--win") ?? "exe") as WinBuild;
  if (!WIN_BUILDS.includes(win)) throw new Error("--win: installer (the app in a window of its own, installed), exe (the same in one file that installs nothing, the default) or browser (the installer that opens the browser)");
  const variant = value("--variant");
  if (variant !== undefined && !/^[A-Z][A-Za-z0-9]{1,15}$/.test(variant)) throw new Error("--variant: one word with a capital first letter, such as Dev");
  const id = identity(variant);
  const given = value("--out");
  if (variant !== undefined && !hostOnly) {
    // The browser installer's launcher (start.mjs) keeps its settings and data in a folder named after the app config,
    // not after the variant: it would share the person's own, whose settings.env (its port among them) wins
    if (win === "browser") throw new Error("--variant needs --win installer or exe: the browser installer's settings and data would be the person's own app's");
    // A variant with a server inside never shares the person's port
    if (!nsisCheck && (value("--port") === undefined || port === DEFAULT_PORT)) throw new Error(`--variant needs a --port of its own, not the app's (${DEFAULT_PORT})`);
  }
  if (hostOnly) {
    // A check's output goes to a folder of its own, never into the person's packages; the container bind-mounts it,
    // and Colima shares the home folder only (F-228)
    if (given === undefined) throw new Error("--host-only needs an --out of its own (a fresh folder under the home folder)");
    const out = resolve(given);
    if (!underHome(out, home)) throw new Error("--host-only: --out must be under the home folder, which Docker (Colima) shares");
    return { port, out, hostOnly, win, variant, id, nsisCheck };
  }
  if (nsisCheck) {
    // The compile check writes a dummy installer and removes it: never in the person's packages
    if (given === undefined) throw new Error("--nsis-check needs an --out of its own (a scratch folder, never the packages folder)");
    return { port, out: resolve(given), hostOnly, win, variant, id, nsisCheck };
  }
  // Outside ~/Documents and ~/Desktop, which iCloud may sync: the installer holds the secrets
  const out = resolve(given ?? join(home, `${slug}-packages`));
  // The Windows program is built in a container that bind-mounts a folder inside the output folder (windowsApp)
  if (win === "installer" && !underHome(out, home)) throw new Error("--win installer: --out must be under the home folder, which Docker (Colima) shares");
  return { port, out, hostOnly, win, variant, id, nsisCheck };
}

/** The single exe's folder for a build, under %LOCALAPPDATA%\<name>\app (launcher.nsi's KEY): the version's date and
 *  commit, then the first 6 hex of the payload's hash, so two builds never share a folder (two "-modified" builds of
 *  one day, a rebuild after Node 22's latest changed). Short, for Windows' paths; the full version, "-modified"
 *  included, is in the marker and in the program's version. */
export function unpackKey(version: string, payloadHash: string): string {
  const m = /^(\d{4}-\d{2}-\d{2}-[0-9a-f]{4,40})(-modified)?$/.exec(version);
  if (!m) throw new Error(`The version ${version} is not <date>-<commit>[-modified]`);
  if (!/^[0-9a-f]{6}/.test(payloadHash)) throw new Error("The payload's hash is not hex");
  return `${m[1]}-${payloadHash.slice(0, 6)}`;
}

/** The longest path the single exe unpacks, against Windows' 260 characters (259 and the end of the string), where the
 *  person's folder is the longest we allow for: C:\Users\ and a 20-character user name, then
 *  \AppData\Local\<name>\app\<key>\app\ before a path inside the package (90 characters for the app's own name).
 *  `longest` is that path inside the package; a program's file, one folder up, counts 4 characters less ("app\").
 *  Refused past 259; otherwise the room left. */
export function pathBudget(longest: number, name: string, key: string): { prefix: number; total: number; margin: number } {
  const prefix = `C:\\Users\\${"u".repeat(20)}\\AppData\\Local\\${name}\\app\\${key}\\app\\`.length;
  const total = prefix + longest;
  if (total > 259) throw new Error(`The longest path unpacked would be ${total} characters (${prefix} before a path of ${longest} inside the package), past Windows' 259: shorten the package's paths`);
  return { prefix, total, margin: 259 - total };
}

/** The single exe's file name: the installer's, with no "-setup" (a variant's slug carries its word) */
export function exeFileName(slug: string, version: string): string {
  return `${slug}-${version}-${T.label}.exe`;
}

/** A SHA-256 over what the single exe unpacks, as it lands in the build's folder: the program's files at their own
 *  paths and the package's under app/, each path, size and bytes, in path order. */
export function payloadHash(host: string, pkg: string): string {
  const files = [
    ...filesUnder(host).map((p) => ({ path: p, at: join(host, p) })),
    ...filesUnder(pkg).map((p) => ({ path: `app/${p}`, at: join(pkg, p) })),
  ]
    .filter((f) => statSync(f.at).isFile())
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const h = createHash("sha256");
  for (const f of files) {
    const bytes = readFileSync(f.at);
    h.update(`${f.path}\0${bytes.length}\0`);
    h.update(bytes);
  }
  return h.digest("hex");
}

/** The installed app's settings.env, from .env.local. Errors name the setting, never its value. */
function settingsText(port: number, name: string): { text: string; report: string[] } {
  const source = readFileSync(ENV_FILE, "utf8");
  parseConfig(source);
  const local = dotenv.parse(source);
  const v: Record<string, string> = {};
  for (const k of CARRIED) if (local[k]?.trim()) v[k] = local[k].trim();
  const line = (k: string, value: string | undefined) => (value === undefined ? `# ${k}=` : `${k}=${quoted(value)}`);
  const text = [
    `# ${name}: the app's own settings, inside the installed app. To change one, write it in your own file,`,
    `# %APPDATA%\\${name}\\settings.env, whose lines win (README.md).`,
    "# The Claude API key is a secret: the app and its installer are private, never in git, never sent by mail.",
    "",
    "# The Strategy environment",
    line("STRATEGY_BASE_URL", v.STRATEGY_BASE_URL),
    "",
    "# The app is http://127.0.0.1:<PORT>, open from this computer only (its browser signs in). Any free port.",
    line("PORT", String(port)),
    "",
    "# MIA Assistant: the Claude API key (a secret). Without it the app runs and the assistant stays off.",
    line("ANTHROPIC_API_KEY", v.ANTHROPIC_API_KEY),
    line("MIA_ORCHESTRATOR_MODEL", v.MIA_ORCHESTRATOR_MODEL),
    line("MIA_ANALYST_MODEL", v.MIA_ANALYST_MODEL),
    line("MIA_MAX_BUDGET_USD", v.MIA_MAX_BUDGET_USD),
    "",
    line("DATABASE_URL", v.DATABASE_URL),
    line("MIA_EMAIL_DELIVERY", "simulated"),
    line("MIA_EMAIL_TEST_TO_ME", "true"),
    ...(v.STRATEGY_OAUTH_CLIENT_ID ? ["", line("STRATEGY_OAUTH_CLIENT_ID", v.STRATEGY_OAUTH_CLIENT_ID)] : []),
    "",
  ].join("\n");
  const back = dotenv.parse(text);
  for (const [k, value] of Object.entries(v)) if (back[k] !== value) throw new Error(`${k} does not read back as written`);
  const config = parseConfig(text);
  if (config.hosted || config.port !== port || config.listenHost !== "127.0.0.1") throw new Error("The package's settings are not a loopback run");
  return {
    text,
    report: [`ANTHROPIC_API_KEY ${config.anthropicApiKey ? mask(config.anthropicApiKey) : "not set: MIA Assistant is off"}`, `Strategy ${config.strategyBaseUrl}, port ${port}`],
  };
}

/** The official Node 22 runtime for Windows x64, downloaded once into the cache and checked against SHASUMS256.txt. */
async function nodeRuntime(cache: string): Promise<{ version: string; archive: string; dir: string }> {
  const sums = await (await fetch(`${NODE_DIST}SHASUMS256.txt`)).text();
  const m = new RegExp(`^([0-9a-f]{64})  (node-(v22\\.[0-9.]+)-${T.node}\\.zip)$`, "m").exec(sums);
  if (!m) throw new Error(`No Node 22 for ${T.node} in ${NODE_DIST}SHASUMS256.txt`);
  const [, sum, file, version] = m as unknown as [string, string, string, string];
  const archive = join(cache, file);
  if (!existsSync(archive) || sha256(archive) !== sum) {
    console.log(`  downloading ${NODE_DIST}${file}`);
    const res = await fetch(`${NODE_DIST}${file}`);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  }
  if (sha256(archive) !== sum) throw new Error(`${file}: the checksum does not match nodejs.org's SHASUMS256.txt`);
  return { version, archive, dir: `node-${version}-${T.node}` };
}

/** Runs makensis with paths inside `work`, its output `work/out.exe`: the one on the PATH, or else Debian's in a
 *  container (the local image mia-nsis, built once from portable/nsis.Dockerfile), as PSD Desk's builder at 2b30686. */
async function makensis(work: string, defines: Record<string, string>, script: string): Promise<void> {
  const local = (() => {
    try {
      execFileSync("makensis", ["-VERSION"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  const at = (p: string) => (local ? join(work, p) : `/work/${p}`);
  const argv = ["-V2", ...Object.entries(defines).map(([k, v]) => `-D${k}=${v.startsWith("@") ? at(v.slice(1)) : v}`), at(script)];
  if (local) {
    run("makensis", argv, work);
    return;
  }
  dockerRunning("No makensis and no running Docker: start Docker (`colima start`), or install NSIS");
  try {
    docker(["image", "inspect", "mia-nsis", "--format", "{{.Id}}"]);
  } catch {
    console.log("  building the image mia-nsis (Debian's NSIS), once");
    docker(["build", "-q", "-t", "mia-nsis", "-f", join(LAUNCHERS, "nsis.Dockerfile"), LAUNCHERS]);
  }
  // The files go in through a tar stream and the installer comes out on stdout, not through Colima's shared folder,
  // whose virtual machine kept the files it had served open until the Mac's file table was full (F-170)
  const env = { ...process.env, PATH: `${join(homedir(), ".local", "bin")}:${process.env.PATH ?? ""}` };
  const out = openSync(join(work, "out.exe"), "w", 0o600);
  try {
    const tar = spawn("tar", ["-C", work, "--exclude", ".DS_Store", "--exclude", "./out.exe", "--no-xattrs", "--no-mac-metadata", "-cf", "-", "."], { stdio: ["ignore", "pipe", "inherit"] });
    const nsis = spawn("docker", ["run", "-i", "--rm", "--entrypoint", "sh", "mia-nsis", "-c", 'mkdir -p /work && tar -xf - -C /work && makensis "$@" 1>&2 && cat /work/out.exe', "makensis", ...argv], { env, stdio: [tar.stdout, out, "inherit"] });
    // "exit", not "close": tar's stdout went to docker, so Node never sees it close, and waiting for it would leave the
    // event loop with nothing to do (Node then ends, silently, with the build half done)
    tar.stdout?.destroy();
    const ended = (p: ReturnType<typeof spawn>) => new Promise<number>((done, fail) => p.on("error", fail).on("exit", (code) => done(code ?? 1)));
    const [t, n] = await Promise.all([ended(tar), ended(nsis)]);
    if (t !== 0 || n !== 0) throw new Error(`makensis in Docker failed (tar ${t}, docker ${n})`);
  } finally {
    closeSync(out);
  }
}

/** Docker's CLI, with Colima's in ~/.local/bin on the PATH (no Docker Desktop on this Mac) */
function docker(args: string[]): string {
  const env = { ...process.env, PATH: `${join(homedir(), ".local", "bin")}:${process.env.PATH ?? ""}` };
  return execFileSync("docker", args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 }).trim();
}

function dockerRunning(otherwise: string): void {
  try {
    docker(["info", "--format", "{{.ServerVersion}}"]);
  } catch {
    throw new Error(otherwise);
  }
}

/** Microsoft's .NET SDK on Linux (F-229, as PSD Desk's F-170): it builds the Windows program for .NET Framework 4.8 with
 *  the framework's reference assemblies from NuGet, and runs the program's decisions (portable/windows/tests) first.
 *  NuGet's packages stay in the Docker volume mia-nuget between builds. */
const DOTNET_IMAGE = "mcr.microsoft.com/dotnet/sdk:10.0";

/** The Windows program (portable/windows/*.cs), compiled in a container that sees its sources and an empty output folder
 *  only, never the package (its settings.env holds the secrets): "<name>.exe" with the app's icon and manifest, the
 *  WebView2 libraries and loader, and desktop\ (bridge.js, windows.css). Checked before it is used: a GUI program for
 *  x64, with its icon, manifest and version inside (cross-building could drop them silently), and the loader beside it.
 *  Returns the folder, inside `work` (which must be under the home folder: Colima shares only it). */
function windowsApp(work: string, name: string, version: string): string {
  const src = join(work, "host-src");
  const out = join(work, "host-out");
  mkdirSync(src);
  mkdirSync(out);
  for (const p of readdirSync(join(LAUNCHERS, "windows"), { recursive: true, encoding: "utf8" })) {
    const from = join(LAUNCHERS, "windows", p);
    if (/(^|\/)(bin|obj)(\/|$)/.test(p) || !statSync(from).isFile()) continue;
    mkdirSync(dirname(join(src, p)), { recursive: true });
    copyFileSync(from, join(src, p));
  }
  copyFileSync(join(LAUNCHERS, "AppIcon.ico"), join(src, "AppIcon.ico"));
  dockerRunning("The Windows program needs Docker for the .NET SDK: start it (`colima start`)");
  try {
    docker(["image", "inspect", DOTNET_IMAGE, "--format", "{{.Id}}"]);
  } catch {
    console.log(`  pulling ${DOTNET_IMAGE}, once`);
    docker(["pull", "-q", DOTNET_IMAGE]);
  }
  // The name and version go in as environment variables, never into the shell's text
  const script = [
    "set -e",
    "cp -r /src /build",
    "cd /build/tests",
    "dotnet run -c Release 2>&1 | tail -n 1",
    "cd /build",
    `dotnet build -c Release -nologo -v quiet -p:PlatformTarget=${T.cpu} -p:AssemblyName="$MIA_NAME" -p:InformationalVersion="$MIA_VERSION" -o /out`,
  ].join(" && ");
  const log = docker(["run", "--rm", "-v", `${src}:/src:ro`, "-v", `${out}:/out`, "-v", "mia-nuget:/root/.nuget/packages", "-e", "DOTNET_CLI_TELEMETRY_OPTOUT=1", "-e", "DOTNET_NOLOGO=1", "-e", `MIA_NAME=${name}`, "-e", `MIA_VERSION=${version}`, DOTNET_IMAGE, "sh", "-c", script]);
  const tests = log.split("\n").find((l) => /^(OK|FAILED) passed/.test(l));
  if (!tests?.startsWith("OK")) throw new Error(`The Windows program's decisions (portable/windows/tests): ${tests ?? log.slice(-400)}`);
  console.log(`  the Windows program's decisions: ${tests}`);

  const exe = join(out, `${name}.exe`);
  const pe = peInfo(readFileSync(exe));
  if (pe.machine !== 0x8664 || pe.subsystem !== 2) throw new Error(`${basename(exe)}: machine 0x${pe.machine.toString(16)}, subsystem ${pe.subsystem}: not a Windows GUI program for ${T.cpu}`);
  // RT_ICON 3, RT_GROUP_ICON 14, RT_VERSION 16, RT_MANIFEST 24
  const missing = [3, 14, 16, 24].filter((r) => !pe.resources.includes(r));
  if (missing.length) throw new Error(`${basename(exe)}: resources ${missing.join(", ")} missing (icon 3 and 14, version 16, manifest 24)`);
  // The loader beside the program too, where Windows looks first; the WPF control is not used
  const loader = join(out, "runtimes", `win-${T.cpu}`, "native", "WebView2Loader.dll");
  if (!existsSync(loader)) throw new Error(`WebView2Loader.dll for win-${T.cpu} is missing`);
  copyFileSync(loader, join(out, "WebView2Loader.dll"));
  rmSync(join(out, "Microsoft.Web.WebView2.Wpf.dll"), { force: true });
  for (const f of ["Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll", `${name}.exe.config`]) if (!existsSync(join(out, f))) throw new Error(`${f} is missing from the Windows program`);
  mkdirSync(join(out, "desktop"));
  for (const f of ["bridge.js", "windows.css"]) copyFileSync(join(LAUNCHERS, "desktop", f), join(out, "desktop", f));
  const image = docker(["image", "inspect", DOTNET_IMAGE, "--format", "{{index .RepoDigests 0}}"]);
  console.log(`  ${basename(exe)} (${(statSync(exe).size / 1024).toFixed(0)} KB, ${T.cpu} GUI, icon, manifest and version inside), WebView2 libraries; ${image}`);
  rmSync(src, { recursive: true, force: true });
  return out;
}

/** A Windows program's processor, subsystem and top-level resource types, from its PE headers (PE32 or PE32+). */
export function peInfo(b: Buffer): { machine: number; subsystem: number; resources: number[] } {
  if (b.length < 0x40 || b.readUInt16LE(0) !== 0x5a4d) throw new Error("not a Windows program (no MZ header)");
  const pe = b.readUInt32LE(0x3c);
  if (pe + 4 > b.length || b.readUInt32LE(pe) !== 0x4550) throw new Error("not a Windows program (no PE header)");
  const machine = b.readUInt16LE(pe + 4);
  const sections = b.readUInt16LE(pe + 6);
  const optionalSize = b.readUInt16LE(pe + 20);
  const opt = pe + 24;
  const pe32plus = b.readUInt16LE(opt) === 0x20b;
  const subsystem = b.readUInt16LE(opt + 68);
  const dirs = opt + (pe32plus ? 112 : 96);
  const resourceRva = b.readUInt32LE(dirs + 2 * 8);
  const table = opt + optionalSize;
  let resources: number[] = [];
  for (let i = 0; i < sections; i++) {
    const sh = table + i * 40;
    const va = b.readUInt32LE(sh + 12);
    const size = Math.max(b.readUInt32LE(sh + 8), b.readUInt32LE(sh + 16));
    const raw = b.readUInt32LE(sh + 20);
    if (resourceRva && resourceRva >= va && resourceRva < va + size) {
      const root = raw + (resourceRva - va);
      const named = b.readUInt16LE(root + 12);
      const ids = b.readUInt16LE(root + 14);
      resources = Array.from({ length: ids }, (_, k) => b.readUInt32LE(root + 16 + (named + k) * 8));
    }
  }
  return { machine, subsystem, resources };
}

/** --host-only: the Windows program alone, written to <out>/<name> in place of the one there; nothing else is left in
 *  <out>. No .env.local is read and no package or settings.env is staged: the build sees the program's sources only.
 *  `build` is windowsApp; a test gives its own. */
export function hostOnly(out: string, name: string, version: string, build: (work: string, name: string, version: string) => string = windowsApp): string {
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const work = mkdtempSync(join(out, ".build-"));
  try {
    const host = build(work, name, version);
    const target = join(out, name);
    rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    renameSync(host, target);
    return target;
  } finally {
    // Retried: a Finder window on the folder writes .DS_Store files into it while it is deleted (ENOTEMPTY, F-170)
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

type Compile = (work: string, defines: Record<string, string>, script: string) => Promise<void>;

/** What makensis wrote, checked: a Windows GUI program with its icon (RT_ICON 3, RT_GROUP_ICON 14) and manifest
 *  (RT_MANIFEST 24), and for the single exe its version (RT_VERSION 16; the installer has none). */
function checkNsisResult(exe: string, script: string, version: boolean): ReturnType<typeof peInfo> {
  const pe = peInfo(readFileSync(exe));
  if (pe.subsystem !== 2) throw new Error(`${script} compiled to subsystem ${pe.subsystem}: not a Windows GUI program`);
  const wanted = version ? [3, 14, 16, 24] : [3, 14, 24];
  const missing = wanted.filter((r) => !pe.resources.includes(r));
  if (missing.length) throw new Error(`${script} compiled without resources ${missing.join(", ")} (icon 3 and 14, ${version ? "version 16, " : ""}manifest 24)`);
  return pe;
}

/** --nsis-check: the Windows build's NSIS script compiled with a dummy payload (one text file as the package, and for
 *  the single exe and the installer with the window one as the program's folder: no package, no settings.env, no
 *  secret), the result checked (a Windows GUI program, with its icon and manifest, and the single exe's version) and
 *  listed, then removed with its work folder; nothing is left in `out`. `compile` is makensis; a test gives its own. */
export async function nsisCheck(out: string, win: WinBuild, id: Identity, version: string, compile: Compile = makensis): Promise<string> {
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const work = mkdtempSync(join(out, ".nsis-check-"));
  try {
    const dummy = "A dummy payload for the NSIS script's compile check (npm run portable -- --nsis-check): no package, no settings.\n";
    mkdirSync(join(work, "payload"));
    writeFileSync(join(work, "payload", "README.txt"), dummy);
    if (win !== "browser") {
      mkdirSync(join(work, "host"));
      writeFileSync(join(work, "host", "README.txt"), dummy);
    }
    const script = win === "exe" ? "launcher.nsi" : "installer.nsi";
    copyFileSync(join(LAUNCHERS, script), join(work, script));
    copyFileSync(join(LAUNCHERS, "AppIcon.ico"), join(work, "AppIcon.ico"));
    const defines: Record<string, string> =
      win === "exe"
        ? {
            APP_NAME: id.name,
            APP_SLUG: id.slug,
            VERSION: version,
            KEY: unpackKey(version, payloadHash(join(work, "host"), join(work, "payload"))),
            SRC_DIR: "@payload",
            HOST_DIR: "@host",
            EXE: `${id.name}.exe`,
            ICON: "@AppIcon.ico",
            OUT_FILE: "@out.exe",
          }
        : {
            APP_NAME: id.name,
            APP_SLUG: id.slug,
            VERSION: version,
            SRC_DIR: "@payload",
            ICON: "@AppIcon.ico",
            SIZE_KB: "1",
            OUT_FILE: "@out.exe",
            ...(win === "installer" ? { HOST_DIR: "@host", EXE: `${id.name}.exe` } : {}),
          };
    await compile(work, defines, script);
    // makensis ends with an error on any error in the script, so a program here means 0 errors
    const exe = join(work, "out.exe");
    const pe = checkNsisResult(exe, script, win === "exe");
    const what = win === "exe" ? "the single exe" : win === "installer" ? "the installer with the window program" : "the installer that opens the browser";
    return `makensis: 0 errors. ${script}, ${what}: ${(statSync(exe).size / 1024).toFixed(0)} KB, machine 0x${pe.machine.toString(16)}, GUI, resources ${pe.resources.join(", ")}; the dummy payload removed`;
  } finally {
    // Retried: a Finder window on the folder writes .DS_Store files into it while it is deleted (ENOTEMPTY, F-170)
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

async function main() {
  const o = options(process.argv.slice(2));
  const id = o.id;
  // WinForms menus, check boxes and labels, the system menu and NSIS's check boxes read "&" as an access key, so the
  // window would show "A & B" as "A  B" (kit v0.6, D-045): the Windows program has not been changed for it, nor run
  if (id.name.includes("&")) throw new Error(`the app's name "${id.name}" holds "&", which Windows' menus and NSIS read as an access key: give the app a name without it (appConfig.name) before building a Windows package`);
  const commit = run("git", ["rev-parse", "--short", "HEAD"]);
  const modified = run("git", ["status", "--porcelain", "--untracked-files=no"]) !== "";
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const version = `${date}-${commit}${modified ? "-modified" : ""}`;
  if (modified) console.log(`The working folder has changes that are not committed: the package is ${version}.`);

  if (o.hostOnly) {
    // The program alone, before any setting is read or any source staged: no secret goes near the build
    console.log(`\n${id.name}.exe ${version}, ${T.label}, the program alone`);
    console.log(`  ${hostOnly(o.out, id.name, version)}`);
    return;
  }
  if (o.nsisCheck) {
    // The script alone, on a dummy payload, before any setting is read or any source staged
    console.log(`\n${o.win === "exe" ? "launcher.nsi" : "installer.nsi"} for ${id.name} ${version}, the compile check`);
    console.log(`  ${await nsisCheck(o.out, o.win, id, version)}`);
    return;
  }
  // The single exe's program is built in a container that bind-mounts a folder inside the output folder, as the
  // installer's is; checked here, before anything is read (options() keeps an --out elsewhere valid for --win browser)
  if (o.win === "exe" && !underHome(o.out)) throw new Error("--win exe: --out must be under the home folder, which Docker (Colima) shares");

  const settings = settingsText(o.port, id.name);
  console.log(`Settings: ${settings.report.join("; ")}`);
  const sources = run("git", ["ls-files", "--cached"]).split("\n").filter((p) => wanted(p) && existsSync(join(REPO, p)));

  const cache = join(tmpdir(), `${slug}-portable-cache`);
  mkdirSync(cache, { recursive: true });
  mkdirSync(o.out, { recursive: true, mode: 0o700 });
  const work = mkdtempSync(join(o.out, ".build-"));
  try {
    const name = `${id.slug}-${version}-${T.label}`;
    const dir = join(work, name);
    console.log(`\n${name}`);
    // The Windows program first (--win exe and installer), in a container that sees its sources and an empty folder
    // only, before the package (and its settings.env) is staged
    const host = o.win === "browser" ? undefined : windowsApp(work, id.name, version);
    for (const p of sources) {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      copyFileSync(join(REPO, p), join(dir, p));
    }
    const ts = sources.filter((p) => p.startsWith("src/") && p.endsWith(".ts") && !p.endsWith(".d.ts")).map((p) => join(dir, p));
    await build({ entryPoints: ts, outdir: join(dir, "src"), outbase: join(dir, "src"), bundle: false, format: "esm", platform: "node", target: "node22", logLevel: "warning" });
    for (const f of ts) rmSync(f);
    console.log(`  ${ts.length} sources compiled`);

    // The production dependencies for Windows x64: npm takes the Agent SDK's claude.exe in place of this Mac's binary
    run("npm", ["ci", "--omit=dev", `--os=${T.os}`, `--cpu=${T.cpu}`, "--ignore-scripts", "--no-audit", "--no-fund", "--loglevel=error"], dir);
    rmSync(join(dir, "node_modules", ".bin"), { recursive: true, force: true });
    const sdk = readdirSync(join(dir, "node_modules", "@anthropic-ai")).filter((n) => n.startsWith("claude-agent-sdk-"));
    const claude = join(dir, "node_modules", "@anthropic-ai", `claude-agent-sdk-${T.os}-${T.cpu}`, "claude.exe");
    if (sdk.length !== 1 || !existsSync(claude)) throw new Error(`The Agent SDK's binary for ${T.os}-${T.cpu} is not the only one installed: ${sdk.join(", ")}`);
    const all = filesUnder(dir);
    const links = all.filter((p) => lstatSync(join(dir, p)).isSymbolicLink());
    const addons = all.filter((p) => p.endsWith(".node"));
    if (links.length || addons.length) throw new Error(`Not portable: symbolic links ${links.join(", ") || "none"}; native addons ${addons.join(", ") || "none"}`);
    console.log(`  dependencies for ${T.os}-${T.cpu}, Claude Code ${(statSync(claude).size / 1e6).toFixed(0)} MB`);

    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    manifest.scripts = { start: "node start.mjs" };
    writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

    const node = await nodeRuntime(cache);
    const unpack = join(work, `${name}.node`);
    mkdirSync(unpack);
    run("tar", ["-xf", node.archive, "-C", unpack, `${node.dir}/node.exe`, `${node.dir}/LICENSE`]);
    mkdirSync(join(dir, "runtime"));
    renameSync(join(unpack, node.dir, "node.exe"), join(dir, "runtime", "node.exe"));
    renameSync(join(unpack, node.dir, "LICENSE"), join(dir, "runtime", "LICENSE"));
    rmSync(unpack, { recursive: true });
    console.log(`  Node ${node.version} (checksum checked)`);

    copyFileSync(join(LAUNCHERS, "start.mjs"), join(dir, "start.mjs"));
    copyFileSync(join(REPO, "PORTABLE.md"), join(dir, "README.md"));
    writeFileSync(join(dir, "VERSION"), `${version}\n${T.label}\nnode ${node.version}\n`);
    writeFileSync(join(dir, "settings.env"), settings.text, { mode: 0o600 });

    // The paths inside sit under %LOCALAPPDATA%\Programs\<name>\app (about 55 characters before them), or for the
    // single exe under %LOCALAPPDATA%\<name>\app\<key>\app (pathBudget)
    const longest = Math.max(...filesUnder(dir).map((p) => p.length));
    console.log(`  longest path inside: ${longest} characters`);

    if (o.win === "exe" && host) {
      // The build's folder: its date and commit, and the payload's hash as it will be unpacked (the program beside
      // app\, the package in it); the program's own files count 4 characters less, one folder up
      const key = unpackKey(version, payloadHash(host, dir));
      const budget = pathBudget(Math.max(longest, ...filesUnder(host).map((p) => p.length - "app/".length)), id.name, key);
      console.log(`  unpacked into %LOCALAPPDATA%\\${id.name}\\app\\${key}: at most ${budget.total} of 259 characters with a 20-character user name, a margin of ${budget.margin}`);
      const file = join(o.out, exeFileName(id.slug, version));
      rmSync(file, { force: true });
      copyFileSync(join(LAUNCHERS, "launcher.nsi"), join(work, "launcher.nsi"));
      copyFileSync(join(LAUNCHERS, "AppIcon.ico"), join(work, "AppIcon.ico"));
      await makensis(
        work,
        {
          APP_NAME: id.name,
          APP_SLUG: id.slug,
          VERSION: version,
          KEY: key,
          SRC_DIR: `@${name}`,
          HOST_DIR: `@${relative(work, host)}`,
          EXE: `${id.name}.exe`,
          ICON: "@AppIcon.ico",
          OUT_FILE: "@out.exe",
        },
        "launcher.nsi",
      );
      const pe = checkNsisResult(join(work, "out.exe"), "launcher.nsi", true);
      renameSync(join(work, "out.exe"), file);
      chmodSync(file, 0o600);
      console.log(`  ${file} (${(statSync(file).size / 1e6).toFixed(0)} MB, machine 0x${pe.machine.toString(16)}, GUI, icon, manifest and version inside), the app in a window of its own (WebView2), installing nothing`);
      console.log("\nThe exe holds the Claude API key: keep it private, never send it (PORTABLE.md).");
      return;
    }
    const setup = join(o.out, `${name}-setup.exe`);
    rmSync(setup, { force: true });
    const kb = Number(run("du", ["-sk", dir]).split(/\s/)[0]) + (host ? Number(run("du", ["-sk", host]).split(/\s/)[0]) : 0);
    copyFileSync(join(LAUNCHERS, "installer.nsi"), join(work, "installer.nsi"));
    copyFileSync(join(LAUNCHERS, "AppIcon.ico"), join(work, "AppIcon.ico"));
    await makensis(
      work,
      {
        APP_NAME: id.name,
        APP_SLUG: id.slug,
        VERSION: version,
        SRC_DIR: `@${name}`,
        ICON: "@AppIcon.ico",
        SIZE_KB: String(kb),
        OUT_FILE: "@out.exe",
        // With HOST_DIR the shortcuts start the program, which shows the app in a window of its own; without it, the
        // launcher, which opens the browser
        ...(host ? { HOST_DIR: `@${relative(work, host)}`, EXE: `${id.name}.exe` } : {}),
      },
      "installer.nsi",
    );
    // "out.exe" inside: NSIS warns that a program called setup.exe gets Windows' compatibility shims
    renameSync(join(work, "out.exe"), setup);
    chmodSync(setup, 0o600);
    console.log(`  ${setup} (${(statSync(setup).size / 1e6).toFixed(0)} MB), ${host ? "the app in a window of its own (WebView2)" : "opening the browser"}`);
    console.log("\nThe installer holds the Claude API key: keep it private (PORTABLE.md).");
  } finally {
    // Retried: a Finder window on the output folder writes .DS_Store files into it while it is deleted (ENOTEMPTY, F-170)
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(`portable: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
