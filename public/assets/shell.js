// The app shell (mia-ui skill): hash router, record tabs, sidebar, search, MIA Assistant panel, approvals and audit.
// Generic: the app's views register themselves in Shell from their own file (public/assets/views.js), then call
// Shell.start(). Every figure comes from the server's Mosaic queries with the signed-in user's token; the page holds no
// credential. Kit v3.3: mia-gdo's shell (G4), itself Sprint 0's app.js made generic, with email drafts (D-015).
"use strict";

const $ = (id) => document.getElementById(id);
const S = { me: null, app: null, ui: null, lang: "it", nav: "side", data: {}, tabs: [], route: { name: "" }, section: "", module: "", chatBusy: false, assistantOpen: true, drafts: null, actions: {}, approvals: { filter: "pending" }, audit: { kind: "" } };
/** What a page adds: sections and record views, what MIA Assistant sees on screen, and the search over the app's records
 *  (no search function: no search box). Each section is { name, icon, label, group?, shared? }, label being a key of the
 *  UI strings; group (optional, a key of the UI strings too) puts the section in a module of its own (F-131, F-135): the
 *  sections with none form the first module, named by ui.navMain, and come first. With two modules or more the sidebar
 *  shows one module at a time under a switcher; `shared: true` puts a section in the block every module shows (with
 *  Approvals, the audit log and the identity check). `groups` (optional): per module key, { icon, purpose, questions },
 *  the purpose and the questions being keys of the UI strings (a line under the module's name in the switcher; MIA
 *  Assistant's sample questions on that module's pages when the page gives none).
 *  Kit v0.5: `background`, the [key, path] pairs loaded one at a time after the first page has drawn; `onKey(e)`, the
 *  app's keys, before the shell's own (return true when handled); `onDrafts(drafts)`, called whenever the drafts change.
 *  A search hit may carry `group`: the current module's hits come first, the others under their module's name.
 *  The views call `Shell.contextChanged()` when what `context()` returns changes without a new page (a choice on the
 *  page): MIA Assistant's panel shows the new context at once (F-166). */
const Shell = { sections: [], records: {}, groups: {}, views: {}, context: () => null, search: undefined, background: [], onKey: undefined, onDrafts: undefined, contextChanged: () => updateAssistantContext() };

// --- Modules (F-135): pure, so test/shell-modules.test.ts runs them with no page
const FIRST_MODULE = "navMain";
/** The modules in sidebar order: [{ key, sections: [name, …] }]; shared sections belong to none */
function modulesOf(sections) {
  const out = [];
  for (const s of sections) {
    if (s.shared) continue;
    const key = s.group ?? FIRST_MODULE;
    let m = out.find((x) => x.key === key);
    if (!m) out.push((m = { key, sections: [] }));
    m.sections.push(s.name);
  }
  return out;
}
/** A route's module: its section's, or its record's section's; null for a page every module shares */
function moduleOfRoute(route, sections, records) {
  const name = records[route.name] && route.arg ? records[route.name].section : route.name;
  const s = sections.find((x) => x.name === name);
  return !s || s.shared ? null : s.group ?? FIRST_MODULE;
}
/** Where switching to a module goes: its last page if that is a section, or a record whose tab is still open; else its
 *  last section (kept across visits); else its first section */
function moduleTarget(key, modules, lastPage, lastSection, tabs) {
  const m = modules.find((x) => x.key === key);
  if (!m) return null;
  const [, kind, arg] = /^#\/([a-z]+)(?:\/(.+))?$/.exec(lastPage?.[key] ?? "") ?? [];
  if (kind && !arg && m.sections.includes(kind)) return lastPage[key];
  if (kind && arg && tabs.some((t) => t.kind === kind && t.id === decodeURIComponent(arg))) return lastPage[key];
  return `#/${m.sections.includes(lastSection?.[key]) ? lastSection[key] : m.sections[0]}`;
}
/** The record tabs one module shows; with one module, all of them */
function tabsOfModule(key, tabs, sections, records) {
  if (modulesOf(sections).length < 2) return tabs;
  return tabs.filter((t) => moduleOfRoute({ name: t.kind, arg: t.id }, sections, records) === key);
}
/** Search hits in order: the current module's first, then each other module's under its name (a heading row) */
function groupHits(hits, current, modules) {
  if (modules.length < 2) return hits;
  const order = [current, ...modules.map((m) => m.key).filter((k) => k !== current)];
  const of = (h) => (h.group && order.includes(h.group) ? h.group : current);
  const out = [];
  for (const k of order) {
    const mine = hits.filter((h) => of(h) === k);
    if (mine.length && k !== current) out.push({ heading: k });
    out.push(...mine);
  }
  return out;
}
/** The module keys an Alt (⌥) + digit key switches to: Alt+1 the first module; null when it is no such key */
function moduleKey(e, modules) {
  if (!e.altKey || e.metaKey || e.ctrlKey || modules.length < 2) return null;
  const n = /^Digit([1-9])$/.exec(e.code ?? "")?.[1];
  return n ? modules[Number(n) - 1]?.key ?? null : null;
}

// --- The menu (D-040): the sidebar, the default, or the top menu, `nav: "top"` in the app config, read by the server into
// /api/me's `app.nav`. Pure, for test/shell-nav.test.ts
/** "top" only when the app asks for it and has one module: with two or more the module switcher needs the sidebar */
function navModeOf(me, sections) {
  return me?.app?.nav === "top" && modulesOf(sections).length < 2 ? "top" : "side";
}
/** The top menu's tabs: each section in order, shared ones included, a link with its icon and label, the current one
 *  marked; then Approvals with `pending` as its badge, unless `pending` is null (no Approvals tab) */
function topTabsHtml(sections, active, ui, pending = 0) {
  const tab = (name, ic, label, extra = "") => `<a href="#/${esc(name)}"${active === name ? ' class="on" aria-current="page"' : ""}>${icon(ic)}<span>${esc(label)}</span>${extra}</a>`;
  return sections.map((s) => tab(s.name, s.icon, ui[s.label] ?? s.name)).join("") +
    (pending == null ? "" : tab("approvals", "check", ui.navApprovals, pending ? `<span class="badge">${pending}</span>` : ""));
}
/** The menu button's sheet (#navsheet) under the top menu, where the bar folds at 760 px and below: the tabs as the bar
 *  draws them, then the top bar's chip, `pill` its text (none when empty) */
function navSheetHtml(sections, active, ui, pending, pill) {
  return topTabsHtml(sections, active, ui, pending) + (pill ? `<div class="sheet-foot"><span class="chip today">${esc(pill)}</span></div>` : "");
}
/** Whether the app has approvals (D-040): /api/me's `app.approvals` is false in an app with no approval action and no
 *  email, which then has no Approvals entry, bell, drafts badge or route, under either menu. Unknown (before /api/me
 *  answers, or from an older server) means shown, as before */
function hasApprovals(me) {
  return me?.app?.approvals !== false;
}
/** Whether the console has said why `nav: "top"` fell back to the sidebar: once a page */
let navWarned = false;
/** The signed-in person as the account button and its menu show them: the name once Library has told the server, and
 *  the Strategy user line, the ID the app knows the person by (Mosaic's, or Library's in an app without a Mosaic model,
 *  F-158) cut to its first four characters */
function accountOf(me, ui) {
  const noMosaic = me?.app?.mosaic === false, id = (noMosaic ? me?.userId : me?.mosaicUser) ?? "";
  return { name: me?.person ? personName(me.person) : "", id, runsAs: `${noMosaic ? ui.signedInAs : ui.mosaicRunsAs} ${id ? `${id.slice(0, 4)}…` : "?"}` };
}
/** The account menu (#menu). Under the sidebar (`top` false) as kit v0.5 drew it: who, Identity check, Sign out (the
 *  audit log is in the sidebar). Under the top menu (D-040): "Signed in to Strategy as", the name, the Strategy user line,
 *  the hint for a sign-in that used the browser's other account, then Identity check, Audit log and Sign out. When /api/me
 *  says the Strategy environment can change (D-042, F-224), under either menu and just above Sign out: the environment's
 *  host and Change environment, a sign-out that ends on the welcome page's form; otherwise nothing of it */
function accountMenuHtml(me, ui, top) {
  const { name, runsAs } = accountOf(me, ui);
  const env = me?.app?.environment?.offered === true ? me.app.environment : undefined;
  const signOut = (env ? `<div class="muted" id="menu-env" style="padding:6px 10px 2px;font-size:12px">${esc(fill(ui.envLine ?? "", { host: env.host ?? "" }))}</div>` +
    `<form method="post" action="/auth/logout?then=environment"><button type="submit" id="menu-envchange">${icon("swap")}${esc(ui.envMenu)}</button></form>` : "") +
    `<form method="post" action="/auth/logout"><button type="submit" id="menu-signout">${icon("logout")}${esc(ui.signOut)}</button></form>`;
  const check = `<a href="/check" id="menu-check">${icon("id")}${esc(ui.checkTitle)}</a>`;
  if (!top) return `<div class="who" id="menu-who">${name ? `<strong>${esc(name)}</strong><br><span class="muted">${esc(runsAs)}</span>` : esc(runsAs)}</div>${check}${signOut}`;
  return `<div class="who" id="menu-who"><div class="who-l">${esc(ui.acctSignedIn)}</div>${name ? `<strong>${esc(name)}</strong>` : ""}<span class="muted">${esc(runsAs)}</span><div class="who-hint">${esc(ui.acctHint)}</div></div>` +
    `${check}<a href="#/audit" id="menu-audit">${icon("shield")}${esc(ui.navAudit)}</a><hr>${signOut}`;
}
/** Whether the record tabs and last pages this browser tab kept still belong to the Strategy environment /api/me names
 *  (D-042): they hold object IDs of the environment they were opened on. True when either host is absent (an app with
 *  no environment in /api/me, or tabs kept before it said one) or both are the same */
function tabsKeptFor(storedHost, host) {
  return !storedHost || !host || storedHost === host;
}

const ICONS = {
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-6h4v6"/>',
  board: '<rect x="4" y="4" width="7" height="8" rx="1"/><rect x="13" y="4" width="7" height="5" rx="1"/><rect x="13" y="11" width="7" height="9" rx="1"/><rect x="4" y="14" width="7" height="6" rx="1"/>',
  tag: '<path d="M3 12V4h8l9 9-8 8z"/><circle cx="7.5" cy="7.5" r="1.3"/>',
  check: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  spark: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  shield: '<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z"/><path d="M9 12l2 2 4-4"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 16.5c.6-1.7 2-2.5 3.5-2.5s2.9.8 3.5 2.5M15 10h4M15 13h3"/>',
  send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>',
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l1.5 2h-15z"/><path d="M10 21h4"/>',
  ok: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.4v.1"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
  reload: '<path d="M20 12a8 8 0 11-2.3-5.7"/><path d="M20 4v5h-5"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5l8.5 6.5 8.5-6.5"/>',
  swap: '<path d="M4 8h14M14 4l4 4-4 4"/><path d="M20 16H6M10 12l-4 4 4 4"/>',
  truck: '<path d="M3 6h11v10H3z"/><path d="M14 10h4l3 3v3h-7"/><circle cx="7.5" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  chart: '<path d="M4 19l5-6 4 3 7-9"/><path d="M15 7h5v5"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  download: '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
};
const icon = (n) => `<svg class="i" viewBox="0 0 24 24">${ICONS[n] ?? ""}</svg>`;

