// An app's box (ADR 0082 §2, §4, §9): its key, its devices, its alerts and one alarm, set for the
// next alert due. It wakes only then, sends what's due (10 pushes at most a wake), and sets the
// alarm for the next one. Its limits and clean-up are its own: 5 devices and 20 alerts for each
// `who`, 1,000 devices for the app, an alert over an hour late doesn't ring, a device its push
// service calls gone goes at once, and one idle for 90 days goes at the next wake or save. A log
// line says counts and push services' answers, never an alert's words or a device's address.
// Plain web code: the Durable Object (index.ts) hands it its SQL, its alarm and the outside world,
// and the tests Node's own SQLite.
import type {
  Alert,
  AlertSeen,
  Cancelled,
  Devices,
  DeviceSeen,
  Key,
  Listed,
  Refused,
  Scheduled,
  Sent,
  When,
} from "./api.ts";
import {
  type Device,
  deviceOf,
  MOST_PLAIN,
  newKey,
  type Note,
  publicKey,
  type Rung,
  ring,
  serviceOf,
} from "./out/webpush.ts";
import { LATE_MS, nextAfter, whenProblem } from "./when.ts";

/** SQLite, as a Durable Object's `ctx.storage.sql` has it. */
export interface Sql {
  exec(query: string, ...bindings: (string | number | null)[]): { toArray(): unknown[] };
}

/** What the box needs from outside: the clock, the network, its one alarm, and the log. */
export interface Outside {
  now: () => number;
  fetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** The object's alarm, set for a time, or none. */
  alarm: (at: number | undefined) => Promise<void> | void;
  write: (line: string) => void;
}

/**
 * The limits (ADR 0082 §9): constants, not settings. 10 pushes a wake, not the ADR's 20: measured
 * in workerd on a Raspberry Pi 4, 20 took about 35 ms, and a wake must stay well inside the free
 * plan's 10 ms of CPU on Cloudflare's faster machines.
 */
export const MOST = { devices: 5, alerts: 20, appDevices: 1_000, pushes: 10 } as const;
/** A device that took no push and wasn't saved again in this long is dropped. */
export const IDLE_MS = 90 * 86_400_000;
const DAY_MS = 86_400_000;

/** A box's calls, each for one `who`: a chat, or a page's phone (calls.ts makes it). */
export interface BoxCalls {
  key(): Promise<Key>;
  save(who: string, subscription: unknown): Promise<Devices>;
  off(who: string, endpoint?: string): Promise<Devices>;
  send(who: string, alert: Alert): Promise<Sent>;
  /** With `keep`, a subscription saved for `who` first, so a page sets an alert in one call. */
  at(who: string, alert: Alert, when: When, keep?: unknown): Promise<Scheduled>;
  cancel(who: string, tag?: string): Promise<Cancelled>;
  list(who: string): Promise<Listed>;
}

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)",
  // A device: whose, its id (its address's SHA-256), its way out, its keys, since and last seen.
  `CREATE TABLE IF NOT EXISTS devices (who TEXT NOT NULL, id TEXT NOT NULL, way TEXT NOT NULL,
    endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, since INTEGER NOT NULL,
    seen INTEGER NOT NULL, PRIMARY KEY (who, id))`,
  // An alert: whose, its tag, what it says, when it rings (its rule), and its next time.
  `CREATE TABLE IF NOT EXISTS alerts (who TEXT NOT NULL, tag TEXT NOT NULL, alert TEXT NOT NULL,
    rule TEXT NOT NULL, next INTEGER NOT NULL, PRIMARY KEY (who, tag))`,
  "CREATE INDEX IF NOT EXISTS alerts_next ON alerts (next)",
];

type DeviceRow = Device & { who: string; id: string; since: number };
type AlertRow = { who: string; tag: string; alert: string; rule: string; next: number };

const no = (why: string): Refused => ({ ok: false, why });
const TAG = /^[A-Za-z0-9_.:-]{1,64}$/;
const BUTTON = /^[a-z0-9-]{1,20}$/;
const LANG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/;

