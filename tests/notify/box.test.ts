// notify's box and its two ways in (notify/src/box.ts, calls.ts; ADR 0082), against Node's own
// SQLite behind a Durable Object's `exec`: its key made once; devices kept, 5 for each `to` and
// 1,000 for an app; alerts set, rung by the alarm on time, moved or dropped, 10 pushes a wake;
// gone and idle devices dropped by themselves; and a page that reaches only its own phone.
import { describe, expect, it } from "vitest";
import type { Alert } from "../../notify/src/api.ts";
import { alertOf, IDLE_MS, MOST, noteOf } from "../../notify/src/box.ts";
import { browser, pushService } from "./browser.ts";
import { localBox } from "./local.ts";

const SITE = "https://focus.example.workers.dev";
const alert = (more: Partial<Alert> = {}): Alert => ({
  title: "Focus done",
  body: "30 min of study",
  url: `${SITE}/`,
  tag: "focus-end",
  ...more,
});
const MIN = 60_000;

/** A box whose pushes reach a test's push service, and a browser to read them. */
async function setUp(status = 201) {
  const service = pushService(status);
  const l = localBox("playground", {
    fetch: async (input, init) =>
      (await service.take(input, init)) ?? new Response(null, { status: 599 }),
  });
  return { ...l, service, phone: await browser() };
}

describe("the key", () => {
  it("is made the first time it's asked for, then kept", async () => {
    const t = await setUp();
    const one = await t.notify.key();
    const two = await t.page.key();
    expect(one.ok && Buffer.from(one.key, "base64url")).toHaveLength(65);
    expect(two).toEqual(one);
    // In the box's own SQL, and nowhere in a log.
    const kept = t.sql.db.prepare("SELECT v FROM meta WHERE k = 'key'").all();
    expect(kept).toHaveLength(1);
    expect(t.t.logs.join("")).not.toContain('"d"');
  });

  it("each app's box has its own", async () => {
    const [a, b] = [localBox("a"), localBox("b")];
    expect(await a.notify.key()).not.toEqual(await b.notify.key());
  });
});

describe("devices", () => {
  it("keeps a device once, and a sixth for one `to` replaces the oldest", async () => {
    const t = await setUp();
    for (const n of [1, 2, 3, 4, 5, 6]) {
      t.t.now += MIN;
      const b = await browser(`https://fcm.googleapis.com/fcm/send/d${n}`);
      const r = await t.notify.save("me", b.subscription);
      expect(r.ok).toBe(true);
    }
    const r = await t.notify.list("me");
    expect(r.ok && r.devices).toHaveLength(MOST.devices);
    expect(r.ok && r.devices.map((d) => d.since)).toEqual(
      [2, 3, 4, 5, 6].map((n) => t.t.now - (6 - n) * MIN),
    );
    // Each with a short id and its push service, never its address.
    expect(JSON.stringify(r)).not.toContain("fcm.googleapis.com");
    expect(r.ok && r.devices[0]?.id).toMatch(/^[0-9a-f]{8}$/);
  });

  it("refuses what isn't a subscription on a known push service", async () => {
    const t = await setUp();
    const evil = await browser("https://evil.example.com/push/1");
    for (const bad of [evil.subscription, "x", null, {}])
      expect(await t.notify.save("me", bad)).toEqual({
        ok: false,
        why: "that isn't a subscription on a push service notify sends to",
      });
    expect(await t.notify.save("Not a chat!", t.phone.subscription)).toMatchObject({ ok: false });
  });

  it("keeps 1,000 devices for an app: a new one past that is refused, one saved already is kept", async () => {
    const t = await setUp();
    const insert = t.sql.db.prepare(
      "INSERT INTO devices (who, id, way, endpoint, p256dh, auth, since, seen) VALUES (?, ?, 'web', ?, 'k', 'a', ?, ?)",
    );
    for (let i = 0; i < MOST.appDevices - 1; i++)
      insert.run(`p${i}`, `id${i}`, `https://fcm.googleapis.com/fcm/send/x${i}`, t.t.now, t.t.now);
    expect((await t.page.save(t.phone.subscription)).ok).toBe(true);
    const late = await browser("https://fcm.googleapis.com/fcm/send/late");
    const refused = await t.page.save(late.subscription);
    expect(refused).toMatchObject({ ok: false, why: expect.stringContaining("1,000 devices") });
    expect((await t.page.save(t.phone.subscription)).ok).toBe(true);
    // A device idle for 90 days makes room by itself.
    t.sql.db.prepare("UPDATE devices SET seen = ? WHERE who = 'p0'").run(t.t.now - IDLE_MS - 1);
    expect((await t.page.save(late.subscription)).ok).toBe(true);
    expect(t.t.logs.some((l) => l.includes('"notify.refused"'))).toBe(true);
  });

  it("turns one device off by its address, or all of a `to`'s devices and alerts", async () => {
    const t = await setUp();
    const other = await browser("https://web.push.apple.com/QGxyz");
    await t.notify.save("me", t.phone.subscription);
    await t.notify.save("me", other.subscription);
    await t.notify.at("me", alert(), { at: t.t.now + MIN });
    const one = await t.notify.off("me", other.subscription.endpoint);
    expect(one.ok && one.devices.map((d) => d.service)).toEqual(["Google"]);
    const all = await t.notify.off("me");
    expect(all).toEqual({ ok: true, devices: [] });
    expect(await t.notify.list("me")).toEqual({ ok: true, devices: [], alerts: [] });
    expect(t.t.alarm).toBeUndefined();
  });
});

