import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { adaptColumns, appModels, appMosaic, readSemantics, semanticColumns, SourcedQueries } from "../src/mosaic/sourced.js";
import { appConfig } from "../src/app.config.js";
import { checkTruth, loadGolden, runsOf } from "../src/evals/golden.js";
import { projectValue } from "../src/evals/identity-check.js";
import { numbersIn, parseMosaicNumber, parseMosaicTable } from "../src/mosaic/table.js";
import { exactSql, fromExact, isoTimestamp, localDay, utcLiteral, utcStartOf } from "../src/mosaic/text.js";

const SAMPLE = `| sales |
|---|
| 1,256,731 |

Query returned 1 rows`;

describe("parseMosaicTable", () => {
  it("reads columns, rows and the row count", () => {
    const t = parseMosaicTable(SAMPLE);
    expect(t.columns).toEqual(["sales"]);
    expect(t.rows).toEqual([["1,256,731"]]);
    expect(t.rowCount).toBe(1);
    expect(numbersIn(t)).toEqual([1256731]);
  });

  it("keeps empty cells and several columns", () => {
    const t = parseMosaicTable("| store (name) | nov | dec |\n| --- | ---: | ---: |\n| Veneselli Roma | 114,890 |  |\nQuery returned 1 rows");
    expect(t.rows).toEqual([["Veneselli Roma", "114,890", ""]]);
    expect(numbersIn(t)).toEqual([114890]);
  });
});

