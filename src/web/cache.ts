// The per-session read cache of an app's pages (kit v0.5, h.cache): each read goes to Mosaic with the person's own token
// once, then the pages draw from here until the person presses Refresh. Two requests for the same key at once share
// one read. An app may change a cached value in place, for a save Mosaic shows only seconds later (the read-back).
// It lives in the app session (server memory), so it is never shared between people and ends with the session. It
// holds query results and their SQL only: never a token, a header or anything of the login (rule 3).
// From the fourth app's AccountCache (H4 row C5, CS-F-019).
import type { QuerySource } from "../mosaic/sourced.js";

/** What a read gives the cache: its value, the queries behind it, and how many of them ran now (the rest were cached) */
export interface Loaded<T> {
  value: T;
  sources: QuerySource[];
  ran?: number;
}

export interface Entry<T> {
  value: T;
  sources: QuerySource[];
  /** when it was read, ISO */
  at: string;
  /** how long the read took, ms */
  ms: number;
  /** how many of `sources` ran for this read */
  ran: number;
}

export class ReadCache {
  private readonly entries = new Map<string, Entry<unknown>>();
  private readonly inflight = new Map<string, Promise<Entry<unknown>>>();
  /** timed routes served in this session: the first one after sign-in is the cold one (h.api with timed) */
  served = 0;

  /** The cached entry, or one read now; two requests for the same key at once share one read. */
  async get<T>(key: string, load: () => Promise<Loaded<T>>, force = false): Promise<{ entry: Entry<T>; hit: boolean }> {
    const cached = this.entries.get(key);
    if (cached && !force) return { entry: cached as Entry<T>, hit: true };
    let pending = this.inflight.get(key);
    if (!pending) {
      const started = Date.now();
      pending = load()
        .then((l) => {
          const entry: Entry<unknown> = { value: l.value, sources: l.sources, at: new Date().toISOString(), ms: Date.now() - started, ran: l.ran ?? l.sources.length };
          this.entries.set(key, entry);
          return entry;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return { entry: (await pending) as Entry<T>, hit: false };
  }

  peek<T>(key: string): Entry<T> | undefined {
    return this.entries.get(key) as Entry<T> | undefined;
  }

  /** Changes a cached value in place of a read (a save the server knows of); false when the key is not cached */
  update<T>(key: string, change: (value: T) => T): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    entry.value = change(entry.value as T);
    return true;
  }

  /** The keys cached now that start with `prefix` */
  keys(prefix = ""): string[] {
    return [...this.entries.keys()].filter((k) => k.startsWith(prefix));
  }

  /** Forgets one entry: the next request reads Mosaic again */
  drop(key: string): void {
    this.entries.delete(key);
  }

  /** Forgets every entry but those `keep` names (Refresh may keep a long list read once per session) */
  clear(keep: (key: string) => boolean = () => false): void {
    for (const key of [...this.entries.keys()]) if (!keep(key)) this.entries.delete(key);
  }

  /** Everything the cache holds, as plain data (tests check that no token is in it) */
  snapshot(): Record<string, Entry<unknown>> {
    return Object.fromEntries(this.entries);
  }
}

/** This session's cache, made on first use; the session holds it, so it ends with the session */
export function sessionCache(s: { data: { cache?: ReadCache } }): ReadCache {
  return (s.data.cache ??= new ReadCache());
}