// --- Helpers
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { Accept: "application/json", ...(opts.body ? { "Content-Type": "application/json" } : {}) } });
  if (res.status === 401) { location.href = "/"; throw new Error("login"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}
const locale = () => (S.lang === "it" ? "it-IT" : "en-GB");
/** The person's platform: a Mac writes ⌘ and ⌥, others Ctrl+ and Alt+ (F-137) */
const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");
/** A shortcut with the command key, as the person's platform writes it: modKey("S") is ⌘S or Ctrl+S, "Enter" ⌘↵ or Ctrl+Enter */
const modKey = (k) => (MAC ? `⌘${k === "Enter" ? "↵" : k}` : `Ctrl+${k}`);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const enc = encodeURIComponent;
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
/** The footer line of the app config (ui.footer), escaped, with {strategy} as the Strategy logo */
const STRATEGY_LOGO = '<img class="strategy-logo" src="/assets/strategy-logo.svg" alt="Strategy">';
const footHtml = (s) => fill(esc(s ?? ""), { strategy: STRATEGY_LOGO });
/** Library's "Last, First" as "First Last"; any other form as it is */
const personName = (n) => (/^[^,]+,[^,]+$/.test(n) ? n.split(",").map((p) => p.trim()).reverse().join(" ") : n.trim());
const initials = (n) => n.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase();
// Grouping "always": Italian groups 4-digit numbers too, as the domain skill writes them
const int = (n) => (n == null ? "–" : new Intl.NumberFormat(locale(), { useGrouping: "always", maximumFractionDigits: 0 }).format(n));
const dec = (n, d = 1) => (n == null ? "–" : new Intl.NumberFormat(locale(), { useGrouping: "always", minimumFractionDigits: d, maximumFractionDigits: d }).format(n));
const eur = (n, d = 2) => (n == null ? "–" : new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR", maximumFractionDigits: d, minimumFractionDigits: d, useGrouping: "always" }).format(n));
const percent = (n, d = 0) => (n == null ? "–" : new Intl.NumberFormat(locale(), { useGrouping: "always", minimumFractionDigits: d, maximumFractionDigits: d }).format(n * 100) + "%");
const date = (iso) => (iso ? new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short" }).format(new Date(iso.slice(0, 10) + "T00:00:00")) : "–");
const time = (iso) => new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const skeleton = () => `<div aria-busy="true" aria-label="${esc(S.ui.loading)}"><div class="sk" style="height:34px;width:240px;margin-bottom:18px"></div><div class="sk-row">${'<div class="sk" style="height:84px"></div>'.repeat(4)}</div><div class="sk" style="height:220px"></div></div>`;
const errorBox = (e) => `<p class="error">${esc(S.ui.error)}: ${esc(e.message)}</p>`;
/** A short message, bottom centre: a confirmation, or with kind "error" something that did not happen */
function toast(text, kind) {
  const t = document.createElement("div");
  t.className = kind === "error" ? "toast error" : "toast";
  t.innerHTML = icon(kind === "error" ? "alert" : "ok") + esc(text);
  $("toasts").append(t);
  setTimeout(() => t.remove(), kind === "error" ? 6000 : 3200);
}
/** The Source panel of a view: the SQL of every figure on it (rule 8), one quiet line until opened; `note` joins the line
 *  (the page's read time, F-137). "1 query", "3 queries" */
function sourcesHtml(sources, note = "") {
  if (!sources?.length) return "";
  const n = sources.length;
  return `<details class="src"><summary>${esc(S.ui.source)}: Mosaic · ${n} ${esc(n === 1 ? S.ui.query ?? S.ui.queries : S.ui.queries)}${note ? ` · ${esc(note)}` : ""}</summary>${sources.map((s) => `<pre>${esc(s.sql)}\n-- ${s.rows ?? "?"} ${esc(S.ui.rows)} · ${s.ms} ms</pre>`).join("")}</details>`;
}
/** A page's head: its title, a one-line subtitle, the toolbar on the right; `below` (HTML, kit v0.6): a line of the page's
 *  own under the subtitle, such as a status with its button (F-139) */
function pageHead(title, subtitle, right = "", below = "") {
  return `<div class="page-head"><div><div class="rule"></div><h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ""}${below}</div>${right ? `<div class="toolbar">${right}</div>` : ""}</div>`;
}

// --- Export (F-139): the list on screen as a CSV file for Excel, made in the browser from the rows the page already holds
// (no new read), with one audit line (kind "export": the page and the row count, never the data). UTF-8 with a BOM, so
// Excel reads accents; ";" between cells where the browser writes a decimal comma (Excel's list separator there), else ",";
// amounts as plain numbers; a text that starts like a formula (= + - @) gets a leading apostrophe, so Excel never runs it.
const exportButton = (title = "") => `<button class="btn small" type="button" data-export${title ? ` title="${esc(title)}"` : ""}>${icon("download")}${esc(S.ui.export ?? "")}</button>`;
function decimalComma() {
  try { return new Intl.NumberFormat(navigator.language).formatToParts(1.5).find((p) => p.type === "decimal")?.value === ","; } catch { return false; }
}
/** The CSV text: `columns` [{ label, get(row), num }], one line per row, in the order given */
function csvOf(columns, rows, comma = decimalComma()) {
  const sep = comma ? ";" : ",";
  const cell = (v, num) => {
    if (v == null || v === "") return "";
    if (num && typeof v === "number" && Number.isFinite(v)) return comma ? String(v).replace(".", ",") : String(v);
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[";,\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => cell(c.label)).join(sep), ...rows.map((r) => columns.map((c) => cell(c.get(r), c.num)).join(sep))].join("\r\n");
}
/** Downloads the rows as `file` (.csv added), then writes the audit line; `page` names the page in the audit */
async function exportCsv({ page, file, columns, rows }) {
  const name = `${String(file).replace(/[^\p{L}\p{N} ._-]+/gu, "-").replace(/\s+/g, "-").replace(/-+/g, "-").slice(0, 120)}.csv`;
  const url = URL.createObjectURL(new Blob([`\ufeff${csvOf(columns, rows)}\r\n`], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(fill(S.ui.exportDone ?? "{n} · {file}", { n: int(rows.length), file: name }));
  try { await api("/api/audit/export", { method: "POST", body: JSON.stringify({ page, rows: rows.length }) }); } catch { /* the file is made; the audit line is best effort */ }
}

// A small, safe markdown renderer for MIA Assistant's answers: paragraphs, bullets, bold, italics, code, and links to
// the app's own pages (F-168): `[text](#/route?…)` only; any other link stays text. The text is escaped first, so a
// link's target cannot leave its attribute. Pipe tables too (kit v0.6, F-242), each cell through the same inline rules.
/** A markdown table row's cells, split on the pipes that are not escaped: Mosaic writes a pipe inside a cell as \| (F-138) */
function mdCells(line) {
  const s = String(line).trim(), cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") { cur += "|"; i++; }
    else if (s[i] === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += s[i];
  }
  cells.push(cur.trim());
  if (s.startsWith("|")) cells.shift();
  if (s.endsWith("|") && !s.endsWith("\\|")) cells.pop();
  return cells;
}
/** The separator row under a table's header (|---|:--:|--:|): each cell's alignment, or null when the line is not one */
function mdAlign(line) {
  if (!String(line).includes("|")) return null;
  const cells = mdCells(line);
  if (!cells.length || !cells.every((c) => /^:?-+:?$/.test(c))) return null;
  return cells.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : ""));
}
const MD_NUM = /^[-+−]?[$€£¥]?\s?\d[\d.,\s']*(?:%|\s?[kKmMbB]|\s?[A-Z]{3})?$/;
/** A pipe table: the header, the separator's alignment, the rows padded or cut to the header's cells. A column with no
 *  alignment of its own whose cells are all numbers is right-aligned (.num), as the pages' tables are. */
function mdTable(head, align, rows, inline) {
  const n = head.length, body = rows.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? ""));
  const numeric = (i) => body.some((r) => r[i]) && body.every((r) => !r[i] || MD_NUM.test(r[i]));
  const cls = align.map((a, i) => (a === "right" || (!a && numeric(i)) ? ' class="num"' : a === "center" ? ' class="center"' : ""));
  return `<div class="md-table"><table><thead><tr>${head.map((h, i) => `<th${cls[i]}>${inline(h)}</th>`).join("")}</tr></thead>` +
    `<tbody>${body.map((r) => `<tr>${r.map((c, i) => `<td${cls[i]}>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function md(src) {
  const inline = (s) => esc(s).replace(/\[([^\]\n]+)\]\((#\/[^)\s]*)\)/g, '<a href="$2">$1</a>').replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  const lines = String(src).split(/\r?\n/);
  let html = "", inList = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const li = /^\s*(?:[-*•]|\d+\.)\s+(.*)$/.exec(line);
    if (li) { if (!inList) { html += "<ul>"; inList = true; } html += `<li>${inline(li[1])}</li>`; continue; }
    if (inList) { html += "</ul>"; inList = false; }
    // a table only with its separator row under the header, with as many cells: a table still arriving in the stream, or
    // a line that only starts with a pipe, stays a line of code until then
    const align = /^\s*\|/.test(line) ? mdAlign(lines[i + 1] ?? "") : null;
    if (align && mdCells(line).length === align.length) {
      const rows = [];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(mdCells(lines[i]));
      i--;
      html += mdTable(mdCells(line), align, rows, inline);
      continue;
    }
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h) html += `<h4>${inline(h[1])}</h4>`;
    else if (/^\s*\|/.test(line)) html += `<p><code>${esc(line)}</code></p>`;
    else if (line.trim() && !/^-{3,}$/.test(line.trim())) html += `<p>${inline(line)}</p>`;
  }
  return html + (inList ? "</ul>" : "");
}

// --- Data loading with one request per key
const inflight = {};
function load(key, path, force = false) {
  if (!force && S.data[key]) return Promise.resolve(S.data[key]);
  inflight[key] ??= api(path).then((d) => (S.data[key] = d)).finally(() => delete inflight[key]);
  return inflight[key];
}
/** Draws a view from cached data, or loads it and draws again if the person is still on the same page. */
function withData(key, path, draw) {
  if (S.data[key]) return draw(S.data[key]);
  $("view").innerHTML = skeleton();
  const at = location.hash;
  load(key, path).then(() => location.hash === at && render()).catch((e) => location.hash === at && ($("view").innerHTML = errorBox(e)));
}
/** withData over several keys (kit v0.5): draws when every [key, path] is loaded, else a skeleton and draws again when they are */
function withAll(pairs, draw) {
  if (pairs.every(([k]) => S.data[k])) return draw(...pairs.map(([k]) => S.data[k]));
  $("view").innerHTML = skeleton();
  const at = location.hash;
  Promise.all(pairs.map(([k, p]) => load(k, p))).then(() => location.hash === at && render()).catch((e) => location.hash === at && ($("view").innerHTML = errorBox(e)));
}
/** Forgets the loaded data but the keys `keep` names, and draws the page again: the pages read the server again (kit v0.5) */
function reloadData(keep = () => false) {
  for (const k of Object.keys(S.data)) if (!keep(k)) delete S.data[k];
  render();
}
/** Loads [key, path] pairs one at a time, off the first page's path: Mosaic slows when a page's queries all run at once (F-082) */
async function loadInBackground(pairs) {
  for (const [k, p] of pairs) {
    try { await load(k, p); } catch { /* the page itself shows the error when it is opened */ }
  }
}
/** Whether the person is typing in a field: keys then belong to the field */
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "") || Boolean(document.activeElement?.isContentEditable);
async function refreshDrafts() {
  try { const d = await api(`/api/drafts?lang=${S.lang}`); S.drafts = d.drafts; S.actions = d.actions; } catch { S.drafts = S.drafts ?? []; }
  renderSidebar();
  // The app's views learn of new or decided drafts here (kit v0.5), such as a draft MIA Assistant has just saved
  try { Shell.onDrafts?.(S.drafts); } catch (e) { console.error(e); }
  hostEvent("drafts", { pending: pending() });
}

// --- Router and record tabs
function parseRoute() {
  const [, name = "", arg] = /^#\/([a-z]+)(?:\/(.+))?$/.exec(location.hash) ?? [];
  return { name: name || Shell.sections[0].name, arg: arg ? decodeURIComponent(arg) : undefined };
}
function render() {
  let r = parseRoute();
  // An app with nothing to approve has no Approvals page (D-040): its address draws the first section
  if (r.name === "approvals" && !hasApprovals(S.me)) r = { name: Shell.sections[0].name, arg: undefined };
  const record = Shell.records[r.name];
  if (record && r.arg) {
    const key = `${r.name}:${r.arg}`;
    if (!S.tabs.some((t) => t.key === key)) S.tabs.push({ key, kind: r.name, id: r.arg });
    S.section = record.section;
  } else if (Shell.sections.some((s) => s.name === r.name) || r.name === "approvals" || r.name === "audit") S.section = r.name;
  S.route = r;
  try { sessionStorage.setItem("mia-tabs", JSON.stringify(S.tabs)); } catch {}
  keepModule(r);
  renderSidebar();
  renderTabs();
  updateAssistantContext();
  const views = { ...Shell.views, approvals: viewApprovals, audit: viewAudit };
  (views[r.name] ?? views[Shell.sections[0].name])(r.arg);
}
const sectionLabel = (name) => (name === "approvals" ? S.ui.navApprovals : name === "audit" ? S.ui.navAudit : S.ui[Shell.sections.find((s) => s.name === name)?.label] ?? name);
const pending = () => (S.drafts ?? []).filter((d) => d.status === "pending").length;

// --- The current module (F-135): it follows the route; a shared page keeps the one before. Kept per browser tab
// (sessionStorage, with the last page of each module, records included, as long as their tab is open); the last section
// of each module is kept in the browser (localStorage: section names only, never a record's ID)
const shellStore = (kind, key, fallback) => { try { return JSON.parse(kind.getItem(key) ?? "null") ?? fallback; } catch { return fallback; } };
const shellKeep = (kind, key, value) => { try { kind.setItem(key, JSON.stringify(value)); } catch { /* a private window: this visit only */ } };
const moduleList = () => modulesOf(Shell.sections);
function keepModule(r) {
  const mods = moduleList();
  const m = moduleOfRoute(r, Shell.sections, Shell.records);
  S.module = m ?? (mods.some((x) => x.key === S.module) ? S.module : mods[0]?.key ?? FIRST_MODULE);
  shellKeep(sessionStorage, "mia-module", S.module);
  if (!m || mods.length < 2) return;
  const hash = `#/${r.name}${r.arg ? `/${enc(r.arg)}` : ""}`;
  shellKeep(sessionStorage, "mia-module-pages", { ...shellStore(sessionStorage, "mia-module-pages", {}), [m]: hash });
  if (!Shell.records[r.name]) shellKeep(localStorage, "mia-module-sections", { ...shellStore(localStorage, "mia-module-sections", {}), [m]: r.name });
}
function switchModule(key) {
  closeModules();
  const to = moduleTarget(key, moduleList(), shellStore(sessionStorage, "mia-module-pages", {}), shellStore(localStorage, "mia-module-sections", {}), S.tabs);
  if (!to) return;
  if (location.hash === to) render(); else location.hash = to;
}
const moduleName = (key) => S.ui[key] ?? key;
/** How the switch key is written: ⌥ on a Mac, Alt+ elsewhere */
const ALT = MAC ? "⌥" : "Alt+";
const moduleIcon = (m) => Shell.groups?.[m.key]?.icon ?? Shell.sections.find((s) => s.name === m.sections[0])?.icon;
function closeModules(focusButton = false) {
  const list = $("modlist");
  if (!list || list.hidden) return;
  list.hidden = true;
  $("modbtn")?.setAttribute("aria-expanded", "false");
  if (focusButton) $("modbtn")?.focus();
}
/** The module list opens under the switcher's button, or beside it when the sidebar is collapsed to icons (UX batch 4):
 *  it lives outside the sidebar's scroll box (#modlist in index.html), so it can be wider than the sidebar */
function openModules() {
  const list = $("modlist"), btn = $("modbtn");
  if (!list || !btn) return;
  const r = btn.getBoundingClientRect();
  const beside = sideMini() && !isNarrow();
  list.style.left = `${Math.round(beside ? r.right + 8 : r.left)}px`;
  list.style.top = `${Math.round(beside ? r.top : r.bottom + 6)}px`;
  list.hidden = false;
  btn.setAttribute("aria-expanded", "true");
  sideTip(null);
  (list.querySelector(".on") ?? list.querySelector("button"))?.focus();
}
/** The module list's HTML (UX batch 4): each module's icon, name, one-line purpose and ⌥ key, the current one ticked, then
 *  how to switch from anywhere. Pure, for the tests: `purposeOf(key)` gives the purpose text, `iconOf(module)` the icon */
function moduleListHtml(mods, current, ui, purposeOf = () => "", iconOf = () => "") {
  const item = (m, i) => `<button type="button" role="menuitemradio" aria-checked="${m.key === current}" data-mod="${esc(m.key)}" class="${m.key === current ? "on" : ""}">${icon(iconOf(m))}<span><b>${esc(ui[m.key] ?? m.key)}</b>${purposeOf(m.key) ? `<small>${esc(purposeOf(m.key))}</small>` : ""}</span><kbd>${ALT}${i + 1}</kbd><span class="tick" aria-hidden="true">✓</span></button>`;
  const keys = ui.moduleKeys ? `<div class="modlist-foot">${esc(fill(ui.moduleKeys, { first: `${ALT}1`, last: `${ALT}${mods.length}` }))}</div>` : "";
  return mods.map(item).join("") + keys;
}

function renderSidebar() {
  const ui = S.ui;
  const active = Shell.records[S.route.name]?.section ?? S.route.name;
  const link = (name, ic, label, extra = "") => `<a href="#/${name}" class="${active === name ? "on" : ""}">${icon(ic)}<span>${esc(label)}</span>${extra}</a>`;
  const n = pending();
  // No Approvals entry in an app with nothing to approve (D-040); the Governance block keeps the rest
  const withApprovals = hasApprovals(S.me);
  const approvals = withApprovals ? link("approvals", "check", ui.navApprovals, n ? `<span class="badge">${n}</span>` : "") : "";
  const shared = Shell.sections.filter((s) => s.shared).map((s) => link(s.name, s.icon, ui[s.label])).join("");
  const governance = link("audit", "shield", ui.navAudit) + `<a href="/check">${icon("id")}<span>${esc(ui.checkTitle)}</span></a>`;
  const mods = moduleList();
  const keepFocus = document.activeElement?.id === "modbtn";
  $("sidebar").classList.toggle("mods", mods.length > 1);
  if (mods.length > 1) {
    // Two modules or more (F-135): a switcher with the current module, its sections, then the block every module shares
    const cur = mods.find((m) => m.key === S.module) ?? mods[0];
    // The switcher (UX batch 4): a caption over a full-width button with the current module; its list opens outside the
    // sidebar (#modlist), the same at any number of modules
    $("sidebar").innerHTML = `<div class="modsw">${ui.moduleCaption ? `<div class="modcap" aria-hidden="true">${esc(ui.moduleCaption)}</div>` : ""}<button type="button" class="modbtn" id="modbtn" aria-haspopup="menu" aria-expanded="false" aria-controls="modlist" title="${esc(ui.switchModule ?? "")}">${icon(moduleIcon(cur))}<span>${esc(moduleName(cur.key))}</span>${icon("down")}</button></div>` +
      `<div class="modsecs">${cur.sections.map((name) => { const s = Shell.sections.find((x) => x.name === name); return link(s.name, s.icon, ui[s.label]); }).join("")}</div>` +
      `<div class="shared">${approvals}${shared}${governance}</div>`;
    $("modlist").innerHTML = moduleListHtml(mods, cur.key, ui, (key) => ui[Shell.groups?.[key]?.purpose] ?? "", moduleIcon);
    if (keepFocus) $("modbtn").focus();
    $("modbtn").onclick = (e) => { e.stopPropagation(); if ($("modlist").hidden) openModules(); else closeModules(true); };
    $("modbtn").onkeydown = (e) => { if ((e.key === "ArrowDown" || e.key === "ArrowUp") && $("modlist").hidden) { e.preventDefault(); openModules(); } };
    // ↑↓ move, Enter (the button's own) switches, Esc closes; the focus goes back to the switcher's button either way
    const items = [...$("modlist").querySelectorAll("[data-mod]")];
    for (const b of items) {
      b.onclick = (e) => { e.stopPropagation(); closeModules(true); switchModule(b.dataset.mod); };
      b.onkeydown = (e) => {
        const i = items.indexOf(b);
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
        else if (e.key === "Home" || e.key === "End") { e.preventDefault(); items[e.key === "Home" ? 0 : items.length - 1].focus(); }
        else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeModules(true); }
        else if (e.key === "Tab") closeModules();
      };
    }
  } else {
    $("modlist").innerHTML = "";
    $("modlist").hidden = true;
    // One module: as before. Sections with no group come first, under ui.navMain; each group after them gets its heading,
    // ui[group] (F-131); with groups, Approvals holds every group's drafts and goes to Governance
    const grouped = Shell.sections.some((s) => s.group);
    let group = null;
    const sections = Shell.sections.filter((s) => !s.shared).map((s) => {
      const head = s.group && s.group !== group ? `<div class="sec">${esc(ui[s.group] ?? s.group)}</div>` : "";
      if (s.group) group = s.group;
      return head + link(s.name, s.icon, ui[s.label]);
    }).join("");
    // The top menu leaves the sidebar out (D-040): renderStatic hid it empty, and its tabs are drawn below
    if (S.nav !== "top") $("sidebar").innerHTML = `<div class="sec">${esc(ui.navMain)}</div>` + sections + (grouped ? "" : approvals) +
      `<div class="sec">${esc(ui.navGovernance)}</div>` + (grouped ? approvals : "") + shared + governance;
  }
  // and no bell: hidden, with no dot. With approvals, or before /api/me answers, the bell as before
  if (withApprovals) $("bell").innerHTML = icon("bell") + (n ? `<span class="dot">${n}</span>` : "");
  else { $("bell").innerHTML = ""; $("bell").hidden = true; }
  $("bell").title = ui.navApprovals;
  // The top menu's tabs (D-040), drawn wherever the sidebar is: on a new page, new drafts and a new language; the same in
  // the menu button's sheet, with the top bar's chip
  if (S.nav === "top") {
    $("topnav").innerHTML = topTabsHtml(Shell.sections, active, ui, withApprovals ? n : null);
    $("navsheet").innerHTML = navSheetHtml(Shell.sections, active, ui, withApprovals ? n : null, todayPill());
  }
  hostEvent("navigation");
}

function renderTabs() {
  const r = S.route, ui = S.ui;
  const section = S.section || Shell.sections[0].name;
  const shown = tabsOfModule(S.module, S.tabs, Shell.sections, Shell.records);
  // Under the top menu the strip shows only while a record tab is open (D-040): the section is already the menu's
  // current tab. Under the sidebar it always shows, as before
  const strip = S.nav !== "top" || shown.length > 0;
  if (S.nav === "top") $("tabs").hidden = !strip;
  $("tabs").innerHTML = !strip ? "" : `<a href="#/${section}" class="${r.name === section ? "on" : ""}">${esc(sectionLabel(section))}</a>` + shown.map((t) => {
    const on = r.name === t.kind && r.arg === t.id;
    return `<a href="#/${t.kind}/${enc(t.id)}" class="${on ? "on" : ""}">${icon(Shell.records[t.kind]?.icon)}${esc(Shell.records[t.kind]?.label(t.id) ?? t.id)}<button class="x" data-close="${esc(t.key)}" aria-label="${esc(ui.close)}">×</button></a>`;
  }).join("");
  for (const b of $("tabs").querySelectorAll("[data-close]")) b.onclick = (e) => {
    e.preventDefault(); e.stopPropagation();
    const was = S.tabs.find((t) => t.key === b.dataset.close);
    S.tabs = S.tabs.filter((t) => t.key !== b.dataset.close);
    try { sessionStorage.setItem("mia-tabs", JSON.stringify(S.tabs)); } catch {}
    if (was && S.route.name === was.kind && S.route.arg === was.id) location.hash = `#/${S.section}`;
    else renderTabs();
  };
  // A toolbar marked .sticky-top stays just under the tabs (app.css): it needs their height, 0px with no strip
  $("main").style.setProperty("--tabs-h", `${strip ? $("tabs").offsetHeight : 0}px`);
}

// --- Approvals and audit: the kit's API, with the generic drawing of a draft's fields
/** A pending draft's buttons: Approve (or Approve and send), Reject, and Edit when the action has editable fields */
function draftActions(d, wb, sends, test) {
  const ui = S.ui;
  return `<button class="btn primary small" data-act="approve">${sends ? icon("mail") : ""}${esc(wb ? ui.retrySend : sends ? (test ? ui.approveSendTest : ui.approveSend) : ui.approve)}</button><button class="btn small" data-act="reject">${esc(ui.reject)}</button>${Object.keys(S.actions[d.action]?.editable ?? {}).length ? `<button class="btn small" data-act="edit">${esc(ui.edit)}</button>` : ""}`;
}
function draftsHtml(list) {
  const ui = S.ui;
  if (!list.length) return `<p class="empty">${esc(ui.noDrafts)}</p>`;
  return `<div class="drafts">${list.map((d) => {
    const fields = Object.entries(d.payload ?? {}).filter(([, v]) => v !== "" && v != null).map(([k, v]) => `<dt>${esc(ui.fieldLabels?.[k] ?? k)}</dt><dd data-field="${esc(k)}">${esc(v)}</dd>`).join("");
    const label = S.actions[d.action]?.label ?? d.action;
    const sends = S.actions[d.action]?.sends, test = S.actions[d.action]?.testToMe;
    const sent = d.delivery?.test ? fill(ui.sentTestTo, { to: d.delivery.to ?? "", intended: d.delivery.intended ?? "" }) : fill(ui.sentTo, { to: d.delivery?.to ?? "" });
    const done = d.status === "approved" ? (d.delivery?.via === "strategy" ? sent : S.actions[d.action]?.approved ?? ui.approved) : ui.rejected;
    // An approval that wrote its row (kit v0.4) reads "Saved": a person is not told which table, nor how long Mosaic took
    // to show it (UX batch 4); the read-back still runs and the audit keeps it, with its ms, for the developer
    const wb = d.writeBack;
    const saved = wb ? `<div class="meta">${icon("ok")}${esc(ui.saved ?? "")}</div>` : "";
    // A long draft (an agenda, a summary) also has its actions at the top, so they show without scrolling (F-137)
    const long = Object.values(d.payload ?? {}).some((v) => String(v ?? "").length > 400 || String(v ?? "").split("\n").length > 8);
    const top = d.status === "pending" && long ? `<div class="row row-top">${draftActions(d, wb, sends, test)}</div>` : "";
    return `<div class="draft ${esc(d.status)}" data-id="${esc(d.id)}">
      <div class="draft-head"><div class="meta"><b>${esc(label)}</b> · ${esc(ui.writtenBy[d.author] ?? "")}${d.editedAt ? ` · ${esc(ui.edited)}` : ""} · ${esc(time(d.createdAt))}</div>${top}</div>
      <div class="subject">${esc(d.title)}</div><dl class="fields">${fields}</dl>${d.status === "pending" && wb ? `<div class="meta">${icon("ok")}${esc(ui.savedEmailNotSent)}</div>` : d.status === "approved" ? saved : ""}
      <div class="row">${d.status === "pending" ? draftActions(d, wb, sends, test) : `<span class="status ${d.status === "approved" ? "up" : "muted"}">${esc(done)}</span>`}</div></div>`;
  }).join("")}</div>`;
}
function wireDrafts(root) {
  const ui = S.ui;
  for (const b of root.querySelectorAll("[data-act]")) b.onclick = async () => {
    const box = b.closest(".draft"), id = box.dataset.id;
    if (b.dataset.act === "edit") {
      const d = S.drafts.find((x) => x.id === id);
      for (const [k, max] of Object.entries(S.actions[d.action]?.editable ?? {})) {
        let cell = [...box.querySelectorAll("[data-field]")].find((c) => c.dataset.field === k);
        // An empty field, such as a note, is not drawn: to edit it, it needs its line
        if (!cell) { box.querySelector("dl").insertAdjacentHTML("beforeend", `<dt>${esc(ui.fieldLabels?.[k] ?? k)}</dt><dd data-field="${esc(k)}"></dd>`); cell = box.querySelector("dl").lastElementChild; }
        cell.innerHTML = max > 20 ? `<textarea class="input" rows="${max > 300 ? 6 : 2}" maxlength="${max}" data-edit="${esc(k)}">${esc(d.payload[k])}</textarea>` : `<input class="input" maxlength="${max}" data-edit="${esc(k)}" value="${esc(d.payload[k])}">`;
      }
      box.querySelector(".row-top")?.remove();
      box.querySelector(".row").innerHTML = `<button class="btn primary small" data-save>${esc(ui.save)}</button><button class="btn small" data-cancel>${esc(ui.cancel)}</button>`;
      box.querySelector("[data-cancel]").onclick = () => render();
      box.querySelector("[data-save]").onclick = async () => {
        // Only what changed: a field left empty stays as it was, unless the action lets the person clear it (kit v0.5)
        const clearable = S.actions[d.action]?.clearable ?? [];
        const changed = (t) => t.value !== String(d.payload[t.dataset.edit] ?? "") && (t.value.trim() || clearable.includes(t.dataset.edit));
        const payload = Object.fromEntries([...box.querySelectorAll("[data-edit]")].filter(changed).map((t) => [t.dataset.edit, t.value]));
        if (!Object.keys(payload).length) return render();
        try { await api(`/api/drafts/${id}`, { method: "PATCH", body: JSON.stringify({ payload }) }); await refreshDrafts(); render(); }
        catch (e) { toast(e.message, "error"); }
      };
      return;
    }
    b.disabled = true;
    try {
      const { draft } = await api(`/api/drafts/${id}/${b.dataset.act}`, { method: "POST" });
      await refreshDrafts();
      toast(draft.status === "rejected" ? ui.rejected : draft.delivery?.via === "strategy" ? fill(draft.delivery.test ? ui.approvedSentTest : ui.approvedSent, { to: draft.delivery.to ?? "" }) : S.actions[draft.action]?.approved ?? ui.approved);
      render();
    }
    catch (e) {
      toast(e.message, "error");
      // The server may have closed or changed the draft while refusing it (F-101): draw the drafts as they are now
      await refreshDrafts();
      if (S.route.name === "approvals") render(); else b.disabled = false;
    }
  };
}
function viewApprovals() {
  const ui = S.ui, st = S.approvals;
  const draw = () => {
    const all = S.drafts ?? [];
    const list = st.filter === "all" ? all : all.filter((d) => d.status === st.filter);
    const f = (id, label) => `<button class="${st.filter === id ? "on" : ""}" data-filter="${id}">${esc(label)} (${id === "all" ? all.length : all.filter((d) => d.status === id).length})</button>`;
    $("view").innerHTML = pageHead(ui.navApprovals, ui.approvalsBody) +
      `<div class="toolbar"><div class="seg">${f("pending", ui.filterPending)}${f("approved", ui.filterApproved)}${f("rejected", ui.filterRejected)}${f("all", ui.filterAll)}</div></div>` + draftsHtml(list);
    for (const b of $("view").querySelectorAll("[data-filter]")) b.onclick = () => { st.filter = b.dataset.filter; draw(); };
    wireDrafts($("view"));
  };
  if (S.drafts) draw(); else $("view").innerHTML = skeleton();
  // Not over an edit in progress: redrawing would throw away what the person is typing
  refreshDrafts().then(() => S.route.name === "approvals" && !$("view").querySelector("[data-save]") && draw());
}
function viewAudit() {
  const ui = S.ui, st = S.audit;
  $("view").innerHTML = pageHead(ui.navAudit, ui.auditBody) + skeleton();
  api("/api/audit").then((d) => {
    if (S.route.name !== "audit") return;
    const kinds = ["", ...new Set(d.entries.map((e) => e.kind))];
    const rows = d.entries.filter((e) => !st.kind || e.kind === st.kind);
    const what = (e) => e.kind === "mosaic" ? e.route : e.kind === "agent-tool" ? `${e.agent} · ${e.tool}` : e.kind === "embed" ? `${e.action} · ${e.via}` : e.kind === "library" ? `${e.method} ${String(e.path).replace(/[0-9A-F]{32}/gi, (id) => `${id.slice(0, 4)}…`)} · ${e.status ?? "–"}` : e.action ?? e.message ?? e.kind;
    const detail = (e) => e.sql ? `<details><summary>${esc(String(e.sql).split("\n")[0].slice(0, 80))}…</summary><pre class="sql">${esc(e.sql)}</pre></details>` : e.input ? `<code>${esc(JSON.stringify(e.input).slice(0, 140))}</code>` : "";
    $("view").innerHTML = pageHead(ui.navAudit, ui.auditBody) +
      `<div class="toolbar"><select class="input" id="a-kind">${kinds.map((k) => `<option value="${esc(k)}" ${st.kind === k ? "selected" : ""}>${esc(k || ui.filterAll)}</option>`).join("")}</select><span class="count">${int(rows.length)}<span>${esc(ui.items)}</span></span></div>` +
      `<div class="table-wrap"><table><thead><tr><th>${esc(ui.auditWhen)}</th><th>${esc(ui.auditKind)}</th><th>${esc(ui.auditWhat)}</th><th></th><th class="num">${esc(ui.auditRows)}</th></tr></thead><tbody>` +
      (rows.map((e) => `<tr><td class="nowrap">${esc(time(e.at))}</td><td>${esc(e.kind)}</td><td>${esc(what(e))}</td><td>${detail(e)}</td><td class="num">${e.rows ?? ""}</td></tr>`).join("") || `<tr><td colspan="5" class="empty">${esc(ui.noRows)}</td></tr>`) + `</tbody></table></div>`;
    $("a-kind").onchange = (e) => { st.kind = e.target.value; viewAudit(); };
  }).catch((e) => { $("view").innerHTML = errorBox(e); });
}

// --- A Strategy Library dashboard inside the app (kit v0.6; Sprint 0's D-010, F-037, F-039, F-248). An app shows it by
// giving `strategyDashboard` in its config and a section whose view is this one:
//   Shell.sections = [..., { name: "dashboard", icon: "board", label: "navDashboard" }];
//   Shell.views = { ..., dashboard: viewStrategyDashboard };
// The iframe runs on the person's own Library session in this browser; the app passes it no token, and its data, security
// filters and figures are Strategy's own. A company login cannot run inside the iframe, so with a login mode a small
// window opens Library's login dialog, which reuses the SSO session and tells this page when it is done. The page checks
// where that message comes from and reports only its shape to the audit (POST /api/embed/session); it asks for no token.
const STRATEGY_EMBED_KEY = "mia-strategy-session";
const strategyEmbed = { state: "", route: "" };
const strategyEmbedConnected = () => { try { return sessionStorage.getItem(STRATEGY_EMBED_KEY) === "1"; } catch { return false; } };
function strategyEmbedConnect() {
  const d = S.app?.strategyDashboard;
  if (!d?.loginUrl || strategyEmbed.state === "connecting") return;
  const w = 520, h = 640, origin = new URL(d.loginUrl).origin, started = Date.now();
  const win = window.open(`${d.loginUrl}&callback-origin=${encodeURIComponent(location.origin)}`, "mia-strategy-login",
    `popup,width=${w},height=${h},left=${Math.round(screenX + (outerWidth - w) / 2)},top=${Math.round(screenY + (outerHeight - h) / 2)}`);
  if (!win) { strategyEmbed.state = "blocked"; return strategyEmbedRedraw(); }
  strategyEmbed.state = "connecting";
  let timer = null;
  const finish = (via, data) => {
    clearInterval(timer);
    removeEventListener("message", onMessage);
    if (via === "message") {
      try { win.close(); } catch {}
      try { sessionStorage.setItem(STRATEGY_EMBED_KEY, "1"); } catch {}
    }
    const fields = data && typeof data === "object" ? Object.keys(data).filter((k) => /^[\w-]{1,40}$/.test(k)).slice(0, 10) : [];
    // a text message: only its length and whether it is letters only (a status word, not a token)
    const text = typeof data === "string" ? { length: data.length, letters: /^[A-Za-z][A-Za-z _.-]{0,39}$/.test(data) } : {};
    api("/api/embed/session", { method: "POST", body: JSON.stringify({ via, type: typeof data, fields, ...text, ms: Date.now() - started }) }).catch(() => {});
    strategyEmbed.state = "done";
    strategyEmbedRedraw();
  };
  const onMessage = (e) => { if (e.origin === origin && e.source === win) finish("message", e.data); };
  addEventListener("message", onMessage);
  timer = setInterval(() => { if (win.closed) finish("closed"); }, 400);
  strategyEmbedRedraw();
}
/** After a change in the Strategy window: draw the page again, or reload the dashboard already on it */
function strategyEmbedRedraw() {
  if (S.route?.name !== strategyEmbed.route) return;
  const frame = $("view").querySelector("iframe.embed");
  if (!frame) viewStrategyDashboard();
  else if (strategyEmbed.state === "done") frame.src = S.app.strategyDashboard.url;
}
function viewStrategyDashboard() {
  const ui = S.ui, d = S.app?.strategyDashboard;
  strategyEmbed.route = S.route.name;
  const title = d?.name ?? sectionLabel(S.route.name);
  if (!d) { $("view").innerHTML = pageHead(title, "") + `<p class="empty">${esc(ui.strategyNone)}</p>`; return; }
  const ready = !d.loginUrl || strategyEmbedConnected() || strategyEmbed.state === "done";
  // other redraws (drafts, the chat) must not reload the dashboard; a language switch draws the page again
  if (ready && $("view").querySelector(`iframe.embed[data-lang="${S.lang}"]`)) return;
  const open = `<a class="btn small" href="${esc(d.url)}" target="_blank" rel="noopener">${icon("external")}${esc(ui.strategyOpen)}</a>`;
  if (!ready) {
    const connecting = strategyEmbed.state === "connecting";
    $("view").innerHTML = pageHead(title, ui.strategySubtitle, open) +
      `<div class="embed-connect">${icon("board")}<h2>${esc(connecting ? ui.strategyConnecting : ui.strategyConnectTitle)}</h2>` +
      `<p>${esc(connecting ? ui.strategyConnectingBody : strategyEmbed.state === "blocked" ? ui.strategyBlocked : ui.strategyConnectBody)}</p>` +
      (connecting ? "" : `<button class="btn primary" id="lib-connect">${icon("id")}${esc(ui.strategyConnect)}</button>`) + `</div>`;
    if (!connecting) $("lib-connect").onclick = strategyEmbedConnect;
    return;
  }
  $("view").innerHTML = pageHead(title, ui.strategySubtitle,
    (d.loginUrl ? `<button class="btn small" id="lib-connect">${icon("id")}${esc(ui.strategyReconnect)}</button>` : "") +
    `<button class="btn small" id="embed-reload">${icon("reload")}${esc(ui.strategyReload)}</button>` + open) +
    (d.loginUrl ? `<p class="embed-hint">${icon("info")}${esc(ui.strategyHint)}</p>` : "") +
    `<iframe class="embed" data-lang="${S.lang}" src="${esc(d.url)}" title="${esc(title)}" allow="fullscreen; clipboard-write"></iframe>`;
  if (d.loginUrl) $("lib-connect").onclick = strategyEmbedConnect;
  $("embed-reload").onclick = () => { $("view").querySelector("iframe.embed").src = d.url; };
}

// --- Global search, over the records the app says it can search. ⌘K / Ctrl+K or / opens it (F-137). A hit is
// { href, icon, label, extra?, group?, section?, run? }: `group` its module (the current module's hits first, F-135),
// `section` a heading within the module, `run` an action instead of a link (the search closes first). ↑↓ and Enter
let shownHits = [];
async function search(q) {
  const box = $("results");
  q = q.trim().toLowerCase();
  if (q.length < 2) { box.hidden = true; return; }
  const found = Shell.search ? await Shell.search(q).catch(() => []) : [];
  if ($("search").value.trim().toLowerCase() !== q) return;
  shownHits = [];
  let section = null;
  box.innerHTML = groupHits(found, S.module, moduleList()).map((h) => {
    if (h.heading) { section = null; return `<div class="rh">${esc(moduleName(h.heading))}</div>`; }
    const head = h.section && h.section !== section ? `<div class="rh rs">${esc(h.section)}</div>` : "";
    section = h.section ?? section;
    shownHits.push(h);
    const i = shownHits.length - 1;
    return `${head}<a href="${esc(h.href ?? "#")}" data-i="${i}" class="${i === 0 ? "on" : ""}">${icon(h.icon)}<span>${esc(h.label)}</span><small>${esc(h.extra ?? "")}</small></a>`;
  }).join("") || `<a>${esc(S.ui.noResults)}</a>`;
  box.hidden = false;
}
/** Opens a hit: its action, or its link; the search closes */
function openHit(i) {
  const h = shownHits[i];
  $("results").hidden = true;
  $("search").value = "";
  $("search").blur();
  searchOver(false);
  if (!h) return;
  if (h.run) h.run(); else if (h.href) location.hash = h.href;
}
/** Moves the highlighted hit with ↑ or ↓ */
function moveHit(step) {
  const items = [...$("results").querySelectorAll("a[data-i]")];
  if (!items.length) return;
  const at = Math.max(0, items.findIndex((a) => a.classList.contains("on")));
  const next = items[Math.min(items.length - 1, Math.max(0, at + step))];
  for (const a of items) a.classList.toggle("on", a === next);
  next.scrollIntoView({ block: "nearest" });
}

// --- MIA Assistant panel (server-sent events over fetch)
function setAssistant(open) {
  S.assistantOpen = open;
  $("shell").classList.toggle("no-assistant", !open);
  try { localStorage.setItem("mia-assistant", open ? "1" : "0"); } catch {}
}
/** MIA Assistant's sample questions when the page gives none: the current module's (Shell.groups[…].questions, a key of
 *  the UI strings), else the app's for its first module, none for another module (F-135) */
function moduleQuestions() {
  const key = Shell.groups?.[S.module]?.questions;
  if (key) return Array.isArray(S.ui[key]) ? S.ui[key] : [];
  const first = moduleList()[0]?.key ?? FIRST_MODULE;
  return S.module === first || !S.module ? S.app.sampleQuestions?.[S.lang] ?? [] : [];
}
function updateAssistantContext() {
  const ui = S.ui, ctx = Shell.context();
  $("cp-ctx").innerHTML = `${esc(ui.context)}: <b>${esc(ctx?.label ?? ui.contextAll)}</b>`;
  const chips = ctx?.chips ?? moduleQuestions();
  $("chips").innerHTML = chips.map((q) => `<button type="button">${esc(q)}</button>`).join("");
  for (const b of $("chips").children) b.onclick = () => sendChat(b.textContent);
}
/** MIA Assistant has saved a draft: the drafts are read again and the Approvals page drawn again if open, not over an
 *  edit in progress. An app with nothing to approve has no drafts to show, so nothing is read or drawn (D-040) */
function chatDraftSaved() {
  if (!hasApprovals(S.me)) return;
  refreshDrafts().then(() => S.route.name === "approvals" && !$("view").querySelector("[data-save]") && render());
}
function addMsg(kind, html) {
  const m = document.createElement("div");
  m.className = `msg ${kind}`;
  m.innerHTML = html;
  $("messages").querySelector(".notice")?.remove();
  $("messages").append(m);
  $("messages").scrollTop = $("messages").scrollHeight;
  return m;
}
async function sendChat(text) {
  const ui = S.ui;
  text = text.trim();
  if (!text || S.chatBusy) return;
  setAssistant(true);
  if (!S.me.app.chatAvailable) { addMsg("bot", `<div class="notice">${esc(ui.chatUnavailable)}</div>`); return; }
  S.chatBusy = true;
  $("send").disabled = true;
  addMsg("user", esc(text));
  const bot = addMsg("bot", `<div class="progress"><span class="typing"><i></i><i></i><i></i></span> ${esc(ui.thinking)}</div><div class="answer"></div>`);
  const progress = bot.querySelector(".progress"), answer = bot.querySelector(".answer");
  let streamed = "", answered = false;
  try {
    const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: text, lang: S.lang, context: Shell.context()?.context }) });
    if (res.status === 401) { location.href = "/"; return; }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let i;
      while ((i = buffer.indexOf("\n\n")) >= 0) {
        const chunk = buffer.slice(0, i); buffer = buffer.slice(i + 2);
        if (!chunk.startsWith("data: ")) continue;
        const ev = JSON.parse(chunk.slice(6));
        if (ev.type === "progress") progress.textContent = ev.text;
        else if (ev.type === "delta") { streamed += ev.text; answer.innerHTML = md(streamed); }
        else if (ev.type === "draft") chatDraftSaved();
        else if (ev.type === "error") { if (ev.message === "login") location.href = "/"; progress.innerHTML = `<span class="error">${esc(ui.error)}: ${esc(ev.message)}</span>`; }
        else if (ev.type === "done") {
          answered = true;
          progress.remove();
          answer.innerHTML = md(ev.answer);
          // the read-only mia tools' Library reads (F-168): what an app without Mosaic counts instead of queries
          const reads = ev.reads ?? [], noMosaic = S.me?.app?.mosaic === false;
          const count = noMosaic ? `${reads.length} ${esc(ui.reads)}` : `${ev.sources.length} ${esc(ui.queries)}`;
          bot.insertAdjacentHTML("beforeend", `<div class="stats">${esc(ui.cost)} $${ev.costUsd.toFixed(3)} · ${esc(ui.time)} ${(ev.durationMs / 1000).toFixed(1)} s · ${ev.turns} ${esc(ui.turns)} · ${count}</div>` +
            (ev.sources.length ? `<details class="src"><summary>${esc(ui.source)}: Mosaic · ${ev.sources.length} ${esc(ui.queries)}</summary>${ev.sources.map((s) => `<pre>${esc(s)}</pre>`).join("")}</details>` : "") +
            (reads.length ? `<details class="src"><summary>${esc(ui.source)}: Strategy · ${reads.length} ${esc(ui.reads)}</summary><pre>${reads.map((r) => esc(r)).join("\n")}</pre></details>` : ""));
        }
        $("messages").scrollTop = $("messages").scrollHeight;
      }
    }
  } catch (e) {
    progress.innerHTML = `<span class="error">${esc(ui.error)}: ${esc(e.message)}</span>`;
  } finally {
    S.chatBusy = false;
    $("send").disabled = false;
    hostEvent("answer", { ok: answered });
  }
}