describe("send", () => {
  it("rings each device of `to` at once, encrypted for each, and says how each push service answered", async () => {
    const t = await setUp();
    await t.notify.save("me", t.phone.subscription);
    const r = await t.notify.send("me", alert({ tag: "t12", renotify: true, lang: "en" }));
    expect(r).toEqual({ ok: true, sent: 1, gone: 0, failed: 0, answers: ["Google 201"] });
    const [got] = t.service.got;
    expect(got?.headers.get("urgency")).toBe("high");
    expect(got?.headers.get("topic")).toBe("t12");
    expect(JSON.parse(await t.phone.read(got?.body as Uint8Array))).toEqual({
      web_push: 8030,
      notification: {
        title: "Focus done",
        body: "30 min of study",
        navigate: `${SITE}/`,
        tag: "t12",
        renotify: true,
        lang: "en",
      },
    });
    // Signed as the app's own site, where a tap goes.
    const jwt = /vapid t=([^,]+)/.exec(got?.headers.get("authorization") ?? "")?.[1] ?? "";
    expect(JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString()).sub).toBe(SITE);
    // To nobody: nothing sent, and ok.
    expect(await t.notify.send("nobody", alert())).toEqual({
      ok: true,
      sent: 0,
      gone: 0,
      failed: 0,
      answers: [],
    });
  });

  it("drops a device its push service calls gone, and counts one that failed", async () => {
    const t = await setUp(410);
    await t.notify.save("me", t.phone.subscription);
    expect(await t.notify.send("me", alert())).toMatchObject({ ok: true, gone: 1 });
    expect(await t.notify.list("me")).toEqual({ ok: true, devices: [], alerts: [] });
    t.service.status = 500;
    await t.notify.save("me", t.phone.subscription);
    expect(await t.notify.send("me", alert())).toMatchObject({ ok: true, failed: 1 });
    const kept = await t.notify.list("me");
    expect(kept.ok && kept.devices).toHaveLength(1);
    // The log says counts and answers, never the words or the address.
    const logs = t.t.logs.join("\n");
    expect(logs).toContain('"Google 500"');
    for (const secret of ["Focus done", "30 min", "fcm.googleapis.com", "abc123"])
      expect(logs).not.toContain(secret);
  });

  it("refuses an alert that doesn't read, saying why", async () => {
    const t = await setUp();
    for (const [bad, why] of [
      [{ ...alert(), title: "" }, "`title` is 1 to 100 characters"],
      [{ ...alert(), url: "http://focus.example/" }, "`url` is an https address, where a tap goes"],
      [{ ...alert(), url: undefined }, "`url` is an https address, where a tap goes"],
      [{ ...alert(), icon: "javascript:alert(1)" }, "`icon` is an https address"],
      [{ ...alert(), tag: "a b" }, "`tag` is 64 letters, digits, _ . : or - at most"],
      [
        { ...alert(), buttons: [1, 2, 3].map((n) => ({ id: `b${n}`, title: "x" })) },
        "`buttons` are 2 at most",
      ],
      [{ ...alert(), buttons: [{ id: "Snooze!", title: "x" }] }, expect.stringContaining("button")],
      [{ ...alert(), body: "x".repeat(301) }, "`body` is 300 characters at most"],
    ] as const)
      expect(await t.notify.send("me", bad as Alert)).toEqual({ ok: false, why });
  });
});

