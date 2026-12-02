// History as a table (kit v0.5.1, from the fourth app's UX step): the day headers, the time, and which version a restore
// brought back (public/assets/history-table.js, the pure parts). Synthetic data only.
import { describe, expect, it } from "vitest";
import { dayLabel, restoredFrom, timeLabel } from "../public/assets/history-table.js";

const LABELS = { today: "Today", yesterday: "Yesterday" };
const NOW = new Date(2026, 10, 11, 15, 0); // Wed 11 Nov 2026, 15:00 local

describe("History's days and times", () => {
  it("reads a save of today or yesterday as Today or Yesterday, an older one as its weekday and date", () => {
    expect(dayLabel(new Date(2026, 10, 11, 9, 12).toISOString(), LABELS, "en-GB", NOW)).toBe("Today");
    expect(dayLabel(new Date(2026, 10, 10, 23, 59).toISOString(), LABELS, "en-GB", NOW)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 10, 9, 10, 19).toISOString(), LABELS, "en-GB", NOW)).toBe("Mon 9 Nov 2026");
    expect(dayLabel(null, LABELS, "en-GB", NOW)).toBe("");
  });
  it("writes the time of day on 24 hours", () => {
    expect(timeLabel(new Date(2026, 10, 9, 9, 5).toISOString())).toBe("09:05");
    expect(timeLabel(new Date(2026, 10, 9, 16, 40).toISOString())).toBe("16:40");
  });
});

describe("a restore's version", () => {
  it("is the newest older version with the same state; none when no older version has it", () => {
    const entries = [{ v: "d", s: 1 }, { v: "c", s: 2 }, { v: "b", s: 1 }, { v: "a", s: 1 }];
    const same = (x: { s: number }, y: { s: number }) => x.s === y.s;
    expect(restoredFrom(entries, 0, same)?.v).toBe("b");
    expect(restoredFrom(entries, 1, same)).toBeNull();
  });
});