// --- The sidebar collapsed to icons (F-139, UX batch 4): on a wide screen the control at the sidebar's foot ("« Collapse
// sidebar", "»" when collapsed) or ⌘\ / Ctrl+\ toggles it, remembered in this browser; the top bar's menu button only
// opens the sheet below 860 px (F-135). Each icon's name shows beside it on hover or focus. The control lives outside
// #sidebar, so the sidebar's HTML is the same either way: the labels stay for screen readers, hidden from view.
// The top menu (D-040) has no sidebar: no collapse, no control at its foot, no ⌘\ and no sheet, and the state this
// browser remembers for the sidebar is left as it was.
const SIDE_KEY = "mia-side";
const isNarrow = () => matchMedia("(max-width: 860px)").matches;
const sideMini = () => $("shell").classList.contains("side-mini");
function setSideMini(on, keep = true) {
  if (S.nav === "top") { on = false; keep = false; }
  $("shell").classList.toggle("side-mini", on);
  if (keep) { try { localStorage.setItem(SIDE_KEY, on ? "mini" : "full"); } catch { /* private window: this visit only */ } }
  drawSideToggle();
  sideTip(null);
  closeModules();
}
/** The state of the collapse control, for the page and the tests: its arrow, its name and key, whether the sidebar is open */
function sideToggleState(mini, ui, key) {
  const name = (mini ? ui.sidebarExpand : ui.sidebarCollapse) ?? "";
  return { chev: mini ? "»" : "«", text: ui.sidebarCollapse ?? "", label: name ? `${name} (${key})` : key, expanded: !mini };
}
function drawSideToggle() {
  const box = $("side-toggle");
  if (!box || !S.ui) return;
  if (S.nav === "top") { box.innerHTML = ""; box.hidden = true; return; }
  const st = sideToggleState(sideMini(), S.ui, modKey("\\"));
  let b = box.querySelector("button");
  if (!b) {
    box.innerHTML = `<button type="button" aria-controls="sidebar"><span class="chev" aria-hidden="true"></span><span class="t"></span><kbd></kbd></button>`;
    b = box.querySelector("button");
    b.onclick = () => setSideMini(!sideMini());
  }
  b.querySelector(".chev").textContent = st.chev;
  b.querySelector(".t").textContent = st.text;
  b.querySelector("kbd").textContent = modKey("\\");
  b.setAttribute("aria-label", st.label);
  b.setAttribute("aria-expanded", String(st.expanded));
}
function sideTip(el) {
  let tip = $("side-tip");
  if (!el || !sideMini() || isNarrow()) { if (tip) tip.hidden = true; return; }
  if (!tip) { tip = Object.assign(document.createElement("div"), { id: "side-tip", role: "tooltip" }); document.body.appendChild(tip); }
  const r = el.getBoundingClientRect();
  tip.textContent = el.getAttribute("aria-label") || el.querySelector("span")?.textContent?.trim() || "";
  tip.hidden = !tip.textContent;
  tip.style.top = `${Math.round(r.top + r.height / 2)}px`;
  tip.style.left = `${Math.round(r.right + 10)}px`;
}

