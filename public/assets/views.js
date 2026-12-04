// The views of Griglie Promo (one of the app's four places, D-013): the shell (shell.js) knows nothing of them.
// Griglia: a channel and a promo, the space budget of each flyer section, and the families of each department with the
// product (P) and card (C) slots the buyer gives them per section. Figures come from the app's routes, which read Mosaic
// with the person's own token (src/app/module.ts); the rules are in /assets/griglia.js, shared with the server and tests.
// Helpers from shell.js: api, load, withData, pageHead, sourcesHtml, esc, fill, int, dec, eur, percent, date, icon,
// toast, exportButton, exportCsv, skeleton, errorBox, sendChat. Top-level names here start with "g" (shell-globals test).
"use strict";

let gLib; // /assets/griglia.js, loaded once
const gReady = import("/assets/griglia.js").then((m) => (gLib = m));
const gState = {
  canale: undefined,
  sel: {}, // code → selection, kept in this browser until Salva exists (P6)
  budget: {}, // code → budget
  q: "",
  rep: "",
  sort: "std",
  only: false,
  closed: new Set(),
};
const G_KEY = "griglie:";
function gStore(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(G_KEY + key) ?? "null");
    localStorage.setItem(G_KEY + key, JSON.stringify(value));
  } catch { return null; }
}
function gSelection(code) {
  return (gState.sel[code] ??= gStore(`sel:${code}`) ?? {});
}

// --- small drawings
function gSpark(m) {
  const max = Math.max(...m, 1), w = 56, h = 18;
  const pts = m.map((v, i) => `${(i * w) / (m.length - 1)},${h - 2 - (v / max) * (h - 4)}`).join(" ");
  return `<svg class="g-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}
function gMeter(used, budget) {
  const lt = gLib.light(used, budget);
  const w = budget ? Math.min(100, (used / budget) * 100) : used ? 100 : 0;
  return `<span class="g-meter ${lt}"><span style="width:${w.toFixed(0)}%"></span></span>`;
}
const gFrac = (used, budget) => `${int(used)}<small>/${int(budget)}</small>`;

// --- the page
function viewGriglia() {
  if (!gLib) {
    $("view").innerHTML = skeleton();
    gReady.then(() => S.route.name === "griglia" && viewGriglia());
    return;
  }
  withData("promos", "/api/griglia/promos", (P) => {
    const promos = P.promos;
    if (!promos.length) {
      $("view").innerHTML = pageHead(S.ui.grigliaTitle, S.ui.noPromos) + sourcesHtml(P.sources);
      return;
    }
    let code = S.route.arg ?? gStore("last");
    let promo = promos.find((p) => p.code === code);
    if (!promo) {
      const canale = gState.canale ?? promos[0].canale;
      promo = promos.find((p) => p.canale === canale) ?? promos[0];
      code = promo.code;
      history.replaceState(null, "", `#/griglia/${encodeURIComponent(code)}`);
    }
    gState.canale = promo.canale;
    gStore("last", code);
    withData(`promo:${code}`, `/api/griglia/promo/${encodeURIComponent(code)}`, (D) => gDraw(P, D));
  });
}

