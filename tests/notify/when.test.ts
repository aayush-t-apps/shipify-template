// When an alert rings next (notify/src/when.ts, ADR 0082 §3): once at a time; on days at a local
// time in a zone, kept local through summer time; a time that doesn't exist rings at the gap's end,
// one that comes twice rings the first time; and what doesn't read, said in plain words.
import { describe, expect, it } from "vitest";
import { nextAfter, whenProblem } from "../../notify/src/when.ts";

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

describe("nextAfter", () => {
  it("a one-off is its own time", () => {
    expect(nextAfter({ at: 1_800_000_000_000 }, 0)).toBe(1_800_000_000_000);
  });

  it("every day at a local time: today's when it's still ahead, else tomorrow's", () => {
    const w = { time: "07:30", zone: "Asia/Kolkata" };
    // 07:30 in India is 02:00 UTC.
    expect(iso(nextAfter(w, at("2026-11-26T01:00:00Z")))).toBe("2026-11-26T02:00:00.000Z");
    expect(iso(nextAfter(w, at("2026-11-26T02:00:00Z")))).toBe("2026-11-27T02:00:00.000Z");
    expect(iso(nextAfter(w, at("2026-11-26T20:00:00Z")))).toBe("2026-11-27T02:00:00.000Z");
  });

  it("on the days picked, 1 Monday to 7 Sunday, in the zone's own calendar", () => {
    // Thursday 26 November 2026, 08:00 in India.
    const thu = at("2026-11-26T02:30:00Z");
    const mwf = { time: "07:30", days: [1, 3, 5], zone: "Asia/Kolkata" };
    expect(iso(nextAfter(mwf, thu))).toBe("2026-11-27T02:00:00.000Z");
    const sun = { time: "07:30", days: [7], zone: "Asia/Kolkata" };
    expect(iso(nextAfter(sun, thu))).toBe("2026-11-29T02:00:00.000Z");
    // Thursday itself, a week on: today's time has passed.
    const thursdays = { time: "07:30", days: [4], zone: "Asia/Kolkata" };
    expect(iso(nextAfter(thursdays, thu))).toBe("2026-12-03T02:00:00.000Z");
    // 23:30 in Los Angeles on a Friday is Saturday in UTC: the zone's day counts.
    const fri = { time: "23:30", days: [5], zone: "America/Los_Angeles" };
    expect(iso(nextAfter(fri, thu))).toBe("2026-11-28T07:30:00.000Z");
  });

  it("keeps local time through summer time, each side", () => {
    const w = { time: "07:30", zone: "Europe/London" };
    // Before the clocks go forward on Sunday 29 March 2026, 07:30 is 07:30 UTC; after, 06:30.
    expect(iso(nextAfter(w, at("2026-03-28T08:00:00Z")))).toBe("2026-03-29T06:30:00.000Z");
    expect(iso(nextAfter(w, at("2026-03-29T08:00:00Z")))).toBe("2026-03-30T06:30:00.000Z");
    // And back on Sunday 25 October 2026.
    expect(iso(nextAfter(w, at("2026-10-24T08:00:00Z")))).toBe("2026-10-25T07:30:00.000Z");
  });

  it("a time that doesn't exist that day rings at the first minute after the gap", () => {
    // London: 01:00 → 02:00 on 29 March 2026, so 01:30 is the gap; 02:00 BST is 01:00 UTC.
    const london = { time: "01:30", zone: "Europe/London" };
    expect(iso(nextAfter(london, at("2026-03-28T12:00:00Z")))).toBe("2026-03-29T01:00:00.000Z");
    // New York: 02:00 → 03:00 on 8 March 2026; 03:00 EDT is 07:00 UTC.
    const ny = { time: "02:30", zone: "America/New_York" };
    expect(iso(nextAfter(ny, at("2026-03-07T12:00:00Z")))).toBe("2026-03-08T07:00:00.000Z");
  });

  it("a time that comes twice rings once, the first time", () => {
    // London: 02:00 → 01:00 on 25 October 2026, so 01:30 comes twice: first at 00:30 UTC.
    const w = { time: "01:30", zone: "Europe/London" };
    const first = nextAfter(w, at("2026-10-24T12:00:00Z"));
    expect(iso(first)).toBe("2026-10-25T00:30:00.000Z");
    // After it rang, the next is the next day's, not the second 01:30.
    expect(iso(nextAfter(w, first as number))).toBe("2026-10-26T01:30:00.000Z");
  });
});

describe("whenProblem", () => {
  const now = at("2026-11-26T10:00:00Z");

  it("takes a one-off up to a year ahead, or late by an hour at most, and days at a time in a zone", () => {
    for (const ok of [
      { at: now + 60_000 },
      { at: now - 30 * 60_000 },
      { at: now + 365 * 86_400_000 },
      { time: "00:00", zone: "UTC" },
      { time: "23:59", days: [1, 7], zone: "Asia/Kolkata" },
      { time: "07:30", days: [], zone: "America/Sao_Paulo" },
    ])
      expect(whenProblem(ok, now), JSON.stringify(ok)).toBeUndefined();
  });

  it("says what's wrong with any other", () => {
    for (const [bad, why] of [
      [null, "`when` is { at } or { time, days, zone }"],
      [{ at: "soon" }, "`at` is a time in ms"],
      [{ at: now + 400 * 86_400_000 }, "an alert can be set up to a year ahead"],
      [{ at: now - 2 * 3_600_000 }, "that time has passed"],
      [{ time: "7:30", zone: "UTC" }, "`time` is HH:MM, as 07:30"],
      [{ time: "24:00", zone: "UTC" }, "`time` is HH:MM, as 07:30"],
      [{ time: "07:30", zone: "Mars/Olympus" }, "`zone` is a time zone, as Asia/Kolkata"],
      [{ time: "07:30" }, "`zone` is a time zone, as Asia/Kolkata"],
      [{ time: "07:30", days: [0], zone: "UTC" }, "`days` are 1 (Monday) to 7 (Sunday)"],
      [{ time: "07:30", days: "mon", zone: "UTC" }, "`days` are 1 (Monday) to 7 (Sunday)"],
    ] as const)
      expect(whenProblem(bad, now), JSON.stringify(bad)).toBe(why);
  });
});
