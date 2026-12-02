// The demo-video toolkit's recording helpers (kit v0.6, F-244 to F-246, F-249): drive a Chrome signed in to the app over
// the DevTools protocol, record the tab with Page.startScreencast (JPEG frames with their timestamps), and draw a demo
// cursor, click ripples, captions and a spotlight inside the page. The app is never changed: everything the viewer sees
// on top of it lives outside <body>.
import { chromium } from "playwright-core";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const W = 1440, H = 810, DSF = 4 / 3; // 1920 × 1080 pixels
/** The app's address: its port from PORT, or APP in full (a rehearsal on a harness sets APP) */
export const APP = new URL(process.env.APP || `http://127.0.0.1:${process.env.PORT || 3000}`).origin;
/** The scratch Chrome's DevTools address (step 2 of the skill); a headless one for a rehearsal or a signed-out take */
export const CDP = process.env.CDP || "http://127.0.0.1:9335";
export const ROOT = path.dirname(fileURLToPath(import.meta.url));

const require = createRequire(import.meta.url);
/** ffmpeg and ffprobe from their packages (any platform they support); FFMPEG and FFPROBE override them */
export const FFMPEG = process.env.FFMPEG || require("ffmpeg-static");
export const FFPROBE = process.env.FFPROBE || require("ffprobe-static").path;

// The write guard: every request to the app that is not a read is aborted, unless its path is allowed for the scene, so
// a take cannot change the app's records by accident (F-246). A scene allows only the paths it means to write.
const allowed = new Set();
export const blocked = [];
export function allowWrites(paths = []) { allowed.clear(); for (const p of paths) allowed.add(p); }

export async function connect() {
  const browser = await chromium.connectOverCDP(CDP);
  const ctx = browser.contexts()[0] ?? (await browser.newContext());
  let page = ctx.pages().find((p) => p.url().startsWith(APP));
  if (!page) { page = await ctx.newPage(); await page.goto(APP + "/"); }
  await page.bringToFront();
  await page.route((u) => u.origin === APP, (route) => {
    const req = route.request(), p = new URL(req.url()).pathname;
    if (["GET", "HEAD"].includes(req.method()) || allowed.has(p)) return route.continue();
    blocked.push(`${req.method()} ${p}`);
    console.log("GUARD blocked", req.method(), p);
    return route.abort();
  });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DSF, mobile: false });
  return { browser, ctx, page, cdp };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Recorder {
  constructor(cdp, name) { this.cdp = cdp; this.name = name; this.dir = path.join(ROOT, "frames", name); }
  async start() {
    await fs.rm(this.dir, { recursive: true, force: true });
    await fs.mkdir(this.dir, { recursive: true });
    this.frames = []; this.marks = []; this.writes = [];
    this.onFrame = ({ data, metadata, sessionId }) => {
      this.cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      const f = `${String(this.frames.length).padStart(6, "0")}.jpg`;
      this.frames.push({ f, t: metadata.timestamp ?? Date.now() / 1000 });
      this.writes.push(fs.writeFile(path.join(this.dir, f), Buffer.from(data, "base64")));
    };
    this.cdp.on("Page.screencastFrame", this.onFrame);
    await this.cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W * DSF, maxHeight: H * DSF, everyNthFrame: 1 });
    this.mark("start");
  }
  mark(name) { this.marks.push({ name, t: Date.now() / 1000 }); }
  async stop() {
    this.mark("end");
    await this.cdp.send("Page.stopScreencast");
    this.cdp.off("Page.screencastFrame", this.onFrame);
    await Promise.all(this.writes);
    await fs.writeFile(path.join(this.dir, "timeline.json"), JSON.stringify({ frames: this.frames, marks: this.marks }, null, 1));
    return this.frames.length;
  }
}

// --- What the viewer sees on top of the app: cursor, ripple, caption, spotlight (outside <body>, so the app never redraws them)
/** The badge shown while a wait is sped up in the build (the language of the video's captions: SPEED_LABEL) */
const SPEED_LABEL = process.env.SPEED_LABEL || "▶▶ sped up";
export async function overlay(page) {
  await page.evaluate(([W, H, speedLabel]) => {
    if (document.getElementById("vx-style")) return;
    const st = document.createElement("style");
    st.id = "vx-style";
    st.textContent = `
      #vx-cursor{position:fixed;left:0;top:0;width:24px;height:24px;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35));transition:opacity .3s}
      .vx-ripple{position:fixed;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;border:3px solid #fa660f;background:rgba(250,102,15,.18);z-index:2147483646;pointer-events:none;animation:vxr .6s ease-out forwards}
      @keyframes vxr{from{transform:scale(.25);opacity:1}to{transform:scale(1.35);opacity:0}}
      #vx-cap{position:fixed;left:50%;bottom:26px;transform:translate(-50%,14px);opacity:0;transition:opacity .45s,transform .45s;z-index:2147483645;pointer-events:none;width:max-content;max-width:940px;background:rgba(22,20,19,.94);color:#fff;border-radius:14px;padding:13px 22px 14px 20px;border-left:5px solid #fa660f;font-family:Arial,Helvetica,sans-serif;box-shadow:0 18px 40px -12px rgba(0,0,0,.5)}
      #vx-cap.on{opacity:1;transform:translate(-50%,0)}
      #vx-cap.top{bottom:auto;top:76px}
      #vx-cap.left{left:262px;max-width:700px;transform:translate(0,14px)}
      #vx-cap.left.on{transform:translate(0,0)}
      #vx-cap .e{font-size:11.5px;letter-spacing:.13em;text-transform:uppercase;color:#ff8a3d;font-weight:bold;margin-bottom:5px}
      #vx-cap .t{font-size:20px;font-weight:bold;line-height:1.25}
      #vx-cap .s{font-size:15px;color:#d9d6d2;margin-top:5px;line-height:1.38}
      #vx-hl{position:fixed;left:0;top:0;width:0;height:0;z-index:2147483644;pointer-events:none;border:3px solid #fa660f;border-radius:12px;box-shadow:0 0 0 9999px rgba(20,18,16,.32);opacity:0;transition:opacity .4s,left .5s,top .5s,width .5s,height .5s}
      #vx-hl.on{opacity:1}
      #vx-speed{position:fixed;right:22px;top:72px;z-index:2147483645;pointer-events:none;background:rgba(22,20,19,.88);color:#fff;font:bold 13px Arial,Helvetica,sans-serif;padding:7px 12px;border-radius:999px;opacity:0;transition:opacity .3s}
      #vx-speed.on{opacity:1}`;
    document.documentElement.append(st);
    const c = document.createElement("div");
    c.id = "vx-cursor";
    c.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M3 2l15.5 11.2-6.6.9 3.9 7.6-3 1.5-3.9-7.7L3 20z" fill="#fff" stroke="#1a1a1a" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    c.dataset.x = String(W * 0.62); c.dataset.y = String(H * 0.55);
    c.style.transform = `translate(${c.dataset.x - 3}px,${c.dataset.y - 2}px)`;
    const cap = document.createElement("div"); cap.id = "vx-cap";
    const hl = document.createElement("div"); hl.id = "vx-hl";
    const sp = document.createElement("div"); sp.id = "vx-speed"; sp.textContent = speedLabel;
    document.documentElement.append(hl, cap, sp, c);
  }, [W, H, SPEED_LABEL]);
}