// --- A record's key facts (.facts, UX batch 4): no value is ever cut. Each column first gets the width its longest value
// needs on one line (and its label); when the row is too narrow, the columns that save most go to their two-line width,
// one at a time, until the row fits; the row filled. When even two lines are more than the row has, the columns share it
// in proportion and a value may take a third line, still whole. The text is measured with its own font on a canvas, so
// there is no layout per cell, only one read of the row's width and columns; again when the view's content or width
// changes.
/** The narrowest width that lays `segments` (the widths of a text's unbreakable pieces, each with its trailing space as
 *  `space`) out in two lines at most, as the browser wraps: the best place to break */
function twoLineWidth(segments) {
  const w = segments.map((x) => x.width), sp = segments.map((x) => x.space ?? 0);
  if (!w.length) return 0;
  const line = (a, b) => { let t = 0; for (let i = a; i <= b; i++) t += w[i] + (i < b ? sp[i] : 0); return t; };
  let best = line(0, w.length - 1);
  for (let k = 0; k < w.length - 1; k++) best = Math.min(best, Math.max(line(0, k), line(k + 1, w.length - 1)));
  return Math.ceil(best);
}
/** Each column's width: its one-line width (`one`), or its two-line width (`two`) for the columns that save most, until
 *  the total fits `room` */
