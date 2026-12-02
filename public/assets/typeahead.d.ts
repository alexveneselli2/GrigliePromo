// Types of public/assets/typeahead.js, for the server and the tests (kit v0.5)
export interface Indexed<T> {
  item: T;
  n: string;
  w: string[];
  x: string[];
}
export function norm(s: unknown): string;
export function indexList<T>(list: T[], opts?: { name?: (item: T) => unknown; extra?: (item: T) => unknown }): Indexed<T>[];
export function typeahead<T>(index: Indexed<T>[], q: unknown, opts?: { limit?: number; exclude?: (item: T) => boolean; exact?: (typed: string, item: T) => boolean }): T[];
