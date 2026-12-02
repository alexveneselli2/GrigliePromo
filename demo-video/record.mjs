// node record.mjs <scene> [...]: records each scene into frames/<scene>/ (its JPEG frames and timeline.json), for
// build.mjs. The scenes come from SCENES, a module of the app's own (src/app/video/scenes.mjs, say), or the kit's example
// (./scenes.mjs: dry, welcome, ask, approvals). A scenes module's default export takes the toolkit below and returns
// { name: async (rec) => … }; each scene starts the recorder itself (`await rec.start()`), after setting the page up.
//
// The pace (F-245): takes at their recorded pace. Waits for the app or MIA Assistant go between fast(rec) and slow(rec):
// build.mjs squeezes them to about a second with a "sped up" badge, and nothing else is sped up. DW shortens every wait of
// 1.2 s or more in the scene's own script (1 by default: no wait shortened; the POC's long walkthrough used 0.65).
// Captions: with HOLD=1 each one stays up for its reading time (BASE + PER_WORD a word, at least FLOOR seconds) in the
// video's own time, never inside a squeezed wait; build.mjs reports each caption's seconds on screen either way (F-244).
// The write guard (lib.mjs) aborts every request to the app that is not a read, unless the scene allows its path.
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as lib from "./lib.mjs";

const { connect, allowWrites, blocked, Recorder, overlay, clickEl, caption: captionRaw, speedBadge, sleep: sleepRaw, APP, ROOT } = lib;
const DW = +(process.env.DW || 1);
const sleep = (ms) => sleepRaw(ms >= 1200 ? ms * DW : ms);

const HOLD = process.env.HOLD === "1";
const PER_WORD = +(process.env.PER_WORD || 0.32), BASE = 1.0, FLOOR = 3.0;
const words = (s) => (s ? s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length : 0);
const readTime = (title, sub) => (HOLD ? Math.max(FLOOR, BASE + PER_WORD * (words(title) + words(sub))) : 0);
const nowS = () => Date.now() / 1000;
let REC = null, shown = null; // shown: { need, acc, since, title }; since is null inside a squeezed wait
const mark = (name) => { if (REC?.marks) REC.mark(name); };
async function hold() {
  if (!shown) return;
  if (shown.since === null) { console.warn("caption held inside a squeezed wait:", shown.title); return; }
  const left = shown.need - (shown.acc + nowS() - shown.since);
  if (left > 0) await sleepRaw(left * 1000);
}
/** A caption at the bottom (or { top: true }, or { left: true } beside MIA Assistant's panel); caption(page, null) hides it */
async function caption(page, eyebrow, title, sub = "", opts = {}) {
  await hold();
  if (shown) mark("cap-off");
  shown = null;
  await captionRaw(page, eyebrow, title, sub, opts);
  if (title) { shown = { need: readTime(title, sub), acc: 0, since: nowS(), title }; mark(`cap|${shown.need.toFixed(2)}|${title}`); }
}
/** A wait build.mjs squeezes: the caption on screen is read in full first */
async function fast(rec) {
  await hold();
  if (shown) { shown.acc += nowS() - shown.since; shown.since = null; }
  rec.mark("fast");
}
function slow(rec) { rec.mark("slow"); if (shown) shown.since = nowS(); }

const { page, cdp } = await connect();
const view = (sel) => page.locator("#view").locator(sel);
const wait = (sel, timeout = 120000) => page.waitForSelector(sel, { timeout });
const smooth = async (target, block = "center") => { await target.evaluate((el, b) => el.scrollIntoView({ behavior: "smooth", block: b }), block); await sleep(850); };

/** Opens a page of the app as a first visit would: no record tabs, the panel closed, the overlay drawn */
async function fresh(hash, ready) {
  await page.evaluate(() => {
    if (typeof S !== "undefined") S.tabs = [];
    try {
      localStorage.removeItem("mia-side");
      localStorage.setItem("mia-assistant", "0");
      for (const k of ["mia-tabs", "mia-module", "mia-module-pages"]) sessionStorage.removeItem(k);
    } catch {}
  });
  await page.goto(APP + "/" + hash);
  await page.reload();
  await page.waitForFunction(() => typeof S !== "undefined" && S.me, null, { timeout: 60000 });
  if (ready) await wait(ready);
  await sleep(500);
  await overlay(page);
}
/** Asks MIA Assistant from a button or a chip and waits for the whole answer, the wait marked to be squeezed. `pre`:
 *  milliseconds the caption is read at real pace while MIA Assistant starts, before the squeezed wait. */
async function answer(rec, trigger, cap, pre = 0) {
  await hold();
  await clickEl(page, trigger);
  if (cap) await caption(page, ...cap, { left: true });
  if (pre) await sleepRaw(pre);
  await fast(rec);
  await speedBadge(page, true);
  await sleep(1200);
  await page.waitForFunction(() => !S.chatBusy && document.querySelector("#messages .msg:last-child .stats"), null, { timeout: 240000 });
  await sleep(700);
  await speedBadge(page, false);
  slow(rec);
  return page.locator("#messages .msg").last();
}
async function openPanel() {
  if (!(await page.evaluate(() => S.assistantOpen))) { await clickEl(page, page.locator("#assistant-toggle")); await sleep(600); }
}
/** A new conversation; the chat stays allowed afterwards, for the scene's questions */
async function resetChat() { allowWrites(["/api/chat", "/api/chat/reset"]); await page.evaluate(() => fetch("/api/chat/reset", { method: "POST" })); }

const toolkit = { ...lib, page, cdp, view, wait, smooth, sleep, sleepRaw, caption, fast, slow, fresh, answer, openPanel, resetChat };
const SCENES = process.env.SCENES ? path.resolve(process.env.SCENES) : path.join(ROOT, "scenes.mjs");
const scenes = (await import(pathToFileURL(SCENES).href)).default(toolkit);

const names = process.argv.slice(2);
if (!names.length || names.some((n) => !scenes[n])) {
  console.error(`node record.mjs <scene> [...]; scenes in ${path.relative(process.cwd(), SCENES)}: ${Object.keys(scenes).join(", ")}`);
  process.exit(1);
}
for (const name of names) {
  allowWrites([]);
  shown = null;
  const rec = new Recorder(cdp, name);
  REC = rec;
  console.log("scene", name, "on", APP);
  await scenes[name](rec);
  await hold();
  if (shown) mark("cap-off");
  shown = null;
  await sleepRaw(400);
  console.log(name, await rec.stop(), "frames");
  REC = null;
}
allowWrites([]);
if (blocked.length) console.log("the write guard aborted:", blocked.join(", "));
process.exit(0);