function factNeeds(one, two, room) {
  const needs = one.slice(), sum = () => needs.reduce((a, b) => a + b, 0);
  const order = needs.map((_, j) => j).sort((a, b) => (one[b] - two[b]) - (one[a] - two[a]));
  for (const j of order) { if (sum() <= room) break; needs[j] = Math.min(one[j], two[j]); }
  return needs;
}
/** The columns for a row of facts: each at least its need, the rest shared in proportion; or, when the needs are more
 *  than `room`, the room shared in proportion to them */
function factColumns(needs, room) {
  const total = needs.reduce((a, b) => a + b, 0);
  return needs.map((x) => (total <= room ? `minmax(${x}px, ${x}fr)` : `minmax(0, ${x}fr)`)).join(" ");
}
let factCanvas;
/** An element's font for the canvas, from its longhands (Chrome leaves the computed `font` shorthand empty) */
const fontOf = (el) => { const c = getComputedStyle(el); return `${c.fontStyle} ${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; };
function textPieces(text, font) {
  factCanvas ??= document.createElement("canvas").getContext("2d");
  factCanvas.font = font;
  // the browser breaks after a space and after a hyphen or a dash
  return (text.trim().match(/[^\s\-–—]*[\-–—]+|[^\s\-–—]+\s*|\s+/g) ?? []).map((piece) => {
    const word = piece.replace(/\s+$/, "");
    return { width: factCanvas.measureText(word).width, space: piece.length > word.length ? factCanvas.measureText(" ").width : 0 };
  }).filter((x) => x.width > 0);
}
function fitFacts() {
  for (const f of document.querySelectorAll("#view .facts")) {
    const room = f.clientWidth, sig = `${room}|${f.textContent}`;
    if (!room || f.dataset.fit === sig) continue;
    f.style.gridTemplateColumns = "";
    const cs = getComputedStyle(f), n = cs.gridTemplateColumns.split(" ").filter(Boolean).length, gap = parseFloat(cs.columnGap) || 0;
    const cells = [...f.children];
    if (n < 2 || !cells.length) { f.dataset.fit = sig; continue; }
    const one = new Array(n).fill(0), two = new Array(n).fill(0);
    const line = (pieces) => pieces.reduce((a, x, k) => a + x.width + (k < pieces.length - 1 ? x.space : 0), 0);
    cells.forEach((c, i) => {
      const cc = getComputedStyle(c), pad = parseFloat(cc.paddingLeft) + parseFloat(cc.paddingRight) + 2;
      const l = c.querySelector(".l"), v = c.querySelector(".v");
      const label = l ? line(textPieces(l.textContent, fontOf(l))) : 0;
      const pieces = v ? textPieces(v.textContent, fontOf(v)) : [];
      one[i % n] = Math.max(one[i % n], Math.ceil(Math.max(label, line(pieces))) + pad);
      two[i % n] = Math.max(two[i % n], Math.ceil(Math.max(label, twoLineWidth(pieces))) + pad);
    });
    const room2 = room - (n - 1) * gap;
    f.style.gridTemplateColumns = factColumns(factNeeds(one, two, room2), room2);
    f.dataset.fit = sig;
  }
}

// --- The folded top bar (D-040): under the top menu, at 760 px and below the menu button opens its sheet (#navsheet: the
// tabs and the top bar's chip), and at 1180 px and below the search button opens the search box over the bar (app.css,
// `.topbar.search-open`). Each button's aria-expanded says whether what it opens is open. Closed with `back`, the focus
// goes back to the button that opened it. Under the sidebar both do nothing. The search counts as folded also while its
// own button (#search-btn) is displayed: every rule that folds the box shows it, app.css's media query and a desktop
// host's look alike (a window's header, whose caption buttons take room no media query reads, folds by a container
// query, F-229), and it stays shown while the folded search is open. The button's style is read only where the page
// computes styles; in a browser it shows only where the media query matches, so the answer is the media query's
const SHEET_FOLD = "(max-width: 760px)";
const SEARCH_FOLD = "(max-width: 1180px)";
const topFolded = (query) => S.nav === "top" && (matchMedia(query).matches
  || (query === SEARCH_FOLD && typeof getComputedStyle === "function" && Boolean($("search-btn")) && getComputedStyle($("search-btn")).display !== "none"));
const foldOpen = (id) => $(id)?.getAttribute("aria-expanded") === "true";
function navSheet(open, back = false) {
  if (S.nav !== "top" || open === foldOpen("menu-btn") || (open && !topFolded(SHEET_FOLD))) return;
  $("navsheet").hidden = !open;
  $("menu-btn").setAttribute("aria-expanded", String(open));
  if (open) ($("navsheet").querySelector("a.on") ?? $("navsheet").querySelector("a"))?.focus();
  else if (back) $("menu-btn").focus();
}
function searchOver(open, back = false) {
  if (S.nav !== "top" || open === foldOpen("search-btn") || (open && (!Shell.search || !topFolded(SEARCH_FOLD)))) return;
  $("topbar").classList.toggle("search-open", open);
  $("search-btn").setAttribute("aria-expanded", String(open));
  if (open) $("search").focus();
  else { $("results").hidden = true; if (back) $("search-btn").focus(); }
}
/** What a desktop host's search command runs (Shell.command("search")): wireShell's findBox, as ⌘K and "/" run it; null
 *  until the shell is wired */
let openSearch = null;
/** The top bar's chip: the app's date and its data note (ui.syntheticData), when it has them */
const todayPill = () => [S.app.today ? `${S.ui.today}: ${date(S.app.today)}` : "", S.ui.syntheticData ?? ""].filter(Boolean).join(" · ");

// --- Static text, language and start-up
function renderStatic() {
  const ui = S.ui;
  document.documentElement.lang = S.lang;
  // The menu (D-040): the top menu marks the page and shows its tabs; under the sidebar nothing changes
  S.nav = navModeOf(S.me, Shell.sections);
  if (S.me.app.nav === "top" && S.nav !== "top" && !navWarned) {
    navWarned = true;
    console.warn(`nav: "top" needs an app with one module; this app has ${modulesOf(Shell.sections).length}, so the shell keeps the sidebar`);
  }
  if (S.nav === "top") { document.body.dataset.nav = "top"; $("topnav").hidden = false; $("sidebar").innerHTML = ""; $("sidebar").hidden = true; }
  // The app config's effects level (F-136, UX batch 4): `false` turns the shell's visual effects off, "subtle" keeps depth,
  // feedback and short transitions without blur or glow (app.css); with no flag the look is kit v0.5's
  const fx = S.me.app.effects;
  if (fx === false || fx === "subtle") document.documentElement.dataset.effects = fx === false ? "off" : "subtle";
  $("menu-btn").innerHTML = icon("menu");
  $("menu-btn").title = ui.menu ?? "";
  setSideMini(sideMini(), false);
  document.title = ui.appName;
  $("app-name").textContent = ui.appName;
  $("mark").textContent = S.me.app.brand.mark;
  $("search").placeholder = ui.search;
  $("search").nextElementSibling.textContent = modKey("K");
  $("search").closest(".search").hidden = !Shell.search;
  // The top menu's folds (D-040): the menu button and its sheet, and the search's own button, named in the person's language
  if (S.nav === "top") {
    $("menu-btn").setAttribute("aria-label", ui.menu ?? "");
    $("menu-btn").setAttribute("aria-controls", "navsheet");
    $("navsheet").setAttribute("aria-label", ui.menu ?? "");
    $("search-btn").setAttribute("aria-label", ui.search ?? "");
    $("search-btn").title = `${ui.search ?? ""} (${modKey("K")})`;
    $("search-btn").hidden = !Shell.search;
  }
  const today = todayPill();
  $("today").textContent = today;
  $("today").hidden = !today;
  $("app-foot").innerHTML = footHtml(ui.footer);
  $("app-foot").hidden = !ui.footer;
  $("assistant-toggle").innerHTML = icon("spark") + esc(ui.assistant);
  $("cp-title").innerHTML = icon("spark") + esc(ui.assistant);
  $("new-chat").textContent = ui.newChat;
  $("question").placeholder = ui.askPlaceholder;
  $("send").innerHTML = icon("send");
  $("fab").innerHTML = icon("spark");
  // The signed-in person by name once Library has told the server, else the ID the app knows the person by
  const { name, id, runsAs } = accountOf(S.me, ui), mark = name ? initials(name) : id ? id.slice(0, 2) : "…";
  const top = S.nav === "top";
  if (top) {
    // The account button (D-040): the initials, the name and a caret; named in full, since under 960 px only the
    // initials show (app.css)
    $("avatar").className = "acct";
    $("avatar").innerHTML = `<span class="avatar" aria-hidden="true">${esc(mark)}</span>${name ? `<span class="acct-name">${esc(name)}</span>` : ""}<span class="caret" aria-hidden="true">▾</span>`;
    $("avatar").setAttribute("aria-label", `${ui.acctSignedIn ?? ""} ${name || runsAs}`.trim());
    $("avatar").setAttribute("aria-expanded", String(!$("menu").hidden));
  } else $("avatar").textContent = mark;
  $("avatar").title = name;
  $("menu").innerHTML = accountMenuHtml(S.me, ui, top);
  for (const b of document.querySelectorAll("[data-lang]")) b.classList.toggle("on", b.dataset.lang === S.lang);
  if (!S.me.app.chatAvailable && !$("messages").querySelector(".msg")) $("messages").innerHTML = `<div class="notice">${esc(ui.chatUnavailable)}</div>`;
}
function setLang(lang) {
  S.lang = lang;
  S.ui = S.me.app.uiAll[lang];
  document.cookie = `${S.me.app.langCookie}=${lang}; path=/; SameSite=Lax; max-age=31536000`;
  renderStatic();
  render();
}
/** Only the app's own languages in the switch, and no switch at all for an app with one language. */
function langSwitch(languages) {
  for (const b of document.querySelectorAll("[data-lang]")) b.hidden = !languages.includes(b.dataset.lang);
  for (const g of document.querySelectorAll('[aria-label="language"]')) g.hidden = languages.length < 2;
}
function wireShell() {
  for (const b of document.querySelectorAll("[data-lang]")) b.onclick = () => setLang(b.dataset.lang);
  $("assistant-toggle").onclick = () => setAssistant(!S.assistantOpen);
  $("cp-hide").onclick = () => setAssistant(false);
  $("fab").onclick = () => setAssistant(true);
  $("new-chat").onclick = async () => { await api("/api/chat/reset", { method: "POST" }); $("messages").innerHTML = ""; renderStatic(); };
  $("ask").onsubmit = (e) => { e.preventDefault(); const q = $("question").value; $("question").value = ""; sendChat(q); };
  $("question").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("ask").requestSubmit(); } };
  $("bell").onclick = () => { location.hash = "#/approvals"; };
  // The brand goes to the current module's first section (F-135)
  document.querySelector(".brand").onclick = (e) => { e.preventDefault(); location.hash = `#/${(moduleList().find((m) => m.key === S.module) ?? moduleList()[0])?.sections[0] ?? Shell.sections[0].name}`; };
  // Below 860 px the sidebar is a sheet over the page, opened by the menu button (F-135). Under the top menu (D-040) the
  // button opens the top menu's sheet instead, at 760 px and below (navSheet)
  const sheet = (open, back = false) => { if (S.nav === "top") return navSheet(open, back); $("shell").classList.toggle("nav-open", open); if (isNarrow()) $("menu-btn").setAttribute("aria-expanded", String(open)); };
  $("menu-btn").onclick = (e) => {
    e.stopPropagation();
    if (S.nav !== "top") return sheet(!$("shell").classList.contains("nav-open"));
    const open = !foldOpen("menu-btn");
    if (open && topFolded(SHEET_FOLD)) { account(false); searchOver(false); }
    navSheet(open);
  };
  // The search's own button, at 1180 px and below under the top menu: the box opens over the bar, focused
  $("search-btn").onclick = (e) => {
    e.stopPropagation();
    const open = !foldOpen("search-btn");
    if (open && topFolded(SEARCH_FOLD)) { account(false); navSheet(false); }
    searchOver(open);
  };
  /** ⌘K and "/" focus the search box; where the bar folds it, they open it over the bar first */
  const findBox = () => {
    if (Shell.search && topFolded(SEARCH_FOLD) && !foldOpen("search-btn")) { account(false); navSheet(false); searchOver(true); }
    $("search").focus();
  };
  // the same for a desktop host's search command (Shell.command("search"))
  openSearch = findBox;
  // The account menu. Under the top menu (D-040) the button says whether it is open, and closing it from outside gives
  // the focus back to the button (`back`); under the sidebar it opens and closes as in kit v0.5
  const account = (open, back = false) => {
    const was = !$("menu").hidden;
    $("menu").hidden = !open;
    if (S.nav !== "top") return;
    $("avatar").setAttribute("aria-expanded", String(open));
    if (was && !open && back) $("avatar").focus();
  };
  $("sidebar").addEventListener("mouseover", (e) => sideTip(e.target.closest("#sidebar a, #modbtn")));
  $("sidebar").addEventListener("mouseleave", () => sideTip(null));
  $("sidebar").addEventListener("focusin", (e) => sideTip(e.target.closest("#sidebar a, #modbtn")));
  $("sidebar").addEventListener("focusout", () => sideTip(null));
  $("sidebar").addEventListener("scroll", () => closeModules());
  $("side-toggle").addEventListener("mouseover", (e) => sideTip(e.target.closest("button")));
  $("side-toggle").addEventListener("mouseleave", () => sideTip(null));
  $("side-toggle").addEventListener("focusin", (e) => sideTip(e.target.closest("button")));
  $("side-toggle").addEventListener("focusout", () => sideTip(null));
  window.addEventListener("resize", () => closeModules());
  matchMedia("(max-width: 860px)").addEventListener("change", () => setSideMini(sideMini(), false));
  document.addEventListener("keydown", (e) => {
    // The app's keys first (kit v0.5): true means handled, and the shell's own keys do not run
    if (Shell.onKey?.(e)) return;
    // Alt (⌥) + 1…9 switches module, never while typing (F-135, CS-D-042): the browser keeps ⌘/Ctrl + digit for its tabs
    const mod = typing() ? null : moduleKey(e, moduleList());
    if (mod) { e.preventDefault(); switchModule(mod); return; }
    // ⌘\ / Ctrl+\ collapses the sidebar to icons or opens it again, on a wide screen (UX batch 4); not under the top menu
    if (S.nav !== "top" && (MAC ? e.metaKey : e.ctrlKey) && !e.altKey && e.key === "\\" && !isNarrow()) { e.preventDefault(); setSideMini(!sideMini()); return; }
    if (e.key === "/" && !typing()) { e.preventDefault(); findBox(); }
    // ⌘K / Ctrl+K: the search, from anywhere, even while typing in a field (F-137)
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k" && Shell.search) { e.preventDefault(); findBox(); $("search").select(); }
    // Esc closes what is open; under the top menu the focus goes back to the button that opened it
    if (e.key === "Escape") { $("results").hidden = true; account(false, true); $("search").blur(); closeModules(); sheet(false, true); searchOver(false, true); }
  });
  // under the top menu, opening the account menu closes the bar's folds (each does nothing under the sidebar)
  $("avatar").onclick = (e) => { e.stopPropagation(); const open = $("menu").hidden; if (open) { navSheet(false); searchOver(false); } account(open); };
  document.addEventListener("click", (e) => {
    // a click outside closes the menu; the focus goes back to the button only when the click left it nowhere
    const nowhere = !document.activeElement || document.activeElement === document.body;
    if (!e.target.closest("#menu")) account(false, nowhere);
    // under the top menu its Audit log link changes the page and stays on it: the menu closes behind it
    else if (S.nav === "top" && e.target.closest("a")) account(false);
    if (!e.target.closest(".search")) $("results").hidden = true;
    // the folded search and the top menu's sheet close the same way; a link in the sheet closes it behind it
    if (!e.target.closest(".search") && !e.target.closest("#search-btn")) searchOver(false, nowhere);
    if (!e.target.closest(".modsw, #modlist")) closeModules();
    if (S.nav === "top") {
      const inSheet = e.target.closest("#navsheet");
      if (!inSheet && !e.target.closest("#menu-btn")) navSheet(false, nowhere);
      else if (inSheet && e.target.closest("a")) navSheet(false);
    } else if (!e.target.closest("#sidebar") && !e.target.closest("#menu-btn")) sheet(false);
  });
  window.addEventListener("hashchange", () => { sheet(false); if (S.nav === "top") { account(false); searchOver(false); } });
  // the folds close when the window widens past them (the sheet and the search box are then in the bar)
  matchMedia(SHEET_FOLD).addEventListener("change", (m) => { if (!m.matches) navSheet(false); });
  matchMedia(SEARCH_FOLD).addEventListener("change", (m) => { if (!m.matches && !topFolded(SEARCH_FOLD)) searchOver(false); });
  // a host's look folds the box by the header's own width, which no media query reports (F-229): the open search closes
  // on a resize after which its button is no longer displayed (the style is read only while the search is open)
  window.addEventListener("resize", () => { if (foldOpen("search-btn") && !topFolded(SEARCH_FOLD)) searchOver(false); });
  let t;
  $("search").oninput = (e) => { clearTimeout(t); t = setTimeout(() => search(e.target.value), 150); };
  $("search").onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); moveHit(e.key === "ArrowDown" ? 1 : -1); }
    else if (e.key === "Enter") { const a = $("results").querySelector("a.on[data-i]") ?? $("results").querySelector("a[data-i]"); if (a) { e.preventDefault(); openHit(Number(a.dataset.i)); } }
  };
  $("results").onclick = (e) => { const a = e.target.closest("a[data-i]"); if (a) { e.preventDefault(); openHit(Number(a.dataset.i)); } else { $("results").hidden = true; $("search").value = ""; } };
  window.addEventListener("hashchange", render);
  // A record's facts take their columns from their values (fitFacts), when the view is drawn or changes width
  let fitting = 0;
  const fitSoon = () => { cancelAnimationFrame(fitting); fitting = requestAnimationFrame(fitFacts); };
  new MutationObserver(fitSoon).observe($("view"), { childList: true, subtree: true });
  new ResizeObserver(fitSoon).observe($("view"));
}
// --- A desktop host (kit: portable/desktop/bridge.js, F-229): a window around the page, such as the Windows app, hears
// what changed through events on window and drives the page through Shell.command; in a browser the events reach no one.
// Events: mia:started once the first page is drawn; mia:drafts { pending } whenever the drafts are read; mia:answer
// { ok } when a MIA Assistant turn ends; mia:navigation whenever the sidebar or the top menu's tabs are drawn (read it
// with Shell.navigation). The host never gets a draft's content, an answer's text or a figure: counts and routes only.
function hostEvent(type, detail = {}) {
  try { window.dispatchEvent(new CustomEvent(`mia:${type}`, { detail })); } catch { /* no host listens */ }
}
/** The modules and their pages in menu order, then the pages every module shares, for a host's menus: labels and
 *  routes only. `current` marks the module on screen and `active` the page; `pending` is the approvals badge. `layout`
 *  is the menu the page draws ("top" or "side": a host leaves out its sidebar's command under the top menu), and
 *  `approvals` whether the app has any (D-040): without them no Approvals page is listed, and a host leaves out its own
 *  drafts entries */
