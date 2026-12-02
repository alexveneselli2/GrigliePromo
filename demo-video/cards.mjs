// node cards.mjs [kind ...]: records the title and chapter cards (card.html, CSS animations) in a headless Chrome of their
// own, into frames/card-<kind>/. The cards come from CARDS, the app's own cards file (src/app/video/cards.json, say), or
// the kit's example (./cards.example.json). Each card stays readable `read` seconds (at least 5, F-244) after its last
// line has risen, then build.mjs fades it through black. Chrome: CHROME=<path>, or the installed Google Chrome.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { Recorder, sleep, W, H, DSF, ROOT, APP } from "./lib.mjs";

const FILE = process.env.CARDS ? path.resolve(process.env.CARDS) : path.join(ROOT, "cards.example.json");
const deck = JSON.parse(fs.readFileSync(FILE, "utf8"));
const kinds = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(deck.cards ?? {});
const missing = kinds.filter((k) => !deck.cards?.[k]);
if (!kinds.length || missing.length) { console.error(`node cards.mjs [kind ...]; cards in ${path.relative(process.cwd(), FILE)}: ${Object.keys(deck.cards ?? {}).join(", ")}`); process.exit(1); }

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), headless: true, args: [`--window-size=${W * DSF},${H * DSF}`] });
const ctx = await browser.newContext({ viewport: { width: W * DSF, height: H * DSF }, deviceScaleFactor: 1 });
for (const kind of kinds) {
  const card = deck.cards[kind];
  const read = Math.max(5, +(card.read ?? 5.5));
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: W * DSF, height: H * DSF, deviceScaleFactor: 1, mobile: false });
  await page.goto(pathToFileURL(path.join(ROOT, "card.html")).href);
  await page.evaluate(([card, deck, logo]) => drawCard(card, deck, logo), [card, deck, `${APP}/assets/strategy-logo.svg`]);
  await page.waitForLoadState("networkidle");
  const risen = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll(".in")].map((e) => parseFloat(e.style.animationDelay) || 0)) + 0.8);
  const ms = Math.round((risen + read + 0.8) * 1000);
  console.log(kind, "readable", read, "s →", (ms / 1000).toFixed(1), "s");
  await sleep(300);
  const rec = new Recorder(cdp, "card-" + kind);
  await rec.start();
  await sleep(200);
  await page.evaluate(() => document.body.classList.remove("paused"));
  await sleep(ms);
  console.log(kind, await rec.stop(), "frames");
  await page.close();
}
await browser.close();
