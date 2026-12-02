// Drafts waiting for a person's approval: the generic part of every MIA action (rule 5, H3).
// An agent or the app proposes a draft; the person who asked for it edits, approves or rejects it.
// Approving a draft appends it to var/outbox.jsonl. What leaves the app, before the approval is saved: the row an
// action writes to the customer's database (src/writeback/, kit v0.4), then its email, sent by Strategy only with
// MIA_EMAIL_DELIVERY=strategy (D-015).
// Generalised in kit v3.1 from Sprint 0's client-message drafts (src/clienteling/drafts.ts, H3 passed).
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { VAR_DIR } from "../config.js";

export type DraftValue = string | number | boolean | null;
/** The record a person checks before approving: flat fields, so any approvals view can show and edit them. */
export type DraftPayload = Record<string, DraftValue>;

/** How an approved draft left: written to the outbox only, or sent by Strategy's email service (D-015). */
export interface Delivery {
  via: "simulated" | "strategy";
  /** who it went to, as the approvals view names them */
  to?: string;
  /** sent in test mode (MIA_EMAIL_TEST_TO_ME, D-017): only to the approver, for these intended recipients */
  test?: boolean;
  intended?: string;
}

/** How an approval's row went into the customer's database (kit v0.4), and when Mosaic showed it */
export interface WriteBackNote {
  table: string;
  key: string;
  at: string;
  /** false when the row was already there (a retried approval) */
  inserted: boolean;
  /** how many rows the draft wrote, when it decides several items at once (one row otherwise) */
  rows?: number;
  readBack?: { visible: boolean; ms?: number; at: string };
}

export interface Draft {
  id: string;
  createdAt: string;
  /** the Strategy user ID (Mosaic current_user) of the person who asked for the draft: only they see and decide it */
  owner: string;
  /** what approving it does, one of the app module's actions (for example "client-message") */
  action: string;
  /** one line for the approvals list */
  title: string;
  payload: DraftPayload;
  /** what the action needs and the person does not edit or see, such as the keys of an email's recipients */
  meta?: DraftPayload;
  /** the interface language when the draft was made */
  lang: string;
  author: "agent" | "app";
  status: "pending" | "approved" | "rejected";
  editedAt?: string;
  decidedAt?: string;
  delivery?: Delivery;
  /** the row an approval wrote, when the action writes one (kit v0.4) */
  writeBack?: WriteBackNote;
}

export type NewDraft = Pick<Draft, "owner" | "action" | "title" | "payload" | "lang" | "author"> & { meta?: DraftPayload };

export class DraftStore {
  private drafts: Draft[] = [];

  constructor(
    readonly file: string = join(VAR_DIR, "approvals.json"),
    readonly outbox: string = join(VAR_DIR, "outbox.jsonl"),
  ) {}

  /** The file is the record: the web app and a script can each hold a store on it. */
  private load(): Draft[] {
    this.drafts = existsSync(this.file) ? (JSON.parse(readFileSync(this.file, "utf8")) as Draft[]) : [];
    return this.drafts;
  }

  /** Drafts are app records: each person sees only the drafts made for them, newest first. */
  list(owner: string): Draft[] {
    return this.load().filter((d) => d.owner === owner).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(owner: string, id: string): Draft | undefined {
    return this.load().find((d) => d.id === id && d.owner === owner);
  }

  add(draft: NewDraft): Draft {
    const saved: Draft = {
      ...draft,
      payload: { ...draft.payload },
      ...(draft.meta ? { meta: { ...draft.meta } } : {}),
      id: randomUUID().slice(0, 8),
      createdAt: new Date().toISOString(),
      status: "pending",
    };
    this.load().push(saved);
    this.save();
    return saved;
  }

  /** A person can change a pending draft's fields, and the action its title, before deciding. The caller checks which fields may change. */
  edit(owner: string, id: string, patch: DraftPayload, title?: string): Draft | undefined {
    const draft = this.load().find((d) => d.id === id && d.owner === owner && d.status === "pending");
    if (!draft) return undefined;
    draft.payload = { ...draft.payload, ...patch };
    if (title?.trim()) draft.title = title.trim();
    draft.editedAt = new Date().toISOString();
    this.save();
    return draft;
  }

  /** A pending draft of this person, read again from the file: what an approval acts on. */
  pending(owner: string, id: string): Draft | undefined {
    return this.load().find((d) => d.id === id && d.owner === owner && d.status === "pending");
  }

  /** Notes what an approval wrote to the database, on this person's draft in any state: they see it in Approvals. */
  noteWriteBack(owner: string, id: string, note: WriteBackNote): Draft | undefined {
    const draft = this.load().find((d) => d.id === id && d.owner === owner);
    if (!draft) return undefined;
    draft.writeBack = note;
    this.save();
    return draft;
  }

  /** Approve or reject a pending draft, once. An approved draft goes to the outbox, with how it left. */
  decide(owner: string, id: string, status: "approved" | "rejected", delivery: Delivery = { via: "simulated" }): Draft | undefined {
    const draft = this.load().find((d) => d.id === id && d.owner === owner && d.status === "pending");
    if (!draft) return undefined;
    draft.status = status;
    draft.decidedAt = new Date().toISOString();
    if (status === "approved") draft.delivery = delivery;
    this.save();
    if (status === "approved") {
      mkdirSync(dirname(this.outbox), { recursive: true });
      const line = { at: draft.decidedAt, simulated: delivery.via !== "strategy", via: delivery.via, ...(delivery.to ? { to: delivery.to } : {}), ...(delivery.test ? { test: true, intended: delivery.intended } : {}), action: draft.action, title: draft.title, payload: draft.payload, draft: draft.id };
      // One whole line per write: a crash cannot leave half an entry
      appendFileSync(this.outbox, JSON.stringify(line) + "\n");
    }
    return draft;
  }

  /** Written whole to a temporary file, then renamed over the old one: a crash leaves the old file or the new one, never half. */
  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.drafts, null, 2));
    renameSync(tmp, this.file);
  }
}

/** Checks an edit against the action's editable fields: only those fields, only text, within their length, and not
 *  empty unless the action lets a person clear that field (`clearable`, kit v0.5). */
export function validEdit(patch: unknown, editable: Record<string, number>, clearable: readonly string[] = []): Record<string, string> | string {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return "payload must be an object";
  const out: Record<string, string> = {};
  for (const [field, value] of Object.entries(patch as Record<string, unknown>)) {
    const max = editable[field];
    if (max === undefined) return `field ${field} cannot be edited`;
    if (typeof value !== "string") return `field ${field} must be text`;
    const text = value.trim();
    if (!text && !clearable.includes(field)) return `field ${field} is empty`;
    if (text.length > max) return `field ${field} is longer than ${max} characters`;
    out[field] = text;
  }
  return Object.keys(out).length ? out : "nothing to change";
}