Shell.navigation = function navigation() {
  const ui = S.ui ?? {};
  const active = `#/${Shell.records[S.route.name]?.section ?? S.route.name}`;
  const page = (name, label) => ({ route: `#/${name}`, label: label ?? name });
  const mods = moduleList();
  const current = (mods.find((m) => m.key === S.module) ?? mods[0])?.key;
  const approvals = hasApprovals(S.me);
  return {
    modules: mods.map((m) => ({ key: m.key, label: moduleName(m.key), current: m.key === current, pages: m.sections.map((n) => Shell.sections.find((s) => s.name === n)).filter(Boolean).map((s) => page(s.name, ui[s.label])) })),
    shared: [...(approvals ? [page("approvals", ui.navApprovals)] : []), ...Shell.sections.filter((s) => s.shared).map((s) => page(s.name, ui[s.label])), page("audit", ui.navAudit)],
    active,
    pending: pending(),
    layout: S.nav === "top" ? "top" : "side",
    approvals,
  };
};
/** One of the shell's own actions, for a host's menus and keys; false when it does not apply here. `search` opens the
 *  search as ⌘K does (where the top menu folds it, over the header first; false before the shell is wired); `sidebar`
 *  collapses or opens the sidebar (true collapses; false under the top menu, which has none); `assistant` shows (true),
 *  hides (false) or toggles MIA Assistant; `ask` sends a question through the panel's own chat, as if typed there (the
 *  same session, audit and approvals); `newChat` starts a new conversation; `module` switches to a module by key; `go`
 *  opens a route ("#/…"). */