/** A device's id: its address's SHA-256, in hex. */
export async function idOf(endpoint: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** An https address, 500 characters at most, with no user in it. */
function https(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 500) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? v : undefined;
  } catch {
    return undefined;
  }
}

/** An alert as given, checked and copied field by field; or why it doesn't read. */
export function alertOf(v: unknown): Alert | string {
  const a = v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
  if (!a) return "an alert is an object, with a title and a url";
  const text = (x: unknown, most: number) =>
    typeof x === "string" && x.trim() && x.length <= most ? x : undefined;
  const title = text(a.title, 100);
  if (!title) return "`title` is 1 to 100 characters";
  if (a.body !== undefined && !text(a.body, 300)) return "`body` is 300 characters at most";
  if (a.tag !== undefined && (typeof a.tag !== "string" || !TAG.test(a.tag)))
    return "`tag` is 64 letters, digits, _ . : or - at most";
  const url = https(a.url);
  if (!url) return "`url` is an https address, where a tap goes";
  for (const k of ["icon", "badge", "image"] as const)
    if (a[k] !== undefined && !https(a[k])) return `\`${k}\` is an https address`;
  for (const k of ["silent", "renotify"] as const)
    if (a[k] !== undefined && typeof a[k] !== "boolean") return `\`${k}\` is true or false`;
  if (a.lang !== undefined && (typeof a.lang !== "string" || !LANG.test(a.lang)))
    return "`lang` is a language tag, as en";
  const buttons = a.buttons ?? [];
  if (!Array.isArray(buttons) || buttons.length > 2) return "`buttons` are 2 at most";
  const kept: NonNullable<Alert["buttons"]> = [];
  for (const b of buttons) {
    const o = b && typeof b === "object" ? (b as Record<string, unknown>) : {};
    if (typeof o.id !== "string" || !BUTTON.test(o.id) || !text(o.title, 30))
      return "a button has an `id` (a-z, 0-9, -) and a `title` of 30 characters at most";
    if (o.url !== undefined && !https(o.url)) return "a button's `url` is an https address";
    kept.push({ id: o.id, title: String(o.title), ...(o.url ? { url: String(o.url) } : {}) });
  }
  return {
    title,
    url,
    ...(a.body !== undefined ? { body: String(a.body) } : {}),
    ...(a.tag !== undefined ? { tag: String(a.tag) } : {}),
    ...(a.icon !== undefined ? { icon: String(a.icon) } : {}),
    ...(a.badge !== undefined ? { badge: String(a.badge) } : {}),
    ...(a.image !== undefined ? { image: String(a.image) } : {}),
    ...(a.silent !== undefined ? { silent: Boolean(a.silent) } : {}),
    ...(a.renotify !== undefined ? { renotify: Boolean(a.renotify) } : {}),
    ...(a.lang !== undefined ? { lang: String(a.lang) } : {}),
    ...(kept.length ? { buttons: kept } : {}),
  };
}

/**
 * What a device is sent for an alert: the Push API's declarative message. Silent wins over
 * renotify (a browser refuses both). With buttons, the app's service worker shows it, so they act.
 */
export function noteOf(a: Alert, tag: string): Note {
  const n: Note["notification"] = {
    title: a.title,
    ...(a.body ? { body: a.body } : {}),
    navigate: a.url,
    tag,
    renotify: !a.silent && a.renotify !== false,
    ...(a.silent ? { silent: true } : {}),
    ...(a.lang ? { lang: a.lang } : {}),
    ...(a.icon ? { icon: a.icon } : {}),
    ...(a.badge ? { badge: a.badge } : {}),
    ...(a.image ? { image: a.image } : {}),
    ...(a.buttons?.length
      ? {
          actions: a.buttons.map((b) => ({
            action: b.id,
            title: b.title,
            ...(b.url ? { navigate: b.url } : {}),
          })),
        }
      : {}),
  };
  return { web_push: 8030, notification: n, ...(a.buttons?.length ? { mutable: true } : {}) };
}

