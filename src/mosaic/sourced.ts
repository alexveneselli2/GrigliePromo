// Mosaic queries that keep their source: every figure shown to a user stays traceable to the SQL
// that produced it, with its row count and time (rule 8). Also the semantics of the app's models, read once per session.
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { appConfig } from "../app.config.js";
import { callText } from "./client.js";
import { parseMosaicTable, type MosaicTable } from "./table.js";

export interface QuerySource {
  sql: string;
  rows: number | undefined;
  ms: number;
}

export class SourcedQueries {
  readonly sources: QuerySource[] = [];

  constructor(
    private readonly client: Client,
    private readonly project: string,
    private readonly onQuery: (source: QuerySource) => void = () => {},
    /** column names as this session's get_semantics lists them; empty means send the SQL as written */
    private readonly columns: Set<string> = new Set(),
  ) {}

  async run(sql: string): Promise<MosaicTable> {
    const started = Date.now();
    // The source keeps the SQL that actually ran, after the column names are adapted to this session
    const sent = adaptColumns(sql, this.columns);
    const table = parseMosaicTable(await callText(this.client, "query", { project: this.project, query: sent }));
    const source = { sql: sent, rows: table.rowCount ?? table.rows.length, ms: Date.now() - started };
    this.sources.push(source);
    this.onQuery(source);
    return table;
  }
}

/** A SQL string literal. */
export function sqlString(v: string): string {
  return `'${v.replace(/'/g, "''")}'`;
}


/** The Mosaic project and model(s) an app reads: `mosaic` in src/app.config.ts */
export interface AppMosaic {
  project: string;
  model: string;
  extraModels?: readonly string[];
}

/**
 * The app's Mosaic model, or undefined for an app that reads none (F-158): one that reads Strategy through the Library
 * REST API only (h.library), as `email` is optional for an app that sends none. Without it the server runs no Mosaic
 * set-up, MIA Assistant gets no Mosaic tools, and the person's Strategy user ID comes from Library.
 */
export function appMosaic(): AppMosaic | undefined {
  return (appConfig as { mosaic?: AppMosaic }).mosaic;
}

/** The models an app reads: appConfig.mosaic.model, then any extraModels (F-102: Mosaic cannot join two models); none
 *  for an app without a Mosaic model (F-158). With no argument, the app's own; null for none. */
export function appModels(mosaic: AppMosaic | null = appMosaic() ?? null): string[] {
  return mosaic ? [mosaic.model, ...(mosaic.extraModels ?? [])] : [];
}

export interface ModelSemantics {
  /** get_semantics of every model that answered; undefined when none did */
  text: string | undefined;
  failed: { model: string; error: string }[];
}

/**
 * get_semantics of each model, as one text. With one model it is that model's text as Mosaic returns it; with several,
 * each model's text follows a heading '## Model "<name>"', so the prompts tell the models' columns apart and
 * semanticColumns reads all their names (the union). A model whose semantics fail keeps its heading, saying so, for the
 * agent to call get_semantics on it (F-102).
 */
export async function readSemantics(client: Client, project: string, models: readonly string[] = appModels()): Promise<ModelSemantics> {
  const read = await Promise.all(
    models.map((model) =>
      callText(client, "get_semantics", { project, model }).then(
        (text) => ({ model, text, error: undefined }),
        (e: unknown) => ({ model, text: undefined, error: (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, 200) }),
      ),
    ),
  );
  const failed = read.filter((r) => r.text === undefined).map((r) => ({ model: r.model, error: r.error ?? "" }));
  if (failed.length === read.length) return { text: undefined, failed };
  if (read.length === 1) return { text: read[0]!.text, failed };
  const text = read.map((r) => `## Model "${r.model}"\n${r.text ?? `Not loaded (${r.error}): call get_semantics with model "${r.model}" before a query on it.`}`).join("\n\n");
  return { text, failed };
}

/** Column names as get_semantics lists them: lines such as "- **<name>** (varchar): …". */
export function semanticColumns(semantics: string | undefined): Set<string> {
  return new Set([...(semantics ?? "").matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => m[1]!));
}

/** The same model names an attribute "<name>" in one Mosaic session and "<name> (id)" in another, and each
 *  session rejects the other form (findings F-033). Each double-quoted identifier becomes the form this session
 *  lists; text in single quotes and names the semantics do not know (the model, unknown columns) stay as written. */
export function adaptColumns(sql: string, columns: Set<string>): string {
  if (columns.size === 0) return sql;
  return sql.replace(/'(?:[^']|'')*'|"([^"]+)"/g, (match, name: string | undefined) => {
    if (name === undefined || columns.has(name)) return match;
    if (columns.has(`${name} (id)`)) return `"${name} (id)"`;
    const bare = name.replace(/ \(id\)$/, "");
    return bare !== name && columns.has(bare) ? `"${bare}"` : match;
  });
}