export async function moveTo(page, x, y, ms = 750) {
  await page.evaluate(([x, y, ms]) => new Promise((done) => {
    const c = document.getElementById("vx-cursor");
    const x0 = +c.dataset.x, y0 = +c.dataset.y, dx = x - x0, dy = y - y0, len = Math.hypot(dx, dy) || 1;
    const t0 = performance.now(), ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms), e = ease(k), bow = Math.sin(Math.PI * e) * Math.min(60, len * 0.08);
      const cx = x0 + dx * e - (dy / len) * bow, cy = y0 + dy * e + (dx / len) * bow;
      c.style.transform = `translate(${cx - 3}px,${cy - 2}px)`;
      if (k < 1) requestAnimationFrame(step); else { c.dataset.x = x; c.dataset.y = y; done(); }
    };
    requestAnimationFrame(step);
  }), [x, y, ms]);
  await page.mouse.move(x, y);
}

export async function centre(target) {
  await target.scrollIntoViewIfNeeded().catch(() => {});
  const b = await target.boundingBox();
  if (!b) throw new Error("no box for " + target);
  return [b.x + b.width / 2, b.y + b.height / 2, b];
}

export async function hover(page, target, ms) { const [x, y] = await centre(target); await moveTo(page, x, y, ms); }

async function ripple(page, x, y) {
  await page.evaluate(([x, y]) => {
    const r = document.createElement("div"); r.className = "vx-ripple"; r.style.left = x + "px"; r.style.top = y + "px";
    document.documentElement.append(r); setTimeout(() => r.remove(), 700);
  }, [x, y]);
}

/** The demo cursor glides to the element, then Playwright clicks the element itself (not whatever sits under a point) */
export async function clickEl(page, target, { ms = 750, pause = 150 } = {}) {
  const [x, y] = await centre(target);
  await moveTo(page, x, y, ms);
  await sleep(pause);
  await ripple(page, x, y);
  await target.click();
}

export async function caption(page, eyebrow, title, sub = "", { top = false, left = false } = {}) {
  await page.evaluate(([e, t, s, top, left]) => {
    const cap = document.getElementById("vx-cap");
    if (!t) { cap.classList.remove("on"); return; }
    const esc = (v) => v.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    const fresh = () => { cap.innerHTML = (e ? `<div class="e">${esc(e)}</div>` : "") + `<div class="t">${esc(t)}</div>` + (s ? `<div class="s">${esc(s)}</div>` : ""); cap.classList.toggle("top", top); cap.classList.toggle("left", left); cap.classList.add("on"); };
    if (cap.classList.contains("on")) { cap.classList.remove("on"); setTimeout(fresh, 380); } else fresh();
  }, [eyebrow, title, sub, top, left]);
  await sleep(title ? 500 : 420);
}

/** A frame around one element, or around the union of several (an array), with the rest of the page dimmed */
export async function spotlight(page, target, pad = 8) {
  let b = null;
  for (const t of target ? [target].flat() : []) {
    const r = await t.boundingBox();
    if (!r) continue;
    b = !b ? r : (() => { const x = Math.min(b.x, r.x), y = Math.min(b.y, r.y); return { x, y, width: Math.max(b.x + b.width, r.x + r.width) - x, height: Math.max(b.y + b.height, r.y + r.height) - y }; })();
  }
  await page.evaluate(([b, pad]) => {
    const hl = document.getElementById("vx-hl");
    if (!b) { hl.classList.remove("on"); return; }
    const wasOn = hl.classList.contains("on");
    if (!wasOn) hl.style.transition = "none";
    Object.assign(hl.style, { left: b.x - pad + "px", top: b.y - pad + "px", width: b.width + 2 * pad + "px", height: b.height + 2 * pad + "px" });
    if (!wasOn) { void hl.offsetWidth; hl.style.transition = ""; }
    hl.classList.add("on");
  }, [b, pad]);
  await sleep(450);
}

export async function speedBadge(page, on) { await page.evaluate((on) => document.getElementById("vx-speed").classList.toggle("on", on), on); }

export async function typeSlow(page, text, delay = 38) { await page.keyboard.type(text, { delay }); }
