// Each person's preferences (kit v0.5.1, from the fourth app's remembered period): a choice a person makes once and
// finds again in a new session or another browser, such as the period a page opens on. Kept per Strategy user ID in the
// data folder (MIA_DATA_DIR/prefs.json, never in git), read on every call and written whole through a temporary file
// and a rename, as the drafts are. A preference, never an approval and never a scope of what anyone sees (rule 2).
//   The app declares its preferences in its module, each with a rule that checks a value and may tidy it:
//     prefs: { period: (v) => (/^\d{4}-\d{2}$/.test(String(v)) ? { value: String(v) } : { error: "a month, such as 2026-11" }) }
//   The kit then serves GET /api/prefs ({ prefs }) and PUT /api/prefs ({ <name>: value, … } → { prefs }); an app that
//   declares none gets no route. Its own routes read and write them with h.prefs(s).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type PrefValue = string | number | boolean | null;
export type Prefs = Record<string, PrefValue>;
/** A preference's rule: the value to keep (tidied, if need be), or why it is refused, in words */
export type PrefRule = (value: unknown) => { value: PrefValue } | { error: string };

interface PrefsFile {
  users: Record<string, Prefs & { at?: string }>;
}

export class PrefsStore {
  constructor(readonly file: string) {}

  private read(): PrefsFile {
    if (!existsSync(this.file)) return { users: {} };
    const j = JSON.parse(readFileSync(this.file, "utf8")) as Partial<PrefsFile>;
    return { users: j.users && typeof j.users === "object" ? j.users : {} };
  }

  private write(f: PrefsFile): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, users: f.users }, null, 2));
    renameSync(tmp, this.file);
  }

  /** This person's preferences, without the time they were last set */
  get(userId: string): Prefs {
    const { at: _at, ...prefs } = this.read().users[userId] ?? {};
    return prefs;
  }

  /** Sets some of this person's preferences; the others, and the other people's, stay as they are */
  set(userId: string, values: Prefs, at = new Date().toISOString()): Prefs {
    const f = this.read();
    const next = { ...(f.users[userId] ?? {}), ...values, at };
    this.write({ users: { ...f.users, [userId]: next } });
    return this.get(userId);
  }
}

/** Checks a PUT body against the app's rules: the values to keep, or the first refusal in words */
export function checkPrefs(body: unknown, rules: Record<string, PrefRule>): { values: Prefs } | { error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "send the preferences as an object" };
  const entries = Object.entries(body as Record<string, unknown>);
  if (!entries.length) return { error: "no preference to set" };
  const values: Prefs = {};
  for (const [name, raw] of entries) {
    const rule = Object.hasOwn(rules, name) ? rules[name] : undefined;
    if (!rule) return { error: `"${name}" is not a preference of this app` };
    const out = rule(raw);
    if ("error" in out) return { error: out.error };
    values[name] = out.value;
  }
  return { values };
}

/** Only the preferences the app declares: a name it no longer has stays in the file, unread */
export const declared = (prefs: Prefs, rules: Record<string, PrefRule>): Prefs => Object.fromEntries(Object.entries(prefs).filter(([k]) => Object.hasOwn(rules, k)));
