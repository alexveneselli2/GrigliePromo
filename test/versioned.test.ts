// Versioned records (kit v0.5, src/writeback/versioned.ts) on the fake table: each save a complete new version, a
// retried approval writes nothing twice, a second child of one version is refused by the database and said in words.
// Kit v0.5.1 (F-133): a draft that saves several records (a save-all, a confirmation), one first version per record,
// and the schema template's view with the two flags.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Draft } from "../src/approvals/drafts.js";
import type { AppHelpers, SessionData } from "../src/web/server.js";
import type { Session } from "../src/web/session.js";
import { baseMeta, baseOf, isStaleSave, nextVersionRow, staleRefusal, versionedManyTarget, versionedRows, versionedTarget, type VersionedItem, type VersionedTable } from "../src/writeback/versioned.js";
import { safeMessage, WriteBack } from "../src/writeback/writeback.js";
import { fakeTable } from "./fake-database.js";

const T: VersionedTable = {
  table: "item_version",
  columns: ["version_id", "base_version_id", "item_key", "title", "note", "saved_by", "saved_at"],
  versionId: "version_id",
  baseId: "base_version_id",
  recordKey: "item_key",
  savedBy: "saved_by",
  savedAt: "saved_at",
  oneChild: "item_version_one_child",
};
const FIRST = { version_id: "IMP-1-v1", base_version_id: null, item_key: "IMP-1", title: "First", note: "Kept as stored\nwith a line break", saved_by: "import", saved_at: "2026-11-01T00:00:00Z" };
const table = () =>
  fakeTable({
    table: T.table,
    key: T.versionId,
    rows: [FIRST],
    references: [{ name: "item_version_base_version_id_fkey", column: T.baseId }],
    unique: [{ name: T.oneChild, columns: [T.baseId], where: (r) => r[T.baseId] != null }],
  });
const draft = (id: string, base: Record<string, unknown> | null, payload: Record<string, string>, author: Draft["author"] = "app"): Draft => ({
  id, createdAt: "", owner: "U-ME", action: "edit-item", title: "Edit", payload, meta: baseMeta(base as never), lang: "en", author, status: "pending",
});
const target = versionedTarget(T, (d) => ({ ...d.payload }));
const approval = (at: string) => ({ userId: "U-ME", at });

describe("versioned records", () => {
  it("write a complete version: the base's columns, the edit over them, the keys and who saved it", () => {
    const d = draft("d1", FIRST, { title: "Renamed" });
    expect(baseOf(d)).toEqual(FIRST);
    expect(nextVersionRow(T, d, approval("2026-11-10T09:00:00Z"), { title: "Renamed", version_id: "forged" })).toEqual({
      version_id: "d1", base_version_id: "IMP-1-v1", item_key: "IMP-1", title: "Renamed", note: FIRST.note, saved_by: "U-ME", saved_at: "2026-11-10T09:00:00Z",
    });
    // a new record: no base, its key is the draft's id
    expect(nextVersionRow(T, draft("d0", null, { title: "New" }), approval("t"), { title: "New" })).toMatchObject({ version_id: "d0", base_version_id: null, item_key: "d0", note: null });
  });

  it("are written once, and a second save from the same version is refused by the database: no lost update", async () => {
    const db = table();
    const w = new WriteBack(db);
    expect(await w.write(target, draft("d1", FIRST, { title: "Mine" }), approval("t1"))).toMatchObject({ inserted: true });
    expect(await w.write(target, draft("d1", FIRST, { title: "Mine" }), approval("t2"))).toMatchObject({ inserted: false });
    const error = await w.write(target, draft("d2", FIRST, { title: "Theirs" }), approval("t3")).catch((e: unknown) => e as Error);
    expect(isStaleSave(T, safeMessage(error))).toBe(true);
    expect(db.rows.map((r) => r.version_id)).toEqual(["IMP-1-v1", "d1"]);
    // saving again from the latest version works
    const latest = db.rows.at(-1)!;
    expect(await w.write(target, draft("d3", latest, { note: "" }), approval("t4"))).toMatchObject({ inserted: true });
    expect(db.rows.at(-1)).toMatchObject({ base_version_id: "d1", title: "Mine", note: "" });
  });

  it("say a stale save in words: an agent's draft is closed, the person's own stays for them to redo", async () => {
    const onRefused = staleRefusal(T, ({ draft }) => `Changed by someone else since you opened it: reload (${draft.id})`);
    const ctx = (d: Draft, message: string) => ({ draft: d, lang: "en" as never, s: {} as Session<SessionData>, h: {} as AppHelpers, message });
    const stale = 'duplicate key value violates unique constraint "item_version_one_child"';
    expect(await onRefused(ctx(draft("a1", FIRST, {}, "agent"), stale))).toEqual({ error: "Changed by someone else since you opened it: reload (a1)", conflict: true, close: true, reason: "changed by someone else: drafted on an earlier version" });
    expect(await onRefused(ctx(draft("p1", FIRST, {}), stale))).toEqual({ error: "Changed by someone else since you opened it: reload (p1)", conflict: true });
    expect(await onRefused(ctx(draft("p2", FIRST, {}), "connection refused"))).toBeUndefined();
  });
});