describe("what an alert shows", () => {
  it("copies only what it knows; silent wins over renotify; buttons make the app's worker show it", () => {
    const a = alertOf({
      ...alert(),
      silent: true,
      icon: `${SITE}/icon-192.png`,
      badge: `${SITE}/badge.png`,
      buttons: [
        { id: "snooze", title: "Snooze 5 min" },
        { id: "open", title: "Open", url: `${SITE}/x` },
      ],
      extra: "dropped",
    }) as Alert;
    expect(a).not.toHaveProperty("extra");
    const n = noteOf(a, "focus-end");
    expect(n.notification).toMatchObject({
      silent: true,
      renotify: false,
      icon: `${SITE}/icon-192.png`,
    });
    expect(n.notification.actions).toEqual([
      { action: "snooze", title: "Snooze 5 min" },
      { action: "open", title: "Open", navigate: `${SITE}/x` },
    ]);
    expect(n.mutable).toBe(true);
    expect(noteOf(alertOf(alert()) as Alert, "x").mutable).toBeUndefined();
  });
});

describe("at, cancel and the alarm", () => {
  it("sets an alert, arms the alarm for it, and rings it on time, once", async () => {
    const t = await setUp();
    const at = t.t.now + 30 * MIN;
    const set = await t.page.at(t.phone.subscription, alert(), { at });
    expect(set).toEqual({ ok: true, tag: "focus-end", next: at });
    expect(t.t.alarm).toBe(at);
    // Early: nothing rings.
    t.t.now = at - 1;
    await t.box.wake();
    expect(t.service.got).toHaveLength(0);
    t.t.now = at + 2_000;
    await t.box.wake();
    expect(t.service.got).toHaveLength(1);
    expect(
      JSON.parse(await t.phone.read(t.service.got[0]?.body as Uint8Array)).notification.title,
    ).toBe("Focus done");
    // A one-off goes once it rang, and the alarm with it.
    expect(t.t.alarm).toBeUndefined();
    const left = await t.page.list(t.phone.subscription);
    expect(left.ok && left.alerts).toEqual([]);
    await t.box.wake();
    expect(t.service.got).toHaveLength(1);
    expect(t.t.logs.at(-1)).toContain('"notify.woke"');
  });

  it("the same tag replaces an alert; another tag adds one, 20 at most for one phone", async () => {
    const t = await setUp();
    await t.page.at(t.phone.subscription, alert(), { at: t.t.now + 30 * MIN });
    await t.page.at(t.phone.subscription, alert(), { at: t.t.now + 60 * MIN });
    let l = await t.page.list(t.phone.subscription);
    expect(l.ok && l.alerts).toEqual([
      { tag: "focus-end", title: "Focus done", next: t.t.now + 60 * MIN, repeats: false },
    ]);
    expect(t.t.alarm).toBe(t.t.now + 60 * MIN);
    for (let i = 1; i < MOST.alerts; i++)
      expect(
        (await t.page.at(t.phone.subscription, alert({ tag: `x${i}` }), { at: t.t.now + i * MIN }))
          .ok,
      ).toBe(true);
    expect(t.t.alarm).toBe(t.t.now + MIN);
    expect(
      await t.page.at(t.phone.subscription, alert({ tag: "one-more" }), { at: t.t.now + MIN }),
    ).toEqual({
      ok: false,
      why: "20 alerts are set already, the most: cancel one",
    });
    // No tag: notify makes one, and says it.
    await t.page.cancel(t.phone.subscription, "x1");
    const made = await t.page.at(
      t.phone.subscription,
      { ...alert(), tag: undefined },
      { at: t.t.now + MIN },
    );
    expect(made.ok && made.tag).toMatch(/^a[0-9a-f]{12}$/);
    l = await t.page.list(t.phone.subscription);
    expect(l.ok && l.alerts).toHaveLength(MOST.alerts);
  });

  it("cancels one alert by its tag, or all; the alarm follows", async () => {
    const t = await setUp();
    const s = t.phone.subscription;
    await t.page.at(s, alert({ tag: "a" }), { at: t.t.now + 10 * MIN });
    await t.page.at(s, alert({ tag: "b" }), { at: t.t.now + 20 * MIN });
    expect(await t.page.cancel(s, "a")).toEqual({ ok: true, cancelled: 1 });
    expect(t.t.alarm).toBe(t.t.now + 20 * MIN);
    // Cancelled already, or rung: nothing to cancel, and ok.
    expect(await t.page.cancel(s, "a")).toEqual({ ok: true, cancelled: 0 });
    expect(await t.page.cancel(s)).toEqual({ ok: true, cancelled: 1 });
    expect(t.t.alarm).toBeUndefined();
  });

  it("a repeating alert rings at its time in its zone, then moves to its next day", async () => {
    const t = await setUp();
    // Thursday 26 November 2026, 10:00 UTC; 07:30 in India is 02:00 UTC.
    const w = { time: "07:30", days: [1, 3, 5], zone: "Asia/Kolkata" };
    const set = await t.page.at(t.phone.subscription, alert({ tag: "study" }), w);
    const fri = Date.parse("2026-11-27T02:00:00Z");
    expect(set).toEqual({ ok: true, tag: "study", next: fri });
    t.t.now = fri + 1_000;
    await t.box.wake();
    expect(t.service.got).toHaveLength(1);
    const mon = Date.parse("2026-11-30T02:00:00Z");
    expect(t.t.alarm).toBe(mon);
    const l = await t.page.list(t.phone.subscription);
    expect(l.ok && l.alerts).toEqual([
      { tag: "study", title: "Focus done", next: mon, repeats: true },
    ]);
  });

  it("an alert over an hour late doesn't ring: a one-off goes, a repeating one moves on", async () => {
    const t = await setUp();
    const s = t.phone.subscription;
    await t.page.at(s, alert({ tag: "once" }), { at: t.t.now + MIN });
    await t.page.at(s, alert({ tag: "daily" }), { time: "10:01", zone: "UTC" });
    t.t.now += 2 * 3_600_000;
    await t.box.wake();
    expect(t.service.got).toHaveLength(0);
    const l = await t.page.list(s);
    expect(l.ok && l.alerts.map((a) => [a.tag, new Date(a.next).toISOString()])).toEqual([
      ["daily", "2026-11-27T10:01:00.000Z"],
    ]);
    expect(t.t.logs.at(-1)).toContain('"late":2');
  });

  it("sends 10 pushes a wake at most, and wakes again at once for the rest", async () => {
    const t = await setUp();
    const n = MOST.pushes * 2 + 5;
    const phones = await Promise.all(
      Array.from({ length: n }, (_, i) => browser(`https://fcm.googleapis.com/fcm/send/p${i}`)),
    );
    for (const p of phones) await t.page.at(p.subscription, alert(), { at: t.t.now + MIN });
    t.t.now += 2 * MIN;
    await t.box.wake();
    expect(t.service.got).toHaveLength(MOST.pushes);
    expect(t.t.alarm).toBe(t.t.now);
    await t.box.wake();
    expect(t.service.got).toHaveLength(MOST.pushes * 2);
    await t.box.wake();
    expect(t.service.got).toHaveLength(n);
    expect(t.t.alarm).toBeUndefined();
  });

  it("a phone that went gone takes its alerts with it; an idle one goes after 90 days", async () => {
    const t = await setUp(410);
    const s = t.phone.subscription;
    await t.page.at(s, alert({ tag: "a" }), { at: t.t.now + MIN });
    await t.page.at(s, alert({ tag: "b" }), { at: t.t.now + 10 * MIN });
    t.t.now += 2 * MIN;
    await t.box.wake();
    expect(await t.page.list(s)).toEqual({ ok: true, devices: [], alerts: [] });
    expect(t.t.alarm).toBeUndefined();
    // Idle: saved, never pushed to, and not saved again for 90 days.
    const u = await setUp();
    await u.page.at(u.phone.subscription, alert(), { time: "07:00", zone: "UTC", days: [7] });
    u.t.now += IDLE_MS + MIN;
    await u.box.wake();
    const gone = await u.box.list("anyone");
    expect(gone).toEqual({ ok: true, devices: [], alerts: [] });
    expect(u.sql.db.prepare("SELECT COUNT(*) AS n FROM devices").get()).toEqual({ n: 0 });
  });

  it("refuses a time that doesn't read, and `to` with no device (Notify)", async () => {
    const t = await setUp();
    expect(await t.page.at(t.phone.subscription, alert(), { time: "7:30", zone: "UTC" })).toEqual({
      ok: false,
      why: "`time` is HH:MM, as 07:30",
    });
    expect(await t.notify.at("me", alert(), { at: t.t.now + MIN })).toEqual({
      ok: false,
      why: "there's no device to ring",
    });
  });
});

