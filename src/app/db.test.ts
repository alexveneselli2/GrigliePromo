// The app's Postgres (db/): its test data agree with the fixtures the fake model serves, and its scripts keep the rules
// that matter (the app's user inserts only; no password in git).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TEST_DATA_FILE, testDataSql } from "./fixtures/build-sql.js";

const read = (f: string) => readFileSync(new URL(`../../db/init/${f}`, import.meta.url), "utf8");

describe("db/init", () => {
  it("holds the test data of the fixtures (npx tsx src/app/fixtures/build-sql.ts)", () => {
    expect(readFileSync(TEST_DATA_FILE, "utf8") === testDataSql(), "db/init/02-dati-test.sql is stale: run the generator").toBe(true);
  });
  it("gives the app's user no UPDATE or DELETE, and holds no password", () => {
    const grants = read("03-permessi.sql");
    const grantLines = grants.split("\n").filter((l) => /^\s*(GRANT|ALTER DEFAULT)/.test(l)).join("\n");
    expect(grantLines).not.toMatch(/\b(UPDATE|DELETE|TRUNCATE|ALL PRIVILEGES)\b/);
    expect(grants).toMatch(/GRANT INSERT ON griglie\.griglia_versione TO griglie_app/);
    expect(read("00-ruoli.sh")).toMatch(/PASSWORD '\$APP_DB_PASSWORD'/);
  });
});
