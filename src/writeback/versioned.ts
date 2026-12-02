// Versioned records (kit v0.5): for an app whose records people edit, such as a sheet it replaces. The write-back table
// keeps every saved version, each a complete record: an approved draft inserts one new version, never an UPDATE. A
// version's key is the approved draft's id, so a retried approval writes nothing twice (ON CONFLICT DO NOTHING); its
// base is the version the person started from; and a unique index allows one child per version, so the database
// itself refuses a save started from a version someone has saved on top of since: no lost update. A view of the
// latest version per record is what the pages read (the schema template: mia-new-app's assets/versioned-table.sql).
// The app declares the table, its columns and what a draft changes; this file builds the complete row and puts the
// refusal in the person's words. From the fourth app's actions (CS-D-012, H4 row C6).
import type { Draft, DraftPayload } from "../approvals/drafts.js";
import type { ApprovalContext, Refusal } from "../web/server.js";
import type { DbValue, WriteBackTarget } from "./writeback.js";

type Row = Record<string, DbValue>;

/** The versioned table as the app declares it: every name is a column of the table */
export interface VersionedTable {
  table: string;
  /** every column a version writes, the keys and who/when included */
  columns: readonly string[];
  /** the version's key: the approved draft's id */
  versionId: string;
  /** the version it was saved from; null for a record's first version */
  baseId: string;
  /** the record's key, the same in all its versions; a new record takes its first draft's id unless the draft gives one */
  recordKey: string;
  /** who approved the version (their Strategy user ID) and when */
  savedBy: string;
  savedAt: string;
  /** the name of the unique index on baseId: the database names it when it refuses a second child */
  oneChild: string;
  /** kit v0.5.1 (F-133), optional: the name of the unique index on recordKey where baseId is null, one first version per
   *  record; the database names it when two people save a record's first value at once */
  oneRoot?: string;
  /** Mosaic SQL that finds a version again by its key: the read-back */
  readBack?(versionId: string): string;
}

/** What a draft carries for a versioned save: the base version as the person saw it, complete (null for a new record) */
export function baseMeta(base: Row | null): DraftPayload {
  return { base: base ? JSON.stringify(base) : null };
}

/** The base version a draft was made on, as baseMeta stored it */
export function baseOf(draft: Draft): Row | null {
  const raw = draft.meta?.base;
  if (typeof raw !== "string" || !raw) return null;
  const parsed = JSON.parse(raw) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Row) : null;
}

/**
 * The complete row of the new version: every column of the base, the draft's changes over them, then the keys and
 * who/when. A column neither the base nor the changes give is null; a change to a key or to who/when is ignored.
 */
export function nextVersionRow(t: VersionedTable, draft: Draft, approval: { userId: string; at: string }, changes: Row): Row {
  const base = baseOf(draft);
  const own = new Set([t.versionId, t.baseId, t.savedBy, t.savedAt]);
  const row: Row = {};
  for (const c of t.columns) row[c] = own.has(c) ? null : c in changes ? changes[c]! : (base?.[c] ?? null);
  row[t.versionId] = draft.id;
  row[t.baseId] = base ? (base[t.versionId] ?? null) : null;
  row[t.recordKey] = base ? (base[t.recordKey] ?? null) : (changes[t.recordKey] ?? draft.id);
  row[t.savedBy] = approval.userId;
  row[t.savedAt] = approval.at;
  return row;
}

/** The write-back target of a versioned action: one complete version per approved draft */
export function versionedTarget(t: VersionedTable, changes: (draft: Draft) => Row): WriteBackTarget {
  return {
    table: t.table,
    columns: t.columns,
    key: t.versionId,
    row: (draft, approval) => nextVersionRow(t, draft, approval, changes(draft)),
    ...(t.readBack ? { readBack: t.readBack } : {}),
  };
}

/**
 * One record of a draft that saves several at once (kit v0.5.1, F-133): its key, the version the person started from
 * (null for its first version), and what the draft changes. A confirmation changes nothing but its kind.
 */
export interface VersionedItem {
  key: string;
  base: Row | null;
  changes: Row;
}

/**
 * The rows of a draft that saves several records at once, such as a save-all or a confirmation: one complete version
 * per item, each over its own base, keyed `<draft>-<item>` so a retried approval writes none twice. The kit writes them
 * in one statement (D-020): all or none, so one stale base refuses the whole draft and nobody's save is half done.
 */
export function versionedRows(t: VersionedTable, draft: Draft, approval: { userId: string; at: string }, items: readonly VersionedItem[]): Row[] {
  return items.map((it) => {
    const changes = it.base || t.recordKey in it.changes ? it.changes : { ...it.changes, [t.recordKey]: it.key };
    return nextVersionRow(t, { ...draft, id: `${draft.id}-${it.key}`, meta: { ...draft.meta, ...baseMeta(it.base) } }, approval, changes);
  });
}

/** The write-back target of a versioned action that saves several records per draft: versionedRows over its items */
export function versionedManyTarget(t: VersionedTable, items: (draft: Draft) => readonly VersionedItem[]): WriteBackTarget {
  return {
    table: t.table,
    columns: t.columns,
    key: t.versionId,
    rows: (draft, approval) => versionedRows(t, draft, approval, items(draft)),
    ...(t.readBack ? { readBack: t.readBack } : {}),
  };
}

/** Whether the database refused a save because its base already has a child, or its record a first version: someone
 *  saved first */
export function isStaleSave(t: VersionedTable, message: string): boolean {
  return [t.oneChild, t.oneRoot].some((name) => Boolean(name) && message.includes(name!));
}

/**
 * onRefused for a versioned action: a stale save in the person's words (409), from `words`, which may read who saved
 * in between through Mosaic; a draft of MIA Assistant's is closed, since it can never be written as drafted, while the
 * person's own save stays for them to reload and redo. Any other refusal keeps the kit's answer.
 */
export function staleRefusal(t: VersionedTable, words: (ctx: ApprovalContext) => string | Promise<string>) {
  return async (ctx: ApprovalContext & { message: string }): Promise<Refusal | undefined> => {
    if (!isStaleSave(t, ctx.message)) return undefined;
    const agent = ctx.draft.author === "agent";
    return { error: await words(ctx), conflict: true, ...(agent ? { close: true, reason: "changed by someone else: drafted on an earlier version" } : {}) };
  };
}