describe("Mosaic's text as written (kit v0.5)", () => {
  it("reads a doubled backslash as one and an escaped pipe as a pipe, in any cell (F-098)", () => {
    const t = parseMosaicTable("| path | note |\n|---|---|\n| \\\\server\\\\share | a \\| b |\n| ends with \\\\ |  |\n\nQuery returned 2 rows");
    expect(t.rows).toEqual([
      ["\\server\\share", "a | b"],
      ["ends with \\", ""],
    ]);
  });

  it("decodes an exact read: line breaks, tabs, backslashes, spaces at both ends, and an empty text apart from a null", () => {
    const stored = "  first line\r\nsecond\tpart \\ end  ";
    // what the engine computes for exactSql, then the cell as Mosaic writes it (backslashes doubled), then the parser
    const engine = `[${stored.replace(/\\/g, "\\\\").replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t")}]`;
    const cell = parseMosaicTable(`| x |\n|---|\n| ${engine.replace(/\\/g, "\\\\")} |`).rows[0]![0];
    expect(fromExact(cell)).toBe(stored);
    expect(fromExact("[]")).toBe("");
    expect(fromExact("")).toBeNull();
    expect(fromExact("not bracketed")).toBe("not bracketed");
  });

  it("escapes with regexp_replace and backslash patterns, never chr() (F-108)", () => {
    const sql = exactSql("note", "note_x");
    expect(sql).toMatch(/^'\[' \|\| regexp_replace\(/);
    expect(sql).toContain(`'\\n', '\\\\n'`);
    expect(sql).not.toMatch(/chr\(/i);
    expect(sql).toMatch(/AS note_x$/);
  });

  it("reads a timestamp with no zone as UTC and writes a TIMESTAMP literal in UTC (F-111)", () => {
    expect(isoTimestamp("2026-11-08 23:52:42.000")).toBe("2026-11-08T23:52:42.000Z");
    expect(isoTimestamp("2026-11-08 18:52:42-05:00")).toBe("2026-11-08T18:52:42-05:00");
    expect(Date.parse(isoTimestamp("2026-11-08 23:52:42.000")!)).toBe(Date.parse(isoTimestamp("2026-11-08 18:52:42-05:00")!));
    expect(isoTimestamp("")).toBeNull();
    expect(isoTimestamp("tomorrow")).toBe("tomorrow");
    expect(utcLiteral(new Date("2026-11-08T23:52:42.900Z"))).toBe("2026-11-08 23:52:42");
    // the local midnight of a day, whatever this computer's zone: back to the same local day
    const start = new Date(`${utcStartOf("2026-10-09").replace(" ", "T")}Z`);
    expect(localDay(start)).toBe("2026-10-09");
    expect([start.getHours(), start.getMinutes()]).toEqual([0, 0]);
  });
});

describe("parseMosaicNumber", () => {
  it.each([
    ["11,073,856", 11073856],
    ["-58,700", -58700],
    ["0.511", 0.511],
    ["42", 42],
  ])("%s → %d", (cell, n) => {
    expect(parseMosaicNumber(cell)).toBe(n);
  });

  it.each(["", "Veneselli Roma", "1,2345", "2025-12-01"])("%j is not a number", (cell) => {
    expect(parseMosaicNumber(cell)).toBeUndefined();
  });
});

describe("golden questions", () => {
  // A fixture, not the app's own file: the template's tests stay green on any Mosaic model (D-013)
  const golden = loadGolden(fileURLToPath(new URL("./fixtures/golden.yaml", import.meta.url)));
  const x01 = golden.questions.find((q) => q.id === "X01")!;

  it("gives a single-user question one run", () => {
    expect(runsOf(golden.questions.find((q) => q.id === "R01")!)).toEqual([{ user: "roma", truth: [-58700], truth_absent: [], expect: undefined }]);
  });

  it("loads X01 with one run per test user", () => {
    expect(runsOf(x01).map((r) => r.user)).toEqual(["hq", "roma", "milano"]);
  });

  it("a Roma total matches only the roma run", () => {
    const ok = runsOf(x01).filter((r) => checkTruth(r, [1256731]).ok);
    expect(ok.map((r) => r.user)).toEqual(["roma"]);
  });

  it("the network total fails the store runs as a forbidden value", () => {
    const roma = runsOf(x01).find((r) => r.user === "roma")!;
    expect(checkTruth(roma, [11073856])).toEqual({ ok: false, missing: [1256731], forbidden: [11073856] });
  });
});

describe("projectValue", () => {
  it("uses an id column when the table has one", () => {
    expect(projectValue("| id | name |\n|---|---|\n| B7CA92F0 | Shared Studio |", "Shared Studio")).toBe("B7CA92F0");
  });

  it("uses the id from JSON", () => {
    expect(projectValue(JSON.stringify([{ id: "B7CA92F0", name: "Shared Studio" }]), "Shared Studio")).toBe("B7CA92F0");
  });

  it("falls back to the name", () => {
    expect(projectValue("| name |\n|---|\n| Shared Studio |", "Shared Studio")).toBe("Shared Studio");
    expect(projectValue("unexpected text", "Shared Studio")).toBe("Shared Studio");
  });
});

describe("column names per session (F-033)", () => {
  const bare = semanticColumns("## Schema\n### Attributes(Dimensions)\n- **store (name)** (varchar): x\n- **sale date** (varchar): y\n- **loyalty tier** (varchar): z\n### Metrics(Measures)\n- **total amount** (double): t\n");
  const withId = semanticColumns("- **store (name)** (varchar): x\n- **sale date (id)** (varchar): y\n- **loyalty tier (id)** (varchar): z\n- **total amount** (double): t\n");
  const sql = `SELECT "store (name)", SUM("total amount") FILTER (WHERE "sale date" >= '2025-12-01') AS dic FROM "WindTre Fashion" WHERE "loyalty tier" IN ('Platinum', 'Diamond') AND "store (name)" = 'Say "hi"' GROUP BY "store (name)"`;

  it("reads the column names from get_semantics", () => {
    expect([...bare]).toEqual(["store (name)", "sale date", "loyalty tier", "total amount"]);
  });

  it("adds (id) where the session lists it, and leaves the model, aliases and text alone", () => {
    expect(adaptColumns(sql, withId)).toBe(sql.replace('"sale date"', '"sale date (id)"').replace('"loyalty tier"', '"loyalty tier (id)"'));
  });

  it("removes (id) where the session lists the bare name, and changes nothing when the names already match", () => {
    expect(adaptColumns(sql.replace('"sale date"', '"sale date (id)"'), bare)).toBe(sql);
    expect(adaptColumns(sql, bare)).toBe(sql);
    expect(adaptColumns(sql, new Set())).toBe(sql);
  });

  it("sends the adapted SQL and keeps it as the source", async () => {
    let sent = "";
    const client = { callTool: async ({ arguments: a }: { arguments: { query: string } }) => ((sent = a.query), { content: [{ type: "text", text: "| sale date (id) |\n| --- |\n| 2025-12-30 |" }] }) } as never;
    const q = new SourcedQueries(client, "Shared Studio", () => {}, withId);
    await q.run(`SELECT MAX("sale date") AS m FROM "WindTre Fashion"`);
    expect(sent).toBe(`SELECT MAX("sale date (id)") AS m FROM "WindTre Fashion"`);
    expect(q.sources[0]!.sql).toBe(sent);
  });
});

describe("the semantics of several models (F-102)", () => {
  const SEMANTICS: Record<string, string> = {
    "Model A": "## Schema\n### Attributes(Dimensions)\n- **store (name)** (varchar): x\n### Metrics(Measures)\n- **total amount** (double): t\n",
    "Model B": "## Schema\n### Attributes(Dimensions)\n- **ticket id (id)** (varchar): y\n- **status note** (varchar): z\n",
  };
  /** A client whose get_semantics answers per model, and fails for a model it does not know */
  const client = (asked: string[] = []) =>
    ({
      callTool: async ({ arguments: a }: { arguments: { model: string; project: string } }) => {
        asked.push(`${a.project}/${a.model}`);
        const text = SEMANTICS[a.model];
        return text ? { content: [{ type: "text", text }] } : { isError: true, content: [{ type: "text", text: `MOSAIC_MODEL_NOT_FOUND: "${a.model}"\nsecond line` }] };
      },
    }) as never;

  it("are the app's model first, then its extraModels; none in an app without a Mosaic model (F-158)", () => {
    expect(appModels({ project: "P", model: "Main", extraModels: ["Second"] })).toEqual(["Main", "Second"]);
    expect(appModels({ project: "P", model: "Main" })).toEqual(["Main"]);
    expect(appModels(null)).toEqual([]);
    const m = appMosaic();
    expect(appModels()).toEqual(m ? [m.model, ...(m.extraModels ?? [])] : []);
  });

  it("with one model, are that model's text as Mosaic returns it", async () => {
    const asked: string[] = [];
    expect(await readSemantics(client(asked), "P", ["Model A"])).toEqual({ text: SEMANTICS["Model A"], failed: [] });
    expect(asked).toEqual(["P/Model A"]);
  });

  it("with several, are one text with a heading per model, and their column names are the union", async () => {
    const asked: string[] = [];
    const { text, failed } = await readSemantics(client(asked), "P", ["Model A", "Model B"]);
    expect(asked.sort()).toEqual(["P/Model A", "P/Model B"]);
    expect(failed).toEqual([]);
    expect(text).toBe(`## Model "Model A"\n${SEMANTICS["Model A"]}\n\n## Model "Model B"\n${SEMANTICS["Model B"]}`);
    // the headings are not column names: "- **name**" lines only
    expect([...semanticColumns(text)]).toEqual(["store (name)", "total amount", "ticket id (id)", "status note"]);
    expect(adaptColumns(`SELECT "ticket id" FROM "Model B"`, semanticColumns(text))).toBe(`SELECT "ticket id (id)" FROM "Model B"`);
  });

  it("keep the heading of a model that failed, saying so in one line, and are undefined when none answers", async () => {
    const { text, failed } = await readSemantics(client(), "P", ["Model A", "Model X"]);
    expect(failed).toEqual([{ model: "Model X", error: 'MOSAIC_MODEL_NOT_FOUND: "Model X" second line' }]);
    expect(text).toContain(`## Model "Model X"\nNot loaded (MOSAIC_MODEL_NOT_FOUND: "Model X" second line): call get_semantics with model "Model X" before a query on it.`);
    expect([...semanticColumns(text)]).toEqual(["store (name)", "total amount"]);
    expect(await readSemantics(client(), "P", ["Model X", "Model Y"])).toMatchObject({ text: undefined, failed: [{ model: "Model X" }, { model: "Model Y" }] });
  });
});
