// node vault.mjs save | check | restore: the app's records kept as they were before takes on real data (F-246). A take
// that drafts, approves or opens something writes the data folder; this puts it back afterwards, only when every change
// since the save is the takes'. The audit log is never touched: it keeps the takes' lines.
//   Files: approvals.json and outbox.jsonl in the data folder (MIA_DATA_DIR, by default var/ beside this folder), and the
//   app's own records named in VAULT_FILES (comma-separated, such as a case register: a draft made after a case opened
//   can move it at the next read, so they go back together).
//   save     copies them into vault/ with their SHA-256 (a file not there yet is noted as absent); refuses if vault/ holds a save
//   check    what changed since the save, and which app sessions wrote the audit since then
//   restore  puts them back (an absent one removed) only if approvals.json is the saved one plus drafts made after the
//            save, outbox.jsonl the saved one plus lines of those drafts, and one app session wrote the audit since the
//            save (SESSIONS_OK=1 once checked otherwise); then compares the hashes and keeps the save, renamed
// Close the scratch Chrome first, and park its tab on about:blank between takes: any page loaded with a session can
// read, and so write, the app's records again.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT } from "./lib.mjs";

const DATA = path.resolve(process.env.MIA_DATA_DIR || path.join(ROOT, "..", "var"));
const VAULT = path.join(ROOT, "vault");
const FILES = ["approvals.json", "outbox.jsonl", ...(process.env.VAULT_FILES || "").split(",").map((f) => f.trim()).filter(Boolean)];
for (const f of FILES) if (path.basename(f) !== f) { console.error(`VAULT_FILES: file names in the data folder only (${f})`); process.exit(1); }
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const shaOf = (f) => (fs.existsSync(f) ? sha(f) : null);
const cmd = process.argv[2];
const meta = () => JSON.parse(fs.readFileSync(path.join(VAULT, "vault.json"), "utf8"));
const readJson = (f, empty) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : empty);
const readBytes = (f) => (fs.existsSync(f) ? fs.readFileSync(f) : Buffer.alloc(0));

if (cmd === "save") {
  if (fs.existsSync(path.join(VAULT, "vault.json"))) { console.error("vault/ already holds a save: restore it or move it aside first"); process.exit(1); }
  fs.mkdirSync(VAULT, { recursive: true });
  const at = new Date().toISOString(), files = {};
  for (const f of FILES) {
    const src = path.join(DATA, f);
    if (!fs.existsSync(src)) { files[f] = { absent: true }; continue; }
    fs.copyFileSync(src, path.join(VAULT, f), fs.constants.COPYFILE_EXCL);
    files[f] = { sha: sha(src), bytes: fs.statSync(src).size };
    if (sha(path.join(VAULT, f)) !== files[f].sha) { console.error("copy differs:", f); process.exit(1); }
  }
  const auditFile = path.join(DATA, "audit.jsonl");
  const auditBytes = fs.existsSync(auditFile) ? fs.statSync(auditFile).size : 0;
  fs.writeFileSync(path.join(VAULT, "vault.json"), JSON.stringify({ at, data: DATA, auditBytes, files }, null, 1));
  console.log("saved at", at, "from", DATA);
  for (const f of FILES) console.log(" ", f.padEnd(18), files[f].absent ? "absent" : `${files[f].bytes} ${files[f].sha.slice(0, 12)}`);
  process.exit(0);
}

