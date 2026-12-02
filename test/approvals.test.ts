// The generic approval flow (rule 5, H3) with no network: drafts, edits and the propose step of the "mia" tools.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DraftStore, validEdit, type Draft, type NewDraft } from "../src/approvals/drafts.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMiaServer, MAX_DRAFTS_PER_TURN, propose, readOnly, toolDeps, type ProposalTool, type ReadTool } from "../src/approvals/tool.js";
import { sessionToolDeps } from "../src/agent/chat.js";
import { ReadCache } from "../src/web/cache.js";

const dir = () => mkdtempSync(join(tmpdir(), "mia-approvals-"));
const store = () => {
  const d = dir();
  return { d, drafts: new DraftStore(join(d, "approvals.json"), join(d, "outbox.jsonl")) };
};
const draft = (owner: string): NewDraft => ({ owner, action: "client-message", title: "Message to Anna", payload: { email: "anna@example.com", subject: "Hello", body: "Text" }, lang: "en", author: "app" });

describe("what the tools get (ToolDeps, kit v0.5)", () => {
  it("drafts() is every draft of the person, pending() the ones waiting, message() the person's words of the turn (F-089, F-099)", () => {
    const { drafts } = store();
    const a = drafts.add(draft("u1"));
    drafts.add(draft("u1"));
    drafts.decide("u1", a.id, "approved");
    const deps = toolDeps({ read: async () => undefined as never, drafts: () => drafts.list("u1"), lang: () => "en", message: () => "Draft the call notes" });
    expect(deps.drafts()).toHaveLength(2);
    expect(deps.pending().map((d) => d.status)).toEqual(["pending"]);
    expect(deps.message()).toBe("Draft the call notes");
    expect(toolDeps({ read: async () => undefined as never, drafts: () => [], lang: () => "en" }).message()).toBe("");
  });

  it("library() is the person's Library client, filed under the assistant in the web app, and absent unless given (F-163)", () => {
    const { drafts } = store();
    expect(toolDeps({ read: async () => undefined as never, drafts: () => [], lang: () => "en" }).library).toBeUndefined();
    const client = { marker: "the session's client" };
    const asked: unknown[][] = [];
    const h = { drafts, library: (...a: unknown[]) => (asked.push(a), client) } as unknown as Parameters<typeof sessionToolDeps>[0];
    const s = { id: "s1" } as unknown as Parameters<typeof sessionToolDeps>[1];
    const deps = sessionToolDeps(h, s, "u1", () => "en", () => "");
    expect(deps.library?.()).toBe(client);
    expect(asked).toEqual([[s, "assistant"]]);
  });

  it("cached() reads through the app session's cache in the web app, once per key, and is absent in a script (F-141)", async () => {
    const { drafts } = store();
    // a script: no cache, the tool reads with read()
    expect(toolDeps({ read: async () => undefined as never, drafts: () => [], lang: () => "en" }).cached).toBeUndefined();
    // the web app: the chat route's deps over a stand-in of the server's helpers, with the kit's real ReadCache
    const cache = new ReadCache();
    const ran: string[] = [];
    const queries = { run: async (sql: string) => { ran.push(sql); return { columns: [], rows: [["7"]] }; } };
    const h = {
      asUser: async (_s: unknown, fn: (client: unknown, ctx: { projectId: string }) => Promise<unknown>) => fn({}, { projectId: "P" }),
      queries: () => queries,
      cache: () => cache,
      drafts,
    } as unknown as Parameters<typeof sessionToolDeps>[0];
    const deps = sessionToolDeps(h, {} as Parameters<typeof sessionToolDeps>[1], "u1", () => "en", () => "");
    const load = async (q: { run: (sql: string) => Promise<{ rows: string[][] }> }) => ({ value: Number((await q.run("SELECT 7")).rows[0]![0]), sources: [{ sql: "SELECT 7", rows: 1, ms: 1 }] });
    const first = await deps.cached!("k:1", load as never);
    const again = await deps.cached!("k:1", async () => { throw new Error("read twice"); });
    expect([first.value, first.hit, again.value, again.hit]).toEqual([7, false, 7, true]);
    expect(again.sources.map((x) => x.sql)).toEqual(["SELECT 7"]);
    expect(ran).toEqual(["SELECT 7"]);
    // what a page read under that key is what the tool gets, and the other way round
    expect(cache.peek("k:1")?.value).toBe(7);
  });

  it("appState() is the session's app part in the web app, shared with the pages, and one object per script run (F-168)", () => {
    const { drafts } = store();
    const s = { data: {} } as unknown as Parameters<typeof sessionToolDeps>[1];
    const h = { drafts } as unknown as Parameters<typeof sessionToolDeps>[0];
    const state = sessionToolDeps(h, s, "u1", () => "en", () => "").appState();
    state.pages = "kept";
    expect((s.data as { app?: Record<string, unknown> }).app).toBe(state);
    expect(sessionToolDeps(h, s, "u1", () => "en", () => "").appState().pages).toBe("kept");
    const script = toolDeps({ read: async () => undefined as never, drafts: () => [], lang: () => "en" });
    expect(script.appState()).toBe(script.appState());
    expect(toolDeps({ read: async () => undefined as never, drafts: () => [], lang: () => "en" }).appState()).not.toBe(script.appState());
  });

  it("names the read-only tools for their own progress line (F-112)", () => {
    const { drafts } = store();
    const reader: ReadTool = { name: "list_things", description: "Lists things", input: {}, run: async () => ({ text: "none", sql: [] }) };
    const mia = createMiaServer({ drafts, owner: "u1", lang: () => "en", onDraft: () => {} }, [], [reader]);
    expect([...mia.readNames]).toEqual(["mcp__mia__list_things"]);
  });
});

