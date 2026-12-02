// Starts the app from this folder with the Node runtime beside it (a portable package: README.md). Two ways:
// - An installed app (settings.env next to this file: inside the Mac app, or the Windows installer's folder). The app's
//   files are never written to. Its settings.env (the secrets included) is merged with the person's own settings.env in
//   the app's folder for its changing files (MIA_PORTABLE_HOME; by default %APPDATA%\<name> on Windows and
//   ~/Library/Application Support/<name> on a Mac), whose values win. The result goes to the app as environment
//   variables, as on a hosted run (src/config.js reads them when there is no .env.local; the agents' environment leaves
//   them out, F-151). The data folder is data/ there. The person's file is created on the first start with comments
//   only. On Windows this launcher also opens the browser, and only opens it when the app already runs, unless a
//   desktop app started it (MIA_PORTABLE_HOST=desktop: the Windows app, F-170), which shows the app in its own window
//   and stops the server by closing this process's stdin (Windows has no SIGTERM to send): the end of stdin is the
//   server's own SIGTERM, so its exit handlers run as on a Mac.
// - A plain folder (.env.local next to this file): the settings are read by the app itself (src/config.js), never put in
//   the environment, and MIA_DATA_DIR there is relative to this folder.
// Either way the data folder's starting files (seed/) are copied only when it does not have them yet.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { appConfig } from "./src/app.config.js";
import { ENV_KEYS } from "./src/config.js";

const here = dirname(fileURLToPath(import.meta.url));
process.chdir(here);

const read = (file) => {
  try {
    return dotenv.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
};
const set = (values) => Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ""));
const installed = existsSync(join(here, "settings.env"));
const defaultHome = () =>
  process.platform === "win32"
    ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), appConfig.name)
    : join(homedir(), "Library", "Application Support", appConfig.name);
const home = process.env.MIA_PORTABLE_HOME?.trim() || (installed ? defaultHome() : undefined);
// A desktop app around the server (the Windows app): it shows the app itself, and closes stdin to stop the server
const desktopHost = process.env.MIA_PORTABLE_HOST === "desktop";
// On Windows the browser installer's shortcut runs this launcher in a console window: it opens the browser itself
const opensBrowser = installed && process.platform === "win32" && !desktopHost;
if (desktopHost) {
  const stop = () => {
    // src/web/main.ts takes SIGTERM (process.exit, so the exit handlers run); before it is loaded, exit at once
    if (!process.emit("SIGTERM", "SIGTERM")) process.exit(0);
  };
  process.stdin.on("end", stop);
  process.stdin.on("error", stop);
  process.stdin.resume();
}

const answers = (url) =>
  fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2000) })
    .then((r) => r.ok)
    .catch(() => false);
const openBrowser = (url) => spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();

let settings;
let dataDir;
if (home) {
  const own = join(home, "settings.env");
  mkdirSync(home, { recursive: true });
  if (!existsSync(own)) {
    writeFileSync(
      own,
      [
        "# Your own settings for this app. A line set here wins over the app's (the Strategy address, the Claude API key,",
        "# the database URL, the port). Remove the # and write the value; stop the app and start it again after a change.",
        "# PORT=3000",
        "# ANTHROPIC_API_KEY=",
        "# DATABASE_URL=",
        "# MIA_EMAIL_DELIVERY=simulated",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
  }
  const bundled = read("settings.env");
  if (!bundled) {
    console.error(`The app's settings are missing: ${join(here, "settings.env")}.`);
    process.exit(1);
  }
  settings = { ...set(bundled), ...set(read(own) ?? {}) };
  settings.MIA_DATA_DIR = resolve(home, settings.MIA_DATA_DIR ?? "data");
  for (const k of ENV_KEYS) {
    if (settings[k] !== undefined) process.env[k] = settings[k];
    else delete process.env[k];
  }
  dataDir = settings.MIA_DATA_DIR;
  console.log(`Settings: the app's, with yours from ${own}`);
} else {
  settings = read(".env.local");
  if (!settings) {
    console.error(`The settings file is missing: ${join(here, ".env.local")} (README.md).`);
    process.exit(1);
  }
  dataDir = resolve(settings.MIA_DATA_DIR?.trim() || "var");
}

const url = `http://127.0.0.1:${settings.PORT?.trim() || 3000}`;
if (opensBrowser) {
  process.title = appConfig.name;
  if (await answers(url)) {
    console.log(`${appConfig.name} is already running: ${url}`);
    openBrowser(url);
    process.exit(0);
  }
}

try {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, ".write-check"), "");
  rmSync(join(dataDir, ".write-check"));
} catch (e) {
  console.error(`The data folder ${dataDir} is not writable (${e.code ?? e.message}). Set MIA_DATA_DIR in the settings.`);
  process.exit(1);
}
for (const f of ["people.json", "prefs.json"]) {
  if (existsSync(join("seed", f)) && !existsSync(join(dataDir, f))) {
    copyFileSync(join("seed", f), join(dataDir, f));
    console.log(`Data folder: ${f} copied from the package.`);
  }
}
console.log(`Data folder: ${dataDir}`);
if (!settings.ANTHROPIC_API_KEY?.trim()) console.warn("ANTHROPIC_API_KEY is not set: the app runs, MIA Assistant stays off.");
if (!settings.DATABASE_URL?.trim()) console.warn("DATABASE_URL is not set: the pages read, nothing is saved.");

await import("./src/web/main.js");

if (opensBrowser) {
  for (let i = 0; i < 120; i++) {
    if (await answers(url)) {
      openBrowser(url);
      console.log(`Opened ${url} in the browser. Closing this window stops ${appConfig.name}.`);
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}
