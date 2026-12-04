// The grid's rules, shared by the page (views.js loads it with import()), the server (src/app/) and the tests
// (src/app/griglia.test.ts): the flyer's sections, the space budget per section and department, the selections and
// what they use of the budget. Pure functions on plain data; the figures come from Mosaic through the app's routes.
// The rules are the legacy app's (docs/legacy-spec.md, section 3).

/** The flyer's sections, in order: key, the promo's field with its text, the model's value of "Sezione Volantino" */
export const SEZIONI = [
  { key: "tema", field: "tema", spazi: "Tema", short: "Tema" },
  { key: "sotto", field: "sottotema", spazi: "Sottotema", short: "Sottotema" },
  { key: "s1", field: "speciale1", spazi: "Speciale1", short: "Spec. 1" },
  { key: "s2", field: "speciale2", spazi: "Speciale2", short: "Spec. 2" },
  { key: "s3", field: "speciale3", spazi: "Speciale3", short: "Spec. 3" },
  { key: "s4", field: "speciale4", spazi: "Speciale4_Affiancamento", short: "Affianc." },
];

/** A section with no budget in the space plan gets one per department from the Tema budget, times this ratio */
export const SYNTHETIC_RATIOS = { sotto: 0.3, s1: 0.45, s2: 0.3, s3: 0.25, s4: 0.2 };

/** A text that stands for no section */
const absent = (v) => v == null || String(v).trim() === "" || String(v).trim().toUpperCase() === "NA";

/** The sections a promo has: those whose text is not "NA" or empty, with the text and its code (" - T82") apart */
export function sectionsOf(promo) {
  return SEZIONI.filter((s) => !absent(promo[s.field])).map((s) => {
    const text = String(promo[s.field]).trim();
    const m = /^(.*?)\s*-\s*([A-Z]{1,3}\d+)$/.exec(text);
    return { key: s.key, short: s.short, label: m ? m[1].trim() : text, code: m ? m[2] : "" };
  });
}

/** Splits an integer total across weights, keeping the sum (largest remainder) */
export function largestRemainder(total, weights) {
  const n = weights.length;
  if (n === 0) return [];
  if (total <= 0) return weights.map(() => 0);
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = sum === 0 ? weights.map(() => total / n) : weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  const left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; k < left; k++) out[order[k % n].i] += 1;
  return out;
}

/**
 * The promo's budget. spazi: rows { sezione, reparto (space department), prod, card }; famiglie: rows with rc (the
 * department code); repartoToSpazi: department code → its space departments. A space department's slots are split
 * across the departments that share it, weighted by their number of families.
 * Returns { byReparto: { rc: { sec: { prod, card, synthetic } } }, bySection: { sec: { prod, card, synthetic } }, total: { prod, card } }
 */
export function buildBudget(spazi, famiglie, repartoToSpazi) {
  const weight = {};
  for (const f of famiglie) weight[f.rc] = (weight[f.rc] ?? 0) + 1;
  const spaziTo = {};
  for (const [rc, list] of Object.entries(repartoToSpazi)) for (const sp of list) (spaziTo[sp] ??= []).push(rc);
  const byReparto = {};
  const bySection = {};
  const slot = (rc, sec) => ((byReparto[rc] ??= {})[sec] ??= { prod: 0, card: 0, synthetic: false });

  for (const s of SEZIONI) {
    let real = false;
    for (const row of spazi) {
      if (row.sezione !== s.spazi) continue;
      const list = spaziTo[row.reparto];
      if (!list || (!row.prod && !row.card)) continue;
      real = true;
      const weights = list.map((rc) => weight[rc] || 1);
      const p = largestRemainder(row.prod || 0, weights);
      const c = largestRemainder(row.card || 0, weights);
      list.forEach((rc, i) => {
        const b = slot(rc, s.key);
        b.prod += p[i];
        b.card += c[i];
      });
    }
    if (real) bySection[s.key] = { prod: 0, card: 0, synthetic: false };
  }

  for (const s of SEZIONI) {
    if (s.key === "tema" || bySection[s.key]) continue;
    const ratio = SYNTHETIC_RATIOS[s.key];
    let any = false;
    for (const rc of Object.keys(byReparto)) {
      const tema = byReparto[rc].tema;
      if (!tema || tema.prod === 0) continue;
      const prod = Math.round(tema.prod * ratio);
      const card = Math.round(tema.card * ratio);
      if (!prod && !card) continue;
      byReparto[rc][s.key] = { prod, card, synthetic: true };
      any = true;
    }
    if (any) bySection[s.key] = { prod: 0, card: 0, synthetic: true };
  }

  const total = { prod: 0, card: 0 };
  for (const [sec, t] of Object.entries(bySection)) {
    for (const rc of Object.keys(byReparto)) {
      const b = byReparto[rc][sec];
      if (b) {
        t.prod += b.prod;
        t.card += b.card;
      }
    }
    total.prod += t.prod;
    total.card += t.card;
  }
  return { byReparto, bySection, total };
}

