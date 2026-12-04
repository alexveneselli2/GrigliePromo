// The golden questions' truth on the fake model (src/app/fake-griglie.ts), each run as its user's security filter: the
// expected values agree with the fixtures, and the identity questions tell the three test users apart. On Dimar's Mosaic
// the same check is `npm run eval -- --truth-only`.
import { describe, expect, it } from "vitest";
import { checkTruth, loadGolden, runsOf } from "../evals/golden.js";
import { griglieDatabase, loadFixtures, runQuery } from "./fake-griglie.js";

/** The channel each test user's security filter shows in the fake; hq has none */
const CANALE: Record<string, string | undefined> = { hq: undefined, iper: "Ipermercati", super: "Supermercati" };

const fx = loadFixtures();
const db = griglieDatabase(fx);
const golden = loadGolden();

describe("golden questions on the fixtures", () => {
  for (const q of golden.questions) {
    for (const run of runsOf(q)) {
      it(`${q.id} as ${run.user}`, () => {
        expect(Object.keys(CANALE)).toContain(run.user);
        const t = runQuery(db, fx, q.sql, CANALE[run.user]);
        const numbers = t.rows.flat().filter((v): v is number => typeof v === "number").map((v) => Math.round(v * 100) / 100);
        expect(checkTruth(run, numbers)).toMatchObject({ ok: true });
      });
    }
  }
});