describe("versioned records saved several at once (kit v0.5.1, F-133)", () => {
  // the same table with a change kind and one first version per record
  const TM: VersionedTable = { ...T, columns: [...T.columns, "kind"], oneRoot: "item_version_one_root" };
  const SECOND = { ...FIRST, version_id: "IMP-2-v1", item_key: "IMP-2", title: "Second", kind: "import" };
  const many = () =>
    fakeTable({
      table: TM.table,
      key: TM.versionId,
      rows: [{ ...FIRST, kind: "import" }, SECOND],
      references: [{ name: "item_version_base_version_id_fkey", column: TM.baseId }],
      unique: [
        { name: TM.oneChild, columns: [TM.baseId], where: (r) => r[TM.baseId] != null },
        { name: TM.oneRoot!, columns: [TM.recordKey], where: (r) => r[TM.baseId] == null },
      ],
    });
  const saveAll = (items: VersionedItem[]) => versionedManyTarget(TM, () => items);
  const d = (id: string): Draft => ({ id, createdAt: "", owner: "U-ME", action: "edit-items", title: "Save all", payload: {}, lang: "en", author: "app", status: "pending" });
  const first = { ...FIRST, kind: "import" };

  it("write one complete version per record, keyed <draft>-<record>, each over its own base; a new record starts its own", () => {
    const rows = versionedRows(TM, d("s1"), approval("t1"), [
      { key: "IMP-1", base: first, changes: { title: "One", kind: "edit" } },
      { key: "IMP-2", base: SECOND, changes: { kind: "edit", note: "two" } },
      { key: "NEW-3", base: null, changes: { title: "Three", kind: "edit" } },
    ]);
    expect(rows.map((r) => [r.version_id, r.base_version_id, r.item_key, r.title, r.kind])).toEqual([
      ["s1-IMP-1", "IMP-1-v1", "IMP-1", "One", "edit"],
      ["s1-IMP-2", "IMP-2-v1", "IMP-2", "Second", "edit"],
      ["s1-NEW-3", null, "NEW-3", "Three", "edit"],
    ]);
    expect(rows.every((r) => r.saved_by === "U-ME" && r.saved_at === "t1")).toBe(true);
  });

  it("go in one statement, all or none: a retry writes nothing twice, and one stale base refuses the whole draft", async () => {
    const db = many();
    const w = new WriteBack(db);
    const items: VersionedItem[] = [
      { key: "IMP-1", base: first, changes: { title: "One", kind: "edit" } },
      { key: "IMP-2", base: SECOND, changes: { title: "Two", kind: "edit" } },
    ];
    expect(await w.write(saveAll(items), d("s1"), approval("t1"))).toMatchObject({ inserted: true, rows: 2, insertedRows: 2 });
    expect(await w.write(saveAll(items), d("s1"), approval("t2"))).toMatchObject({ inserted: false, insertedRows: 0 });
    expect(db.statements).toHaveLength(2);
    // another person's save-all from the same two bases: the first version already has a child, so neither row is written
    const error = await w.write(saveAll(items), d("s2"), approval("t3")).catch((e: unknown) => e as Error);
    expect(isStaleSave(TM, safeMessage(error))).toBe(true);
    expect(db.rows.map((r) => r.version_id)).toEqual(["IMP-1-v1", "IMP-2-v1", "s1-IMP-1", "s1-IMP-2"]);
  });

  it("refuse a second first version of one record as a stale save (oneRoot)", async () => {
    const db = many();
    const w = new WriteBack(db);
    expect(await w.write(saveAll([{ key: "NEW-9", base: null, changes: { title: "Mine", kind: "edit" } }]), d("a"), approval("t1"))).toMatchObject({ inserted: true });
    const error = await w.write(saveAll([{ key: "NEW-9", base: null, changes: { title: "Theirs", kind: "edit" } }]), d("b"), approval("t2")).catch((e: unknown) => e as Error);
    expect(safeMessage(error)).toContain("item_version_one_root");
    expect(isStaleSave(TM, safeMessage(error))).toBe(true);
    expect(isStaleSave(T, safeMessage(error))).toBe(false);
  });

  it("take a confirmation as a version of each record with its values unchanged, only its kind new", () => {
    const latest = { ...first, version_id: "s1-IMP-1", base_version_id: "IMP-1-v1", title: "One", kind: "edit" };
    const [row] = versionedRows(TM, d("c1"), approval("t9"), [{ key: "IMP-1", base: latest, changes: { kind: "confirm" } }]);
    expect(row).toEqual({ ...latest, version_id: "c1-IMP-1", base_version_id: "s1-IMP-1", kind: "confirm", saved_by: "U-ME", saved_at: "t9" });
  });

  it("refuse seed rows with one key twice in the fake table: a real table cannot hold them", () => {
    expect(() => fakeTable({ table: "t", key: "id", rows: [{ id: "a" }, { id: "a" }] })).toThrow(/key a twice/);
  });
});

describe("the schema template (mia-new-app's assets/versioned-table.sql)", () => {
  const sql = readFileSync(new URL("../.claude/skills/mia-new-app/assets/versioned-table.sql", import.meta.url), "utf8");

  it("has one child per version and one first version per record", () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX <record>_version_one_child ON <record>_version \(base_version_id\) WHERE base_version_id IS NOT NULL/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX <record>_version_one_root ON <record>_version \(<record>_key\) WHERE base_version_id IS NULL/);
  });

  it("has a view of every version with is_current and is_week_start as integers 1 or 0, the week from Monday 00:00 UTC", () => {
    expect(sql).toContain("CREATE VIEW <record>_versions AS");
    expect(sql).toMatch(/CASE WHEN rn = 1 THEN 1 ELSE 0 END\s+AS is_current/);
    expect(sql).toMatch(/CASE WHEN baseline_candidate AND rn_base = 1 THEN 1 ELSE 0 END AS is_week_start/);
    expect(sql).toContain("date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'");
  });
});
