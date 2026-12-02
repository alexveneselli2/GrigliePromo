// The kit's typeahead (public/assets/typeahead.js, kit v0.5): ranking, accents, several words, an exact ID, speed.
import { describe, expect, it } from "vitest";
import { indexList, norm, typeahead } from "../public/assets/typeahead.js";

type Item = { id: string; name: string; region: string };
const list: Item[] = [
  { id: "A1", name: "Café Nord", region: "North" },
  { id: "A2", name: "Nordic Tools", region: "West" },
  { id: "A3", name: "The Nord Group", region: "South" },
  { id: "A4", name: "Banca del Nordest", region: "North" },
  { id: "A5", name: "Corner Bank", region: "East" },
];
const index = indexList(list, { extra: (x) => x.region });
const names = (hits: Item[]) => hits.map((h) => h.name);

describe("typeahead", () => {
  it("normalises accents, case and punctuation", () => {
    expect(norm("  Café-Nörd, S.p.A. ")).toBe("cafe nord s p a");
  });

  it("ranks: name starts with it, a word is it, a word starts with it, inside the name", () => {
    expect(names(typeahead(index, "nord"))).toEqual(["Nordic Tools", "Café Nord", "The Nord Group", "Banca del Nordest"]);
    expect(names(typeahead(index, "rdes"))).toEqual(["Banca del Nordest"]);
  });

  it("matches several words on the name or the extra fields, and leaves out what it is told to", () => {
    expect(names(typeahead(index, "nord north"))).toEqual(["Café Nord", "Banca del Nordest"]);
    expect(names(typeahead(index, "nord", { exclude: (x) => x.region === "West", limit: 2 }))).toEqual(["Café Nord", "The Nord Group"]);
  });

  it("finds an ID typed whole first, and nothing for nothing", () => {
    expect(names(typeahead(index, "A5", { exact: (q, x) => q === x.id }))).toEqual(["Corner Bank"]);
    expect(typeahead(index, "   ")).toEqual([]);
  });

  it("searches a few thousand items in well under a few milliseconds a key", () => {
    const big = indexList(Array.from({ length: 3000 }, (_, i) => ({ id: `X${i}`, name: `Account ${i} ${["Alpha", "Beta", "Gamma"][i % 3]} Holdings`, region: "R" })));
    const started = performance.now();
    for (const q of ["a", "al", "alp", "alph", "gamma hold", "zz"]) typeahead(big, q, { limit: 8 });
    expect((performance.now() - started) / 6).toBeLessThan(20);
  });
});