function changes() {
  const m = meta(), out = { m, problems: [], notes: [] };
  if (path.resolve(m.data) !== DATA) out.problems.push(`the save is of ${m.data}, not of ${DATA}`);
  for (const f of FILES) {
    const was = m.files[f];
    if (!was) { out.problems.push(`${f} is not in the save`); continue; }
    const now = shaOf(path.join(DATA, f));
    out.notes.push(`${f.padEnd(18)} ${was.absent ? (now ? "created since" : "still absent") : now === was.sha ? "as saved" : now ? "changed" : "deleted since"}`);
  }
  // approvals: the saved drafts unchanged, and only drafts made after the save added
  const saved = readJson(path.join(VAULT, "approvals.json"), []), now = readJson(path.join(DATA, "approvals.json"), []);
  const byId = new Map(now.map((d) => [d.id, d]));
  for (const d of saved) if (JSON.stringify(byId.get(d.id)) !== JSON.stringify(d)) out.problems.push(`a draft from before the save changed: ${d.id} (${d.status} → ${byId.get(d.id)?.status ?? "gone"})`);
  const savedIds = new Set(saved.map((d) => d.id));
  out.added = now.filter((d) => !savedIds.has(d.id));
  for (const d of out.added) {
    if (d.createdAt < m.at) out.problems.push(`a draft not in the save but made before it: ${d.id}`);
    out.notes.push(`  + draft ${d.id} ${d.status} ${d.author} ${d.createdAt}`);
  }
  // outbox: the saved bytes first, then lines of the added drafts only
  const ob0 = readBytes(path.join(VAULT, "outbox.jsonl")), ob = readBytes(path.join(DATA, "outbox.jsonl"));
  if (!ob.subarray(0, ob0.length).equals(ob0)) out.problems.push("outbox.jsonl does not start with the saved lines");
  const addedIds = new Set(out.added.map((d) => d.id));
  for (const l of ob.subarray(ob0.length).toString("utf8").split("\n").filter(Boolean)) {
    const j = JSON.parse(l);
    if (!addedIds.has(j.draft)) out.problems.push(`an outbox line of another draft: ${j.draft}`);
    out.notes.push(`  + outbox ${j.at} ${j.via} ${j.action}`);
  }
  // the audit since the save: which app sessions wrote
  const tail = readBytes(path.join(DATA, "audit.jsonl")).subarray(m.auditBytes).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const sessions = new Map();
  for (const a of tail) if (a.session && a.session !== "server") sessions.set(a.session, (sessions.get(a.session) ?? 0) + 1);
  out.notes.push(`audit since the save: ${tail.length} lines, sessions ${[...sessions].map(([s, n]) => `${String(s).slice(0, 8)}… ${n}`).join(", ") || "none"}`);
  if (sessions.size > 1 && !process.env.SESSIONS_OK) out.problems.push(`${sessions.size} app sessions wrote since the save: was the app used outside the takes? (SESSIONS_OK=1 once checked)`);
  return out;
}

if (cmd === "check" || cmd === "restore") {
  if (!fs.existsSync(path.join(VAULT, "vault.json"))) { console.error("no save in vault/: node vault.mjs save first"); process.exit(1); }
  const c = changes();
  console.log("saved at", c.m.at); for (const n of c.notes) console.log(n);
  if (c.problems.length) { console.error("STOP:\n " + c.problems.join("\n ")); process.exit(1); }
  if (cmd === "check") { console.log("ok: every change since the save is the takes'"); process.exit(0); }
  for (const f of FILES) {
    const dest = path.join(DATA, f);
    if (c.m.files[f].absent) { fs.rmSync(dest, { force: true }); continue; }
    const tmp = path.join(DATA, `${f}.vault.tmp`);
    fs.copyFileSync(path.join(VAULT, f), tmp);
    fs.renameSync(tmp, dest);
  }
  let ok = true;
  for (const f of FILES) {
    const was = c.m.files[f], now = shaOf(path.join(DATA, f));
    const same = was.absent ? now === null : now === was.sha;
    ok &&= same;
    console.log("restored", f.padEnd(18), same ? "identical to the save" : "DIFFERS");
  }
  // the save is kept, renamed, never deleted: a new save can be made
  if (ok) { const kept = `${VAULT}-restored-${new Date().toISOString().replace(/[:.]/g, "-")}`; fs.renameSync(VAULT, kept); console.log("the save kept in", path.basename(kept)); }
  process.exit(ok ? 0 : 1);
}
console.error("node vault.mjs save | check | restore");
process.exit(1);
