// The app's own files agree with each other (D-013). Unlike the other tests, these read the app's files: on a new
// Mosaic model they fail until step PM is done, and each failure says what is missing.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { appConfig } from "../src/app.config.js";
import { loadGolden, runsOf } from "../src/evals/golden.js";
import { identityCheckQuestion } from "../src/evals/identity-check.js";
import { appModels, appMosaic } from "../src/mosaic/sourced.js";

const golden = loadGolden();
// The app's Mosaic model; undefined for an app that reads Strategy through Library only (F-158)
const mosaic = appMosaic();
const testUsers = Object.keys(appConfig.testUsers);
const SKILLS = fileURLToPath(new URL("../runtime-skills/", import.meta.url));

describe("the app's identity", () => {
  it("has an id that is a folder name and a cookie prefix that is a cookie name", () => {
    expect(appConfig.id).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(appConfig.cookiePrefix).toMatch(/^[a-z][a-z0-9_]*$/);
  });
});

describe("golden questions and src/app.config.ts", () => {
  it("are about the same Mosaic project and model", () => {
    expect({ project: golden.project, model: golden.model }, "evals/golden-questions.yaml must be about the app's own model").toEqual({ project: mosaic?.project, model: mosaic?.model });
  });

  it.runIf(!mosaic)("are none in an app without a Mosaic model: a question's truth is a Mosaic query (F-158)", () => {
    expect(golden.questions.map((q) => q.id)).toEqual([]);
  });

  it("read one of the app's models in each query, never two: Mosaic cannot join models (F-102)", () => {
    for (const q of golden.questions) {
      const read = [...new Set([...q.sql.matchAll(/\bFROM\s+"([^"]+)"/gi)].map((m) => m[1]!))];
      expect(read, `${q.id} must read exactly one model`).toHaveLength(1);
      expect(appModels(), `${q.id} reads "${read[0]}", which is not in appConfig.mosaic (model or extraModels)`).toContain(read[0]);
    }
  });

  it("use unique question ids", () => {
    const ids = golden.questions.map((q) => q.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i), "duplicate ids").toEqual([]);
  });

  it("are asked by the app's test users only, each question by at least one", () => {
    for (const q of golden.questions) {
      const runs = runsOf(q);
      expect(runs.length, `${q.id} has neither user nor runs`).toBeGreaterThan(0);
      for (const r of runs) expect(testUsers, `${q.id}: "${r.user}" is not a test user in src/app.config.ts`).toContain(r.user);
    }
  });
});

describe("an app without a Mosaic model (F-158)", () => {
  it.runIf(!mosaic)("has no identity question: the identity check asks Library who the token is", () => {
    expect(identityCheckQuestion()).toBeUndefined();
  });
});

describe.runIf(mosaic)("the identity question (H1)", () => {
  const id = identityCheckQuestion() ?? "";
  const q = golden.questions.find((x) => x.id === id);

  it("is in the golden questions, tagged identity", () => {
    expect(q, `${id} is missing: draft it with npm run discover -- --metric "<metric>" (mia-new-app skill)`).toBeDefined();
    expect(q!.tags, `${id} must be tagged identity`).toContain("identity");
  });

  it("has one run per test user, each with a total the others do not share", () => {
    const runs = runsOf(q!);
    expect(runs.map((r) => r.user).sort(), `${id} needs one run per test user`).toEqual([...testUsers].sort());
    for (const r of runs) expect(r.truth.length, `${id}: ${r.user} has no truth value`).toBeGreaterThan(0);
    const totals = new Set(runs.map((r) => JSON.stringify(r.truth)));
    expect(totals.size, `${id}: two test users expect the same result, so the check cannot tell them apart`).toBe(runs.length);
  });
});

describe("runtime skills", () => {
  const folders = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

  it("are the generic mosaic-analyst, in an app with a Mosaic model, plus at least one domain skill, all present", () => {
    const skills: readonly string[] = appConfig.runtimeSkills;
    if (mosaic) expect(skills).toContain("mosaic-analyst");
    // Mosaic's engine rules would tell an agent with no Mosaic tools to write SQL
    else expect(skills, "an app without a Mosaic model does not list mosaic-analyst (F-158)").not.toContain("mosaic-analyst");
    expect(skills.filter((s) => s !== "mosaic-analyst").length, "add the app's domain skill").toBeGreaterThan(0);
    for (const name of appConfig.runtimeSkills) expect(existsSync(`${SKILLS}${name}/SKILL.md`), `runtime-skills/${name}/SKILL.md`).toBe(true);
  });

  it("leave no other skill in runtime-skills/, where it would load into the app's agents", () => {
    // mosaic-analyst is the template's: an app without a Mosaic model keeps its folder and does not list it (F-158)
    const extra = folders.filter((f) => !(appConfig.runtimeSkills as readonly string[]).includes(f) && !(f === "mosaic-analyst" && !mosaic));
    expect(extra, "skill folders that appConfig.runtimeSkills does not list: remove them or list them").toEqual([]);
  });
});