function gDraw(P, D) {
  const ui = S.ui;
  const promo = D.promo;
  const code = promo.code;
  const sections = gLib.sectionsOf(promo);
  const budget = (gState.budget[code] ??= gLib.buildBudget(D.spazi, D.famiglie, D.repartoToSpazi));
  const sel = gSelection(code);
  const use = gLib.usage(sel, D.famiglie, sections);
  const canali = [...new Set(P.promos.map((p) => p.canale))];

  // the head: channel, promo, export
  const canaleSeg = `<div class="seg small" role="group" aria-label="${esc(ui.canale)}">${canali.map((c) => `<button type="button" data-canale="${esc(c)}" class="${c === promo.canale ? "on" : ""}">${esc(c)}</button>`).join("")}</div>`;
  const promoSel = `<select class="input g-promo" aria-label="${esc(ui.promo)}">${P.promos
    .filter((p) => p.canale === promo.canale)
    .map((p) => `<option value="${esc(p.code)}" ${p.code === code ? "selected" : ""}>${esc(`${p.code} · Q${p.q} · ${gLib.sectionsOf(p)[0]?.label ?? ""}`)}</option>`)
    .join("")}</select>`;
  const facts = `<div class="g-facts">
      <span>${icon("chart")}${esc(fill(ui.periodo, { from: date(promo.inizio), to: date(promo.fine) }))}</span>
      <span class="chip">Q${esc(promo.q)}</span><span class="chip">${esc(promo.ruolo)}</span><span class="chip">${esc(promo.formato)}</span>
      <span class="muted">${esc(ui.localDraft)}</span>
    </div>`;
  const head = pageHead(`${ui.grigliaTitle} ${code}`, sections.map((s) => `${s.short}: ${s.label}`).join(" · "), canaleSeg + promoSel + exportButton(ui.exportGriglia), facts);

  // the budget strip: totals, then each section
  const assigned = D.famiglie.filter((f) => gLib.rowTotals(sel, f.fc, sections).slots > 0).length;
  const strip = `<div class="figures g-strip">
      <div><div class="l">${esc(ui.budgetProd)}</div><div class="v">${gFrac(use.total.p, budget.total.prod)}</div>${gMeter(use.total.p, budget.total.prod)}</div>
      <div><div class="l">${esc(ui.budgetCard)}</div><div class="v">${gFrac(use.total.c, budget.total.card)}</div>${gMeter(use.total.c, budget.total.card)}</div>
      <div><div class="l">${esc(ui.famAssigned)}</div><div class="v">${int(assigned)}<small>/${int(D.famiglie.length)}</small></div></div>
      ${sections
        .map((s) => {
          const b = budget.bySection[s.key] ?? { prod: 0, card: 0 };
          const u = use.bySection[s.key] ?? { p: 0, c: 0 };
          return `<div title="${esc(s.label)}${b.synthetic ? ` · ${esc(ui.synthetic)}` : ""}"><div class="l"><i class="g-dot s-${s.key}"></i>${esc(s.short)}${b.synthetic ? ` <small>${esc(ui.syntheticShort)}</small>` : ""}</div>
            <div class="v">${gFrac(u.p, b.prod)} <small>${esc(ui.cShort)} ${int(u.c)}/${int(b.card)}</small></div>${gMeter(u.p, b.prod)}</div>`;
        })
        .join("")}
    </div>`;

  // the filters
  const reparti = [...new Map(D.famiglie.map((f) => [f.rc, f.rn])).entries()];
  const sorts = [["std", ui.sortStd], ["sales", ui.sortSales], ["margin", ui.sortMargin], ["assigned", ui.sortAssigned]];
  const bar = `<div class="sticky-top g-bar">
      <input class="input g-q" type="search" placeholder="${esc(ui.searchFam)}" value="${esc(gState.q)}" aria-label="${esc(ui.searchFam)}">
      <select class="input g-rep" aria-label="${esc(ui.reparto)}"><option value="">${esc(ui.allReparti)}</option>${reparti.map(([rc, rn]) => `<option value="${esc(rc)}" ${rc === gState.rep ? "selected" : ""}>${esc(`${rc} ${rn}`)}</option>`).join("")}</select>
      <label class="grpby">${esc(ui.sortBy)} <select class="g-sort">${sorts.map(([k, l]) => `<option value="${k}" ${k === gState.sort ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="grpby"><input type="checkbox" class="g-only" ${gState.only ? "checked" : ""}> ${esc(ui.onlyAssigned)}</label>
      <button type="button" class="btn small" data-g="open">${esc(ui.expandAll)}</button>
      <button type="button" class="btn small" data-g="close">${esc(ui.collapseAll)}</button>
    </div>`;

  // the families, by department
  const q = gState.q.trim().toLowerCase();
  const rows = D.famiglie.filter((f) => (!gState.rep || f.rc === gState.rep) && (!q || `${f.fn} ${f.sn} ${f.fc}`.toLowerCase().includes(q)) && (!gState.only || gLib.rowTotals(sel, f.fc, sections).slots > 0));
  const order = { std: () => 0, sales: (a, b) => b.v - a.v, margin: (a, b) => b.m - a.m, assigned: (a, b) => gLib.rowTotals(sel, b.fc, sections).slots - gLib.rowTotals(sel, a.fc, sections).slots }[gState.sort];
  const groups = new Map();
  for (const f of rows) (groups.get(f.rc) ?? groups.set(f.rc, []).get(f.rc)).push(f);
  const cols = 7 + sections.length + 1;
  let body = "";
  for (const [rc, fams] of groups) {
    fams.sort(order);
    const all = D.famiglie.filter((f) => f.rc === rc);
    const sales = all.reduce((a, f) => a + f.v, 0);
    const assignedF = all.filter((f) => gLib.rowTotals(sel, f.fc, sections).slots > 0);
    const cover = sales ? assignedF.reduce((a, f) => a + f.v, 0) / sales : 0;
    const open = !gState.closed.has(rc);
    body += `<tr class="grp g-grp" data-rc="${esc(rc)}"><td colspan="7"><button type="button" class="g-tog" aria-expanded="${open}">${open ? "▾" : "▸"}</button> ${esc(fams[0].rn)}
        <span class="g-sub">${esc(fill(ui.repFacts, { n: int(all.length), a: int(assignedF.length), cover: percent(cover, 0), sales: eur(sales, 0) }))}</span></td>
      ${sections
        .map((s) => {
          const b = budget.byReparto[rc]?.[s.key] ?? { prod: 0, card: 0 };
          const u = use.byReparto[rc]?.[s.key] ?? { p: 0, c: 0 };
          const lt = gLib.light(u.p, b.prod);
          return `<td class="num g-sec"><span class="g-lt ${lt}"></span>${int(u.p)}/${int(b.prod)} <small>${esc(ui.cShort)} ${int(u.c)}/${int(b.card)}</small></td>`;
        })
        .join("")}<td></td></tr>`;
    if (!open) continue;
    for (const f of fams) {
      const tot = gLib.rowTotals(sel, f.fc, sections);
      body += `<tr class="${tot.slots ? "g-on" : ""}">
        <td><b>${esc(f.fn)}</b><small class="g-sn">${esc(f.sn)} · ${esc(f.fc)}</small></td>
        <td class="num">${eur(f.v, 0)}</td><td class="num">${percent(f.m, 1)}</td><td class="num opt">${percent(f.ps, 1)}</td>
        <td class="opt">${gSpark(f.mesi)}</td><td class="num opt">${int(f.nVol)}</td><td class="opt nowrap">${esc(f.ultima ?? "–")}</td>
        ${sections
          .map((s) => {
            const x = gLib.cell(sel, f.fc, s.key);
            const id = `g-${f.fc}-${s.key}`;
            return `<td class="g-cell"><input id="${id}-p" class="g-n p" type="number" min="0" step="1" inputmode="numeric" value="${x.p || ""}" placeholder="0" data-fc="${esc(f.fc)}" data-sec="${s.key}" data-k="p" aria-label="${esc(`${f.fn} · ${s.short} · ${ui.prodShort}`)}"><input id="${id}-c" class="g-n c" type="number" min="0" step="1" inputmode="numeric" value="${x.c || ""}" placeholder="0" data-fc="${esc(f.fc)}" data-sec="${s.key}" data-k="c" aria-label="${esc(`${f.fn} · ${s.short} · ${ui.cardShort}`)}"></td>`;
          })
          .join("")}
        <td class="num"><b>${tot.slots ? int(tot.slots) : ""}</b></td></tr>`;
    }
  }
  const table = rows.length
    ? `<div class="table-wrap g-table"><table><thead><tr><th>${esc(ui.colFamiglia)}</th><th class="num">${esc(ui.colVendite)}</th><th class="num">${esc(ui.colMargine)}</th><th class="num opt">${esc(ui.colScontrini)}</th><th class="opt">${esc(ui.colTrend)}</th><th class="num opt">${esc(ui.colNVol)}</th><th class="opt">${esc(ui.colUltima)}</th>
        ${sections.map((s) => `<th class="g-sec" title="${esc(s.label)}"><i class="g-dot s-${s.key}"></i>${esc(s.short)}<small>${esc(ui.prodShort)} · ${esc(ui.cardShort)}</small></th>`).join("")}<th class="num">${esc(ui.colTot)}</th></tr></thead><tbody>${body}</tbody></table></div>`
    : `<div class="card"><p class="muted">${esc(ui.noFamilies)}</p></div>`;

  const focus = document.activeElement?.id;
  const scrollX = $("view").querySelector(".g-table")?.scrollLeft ?? 0;
  $("view").innerHTML = head + strip + bar + `<p class="muted small g-count">${esc(fill(ui.visible, { n: int(rows.length), m: int(D.famiglie.length) }))}</p>` + table + sourcesHtml(D.sources, D.cached ? ui.fromCache : `${int(D.ms)} ms`);
  const wrap = $("view").querySelector(".g-table");
  if (wrap) wrap.scrollLeft = scrollX;
  if (focus && $(focus)) {
    const el = $(focus);
    el.focus({ preventScroll: true });
    if (el.select && el.classList.contains("g-n")) el.select();
  }
  gWire(P, D, sections);
}

function gWire(P, D, sections) {
  const v = $("view");
  const code = D.promo.code;
  const redraw = () => gDraw(P, D);
  for (const b of v.querySelectorAll("[data-canale]")) {
    b.onclick = () => {
      gState.canale = b.dataset.canale;
      const first = P.promos.find((p) => p.canale === gState.canale);
      if (first) location.hash = `#/griglia/${encodeURIComponent(first.code)}`;
      Shell.contextChanged?.();
    };
  }
  v.querySelector(".g-promo").onchange = (e) => {
    location.hash = `#/griglia/${encodeURIComponent(e.target.value)}`;
    Shell.contextChanged?.();
  };
  const q = v.querySelector(".g-q");
  q.oninput = () => {
    gState.q = q.value;
    redraw();
  };
  v.querySelector(".g-rep").onchange = (e) => { gState.rep = e.target.value; redraw(); };
  v.querySelector(".g-sort").onchange = (e) => { gState.sort = e.target.value; redraw(); };
  v.querySelector(".g-only").onchange = (e) => { gState.only = e.target.checked; redraw(); };
  v.querySelector('[data-g="open"]').onclick = () => { gState.closed.clear(); redraw(); };
  v.querySelector('[data-g="close"]').onclick = () => { for (const f of D.famiglie) gState.closed.add(f.rc); redraw(); };
  for (const t of v.querySelectorAll(".g-grp")) {
    t.onclick = (e) => {
      if (e.target.closest("input")) return;
      const rc = t.dataset.rc;
      if (gState.closed.has(rc)) gState.closed.delete(rc);
      else gState.closed.add(rc);
      redraw();
    };
  }
  for (const n of v.querySelectorAll(".g-n")) {
    n.oninput = () => {
      const next = gLib.setCount(gSelection(code), n.dataset.fc, n.dataset.sec, n.dataset.k, n.value);
      gState.sel[code] = next;
      gStore(`sel:${code}`, next);
      redraw();
      Shell.contextChanged?.();
    };
  }
  const ex = v.querySelector("[data-export]");
  if (ex) {
    ex.onclick = () => {
      const byFc = new Map(D.famiglie.map((f) => [f.fc, f]));
      const rows = gLib.selectionRows(gSelection(code), sections).map((r) => ({ ...r, f: byFc.get(r.fc), s: sections.find((s) => s.key === r.sec) }));
      exportCsv({
        page: "griglia",
        file: `griglia-${code}-${D.promo.canale}`,
        columns: [
          { label: S.ui.canale, get: () => D.promo.canale },
          { label: S.ui.promo, get: () => code },
          { label: S.ui.reparto, get: (r) => r.f?.rn },
          { label: S.ui.colFamiglia, get: (r) => r.f?.fn },
          { label: S.ui.colFamCode, get: (r) => r.fc },
          { label: S.ui.sezione, get: (r) => r.s?.short },
          { label: S.ui.prodShort, get: (r) => r.p, num: true },
          { label: S.ui.cardShort, get: (r) => r.c, num: true },
        ],
        rows,
      });
    };
  }
}

