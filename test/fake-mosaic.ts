// A fake Strategy Mosaic for tests and a local page harness (kit v0.5): never imported by the app itself. A real
// Streamable HTTP MCP server on 127.0.0.1, so the app reaches it the way it reaches Mosaic (h.asUser, the session's
// Bearer token, get_projects, current_user, get_semantics, query). The test gives the models' columns and answers the
// queries itself (rows, or Mosaic's markdown); mosaicTable writes rows as Mosaic does: a markdown table, numbers with
// thousands commas, empty cells for nulls, pipes escaped, backslashes doubled (F-098), line breaks as spaces (F-097),
// then "Query returned N rows" (F-009). Every call is recorded with its Authorization header, so a test can check whose
// token reached Mosaic. From the fourth app's fake Mosaic (H4 rows C5, C9).
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";
import { z } from "zod";
import { MOSAIC_MCP_PATH } from "../src/config.js";
import { appMosaic, type AppMosaic } from "../src/mosaic/sourced.js";

/** A Mosaic model for the kit's own tests, whatever the app's config says: createApp({ mosaic: TEST_MOSAIC }) runs the
 *  server as an app with a Mosaic model even in an app without one (F-158) */
export const TEST_MOSAIC: AppMosaic = { project: "Test Project", model: "Test Model" };

export type MosaicValue = string | number | null;

/** An error answer of the query tool, with Mosaic's code first (MOSAIC_SQL_COLUMN_NOT_FOUND: …) */
export class MosaicQueryError extends Error {}

/** One cell as Mosaic writes it */
export function mosaicCell(v: MosaicValue): string {
  if (v == null) return "";
  if (typeof v === "number") return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(v);
  return String(v).replace(/\\/g, "\\\\").replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

/** Rows as the query tool returns them */
export function mosaicTable(columns: readonly string[], rows: readonly MosaicValue[][]): string {
  const header = `| ${columns.join(" | ")} |\n|${columns.map(() => "---").join("|")}|`;
  const body = rows.map((r) => `| ${r.map(mosaicCell).join(" | ")} |`).join("\n");
  return `${header}${body ? `\n${body}` : ""}\n\nQuery returned ${rows.length} rows`;
}

export interface FakeMosaicOptions {
  /** each model's columns, as get_semantics lists them */
  models: Record<string, readonly string[]>;
  /** the answer to a query: Mosaic's markdown, or columns and rows; throw MosaicQueryError for Mosaic's error answer */
  answer(sql: string, ctx: { userId: string }): string | { columns: readonly string[]; rows: readonly MosaicValue[][] };
  /** the project get_projects lists; default the app's, or TEST_MOSAIC's in an app without a Mosaic model */
  project?: string;
  /** Mosaic's current_user for every caller */
  userId?: string;
  /** how a column is named in get_semantics: return "<name> (id)" to play F-033 */
  semanticsName?: (name: string) => string;
  /** a delay before a query answers, for a harness: the first query on a new token is slower (F-082) */
  latencyMs?: (sql: string, nth: number) => number;
  /** an error text for a query, as Mosaic's isError answer */
  failOn?: (sql: string) => string | undefined;
}

export interface FakeMosaic {
  /** what STRATEGY_BASE_URL points to */
  baseUrl: string;
  calls: { tool: string; sql?: string; model?: string; authorization: string | undefined }[];
  close(): Promise<void>;
}

const text = (t: string, isError = false) => ({ content: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });

export async function startFakeMosaic(opts: FakeMosaicOptions): Promise<FakeMosaic> {
  const userId = opts.userId ?? "5A1E0000000000000000000000000000";
  const project = opts.project ?? appMosaic()?.project ?? TEST_MOSAIC.project;
  const calls: FakeMosaic["calls"] = [];
  let nth = 0;
  const build = (authorization: string | undefined) => {
    const server = new McpServer({ name: "fake-mosaic", version: "0.0.1" });
    const record = (tool: string, sql?: string, model?: string) => calls.push({ tool, ...(sql !== undefined ? { sql } : {}), ...(model ? { model } : {}), authorization });
    server.registerTool("get_projects", { inputSchema: {} }, async () => {
      record("get_projects");
      return text(JSON.stringify([{ id: "P-SYNTH", name: project }]));
    });
    server.registerTool("get_models", { inputSchema: { project: z.string().optional() } }, async () => {
      record("get_models");
      return text(JSON.stringify(Object.keys(opts.models).map((name) => ({ name, type: "Mosaic Model" }))));
    });
    server.registerTool("get_semantics", { inputSchema: { project: z.string().optional(), model: z.string().optional() } }, async ({ model }) => {
      record("get_semantics", undefined, model);
      const columns = opts.models[model ?? ""];
      if (!columns) return text(`MOSAIC_MODEL_NOT_FOUND: model "${model ?? ""}"`, true);
      const name = opts.semanticsName ?? ((n: string) => n);
      return text(`# ${model}\n\n## Attributes\n${columns.map((c) => `- **${name(c)}** (varchar): synthetic column`).join("\n")}\n`);
    });
    server.registerTool("query", { inputSchema: { project: z.string(), query: z.string() } }, async ({ query }) => {
      record("query", query);
      const wait = opts.latencyMs?.(query, nth++) ?? 0;
      if (wait) await new Promise((r) => setTimeout(r, wait));
      const failed = opts.failOn?.(query);
      if (failed) return text(failed, true);
      if (/current_user/i.test(query)) return text(mosaicTable(["user_name"], [[userId]]));
      try {
        const out = opts.answer(query, { userId });
        return text(typeof out === "string" ? out : mosaicTable(out.columns, out.rows));
      } catch (e) {
        if (e instanceof MosaicQueryError) return text(e.message, true);
        throw e;
      }
    });
    return server;
  };
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.post(MOSAIC_MCP_PATH, async (req, res) => {
    const server = build(req.headers.authorization);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all(MOSAIC_MCP_PATH, (_req, res) => {
    res.status(405).end();
  });
  const http: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (http.address() as AddressInfo).port;
  return { baseUrl: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => http.close(() => r())) };
}
