// Results of the Mosaic query tool: a markdown table, then "Query returned N rows" (findings F-009).
// Numbers carry thousands commas (11,073,856) and nulls are empty cells. Inside a cell Mosaic writes a pipe as \| and
// each backslash twice (F-098): the parser reads both back, so a cell is the text as stored (kit v0.5). A line break
// stays a space (F-097): to read a text exactly, see src/mosaic/text.ts.

export interface MosaicTable {
  columns: string[];
  rows: string[][];
  rowCount: number | undefined;
}

/** The cells of one row, left to right: \\ is one backslash, \| a pipe inside the cell, a bare | the next cell. */
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "");
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    const next = inner[i + 1];
    if (ch === "\\" && (next === "\\" || next === "|")) {
      cur += next;
      i++;
    } else if (ch === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  // The row's closing pipe leaves nothing after it; a row written without one keeps its last cell
  if (cur.trim() || !inner.trimEnd().endsWith("|")) out.push(cur.trim());
  return out;
}

export function parseMosaicTable(text: string): MosaicTable {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().startsWith("|"));
  const [header, separator, ...body] = lines;
  const isSeparator = separator !== undefined && /^\|?[\s:|-]+\|?$/.test(separator.trim());
  const count = /Query returned (\d+) rows?/i.exec(text);
  return {
    columns: header ? cells(header) : [],
    rows: (isSeparator ? body : separator ? [separator, ...body] : body).map(cells),
    rowCount: count ? Number(count[1]) : undefined,
  };
}

/** A cell as a number: "11,073,856" → 11073856, "-58,700.5" → -58700.5; anything else → undefined. */
export function parseMosaicNumber(cell: string): number | undefined {
  const v = cell.trim();
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(v)) return undefined;
  return Number(v.replace(/,/g, ""));
}

export function numbersIn(table: MosaicTable): number[] {
  return table.rows.flat().map(parseMosaicNumber).filter((n): n is number => n !== undefined);
}
