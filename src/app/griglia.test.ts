// The grid's rules (public/assets/griglia.js) and its reads (src/app/data.ts) on the fake "Griglie Promo" model.
import { describe, expect, it } from "vitest";
import * as G from "../../public/assets/griglia.js";
import { famiglieSql, promosSql, spaziSql } from "./data.js";
import { griglieDatabase, loadFixtures, runQuery } from "./fake-griglie.js";
import { REPARTO_TO_SPAZI } from "./rules.js";

const fx = loadFixtures();
const db = griglieDatabase(fx);
const rows = (sql: string) => {
  const t = runQuery(db, fx, sql);
  return t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i]])));
};

describe("largestRemainder", () => {
  it("splits a total exactly, by weight", () => {
    expect(G.largestRemainder(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(G.largestRemainder(7, [3, 1])).toEqual([5, 2]);
    expect(G.largestRemainder(0, [2, 5]).reduce((a, b) => a + b, 0)).toBe(0);
    for (const t of [1, 13, 99]) expect(G.largestRemainder(t, [2, 3, 7]).reduce((a, b) => a + b, 0)).toBe(t);
  });
});

describe("sectionsOf", () => {
  it("keeps the promo's sections, skips NA and empty ones, splits label and code", () => {
    const s = G.sectionsOf({ tema: "Tutto a 0,98-1,48 - T82", sottotema: "NA", speciale1: "", speciale2: "Colazione  - SP15", speciale3: null, speciale4: "NA" });
    expect(s.map((x) => x.key)).toEqual(["tema", "s2"]);
    expect(s[0]).toMatchObject({ label: "Tutto a 0,98-1,48", code: "T82" });
  });
});

describe("setCount", () => {
  it("a card count raises the products to match, fewer products lower the cards, zeros disappear", () => {
    let sel: G.Selection = {};
    sel = G.setCount(sel, "F1", "tema", "c", 3);
    expect(G.cell(sel, "F1", "tema")).toEqual({ p: 3, c: 3 });
    sel = G.setCount(sel, "F1", "tema", "p", 5);
    expect(G.cell(sel, "F1", "tema")).toEqual({ p: 5, c: 3 });
    sel = G.setCount(sel, "F1", "tema", "p", 1);
    expect(G.cell(sel, "F1", "tema")).toEqual({ p: 1, c: 1 });
    sel = G.setCount(sel, "F1", "tema", "p", 0);
    expect(sel).toEqual({});
  });
  it("reads a typed value and never goes below zero", () => {
    const sel = G.setCount({}, "F1", "s1", "p", "-4" as unknown as number);
    expect(sel).toEqual({});
    expect(G.cell(G.setCount({}, "F1", "s1", "p", "2.7" as unknown as number), "F1", "s1")).toEqual({ p: 2, c: 0 });
  });
});

describe("light", () => {
  it("none, ok, near, over", () => {
    expect(G.light(0, 0)).toBe("none");
    expect(G.light(3, 10)).toBe("ok");
    expect(G.light(9, 10)).toBe("near");
    expect(G.light(10, 10)).toBe("near");
    expect(G.light(11, 10)).toBe("over");
  });
});

describe("the fake model and the reads", () => {
  const promos = rows(promosSql());
  it("lists promos with the columns the app reads", () => {
    expect(promos.length).toBeGreaterThan(0);
    expect(Object.keys(promos[0]!)).toEqual(expect.arrayContaining(["canale", "code", "inizio", "fine", "tema", "ruolo", "formato"]));
  });

  it("every promo's budget distributes exactly the space plan's slots of its mapped departments", () => {
    for (const p of promos.slice(0, 6)) {
      const code = String(p.code);
      const spazi = rows(spaziSql(code)).map((r) => ({ sezione: String(r.sezione), reparto: String(r.reparto), prod: Number(r.prod), card: Number(r.card) }));
      const famiglie = rows(famiglieSql(code)).map((r) => ({ rc: String(r.rc) }));
      expect(famiglie.length).toBeGreaterThan(0);
      const b = G.buildBudget(spazi, famiglie, REPARTO_TO_SPAZI);
      const mapped = new Set(Object.values(REPARTO_TO_SPAZI).flat());
      for (const s of G.SEZIONI) {
        const want = spazi.filter((r) => r.sezione === s.spazi && mapped.has(r.reparto)).reduce((a, r) => a + r.prod, 0);
        const cell = b.bySection[s.key];
        if (want > 0) expect(cell, `${code} ${s.key}`).toMatchObject({ prod: want, synthetic: false });
      }
      const sum = Object.values(b.bySection).reduce((a, c) => a + (c?.prod ?? 0), 0);
      expect(b.total.prod).toBe(sum);
    }
  });

  it("usage adds up the selection per department and section", () => {
    const code = String(promos[0]!.code);
    const fam = rows(famiglieSql(code)).map((r) => ({ fc: String(r.fc), rc: String(r.rc) }));
    let sel: G.Selection = {};
    sel = G.setCount(sel, fam[0]!.fc, "tema", "p", 2);
    sel = G.setCount(sel, fam[1]!.fc, "tema", "c", 1);
    const u = G.usage(sel, fam, [{ key: "tema" }]);
    expect(u.total).toEqual({ p: 3, c: 1 });
    expect(G.selectionRows(sel, [{ key: "tema" }]).map((r) => r.fc)).toEqual([fam[0]!.fc, fam[1]!.fc].sort());
  });
});
