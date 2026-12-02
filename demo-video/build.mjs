// CLIPS=card-intro,welcome,ask,card-outro node build.mjs [out.mp4]: each recorded scene becomes an MP4 at 30 fps, the waits
// between its "fast" and "slow" marks squeezed to FAST seconds at most (and only those), then the clips are joined in
// CLIPS's order with crossfades (through black next to a title card), a fade in and a fade out.
//   SPEED='{"ask":0.91}'   a scene slower than recorded; faster than 1 only with ALLOW_FAST=1: a sped-up take reads as
//                          rushed (F-245); meet a time limit by cutting beats, not by speeding up
//   CUT='{"ask":[[17.9,20.0]]}'  seconds of a scene left out (what slides under the cursor after a click, F-246)
//   CAP='{"ask":31.8}'     the most seconds of a scene, from its start (never on a card: F-244)
//   LIMIT=180              refuse a video longer than this many seconds (none by default)
//   TITLE="…"              the video's title in its metadata
// It prints each caption's seconds on screen against the reading time record.mjs held it for, and refuses a video with
// a caption shown for less, unless ALLOW_SHORT=1. A clip whose frames were deleted is taken as clips/<scene>.mp4.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, FFMPEG, FFPROBE } from "./lib.mjs";

const json = (name) => ({ ...JSON.parse(process.env[name] || "{}") });
const ORDER = (process.env.CLIPS || "").split(",").map((s) => s.trim()).filter(Boolean);
if (!ORDER.length) { console.error("CLIPS=<scene>,<scene>,… node build.mjs [out.mp4]: the scenes and cards in the video's order"); process.exit(1); }
const FPS = 30, XF = 0.5, FAST = +(process.env.FAST || 1.0);
const SPEED = json("SPEED"), CUT = json("CUT"), CAP = json("CAP");
for (const [name, k] of Object.entries(SPEED)) {
  if (!(k > 0)) { console.error(`SPEED for ${name}: a number above 0`); process.exit(1); }
  if (k > 1 && !process.env.ALLOW_FAST) { console.error(`SPEED for ${name} is ${k}: faster than recorded reads as rushed (F-245); ALLOW_FAST=1 to keep it`); process.exit(1); }
}
const OUT = path.resolve(process.argv[2] || path.join(ROOT, "demo.mp4"));
const clipsDir = path.join(ROOT, "clips");
fs.mkdirSync(clipsDir, { recursive: true });
const probe = (mp4) => +execFileSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", mp4], { encoding: "utf8" }).trim();
const shortCaps = [];