/** A family's slots in a section: { p, c } */
export function cell(sel, fc, sec) {
  return sel?.[fc]?.[sec] ?? { p: 0, c: 0 };
}

/**
 * A new selection with one count set: whole numbers from 0; card slots never exceed product slots (more cards raise
 * the products, fewer products lower the cards). The input is not changed.
 */
export function setCount(sel, fc, sec, kind, value) {
  const v = Math.max(0, Math.floor(Number(value) || 0));
  const now = cell(sel, fc, sec);
  let next = kind === "c" ? { p: Math.max(now.p, v), c: v } : { p: v, c: Math.min(now.c, v) };
  const fam = { ...(sel[fc] ?? {}) };
  if (next.p === 0 && next.c === 0) delete fam[sec];
  else fam[sec] = next;
  const out = { ...sel };
  if (Object.keys(fam).length) out[fc] = fam;
  else delete out[fc];
  return out;
}

/** A family's totals over the given sections */
export function rowTotals(sel, fc, sections) {
  let p = 0;
  let c = 0;
  for (const s of sections) {
    const x = cell(sel, fc, s.key);
    p += x.p;
    c += x.c;
  }
  return { p, c, slots: p + c };
}

/**
 * What the selection uses of the budget. Returns { byReparto: { rc: { sec: { p, c } } }, bySection: { sec: { p, c } },
 * total: { p, c } } over the given sections and families.
 */
export function usage(sel, famiglie, sections) {
  const byReparto = {};
  const bySection = {};
  const total = { p: 0, c: 0 };
  for (const f of famiglie) {
    for (const s of sections) {
      const x = cell(sel, f.fc, s.key);
      if (!x.p && !x.c) continue;
      const r = ((byReparto[f.rc] ??= {})[s.key] ??= { p: 0, c: 0 });
      r.p += x.p;
      r.c += x.c;
      const t = (bySection[s.key] ??= { p: 0, c: 0 });
      t.p += x.p;
      t.c += x.c;
      total.p += x.p;
      total.c += x.c;
    }
  }
  return { byReparto, bySection, total };
}

/** The traffic light of used against budget: "none" (no budget), "ok" under 80%, "near" up to 100%, "over" */
export function light(used, budget) {
  if (!budget) return used ? "over" : "none";
  const r = used / budget;
  return r < 0.8 ? "ok" : r <= 1 ? "near" : "over";
}

/** The selection's rows for a save: one per family and section with a slot, as the write-back table holds them */
export function selectionRows(sel, sections) {
  const order = new Map(sections.map((s, i) => [s.key, i]));
  const rows = [];
  for (const [fc, bySec] of Object.entries(sel ?? {})) {
    for (const [sec, x] of Object.entries(bySec)) {
      if (order.has(sec) && (x.p > 0 || x.c > 0)) rows.push({ fc, sec, p: x.p, c: x.c });
    }
  }
  return rows.sort((a, b) => a.fc.localeCompare(b.fc) || order.get(a.sec) - order.get(b.sec));
}
