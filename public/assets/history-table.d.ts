// Types for history-table.js (kit v0.5.1): the pure parts the tests import, and the table the views draw
export declare function dayLabel(iso: string | null | undefined, labels: { today: string; yesterday: string }, locale?: string, now?: Date): string;
export declare function timeLabel(iso: string | null | undefined, locale?: string): string;
export declare function restoredFrom<T>(entries: T[], i: number, same: (a: T, b: T) => boolean): T | null;
export declare function historyTableHtml(rows: { id: string; at: string | null; what: string; who?: string; now?: boolean; detail?: string }[], open: string | null, labels: Record<string, string>, locale?: string): string;
export declare function wireHistoryTable(box: unknown, open: () => string | null, toggle: (id: string | null) => void): void;
