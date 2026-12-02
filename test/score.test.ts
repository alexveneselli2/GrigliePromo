// The eval's scoring, with no model.
import { describe, expect, it } from "vitest";
import { modelOf, truthCheckOf } from "../src/evals/golden.js";
import { h2By, h2Lines, median, numbersInText, percentsInText, readings, scoreAnswer } from "../src/evals/score.js";

describe("reading a number", () => {
  it.each([
    ["1,256,731", [1256731]],
    ["1.256.731", [1256731]],
    ["1.256.731,00", [1256731]],
    ["1,256,731.50", [1256731.5]],
    ["1,4", [1.4]],
    ["40,4", [40.4]],
    ["1.4", [1.4]],
    ["1386", [1386]],
    ["0,7", [0.7]],
  ])("%s", (token, values) => {
    expect(readings(token)).toEqual(values);
  });

  it("accepts both readings when the format is ambiguous", () => {
    expect(readings("1.256").sort((a, b) => a - b)).toEqual([1.256, 1256]);
    expect(readings("1,256").sort((a, b) => a - b)).toEqual([1.256, 1256]);
  });

  it("reads currency and scale", () => {
    expect(numbersInText("€1,256,731 and 1.256.731,00 €")).toEqual([1256731, 1256731]);
    expect(numbersInText("1.26 million")).toContain(1260000);
    expect(numbersInText("1,26 milioni")).toContain(1260000);
  });

  it("finds percentages in both formats", () => {
    expect(percentsInText("al 195% e −11,0 % o 11.0%")).toEqual([195, 11, 11]);
    expect(percentsInText("140 unità")).toEqual([]);
  });
});

describe("scoring an answer", () => {
  it("passes on numbers, percents and terms, in Italian", () => {
    const r = scoreAnswer("Parma ha 1.386 unità e 40,4 giorni, al 107%.", { numbers: [1386, 40.4], percents: [107], terms: ["parma"] });
    expect(r).toEqual({ ok: true, reasons: [] });
  });

  it("uses the tolerance, and ignores signs", () => {
    expect(scoreAnswer("circa 1.840.000", { numbers: [1840086.34] }).ok).toBe(true);
    expect(scoreAnswer("circa 1.700.000", { numbers: [1840086.34] }).ok).toBe(false);
    expect(scoreAnswer("about 1.7 million", { numbers: [{ value: 1840086, tol: 0.1 }] }).ok).toBe(true);
    expect(scoreAnswer("margine −11,0%", { percents: [11.0] }).ok).toBe(true);
    expect(scoreAnswer("margine -11,0%", { percents: [-11.0] }).ok).toBe(true);
  });

  it("names what is missing and what must not appear", () => {
    const r = scoreAnswer("Lombardia 1.840.086", { numbers: [5], terms: ["Emilia"], forbidden_numbers: [1840086], forbidden_terms: ["Lombardia"] });
    expect(r.ok).toBe(false);
    expect(r.reasons).toEqual(["missing number 5", 'missing term "Emilia"', "forbidden number 1840086", 'forbidden term "Lombardia"']);
  });
});

describe("the median", () => {
  it("of an odd and an even list", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe("the eval's truth check (F-148): the reference query's numbers and the app's own", () => {
  const run = { user: "u", truth: [205, 31], truth_absent: [234], expect: undefined };
  const answer = "| directors | opportunities |\n| --- | ---: |\n| 11 | 205 |\nQuery returned 1 rows";

  it("adds the numbers the app's code gives (AppModule.goldenTruth) to the query's, for that question only", async () => {
    const asked: string[] = [];
    const r = await truthCheckOf("F02", run, answer, async (id) => (asked.push(id), [31]));
    expect(r).toEqual({ ok: true, missing: [], forbidden: [], fromCode: [31] });
    expect(asked).toEqual(["F02"]);
  });

  it("with no hook, or a hook that has nothing for the question, checks the query's numbers alone", async () => {
    expect(await truthCheckOf("F02", run, answer)).toMatchObject({ ok: false, missing: [31], fromCode: [] });
    expect(await truthCheckOf("F02", run, answer, async () => undefined)).toMatchObject({ ok: false, missing: [31] });
  });

  it("forbids a number the code gives too: drift skips the question instead of failing a right answer", async () => {
    expect(await truthCheckOf("F02", run, answer, async () => [31, 234])).toMatchObject({ ok: false, forbidden: [234] });
  });

  it("knows the model a golden query reads", () => {
    expect(modelOf('SELECT x FROM "Model A" WHERE y = 1')).toBe("Model A");
    expect(modelOf('WITH c AS (SELECT a FROM "Model A") SELECT * FROM c')).toBe("Model A");
    expect(modelOf("SELECT 1")).toBeUndefined();
  });
});

describe("H2 split by model and by tag (for an app with several modules)", () => {
  const results = [
    { ok: true, tags: ["identity"], model: "Main" },
    { ok: true, tags: [], model: "Main" },
    { ok: false, tags: ["second"], model: "Second" },
    { ok: true, tags: ["second", "demo"], model: "Second" },
  ];

  it("counts the runs and the passes of each model and each tag", () => {
    expect(h2By(results)).toEqual({
      models: { Main: { passed: 2, runs: 2 }, Second: { passed: 1, runs: 2 } },
      tags: { identity: { passed: 1, runs: 1 }, second: { passed: 1, runs: 2 }, demo: { passed: 1, runs: 1 } },
    });
    expect(h2Lines(h2By(results))).toEqual(["H2 by model: Main 2 of 2 (100%); Second 1 of 2 (50%).", "H2 by tag: demo 1 of 1 (100%); identity 1 of 1 (100%); second 1 of 2 (50%)."]);
  });

  it("says nothing by model for an app with one model, and nothing at all without tags", () => {
    const one = results.map((r) => ({ ...r, model: "Main", tags: [] }));
    expect(h2By(one)).toEqual({ models: {}, tags: {} });
    expect(h2Lines(h2By(one))).toEqual([]);
  });
});
