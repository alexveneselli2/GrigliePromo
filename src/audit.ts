// Audit log: one JSON line per Mosaic query, Library REST call, agent tool call and approval decision, in audit.jsonl of the
// data folder (MIA_DATA_DIR, default var/).
// Entries name the app session (masked) and the user; they never hold a credential.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { VAR_DIR } from "./config.js";

export interface AuditEntry {
  /** app session, masked */
  session: string;
  /** who the app runs as: the Strategy user ID from Mosaic current_user, or a label */
  user: string;
  /** the kit writes mosaic, library, draft, agent-tool and chat; an app module may add its own kinds */
  kind: "mosaic" | "library" | "agent-tool" | "draft" | "chat" | (string & {});
  [field: string]: unknown;
}

export class AuditLog {
  constructor(readonly file: string = join(VAR_DIR, "audit.jsonl")) {}

  write(entry: AuditEntry): void {
    mkdirSync(dirname(this.file), { recursive: true });
    // One whole line per write: a crash cannot leave half an entry
    appendFileSync(this.file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
  }

  /** The latest entries of one user, newest first: the audit view shows people their own trail only. */
  readFor(user: string, limit = 300): (AuditEntry & { at: string })[] {
    if (!existsSync(this.file)) return [];
    const lines = readFileSync(this.file, "utf8").trim().split("\n").filter(Boolean);
    const out: (AuditEntry & { at: string })[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      const entry = JSON.parse(lines[i]!) as AuditEntry & { at: string };
      if (entry.user === user) out.push(entry);
    }
    return out;
  }
}