describe("Page: a page alerts only its own phone (ADR 0082 §3)", () => {
  it("can't list, change or cancel another phone's alerts, nor reach it by any call", async () => {
    const t = await setUp();
    const stranger = await browser("https://web.push.apple.com/stranger");
    await t.page.at(t.phone.subscription, alert({ tag: "mine" }), { at: t.t.now + 30 * MIN });
    // The stranger's page sees only its own phone.
    expect(await t.page.list(stranger.subscription)).toEqual({ ok: true, devices: [], alerts: [] });
    expect(await t.page.cancel(stranger.subscription, "mine")).toEqual({ ok: true, cancelled: 0 });
    expect(await t.page.cancel(stranger.subscription)).toEqual({ ok: true, cancelled: 0 });
    // The same tag on its phone is its own alert, not a change to mine.
    await t.page.at(stranger.subscription, alert({ tag: "mine", title: "Theirs" }), {
      at: t.t.now + 5 * MIN,
    });
    expect(await t.page.off(stranger.subscription)).toEqual({ ok: true, devices: [] });
    const mine = await t.page.list(t.phone.subscription);
    expect(mine.ok && mine.alerts).toEqual([
      { tag: "mine", title: "Focus done", next: t.t.now + 30 * MIN, repeats: false },
    ]);
    // Mine rings on my phone only.
    t.t.now += 31 * MIN;
    await t.box.wake();
    expect(t.service.got.map((g) => g.url)).toEqual([t.phone.subscription.endpoint]);
  });

  it("has no send, and no call that takes a `to`", () => {
    const { page } = localBox();
    expect(Object.keys(page).sort()).toEqual(["at", "cancel", "key", "list", "off", "save"]);
    expect("send" in page).toBe(false);
  });

  it("refuses what isn't a subscription, before it reaches the box", async () => {
    const t = await setUp();
    for (const call of [
      () => t.page.save("nope"),
      () => t.page.off({ endpoint: "https://evil.example.com/x" }),
      () => t.page.at(null, alert(), { at: t.t.now + MIN }),
      () => t.page.cancel({}, "x"),
      () => t.page.list(undefined),
    ])
      expect(await call()).toEqual({
        ok: false,
        why: "that isn't a subscription on a push service notify sends to",
      });
  });
});