const tooLong = (a: Alert) =>
  new TextEncoder().encode(JSON.stringify(noteOf(a, a.tag ?? "x".repeat(64)))).length > MOST_PLAIN;
const newTag = () =>
  `a${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

export class Box implements BoxCalls {
  #app = "";
  #key?: string;

  constructor(
    private readonly sql: Sql,
    private readonly out: Outside,
  ) {
    for (const s of SCHEMA) this.sql.exec(s);
  }

  private rows<T>(query: string, ...b: (string | number | null)[]): T[] {
    return this.sql.exec(query, ...b).toArray() as T[];
  }

  private log(event: string, fields: Record<string, unknown>, level = "info") {
    this.out.write(JSON.stringify({ level, event, app: this.app(), ...fields }));
  }

  /** The app this box is for: kept the first time a call names it, for the alarm's log line. */
  app(name?: string): string {
    if (name && name !== this.#app) {
      this.sql.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('app', ?)", name);
      this.#app = name;
    }
    if (!this.#app)
      this.#app = this.rows<{ v: string }>("SELECT v FROM meta WHERE k = 'app'")[0]?.v ?? "";
    return this.#app;
  }

  private refused(why: string, call: string): Refused {
    this.log("notify.refused", { call, why }, "warn");
    return no(why);
  }

  /** The app's private key: made the first time it's asked for, then kept. */
  private async secret(): Promise<string> {
    if (this.#key) return this.#key;
    const read = () => this.rows<{ v: string }>("SELECT v FROM meta WHERE k = 'key'")[0]?.v;
    let k = read();
    if (!k) {
      const made = await newKey();
      // One key, even when two first calls race: the first written stays.
      this.sql.exec("INSERT OR IGNORE INTO meta (k, v) VALUES ('key', ?)", made);
      k = read() ?? made;
    }
    this.#key = k;
    return k;
  }

  async key(): Promise<Key> {
    const key = publicKey(await this.secret());
    return key ? { ok: true, key } : no("the app's key doesn't read");
  }

  private devicesOf(who: string): DeviceRow[] {
    return this.rows<DeviceRow>(
      "SELECT who, id, endpoint, p256dh, auth, since FROM devices WHERE who = ? ORDER BY since, rowid",
      who,
    );
  }

  private seen(who: string): DeviceSeen[] {
    return this.devicesOf(who).map((d) => ({
      id: d.id.slice(0, 8),
      service: serviceOf(d.endpoint) ?? "",
      since: d.since,
    }));
  }

  /** Devices idle for 90 days, and alerts with no device left to ring. */
  private tidy(now: number) {
    this.sql.exec("DELETE FROM devices WHERE seen < ?", now - IDLE_MS);
    this.sql.exec("DELETE FROM alerts WHERE who NOT IN (SELECT who FROM devices)");
  }

  async save(who: string, subscription: unknown): Promise<Devices> {
    const d = deviceOf(subscription);
    if (!d)
      return this.refused("that isn't a subscription on a push service notify sends to", "save");
    const id = await idOf(d.endpoint);
    const now = this.out.now();
    this.tidy(now);
    const had = this.rows<{ p256dh: string; auth: string; seen: number }>(
      "SELECT p256dh, auth, seen FROM devices WHERE who = ? AND id = ?",
      who,
      id,
    )[0];
    if (!had) {
      const n = this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM devices")[0]?.n ?? 0;
      if (n >= MOST.appDevices)
        return this.refused(
          `this app has ${MOST.appDevices.toLocaleString("en")} devices, its most: a device idle for 90 days makes room`,
          "save",
        );
      this.sql.exec(
        "INSERT INTO devices (who, id, way, endpoint, p256dh, auth, since, seen) VALUES (?, ?, 'web', ?, ?, ?, ?, ?)",
        who,
        id,
        d.endpoint,
        d.p256dh,
        d.auth,
        now,
        now,
      );
      // A sixth replaces the oldest.
      this.sql.exec(
        "DELETE FROM devices WHERE who = ? AND id NOT IN (SELECT id FROM devices WHERE who = ? ORDER BY since DESC, rowid DESC LIMIT ?)",
        who,
        who,
        MOST.devices,
      );
    } else if (had.p256dh !== d.p256dh || had.auth !== d.auth)
      this.sql.exec(
        "UPDATE devices SET p256dh = ?, auth = ?, since = ?, seen = ? WHERE who = ? AND id = ?",
        d.p256dh,
        d.auth,
        now,
        now,
        who,
        id,
      );
    // Kept as it is: seen again, written at most once a day.
    else if (had.seen < now - DAY_MS)
      this.sql.exec("UPDATE devices SET seen = ? WHERE who = ? AND id = ?", now, who, id);
    return { ok: true, devices: this.seen(who) };
  }

  /** One device off, by its address; or all of `who`'s, with their alerts. */
  async off(who: string, endpoint?: string): Promise<Devices> {
    if (endpoint === undefined) {
      this.sql.exec("DELETE FROM devices WHERE who = ?", who);
      this.sql.exec("DELETE FROM alerts WHERE who = ?", who);
      await this.arm();
    } else this.sql.exec("DELETE FROM devices WHERE who = ? AND id = ?", who, await idOf(endpoint));
    return { ok: true, devices: this.seen(who) };
  }

  /**
   * One alert to each of these devices, at once: a gone device is dropped (and with the last of
   * `who`'s, its alerts), one that took it is seen. Never throws.
   */
  private async push(devices: DeviceRow[], alert: Alert, tag: string) {
    const key = await this.secret();
    const note = noteOf(alert, tag);
    // Who sends it, for the push service: the app's own site, where a tap goes.
    const subject = new URL(alert.url).origin;
    const rung: Rung[] = await Promise.all(
      devices.map((d) => ring(this.out, key, subject, d, note)),
    );
    const now = this.out.now();
    devices.forEach((d, i) => {
      if (rung[i]?.rung === "gone")
        this.sql.exec("DELETE FROM devices WHERE who = ? AND id = ?", d.who, d.id);
      else if (rung[i]?.rung === "ok")
        this.sql.exec(
          "UPDATE devices SET seen = ? WHERE who = ? AND id = ? AND seen < ?",
          now,
          d.who,
          d.id,
          now - DAY_MS,
        );
    });
    if (rung.some((r) => r.rung === "gone"))
      this.sql.exec("DELETE FROM alerts WHERE who NOT IN (SELECT who FROM devices)");
    const count = (r: Rung["rung"]) => rung.filter((x) => x.rung === r).length;
    return {
      sent: count("ok"),
      gone: count("gone"),
      failed: count("failed"),
      answers: devices.map((d, i) => `${serviceOf(d.endpoint)} ${rung[i]?.why}`),
    };
  }

  async send(who: string, alert: Alert): Promise<Sent> {
    const a = alertOf(alert);
    if (typeof a === "string") return this.refused(a, "send");
    if (tooLong(a)) return this.refused("the alert is too long for a push", "send");
    const devices = this.devicesOf(who);
    if (!devices.length) return { ok: true, sent: 0, gone: 0, failed: 0, answers: [] };
    const r = await this.push(devices, a, a.tag ?? newTag());
    this.log("notify.sent", r, r.failed ? "warn" : "info");
    return { ok: true, ...r };
  }

  async at(who: string, alert: Alert, when: When, keep?: unknown): Promise<Scheduled> {
    const a = alertOf(alert);
    if (typeof a === "string") return this.refused(a, "at");
    const now = this.out.now();
    const problem = whenProblem(when, now);
    if (problem) return this.refused(problem, "at");
    if (tooLong(a)) return this.refused("the alert is too long for a push", "at");
    if (keep !== undefined) {
      const saved = await this.save(who, keep);
      if (!saved.ok) return saved;
    }
    if (!this.devicesOf(who).length) return this.refused("there's no device to ring", "at");
    const tag = a.tag ?? newTag();
    const others = this.rows<{ n: number }>(
      "SELECT COUNT(*) AS n FROM alerts WHERE who = ? AND tag != ?",
      who,
      tag,
    )[0]?.n;
    if ((others ?? 0) >= MOST.alerts)
      return this.refused(`${MOST.alerts} alerts are set already, the most: cancel one`, "at");
    // A one-off at its time (one that's due rings at once); a repeating one at its next.
    const next = nextAfter(when, now);
    if (next === undefined) return this.refused("that time never comes", "at");
    this.sql.exec(
      "INSERT OR REPLACE INTO alerts (who, tag, alert, rule, next) VALUES (?, ?, ?, ?, ?)",
      who,
      tag,
      JSON.stringify({ ...a, tag }),
      JSON.stringify(when),
      next,
    );
    await this.arm();
    return { ok: true, tag, next };
  }

  async cancel(who: string, tag?: string): Promise<Cancelled> {
    const gone =
      tag === undefined
        ? this.rows("DELETE FROM alerts WHERE who = ? RETURNING tag", who)
        : this.rows("DELETE FROM alerts WHERE who = ? AND tag = ? RETURNING tag", who, tag);
    if (gone.length) await this.arm();
    return { ok: true, cancelled: gone.length };
  }

  async list(who: string): Promise<Listed> {
    const alerts: AlertSeen[] = this.rows<AlertRow>(
      "SELECT tag, alert, rule, next FROM alerts WHERE who = ? ORDER BY next",
      who,
    ).map((r) => ({
      tag: r.tag,
      title: (JSON.parse(r.alert) as Alert).title,
      next: r.next,
      repeats: !("at" in (JSON.parse(r.rule) as When)),
    }));
    return { ok: true, devices: this.seen(who), alerts };
  }

  /** The alarm, for the next alert due (now, when more are due already), or none. */
  private async arm(soon?: number) {
    const next = this.rows<{ next: number | null }>("SELECT MIN(next) AS next FROM alerts")[0]
      ?.next;
    await this.out.alarm(soon ?? next ?? undefined);
  }

  /**
   * The alarm rang: each alert due, oldest first, rings on its devices, MOST.pushes at most (more
   * due: the alarm rings again at once). One over an hour late doesn't ring. A one-off goes; a
   * repeating one moves to its next time. One log line.
   */
  async wake(): Promise<void> {
    const now = this.out.now();
    this.tidy(now);
    const due = this.rows<AlertRow>(
      "SELECT who, tag, alert, rule, next FROM alerts WHERE next <= ? ORDER BY next LIMIT ?",
      now,
      MOST.pushes,
    );
    const said = { rang: 0, late: 0, sent: 0, gone: 0, failed: 0, answers: [] as string[] };
    let pushes = 0;
    let more = false;
    for (const r of due) {
      const devices = this.devicesOf(r.who);
      if (pushes && pushes + devices.length > MOST.pushes) {
        more = true;
        break;
      }
      const rule = JSON.parse(r.rule) as When;
      // Its devices went gone while this wake rang another of theirs: nobody is left to ring.
      if (!devices.length) {
        this.sql.exec("DELETE FROM alerts WHERE who = ? AND tag = ?", r.who, r.tag);
        continue;
      }
      if (now - r.next > LATE_MS) said.late++;
      else {
        const got = await this.push(devices, JSON.parse(r.alert) as Alert, r.tag);
        pushes += devices.length;
        said.rang++;
        said.sent += got.sent;
        said.gone += got.gone;
        said.failed += got.failed;
        said.answers.push(...got.answers);
      }
      const next = "at" in rule ? undefined : nextAfter(rule, now);
      if (next === undefined)
        this.sql.exec("DELETE FROM alerts WHERE who = ? AND tag = ?", r.who, r.tag);
      else
        this.sql.exec("UPDATE alerts SET next = ? WHERE who = ? AND tag = ?", next, r.who, r.tag);
    }
    if (due.length === MOST.pushes) more = true;
    await this.arm(more ? now : undefined);
    this.log("notify.woke", { ...said, more }, said.failed ? "warn" : "info");
  }
}