function clip(name) {
  const dir = path.join(ROOT, "frames", name);
  const kept = path.join(clipsDir, `${name}.mp4`);
  if (!fs.existsSync(path.join(dir, "timeline.json"))) {
    if (!fs.existsSync(kept)) { console.error(`${name}: no frames/${name}/timeline.json and no clips/${name}.mp4: record it first`); process.exit(1); }
    const dur = probe(kept);
    console.log(name.padEnd(14), `kept from the last build → ${dur.toFixed(1)} s`);
    return { mp4: kept, dur };
  }
  const { frames, marks } = JSON.parse(fs.readFileSync(path.join(dir, "timeline.json"), "utf8"));
  const start = marks.find((m) => m.name === "start").t;
  const end = Math.min(marks.findLast((m) => m.name === "end").t, start + (name.startsWith("card-") ? Infinity : CAP[name] ?? Infinity));
  const spans = [];
  for (const m of marks) {
    if (m.name === "fast") spans.push({ a: m.t, b: end });
    if (m.name === "slow" && spans.length) spans.at(-1).b = m.t;
  }
  for (const s of spans) s.k = Math.max(1, (s.b - s.a) / FAST);
  // the end of a cut snaps to a frame, so no frame from inside the cut shows; a squeezed wait that begins inside the cut
  // begins where the cut ends
  for (const [a, b] of CUT[name] ?? []) {
    const cut = { a: start + a, b: frames.find((f) => f.t >= start + b)?.t ?? start + b, k: Infinity };
    for (const s of spans) if (s.a >= cut.a && s.a < cut.b) { s.a = cut.b; s.k = Math.max(1, (s.b - s.a) / FAST); }
    spans.push(cut);
  }
  spans.sort((x, y) => x.a - y.a);
  // the output time of a recording time: real time, except inside the spans, k times faster
  const out = (t) => {
    let o = 0, p = start;
    for (const s of spans) {
      if (t <= s.a) break;
      o += s.a - p;
      if (t < s.b) return o + (t - s.a) / s.k;
      o += (s.b - s.a) / s.k;
      p = s.b;
    }
    return o + Math.max(0, t - p);
  };
  const shown = frames.filter((f, i) => f.t <= end && (f.t >= start || frames[i + 1]?.t > start));
  const sp = SPEED[name] ?? 1;
  let list = "ffconcat version 1.0\n", total = 0;
  shown.forEach((f, i) => {
    const from = i === 0 ? 0 : out(Math.max(f.t, start));
    const to = out(Math.min(shown[i + 1]?.t ?? end, end));
    if (to - from <= 0) return;
    list += `file '${path.join(dir, f.f)}'\nduration ${((to - from) / sp).toFixed(5)}\n`;
    total = to / sp;
  });
  list += `file '${path.join(dir, shown.at(-1).f)}'\n`;
  const listFile = path.join(clipsDir, `${name}.txt`), mp4 = path.join(clipsDir, `${name}.mp4`);
  fs.writeFileSync(listFile, list);
  execFileSync(FFMPEG, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-vf", `fps=${FPS},scale=1920:1080:flags=lanczos,format=yuv420p,setsar=1`, "-t", total.toFixed(3), "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-r", String(FPS), mp4]);
  const dur = probe(mp4) || total;
  console.log(name.padEnd(14), `${(end - start).toFixed(1)} s recorded → ${dur.toFixed(1)} s`, spans.map((s) => `(${(s.b - s.a).toFixed(1)} s ×${s.k === Infinity ? "cut" : s.k.toFixed(1)})`).join(" "));
  // each caption's seconds on screen in the video against the reading time record.mjs held it for ("cap|<need>|<title>")
  marks.forEach((m, i) => {
    if (!m.name.startsWith("cap|")) return;
    const [, need, title] = m.name.split("|");
    const b = marks.slice(i + 1).find((n) => n.name.startsWith("cap|") || n.name === "cap-off" || n.name === "end")?.t ?? end;
    const secs = (out(Math.min(b, end)) - out(Math.max(m.t, start))) / sp;
    const ok = secs >= +need - 0.25;
    if (!ok) shortCaps.push(`${name}: "${title}" ${secs.toFixed(1)} s of ${need} s`);
    console.log(`   ${ok ? "ok   " : "SHORT"} ${secs.toFixed(1).padStart(5)} s${+need ? ` (needs ${(+need).toFixed(1)})` : ""} ${title}`);
  });
  return { mp4, dur };
}

const parts = ORDER.map(clip);
const args = ["-y", "-loglevel", "error"];
for (const p of parts) args.push("-i", p.mp4);
let graph = parts.map((_, i) => `[${i}:v]settb=AVTB,fps=${FPS},format=yuv420p[v${i}]`).join(";");
// through black next to a title card (two different layouts would blend into each other), a plain crossfade between scenes
const isCard = (name) => name.startsWith("card-");
let last = "v0", offset = 0, overlap = 0;
for (let i = 1; i < parts.length; i++) {
  const card = isCard(ORDER[i - 1]) || isCard(ORDER[i]), xf = card ? 0.8 : XF;
  offset += parts[i - 1].dur - xf;
  overlap += xf;
  graph += `;[${last}][v${i}]xfade=transition=${card ? "fadeblack" : "fade"}:duration=${xf}:offset=${offset.toFixed(3)}[x${i}]`;
  last = `x${i}`;
}
const total = parts.reduce((s, p) => s + p.dur, 0) - overlap;
graph += `;[${last}]fade=t=in:st=0:d=0.6,fade=t=out:st=${Math.max(0, total - 0.9).toFixed(3)}:d=0.9[out]`;
args.push("-filter_complex", graph, "-map", "[out]", "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-metadata", `title=${process.env.TITLE || "MIA app: product walkthrough"}`, OUT);
const LIMIT = +(process.env.LIMIT || Infinity);
if (total > LIMIT) { console.error(`Too long: ${total.toFixed(1)} s, the limit is ${LIMIT} s: cut beats, do not speed the takes up (F-245)`); process.exit(1); }
if (shortCaps.length && !process.env.ALLOW_SHORT) { console.error("Captions on screen for less than their reading time:\n " + shortCaps.join("\n ")); process.exit(1); }
execFileSync(FFMPEG, args, { stdio: "inherit" });
console.log(`${OUT}: ${total.toFixed(1)} s, ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB`);
