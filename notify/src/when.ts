// When an alert rings next (ADR 0082 §3, "When"): once at a time, or on days at a local time in a
// zone, worked out in that zone so it keeps local time through a change of summer time. A time
// that doesn't exist that day (clocks forward) rings at the first minute after the gap; a time
// that comes twice (clocks back) rings once, the first time. Plain web code: Intl alone.
import type { When } from "./api.ts";

/** The furthest ahead an alert may be set. */
export const MOST_AHEAD_MS = 366 * 86_400_000;
/** An alert more late than this (an outage, a retry) doesn't ring: a one-off is dropped. */
export const LATE_MS = 3_600_000;

const MINUTE = 60_000;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A zone's clock, read: one formatter per zone, kept. */
const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string): Intl.DateTimeFormat | undefined {
  let f = clocks.get(zone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      return undefined;
    }
    clocks.set(zone, f);
  }
  return f;
}

/** What a zone's clock says at `t`, as if that wall time were UTC (ms). */
function wall(f: Intl.DateTimeFormat, t: number): number {
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(t)) if (x.type !== "literal") p[x.type] = Number(x.value);
  return Date.UTC(
    p.year ?? 0,
    (p.month ?? 1) - 1,
    p.day ?? 1,
    p.hour ?? 0,
    p.minute ?? 0,
    p.second,
  );
}

/**
 * The first moment whose wall time in the zone is `target` (a wall time as UTC ms) or later:
 * exactly it when it exists, its earlier one when it comes twice, the gap's end when it doesn't.
 */
function instantOf(f: Intl.DateTimeFormat, target: number): number {
  // A zone is at most 14 hours from UTC, and changes by at most a few hours at once.
  const offsets = [target - 14 * 3_600_000, target + 14 * 3_600_000].map((t) => wall(f, t) - t);
  const fits = offsets.map((o) => target - o).filter((t) => wall(f, t) === target);
  if (fits.length) return Math.min(...fits);
  // A gap: search by the minute between the two readings for the first wall time past it.
  let lo = Math.min(...offsets.map((o) => target - o));
  let hi = Math.max(...offsets.map((o) => target - o));
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / 2 / MINUTE) * MINUTE;
    if (wall(f, mid) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** What's wrong with a `when`, in plain words; undefined when it reads. */
export function whenProblem(when: unknown, now: number): string | undefined {
  const w = when && typeof when === "object" ? (when as Record<string, unknown>) : undefined;
  if (!w) return "`when` is { at } or { time, days, zone }";
  if ("at" in w) {
    if (typeof w.at !== "number" || !Number.isSafeInteger(w.at)) return "`at` is a time in ms";
    if (w.at > now + MOST_AHEAD_MS) return "an alert can be set up to a year ahead";
    if (w.at < now - LATE_MS) return "that time has passed";
    return undefined;
  }
  if (typeof w.time !== "string" || !TIME.test(w.time)) return "`time` is HH:MM, as 07:30";
  if (typeof w.zone !== "string" || w.zone.length > 64 || !clock(w.zone))
    return "`zone` is a time zone, as Asia/Kolkata";
  if (
    w.days !== undefined &&
    (!Array.isArray(w.days) ||
      w.days.length > 7 ||
      !w.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7))
  )
    return "`days` are 1 (Monday) to 7 (Sunday)";
  return undefined;
}

/**
 * The next time a `when` rings after `after` (ms): a one-off's own time; a repeating one's next day
 * and time in its zone. A `when` that doesn't read (whenProblem) is never.
 */
export function nextAfter(when: When, after: number): number | undefined {
  if ("at" in when) return when.at;
  const f = clock(when.zone);
  const m = TIME.exec(when.time);
  if (!f || !m) return undefined;
  const days = when.days?.length ? new Set(when.days) : undefined;
  const today = new Date(wall(f, after));
  // Today, and each day for a week and a day: the first on a day it rings, past `after`.
  for (let k = 0; k <= 8; k++) {
    const d = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + k),
    );
    const weekday = ((d.getUTCDay() + 6) % 7) + 1;
    if (days && !days.has(weekday)) continue;
    const t = instantOf(f, d.getTime() + Number(m[1]) * 3_600_000 + Number(m[2]) * MINUTE);
    if (t > after) return t;
  }
  return undefined;
}
