// App sessions in server memory. The browser holds only the random session id, in an httpOnly cookie.
import { randomBytes } from "node:crypto";
import { appConfig } from "../app.config.js";

export const SESSION_COOKIE = `${appConfig.cookiePrefix}_sid`;

export interface Session<T> {
  id: string;
  createdAt: number;
  lastSeen: number;
  data: T;
}

export class SessionStore<T> {
  private readonly sessions = new Map<string, Session<T>>();
  private readonly ended: ((s: Session<T>) => void)[] = [];

  constructor(
    readonly idleMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Runs `fn` when a session ends: deleted (sign-out, a login to start again), or found past its idle time by get or
   *  sweep. Not when rotate moves it to a new id (F-188). */
  onEnd(fn: (s: Session<T>) => void): void {
    this.ended.push(fn);
  }

  create(data: T): Session<T> {
    const t = this.now();
    const s = { id: randomBytes(32).toString("base64url"), createdAt: t, lastSeen: t, data };
    this.sessions.set(s.id, s);
    return s;
  }

  /** The live session for this id, or undefined. Touching it extends its idle timeout. */
  get(id: string | undefined): Session<T> | undefined {
    if (!id) return undefined;
    const s = this.sessions.get(id);
    if (!s) return undefined;
    if (this.idle(s)) {
      this.end(s);
      return undefined;
    }
    s.lastSeen = this.now();
    return s;
  }

  /** Ends every session past its idle time, also those nobody asks for again, and returns the live ones (F-188). */
  sweep(): Session<T>[] {
    for (const s of [...this.sessions.values()]) if (this.idle(s)) this.end(s);
    return [...this.sessions.values()];
  }

  /** Moves a session to a new id (after login, against session fixation). */
  rotate(s: Session<T>): Session<T> {
    this.sessions.delete(s.id);
    const next = { ...s, id: randomBytes(32).toString("base64url"), lastSeen: this.now() };
    this.sessions.set(next.id, next);
    return next;
  }

  delete(id: string): void {
    const s = this.sessions.get(id);
    if (s) this.end(s);
  }

  get size(): number {
    return this.sessions.size;
  }

  private idle(s: Session<T>): boolean {
    return this.now() - s.lastSeen > this.idleMs;
  }

  private end(s: Session<T>): void {
    this.sessions.delete(s.id);
    for (const fn of this.ended) fn(s);
  }
}

/** One cookie's value from a Cookie header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(";") ?? []) {
    const i = part.indexOf("=");
    if (i <= 0 || part.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}
