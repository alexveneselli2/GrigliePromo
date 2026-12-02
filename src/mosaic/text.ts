// Mosaic's text and time as stored (kit v0.5), for every app: the parts that the fourth app on the kit wrote for itself
// (CS-D-003, F-097, F-098, F-108, F-111) and that any app reading free texts or timestamps needs.
//
// Exact text. The query tool writes a line break inside a cell as a space and trims the cell (F-097), so a text read
// plainly can differ from the one stored. exactSql reads a text column in an escaped form, '[' || text with \ as \\,
// CR as \r, LF as \n, TAB as \t || ']', and fromExact decodes it: the brackets keep spaces at both ends and tell an
// empty text ('[]') from a null (an empty cell). The escapes are regexp_replace with patterns written with backslashes
// ('\n'): on a live model chr(10), chr(13), U&'\000A' and a line break typed in the SQL all match a space instead
// (F-108), so replace(…, chr(13), '\r') turned every space into \r. regexp_replace, its patterns and \\ for one
// backslash in the replacement are the same in Mosaic's engine and in PostgreSQL. Mosaic doubles the backslashes of a
// cell (F-098); src/mosaic/table.ts reads them back, so fromExact sees the escaped text as the engine computed it.
//
// Time. Mosaic writes a timestamp with time zone in UTC with no zone and reads a TIMESTAMP literal as UTC (F-111):
// "2026-11-08 23:52:42.000" is 18:52 in New York.

const quoted = (column: string) => `"${column}"`;

/** The expression that reads a text column exactly: '[' || the escaped text || ']', null for a null */
export function exactExpr(column: string): string {
  return `'[' || regexp_replace(regexp_replace(regexp_replace(regexp_replace(${quoted(column)}, '\\\\', '\\\\\\\\'), '\\r', '\\\\r'), '\\n', '\\\\n'), '\\t', '\\\\t') || ']'`;
}

/** The SELECT item that reads a text column exactly, under its own alias; GROUP BY keeps the plain column */
export function exactSql(column: string, alias: string): string {
  return `${exactExpr(column)} AS ${alias}`;
}

const ESCAPES: Record<string, string> = { "\\": "\\", n: "\n", r: "\r", t: "\t" };

/** A cell read with exactSql, as stored: null for a null (an empty cell); a cell that is not bracketed stays as Mosaic wrote it */
export function fromExact(cell: string | undefined): string | null {
  if (cell === undefined || cell.trim() === "") return null;
  const c = cell.trim();
  if (!c.startsWith("[") || !c.endsWith("]")) return cell;
  return c.slice(1, -1).replace(/\\([\\nrt])/g, (_, x: string) => ESCAPES[x]!);
}

/**
 * A timestamp as Mosaic writes it, as ISO 8601. A timestamp with no zone is UTC (F-111); one with a zone keeps it;
 * a cell that is not a timestamp stays as it is, and an empty one is null.
 */
export function isoTimestamp(cell: string | undefined): string | null {
  const v = String(cell ?? "").trim();
  if (!v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)\s*(Z|UTC|[+-]\d{2}:?\d{2})?/.exec(v);
  if (!m) return v;
  return `${m[1]}T${m[2]}${!m[3] || m[3] === "UTC" ? "Z" : m[3]}`;
}

/** A TIMESTAMP literal's text for Mosaic, which reads it as UTC (F-111): this instant, to the second */
export function utcLiteral(at: Date): string {
  return at.toISOString().slice(0, 19).replace("T", " ");
}

/** The start of a day (YYYY-MM-DD) on this computer's clock, as a TIMESTAMP literal's text for Mosaic */
export function utcStartOf(day: string): string {
  return utcLiteral(new Date(`${day}T00:00:00`));
}

/** A day (YYYY-MM-DD) on this computer's clock: the day a person here means by "today" */
export function localDay(at: Date = new Date()): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}