/** What MIA Assistant gets as "on screen": the promo, its budget and what the buyer has assigned so far */
function gContext() {
  if (S.route.name !== "griglia" || !gLib) return null;
  const code = S.route.arg ?? gStore("last");
  const D = S.data[`promo:${code}`];
  if (!D) return null;
  const sections = gLib.sectionsOf(D.promo);
  const budget = gState.budget[code] ?? gLib.buildBudget(D.spazi, D.famiglie, D.repartoToSpazi);
  const sel = gSelection(code);
  const use = gLib.usage(sel, D.famiglie, sections);
  const names = new Map(D.famiglie.map((f) => [f.fc, f.fn]));
  const lines = sections.map((s) => {
    const b = budget.bySection[s.key] ?? { prod: 0, card: 0 };
    const u = use.bySection[s.key] ?? { p: 0, c: 0 };
    return `${s.short} "${s.label}": ${u.p}/${b.prod} product slots, ${u.c}/${b.card} card slots`;
  });
  const picks = gLib.selectionRows(sel, sections).slice(0, 60).map((r) => `${names.get(r.fc) ?? r.fc} (${r.fc}) ${r.sec} P${r.p} C${r.c}`);
  return {
    label: `${code} · ${D.promo.canale}`,
    context: `Grid of promo ${code}, channel ${D.promo.canale}, ${D.promo.inizio} to ${D.promo.fine}, role ${D.promo.ruolo}. Sections: ${lines.join("; ")}. Assigned so far (not saved yet): ${picks.length ? picks.join("; ") : "none"}.`,
    chips: S.ui.grigliaChips,
  };
}

Shell.sections = [{ name: "griglia", icon: "board", label: "navGriglia" }];
Shell.records = {};
Shell.views = { griglia: viewGriglia };
Shell.context = gContext;
Shell.start();