Shell.command = function command(name, arg) {
  if (!S.ui) return false;
  switch (name) {
    case "search": if (!Shell.search || !openSearch) return false; openSearch(); $("search").select(); return true;
    case "sidebar": if (S.nav === "top" || isNarrow()) return false; setSideMini(typeof arg === "boolean" ? arg : !sideMini()); return true;
    case "assistant": setAssistant(typeof arg === "boolean" ? arg : !S.assistantOpen); if (S.assistantOpen) $("question").focus(); return true;
    case "ask": if (typeof arg !== "string" || !arg.trim() || S.chatBusy) return false; sendChat(arg); return true;
    case "newChat": $("new-chat").click(); return true;
    case "module": if (!moduleList().some((m) => m.key === arg)) return false; switchModule(arg); return true;
    case "go": if (typeof arg !== "string" || !/^#\/[\w-]/.test(arg)) return false; location.hash = arg; return true;
    default: return false;
  }
};

/** Called by the views' file, once its views are registered. */
Shell.start = async function start() {
  [S.me, S.app] = await Promise.all([api("/api/me"), api("/api/app")]);
  S.lang = S.me.app.lang;
  S.ui = S.me.app.ui;
  langSwitch(S.me.app.languages);
  // Open on a wide screen, closed on a phone, where the panel covers the page; then as the person left it
  const wide = matchMedia("(min-width: 861px)").matches;
  try { const kept = localStorage.getItem("mia-assistant"); setAssistant(kept === null ? wide : kept === "1"); } catch { setAssistant(wide); }
  // The record tabs and last pages hold object IDs of the Strategy environment they were opened on (D-042): kept with
  // its host, dropped when /api/me names another; with no environment in /api/me nothing is stored or dropped
  const envHost = S.me.app.environment?.host;
  if (!tabsKeptFor(shellStore(sessionStorage, "mia-env-host", null), envHost)) {
    try { sessionStorage.removeItem("mia-tabs"); sessionStorage.removeItem("mia-module-pages"); } catch { /* a private window */ }
  }
  if (envHost) shellKeep(sessionStorage, "mia-env-host", envHost);
  // Open record tabs survive a reload of the page (per browser tab only)
  try { S.tabs = JSON.parse(sessionStorage.getItem("mia-tabs") ?? "[]").filter((t) => t && Shell.records[t.kind] && typeof t.id === "string"); } catch { S.tabs = []; }
  // The module this browser tab was in, so a reload on a shared page keeps it (F-135)
  S.module = shellStore(sessionStorage, "mia-module", "");
  wireShell();
  try { if (localStorage.getItem(SIDE_KEY) === "mini") $("shell").classList.add("side-mini"); } catch { /* private window */ }
  renderStatic();
  if (!location.hash) location.hash = `#/${Shell.sections[0].name}`;
  render();
  hostEvent("started");
  // The first Mosaic call reads who the user is: show it, and the approvals badge, once known; then the other
  // sections' data in the background, one at a time (kit v0.5)
  refreshDrafts().then(async () => { S.me = await api("/api/me"); renderStatic(); }).finally(() => loadInBackground(Shell.background ?? []));
};
