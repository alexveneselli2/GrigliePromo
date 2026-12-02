// Discovery of a new Mosaic model (step PM, D-013) with no network: the checks behind npm run discover.
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { compareColumns, identityQuestionDraft, identitySql, sameMosaicUser } from "../src/evals/discovery.js";
import { checkTruth, runsOf } from "../src/evals/golden.js";

describe("column names per test user", () => {
  it("lists the common names and those only one session lists (F-033)", () => {
    const r = compareColumns({
      hq: new Set(["region", "order date", "revenue"]),
      north: new Set(["region", "order date (id)", "revenue"]),
    });
    expect(r.common).toEqual(["region", "revenue"]);
    expect(r.onlyFor).toEqual({ hq: ["order date"], north: ["order date (id)"] });
  });

  it("reports nothing when every session lists the same names", () => {
    expect(compareColumns({ a: new Set(["x"]), b: new Set(["x"]) }).onlyFor).toEqual({});
  });
});

describe("test users on the same Strategy user", () => {
  it("groups test users that Mosaic runs as the same user, and ignores unknown ones", () => {
    expect(sameMosaicUser({ hq: "A1", north: "B2", south: "A1", east: undefined })).toEqual([["hq", "south"]]);
    expect(sameMosaicUser({ hq: "A1", north: "B2" })).toEqual([]);
  });
});

describe("identity question draft", () => {
  const draft = (totals: Record<string, number | undefined>) =>
    identityQuestionDraft({ id: "X01", project: "Sales Lab", model: "Orders", metric: "revenue", totals, referenceDate: "2026-01-31" });

  it("uses the same SQL for every user", () => {
    expect(identitySql("revenue", "Orders")).toBe('SELECT SUM("revenue") AS total FROM "Orders"');
  });

  it("writes a golden file whose runs pass on their own totals and fail on the others", () => {
    const d = draft({ hq: 9000, north: 5000, south: 4000 });
    expect(d.problems).toEqual([]);
    const file = YAML.parse(d.yaml) as { project: string; model: string; questions: Parameters<typeof runsOf>[0][] };
    expect(file).toMatchObject({ project: "Sales Lab", model: "Orders" });
    const runs = runsOf(file.questions[0]!);
    expect(runs.map((r) => r.user)).toEqual(["hq", "north", "south"]);
    // the user with the largest total has no security filter: nothing is forbidden for it
    expect(runs[0]).toMatchObject({ truth: [9000] });
    expect(runs[0]!.truth_absent).toBeUndefined();
    expect(runs[1]).toMatchObject({ truth: [5000], truth_absent: [9000, 4000] });
    for (const [user, total] of [["hq", 9000], ["north", 5000], ["south", 4000]] as const) {
      const passing = runs.filter((r) => checkTruth({ ...r, truth_absent: r.truth_absent ?? [] }, [total]).ok).map((r) => r.user);
      expect(passing).toEqual([user]);
    }
  });

  it("flags totals that cannot tell users apart, and missing totals", () => {
    expect(draft({ hq: 9000, north: 4000, south: 4000 }).problems.join(" ")).toMatch(/north and south get the same total/);
    expect(draft({ hq: 9000, north: undefined }).problems.join(" ")).toMatch(/north: no total.*fewer than two totals/);
  });
});
