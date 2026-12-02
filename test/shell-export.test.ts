// The shell's export (F-139): the CSV text a list becomes, run from public/assets/shell.js itself in a vm context (it
// touches no page at load). Excel reads it as UTF-8 (the file adds a BOM), cells split on "," or, where the browser writes
// a decimal comma, on ";"; amounts stay numbers; a text that starts like a formula never runs as one.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Column = { label: string; get: (r: Record<string, unknown>) => unknown; num?: boolean };
const code = readFileSync(new URL("../public/assets/shell.js", import.meta.url), "utf8");
const { csvOf } = runInContext(`${code}\n;({ csvOf })`, createContext({})) as { csvOf: (columns: Column[], rows: Record<string, unknown>[], comma?: boolean) => string };

const COLUMNS: Column[] = [{ label: "Name", get: (r) => r.name }, { label: "Amount", get: (r) => r.amount, num: true }, { label: "Note", get: (r) => r.note }];
const ROWS = [
  { name: "Plain", amount: 1250, note: "" },
  { name: "Comma, Inc.", amount: 12.5, note: 'Said "yes"\non Monday' },
  { name: "=HYPERLINK(1)", amount: -3, note: null },
  { name: "+1 call", amount: null, note: "@someone" },
];

describe("the export's CSV text", () => {
  it("one header line and one line per row, in the order given, CRLF between lines", () => {
    const lines = csvOf(COLUMNS, ROWS, false).split("\r\n");
    expect(lines[0]).toBe("Name,Amount,Note");
    expect(lines[1]).toBe("Plain,1250,");
  });
  it("quotes a text with a separator, a quote or a line break, doubling its quotes", () => {
    expect(csvOf(COLUMNS, [ROWS[1]!], false).split("\r\n").slice(1).join("\r\n")).toBe('"Comma, Inc.",12.5,"Said ""yes""\non Monday"');
  });
  it("keeps amounts as plain numbers, a negative one too; a text that starts like a formula gets an apostrophe", () => {
    expect(csvOf(COLUMNS, [ROWS[2]!, ROWS[3]!], false).split("\r\n").slice(1)).toEqual(["'=HYPERLINK(1),-3,", "'+1 call,,'@someone"]);
  });
  it("with a decimal comma, cells split on ';' and decimals take the comma", () => {
    expect(csvOf(COLUMNS, [ROWS[1]!], true).split("\r\n")[1]).toBe('"Comma, Inc.";12,5;"Said ""yes""\non Monday"');
  });
});
