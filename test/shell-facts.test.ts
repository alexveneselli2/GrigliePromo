// A record's key facts (.facts, UX batch 4): no value is ever cut. The pure parts of the shell's fit, run from
// public/assets/shell.js in a vm context: the narrowest two-line width of a text, which columns go to two lines, and the
// columns' template.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Piece = { width: number; space?: number };
type Shell = {
  twoLineWidth(pieces: Piece[]): number;
  factNeeds(one: number[], two: number[], room: number): number[];
  factColumns(needs: number[], room: number): string;
};
const code = readFileSync(new URL("../public/assets/shell.js", import.meta.url), "utf8");
const shell = runInContext(`${code}\n;({ twoLineWidth, factNeeds, factColumns })`, createContext({})) as Shell;

describe("the narrowest two-line width", () => {
  it("is the whole text for one piece, and the best break for more", () => {
    expect(shell.twoLineWidth([{ width: 80 }])).toBe(80);
    // "Alexandra Montgomery-Whitfield": 80 + 4 | 95 | 65 → "Alexandra" over "Montgomery-Whitfield" (160)
    expect(shell.twoLineWidth([{ width: 80, space: 4 }, { width: 95 }, { width: 65 }])).toBe(160);
    expect(shell.twoLineWidth([{ width: 50, space: 4 }, { width: 50, space: 4 }, { width: 50, space: 4 }, { width: 50 }])).toBe(104);
    expect(shell.twoLineWidth([])).toBe(0);
  });
});

describe("which columns go to two lines", () => {
  it("keeps every column on one line when the row has room", () => {
    expect(shell.factNeeds([90, 150, 160], [60, 100, 90], 500)).toEqual([90, 150, 160]);
  });
  it("takes the columns that save most to two lines first, until the row fits", () => {
    expect(shell.factNeeds([90, 150, 160], [60, 100, 90], 330)).toEqual([90, 150, 90]);
    expect(shell.factNeeds([90, 150, 160], [60, 100, 90], 280)).toEqual([90, 100, 90]);
  });
  it("gives every column its two-line width when even that is more than the row", () => {
    expect(shell.factNeeds([90, 150, 160], [60, 100, 90], 100)).toEqual([60, 100, 90]);
  });
});

describe("the columns' template", () => {
  it("each column at least its need, the row filled in proportion", () => {
    expect(shell.factColumns([90, 150], 300)).toBe("minmax(90px, 90fr) minmax(150px, 150fr)");
  });
  it("in proportion, from nothing, when the needs are more than the row: a value may wrap again, never cut", () => {
    expect(shell.factColumns([90, 150], 200)).toBe("minmax(0, 90fr) minmax(0, 150fr)");
  });
});

// MIA Assistant's answers (F-168): the panel's markdown links to the app's own pages and to nothing else
describe("the assistant's markdown", () => {
  const md = runInContext(`${code}\n;md`, createContext({})) as (src: string) => string;
  it("renders a link to one of the app's pages", () => {
    expect(md("[Open the record](#/record?p=A1&o=B2,C3)")).toBe('<p><a href="#/record?p=A1&amp;o=B2,C3">Open the record</a></p>');
  });
  it("leaves any other link as text, and an escaped target cannot leave its attribute", () => {
    expect(md("[x](https://example.com)")).toBe("<p>[x](https://example.com)</p>");
    expect(md("[x](javascript:alert(1))")).toBe("<p>[x](javascript:alert(1))</p>");
    expect(md('[x](#/a"onmouseover="b)')).toBe('<p><a href="#/a&quot;onmouseover=&quot;b">x</a></p>');
  });

  // Pipe tables (kit v0.6, F-242)
  const table = (head: string, body: string) => `<div class="md-table"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  it("renders a table with its separator row, numbers right-aligned, each cell escaped and through the inline rules", () => {
    expect(md("| Store | Sales |\n|---|---|\n| **Milan** <b> | 1,250.5 |\n| [Rome](#/store/RM) | 980 |")).toBe(
      table('<th>Store</th><th class="num">Sales</th>', '<tr><td><strong>Milan</strong> &lt;b&gt;</td><td class="num">1,250.5</td></tr><tr><td><a href="#/store/RM">Rome</a></td><td class="num">980</td></tr>'),
    );
  });
  it("reads a pipe escaped as \\| inside a cell (F-138), and pads or cuts a row to the header's cells", () => {
    expect(md("| A | B |\n| --- | --- |\n| x \\| y |\n| 1 | 2 | 3 |")).toBe(
      table('<th>A</th><th class="num">B</th>', '<tr><td>x | y</td><td class="num"></td></tr><tr><td>1</td><td class="num">2</td></tr>'),
    );
  });
  it("follows the separator's alignment, and a column of mixed values stays left", () => {
    expect(md("| a | b | c |\n|:-:|--:|:--|\n| x | y | 3 |\n| 1 | 2 | z |")).toBe(
      table('<th class="center">a</th><th class="num">b</th><th>c</th>', '<tr><td class="center">x</td><td class="num">y</td><td>3</td></tr><tr><td class="center">1</td><td class="num">2</td><td>z</td></tr>'),
    );
  });
  it("keeps lines of code while the separator has not arrived, or when its cells differ from the header's", () => {
    expect(md("| Store | Sales |")).toBe("<p><code>| Store | Sales |</code></p>");
    expect(md("| Store | Sales |\n|---|")).toBe("<p><code>| Store | Sales |</code></p><p><code>|---|</code></p>");
  });
  it("closes a list before a table and goes on with paragraphs after it", () => {
    expect(md("- one\n| A |\n|---|\n| 1 |\nAfter")).toBe(`<ul><li>one</li></ul>${table('<th class="num">A</th>', '<tr><td class="num">1</td></tr>')}<p>After</p>`);
  });
});