describe("drafts waiting for approval", () => {
  it("the web app and a script can share the file, with no draft lost", () => {
    const { d, drafts: web } = store();
    const script = new DraftStore(join(d, "approvals.json"), join(d, "outbox.jsonl"));
    expect(web.list("u1")).toHaveLength(0);
    const a = script.add(draft("u1"));
    const b = web.add(draft("u1"));
    expect(web.decide("u1", a.id, "approved")?.status).toBe("approved");
    expect(script.list("u1").map((x) => [x.id, x.status]).sort()).toEqual([[a.id, "approved"], [b.id, "pending"]].sort());
  });

  it("approve goes to the outbox, reject does not, and nothing is decided twice", () => {
    const { d, drafts } = store();
    const a = drafts.add(draft("u1"));
    const b = drafts.add(draft("u1"));
    expect(drafts.list("u1").map((x) => x.status)).toEqual(["pending", "pending"]);
    expect(drafts.decide("u1", a.id, "approved")?.status).toBe("approved");
    expect(drafts.decide("u1", b.id, "rejected")?.status).toBe("rejected");
    expect(drafts.decide("u1", a.id, "rejected")).toBeUndefined();
    const outbox = readFileSync(join(d, "outbox.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ draft: a.id, simulated: true, action: "client-message", title: "Message to Anna", payload: { email: "anna@example.com" } });
  });

  it("each person sees, edits and decides only their own drafts", () => {
    const { d, drafts } = store();
    const mine = drafts.add(draft("u1"));
    drafts.add(draft("u2"));
    expect(drafts.list("u1").map((x) => x.id)).toEqual([mine.id]);
    expect(drafts.get("u2", mine.id)).toBeUndefined();
    expect(drafts.edit("u2", mine.id, { subject: "x" })).toBeUndefined();
    expect(drafts.decide("u2", mine.id, "approved")).toBeUndefined();
    expect(existsSync(join(d, "outbox.jsonl"))).toBe(false);
  });

  it("edits change the payload of a pending draft only", () => {
    const { drafts } = store();
    const a = drafts.add(draft("u1"));
    expect(drafts.edit("u1", a.id, { subject: "New" })?.payload).toEqual({ email: "anna@example.com", subject: "New", body: "Text" });
    expect(drafts.get("u1", a.id)?.editedAt).toBeTruthy();
    drafts.decide("u1", a.id, "approved");
    expect(drafts.edit("u1", a.id, { subject: "Late" })).toBeUndefined();
  });

  it("keeps drafts across restarts", () => {
    const d = dir();
    const file = join(d, "approvals.json");
    const saved = new DraftStore(file, join(d, "outbox.jsonl")).add(draft("u1"));
    expect(new DraftStore(file, join(d, "outbox.jsonl")).list("u1")[0]?.id).toBe(saved.id);
  });
});

describe("edit validation", () => {
  const editable = { subject: 10, body: 100 };
  it("accepts editable text fields, trimmed", () => {
    expect(validEdit({ subject: " Hi " }, editable)).toEqual({ subject: "Hi" });
  });
  it("lets a clearable field be emptied, and only that one (kit v0.5)", () => {
    expect(validEdit({ body: "  " }, editable, ["body"])).toEqual({ body: "" });
    expect(validEdit({ subject: "" }, editable, ["body"])).toBe("field subject is empty");
  });
  it.each([
    [null, "payload must be an object"],
    [["subject"], "payload must be an object"],
    [{}, "nothing to change"],
    [{ email: "x" }, "field email cannot be edited"],
    [{ subject: 3 }, "field subject must be text"],
    [{ subject: "  " }, "field subject is empty"],
    [{ subject: "x".repeat(11) }, "field subject is longer than 10 characters"],
  ])("refuses %j", (patch, error) => {
    expect(validEdit(patch, editable)).toBe(error);
  });
});

describe("tools that propose drafts", () => {
  const visible = new Set(["anna@example.com"]);
  const spec: ProposalTool = {
    name: "propose_client_message",
    description: "Save a draft message to one client for approval.",
    input: { email: z.string().email(), subject: z.string(), body: z.string() },
    action: "client-message",
    // The app reads the facts with the user's own token; here a set stands in for Mosaic
    prepare: async (args) => (visible.has(String(args.email)) ? { title: `Message to ${String(args.email)}`, payload: { email: String(args.email), subject: String(args.subject), body: String(args.body) } } : undefined),
  };
  const context = () => {
    const { drafts } = store();
    const made: Draft[] = [];
    return { drafts, made, ctx: { drafts, owner: "u1", lang: () => "en", onDraft: (d: Draft) => made.push(d) } };
  };

  it("saves a pending draft for a visible record, proposed by the agent", async () => {
    const { drafts, made, ctx } = context();
    const r = await propose(ctx, { count: 0 }, spec, { email: "anna@example.com", subject: "Hi", body: "Text" });
    expect(r.isError).toBe(false);
    expect(r.content[0]?.text).toContain("nothing was sent");
    expect(made).toHaveLength(1);
    expect(drafts.list("u1")[0]).toMatchObject({ action: "client-message", author: "agent", status: "pending", lang: "en" });
  });

  it("refuses a record the user cannot see, and saves nothing", async () => {
    const { drafts, ctx } = context();
    const r = await propose(ctx, { count: 0 }, spec, { email: "eve@example.com", subject: "Hi", body: "Text" });
    expect(r.isError).toBe(true);
    expect(drafts.list("u1")).toHaveLength(0);
  });

  it("gives the reason when the app refuses, and saves nothing", async () => {
    const { drafts, ctx } = context();
    const r = await propose(ctx, { count: 0 }, { ...spec, prepare: async () => ({ refused: "less than one case" }) }, {});
    expect(r).toMatchObject({ isError: true, content: [{ text: "No draft saved: less than one case" }] });
    expect(drafts.list("u1")).toHaveLength(0);
  });

  it("stops at the limit per turn", async () => {
    const { drafts, ctx } = context();
    const turn = { count: 0 };
    for (let i = 0; i < MAX_DRAFTS_PER_TURN; i++) expect((await propose(ctx, turn, spec, { email: "anna@example.com", subject: "Hi", body: "Text" })).isError).toBe(false);
    expect((await propose(ctx, turn, spec, { email: "anna@example.com", subject: "Hi", body: "Text" })).isError).toBe(true);
    expect(drafts.list("u1")).toHaveLength(MAX_DRAFTS_PER_TURN);
  });

  it("builds the in-process MCP server named mia", () => {
    const { ctx } = context();
    const mia = createMiaServer(ctx, [spec]);
    expect(mia.server.name).toBe("mia");
    expect(typeof mia.newTurn).toBe("function");
  });
});

describe("read-only mia tools (F-102)", () => {
  const SQL = ['SELECT "a" FROM "Model A"', 'SELECT "b" FROM "Model B"'];
  const reader: ReadTool = {
    name: "joined_rows",
    description: "Rows of two models joined in code",
    input: { group: z.string().optional() },
    run: async (args) => (args.group === "none" ? { refused: "no such group" } : { text: `3 rows${args.group ? ` in ${String(args.group)}` : ""}`, sql: SQL }),
  };
  const spec: ProposalTool = { name: "propose_x", description: "x", input: {}, action: "client-message", prepare: async () => ({ title: "X", payload: { body: "b" } }) };
  const context = () => {
    const { drafts } = store();
    return { drafts, ctx: { drafts, owner: "u1", lang: () => "en", onDraft: () => {} } };
  };

  it("answer with their text and the SQL behind it, and keep the SQL for the answer's sources", async () => {
    const sql: string[] = [];
    const r = await readOnly(reader, { group: "North" }, sql);
    expect(r.isError).toBe(false);
    expect(r.content[0]!.text).toBe(`3 rows in North\n\nSQL (2 queries, Mosaic, the person's own permissions):\n${SQL.join("\n\n")}`);
    expect(sql).toEqual(SQL);
    const refused = await readOnly(reader, { group: "none" }, sql);
    expect(refused).toMatchObject({ isError: true, content: [{ text: "Nothing read: no such group" }] });
    expect(sql).toEqual(SQL);
  });

  it("answer with the Library reads behind them and no SQL heading when they ran no SQL, and keep the reads apart (F-168)", async () => {
    const READS = ["GET /api/objects/A0000000000000000000000000000001?type=4 · 200 · 120 ms", "GET /api/model/metrics/A0000000000000000000000000000001 · cached"];
    const libraryReader: ReadTool = { name: "describe", description: "d", input: {}, run: async () => ({ text: "Metric 1", sql: [], reads: READS }) };
    const sql: string[] = [];
    const reads: string[] = [];
    const r = await readOnly(libraryReader, {}, sql, reads);
    expect(r.content[0]!.text).toBe(`Metric 1\n\nStrategy REST (2 reads, the person's own permissions):\n${READS.join("\n")}`);
    expect([sql, reads]).toEqual([[], READS]);
    const bare: ReadTool = { name: "bare", description: "b", input: {}, run: async () => ({ text: "nothing behind it", sql: [] }) };
    expect((await readOnly(bare, {})).content[0]!.text).toBe("nothing behind it");
    const { ctx } = context();
    const mia = createMiaServer(ctx, [], [libraryReader]);
    expect(mia.reads()).toEqual([]);
  });

  it("are served by the mia server next to the proposal tools, marked read-only, save no draft and leave the drafts' limit alone", async () => {
    const { drafts, ctx } = context();
    const mia = createMiaServer(ctx, [spec], [reader]);
    const [a, b] = InMemoryTransport.createLinkedPair();
    await (mia.server as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance.connect(a);
    const client = new Client({ name: "test", version: "0.0.1" });
    await client.connect(b);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(["propose_x", "joined_rows"]);
    expect(tools.find((t) => t.name === "joined_rows")!.annotations?.readOnlyHint).toBe(true);
    for (let i = 0; i < MAX_DRAFTS_PER_TURN + 2; i++) {
      const r = (await client.callTool({ name: "joined_rows", arguments: {} })) as { isError: boolean };
      expect(r.isError).toBe(false);
    }
    expect(drafts.list("u1")).toHaveLength(0);
    // the drafts' limit counts proposals only
    for (let i = 0; i < MAX_DRAFTS_PER_TURN; i++) expect(((await client.callTool({ name: "propose_x", arguments: {} })) as { isError: boolean }).isError).toBe(false);
    expect(drafts.list("u1")).toHaveLength(MAX_DRAFTS_PER_TURN);
    // the turn's SQL, for the answer's sources, starts again with each turn
    expect(mia.sql()).toHaveLength(2 * (MAX_DRAFTS_PER_TURN + 2));
    mia.newTurn();
    expect(mia.sql()).toEqual([]);
    await client.close();
  });
});
