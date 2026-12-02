// #if OPTION_NOTIFY
// Stack-owned (Shipify; replaced by `ship upgrade`): this app's /api/notify/ (AGENTS.md,
// "Notifications"), against a stand-in for Shipify's notify: a page's own subscription and its
// words reach notify, and nothing else; only from this site's own pages; an alert's addresses are
// this site's; the two scripts it serves read as JavaScript; and sw.js acts on a tap as it says.
import { describe, expect, it } from "vitest";
import { notify, ownAlert } from "../../src/worker/notify";
import { NOTIFY_JS, SW_JS } from "../../src/worker/notify/client";
import { fakeNotify } from "./support/notify";

const SITE = "https://app.example.com";
const phone = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  keys: { p256dh: "x", auth: "y" },
};
const call = (env: object, path: string, body?: unknown, origin = SITE) =>
  notify(
    new Request(`${SITE}/api/notify/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { origin, "content-type": "application/json" },
      ...(body === undefined
        ? {}
        : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
    env,
  );
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

/**
 * notify.js in a stand-in page: the messages its service worker sends it go to `message`.
 */
function page() {
  const heard: ((e: { data: unknown }) => void)[] = [];
  const navigator = {
    serviceWorker: {
      addEventListener: (type: string, f: (e: { data: unknown }) => void) => {
        if (type === "message") heard.push(f);
      },
    },
  };
  const window = {} as { notify: { onTap: (fn: (t: unknown) => void) => () => void } };
  new Function("window", "navigator", NOTIFY_JS)(window, navigator);
  return {
    notify: window.notify,
    message: (data: unknown) => {
      for (const f of heard) f({ data });
    },
  };
}

/**
 * sw.js in a stand-in service worker on SITE: the windows open (each a page's `message`, or none),
 * and its scope. Its posts go to /api/notify/ against `env`. A push and a tap each answer once
 * what they wait for is done.
 */
function serviceWorker(
  env: object,
  windows: string[] = [],
  scope = `${SITE}/`,
  pages: Record<string, (data: unknown) => void> = {},
) {
  const on = new Map<string, (e: object) => void>();
  const focused: string[] = [];
  const opened: string[] = [];
  const posted: [string, unknown][] = [];
  const shown: { tag?: unknown; data?: unknown }[] = [];
  const self = {
    location: new URL(`${SITE}/api/notify/sw.js`),
    addEventListener: (type: string, f: (e: object) => void) => on.set(type, f),
    registration: {
      scope,
      showNotification: async (_title: string, o: { tag?: unknown; data?: unknown }) => {
        shown.push(o);
      },
      pushManager: { getSubscription: async () => ({ toJSON: () => phone }) },
    },
    clients: {
      matchAll: async () =>
        windows.map((url) => ({
          url,
          focus: async () => focused.push(url),
          postMessage: (data: unknown) => {
            posted.push([url, data]);
            pages[url]?.(data);
          },
        })),
      openWindow: async (url: string) => opened.push(url),
    },
  };
  const post = (path: string, init: RequestInit) =>
    notify(new Request(new URL(path, SITE), { ...init, headers: { origin: SITE } }), env);
  new Function("self", "fetch", SW_JS)(self, post);
  const fire = async (type: string, e: object) => {
    const waits: Promise<unknown>[] = [];
    on.get(type)?.({ ...e, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  return {
    focused,
    opened,
    posted,
    shown,
    /** A push as notify sends it. */
    push: (notification: object) => fire("push", { data: { json: () => ({ notification }) } }),
    tap: (data: unknown, action = "", tag = "") =>
      fire("notificationclick", { action, notification: { data, tag, close: () => {} } }),
  };
}

describe("/api/notify/", () => {
  it("gives the key, and sets, lists and cancels this phone's alerts", async () => {
    const n = fakeNotify();
    const env = { NOTIFY: n };
    expect(await json(await call(env, "key"))).toEqual({
      ok: true,
      key: "BFakeKeyOfNotifyForTests",
    });
    expect((await call(env, "save", { subscription: phone })).status).toBe(200);
    const at = Date.now() + 30 * 60_000;
    const alert = {
      title: "Done",
      tag: "focus-end",
      url: "/x/focus/",
      icon: "/icon-192.png",
      buttons: [
        { id: "snooze", title: "Snooze 5 min" },
        { id: "open", title: "Open", url: "/x/" },
      ],
    };
    const set = await call(env, "at", { subscription: phone, alert, when: { at } });
    expect(await json(set)).toEqual({ ok: true, tag: "focus-end", next: at });
    // Its addresses made whole, as this site's.
    expect(n.phones.get(phone.endpoint)?.get("focus-end")?.alert).toMatchObject({
      url: `${SITE}/x/focus/`,
      icon: `${SITE}/icon-192.png`,
      buttons: [{ id: "snooze" }, { id: "open", url: `${SITE}/x/` }],
    });
    const listed = await json(await call(env, "list", { subscription: phone }));
    expect(listed.alerts).toEqual([{ tag: "focus-end", title: "Done", next: at, repeats: false }]);
    const cancelled = await call(env, "cancel", { subscription: phone, tag: "focus-end" });
    expect(await json(cancelled)).toEqual({ ok: true, cancelled: 1 });
    expect((await call(env, "off", { subscription: phone })).status).toBe(200);
    // What notify refuses comes back as it said it.
    expect(await json(await call(env, "list", { subscription: "nope" }))).toMatchObject({
      ok: false,
    });
  });

  it("refuses a call from another site, an alert that leaves this site, and what isn't a call", async () => {
    const env = { NOTIFY: fakeNotify() };
    const alert = { title: "x" };
    const foreign = await call(env, "at", { subscription: phone, alert }, "https://evil.example");
    expect(foreign.status).toBe(403);
    for (const bad of [
      { url: "https://evil.example/" },
      { image: "javascript:alert(1)" },
      { icon: 5 },
      { buttons: [{ id: "go", title: "Go", url: "https://evil.example/" }] },
    ]) {
      const r = await call(env, "at", { subscription: phone, alert: { ...alert, ...bad } });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call(env, "at", { subscription: phone, alert: "x" })).status).toBe(400);
    expect((await call(env, "send", { subscription: phone, alert })).status).toBe(404);
    expect((await call(env, "nope")).status).toBe(404);
    expect((await call(env, "list", "not json")).status).toBe(400);
    expect((await call(env, "list", "null")).status).toBe(400);
    expect((await call(env, "list", { pad: "x".repeat(9_000) })).status).toBe(413);
    expect(ownAlert({ title: "x" }, SITE)).toEqual({ title: "x", url: `${SITE}/` });
  });

  it("says so when notify isn't bound, or doesn't answer", async () => {
    expect((await call({}, "key")).status).toBe(503);
    const down = { ...fakeNotify(), key: () => Promise.reject(new Error("not running")) };
    expect((await call({ NOTIFY: down }, "key")).status).toBe(503);
  });

  it("serves notify.js and sw.js, which read as JavaScript", async () => {
    for (const [path, code] of [
      ["notify.js", NOTIFY_JS],
      ["sw.js", SW_JS],
    ] as const) {
      const res = await call({}, path);
      expect(res.headers.get("content-type")).toContain("javascript");
      expect(await res.text()).toBe(code);
      expect(() => new Function(code)).not.toThrow();
    }
    expect((await call({}, "sw.js")).headers.get("service-worker-allowed")).toBe("/");
  });
});

describe("sw.js: a tap", () => {
  it("on a notification a page showed itself, with no url, opens the service worker's scope", async () => {
    const sw = serviceWorker({}, [], `${SITE}/app/`);
    await sw.tap({});
    await sw.tap(undefined);
    expect(sw.opened).toEqual([`${SITE}/app/`, `${SITE}/app/`]);
  });

  it("focuses the window already open on its page, whatever its #hash", async () => {
    const sw = serviceWorker({}, [`${SITE}/y/`, `${SITE}/x/#done`]);
    await sw.tap({ url: `${SITE}/x/` });
    await sw.tap({ url: `${SITE}/y/#top` });
    expect(sw.focused).toEqual([`${SITE}/x/#done`, `${SITE}/y/`]);
    expect(sw.opened).toEqual([]);
  });

  it("reaches the page already open on it: its notify.onTap hears the tag and the page", async () => {
    const open = page();
    const sw = serviceWorker({}, [`${SITE}/x/`], `${SITE}/`, { [`${SITE}/x/`]: open.message });
    const heard: unknown[] = [];
    const stop = open.notify.onTap((t) => heard.push(t));
    await sw.tap({ url: `${SITE}/x/` }, "", "focus-end");
    expect(heard).toEqual([{ tag: "focus-end", url: `${SITE}/x/` }]);
    expect(sw.focused).toEqual([`${SITE}/x/`]);
    // Stopped, it hears no more; another message is none of its business.
    stop();
    await sw.tap({ url: `${SITE}/x/` }, "", "focus-end");
    open.message({ type: "something-else" });
    expect(heard).toHaveLength(1);
  });

  it("tells no page of a button, nor of a page it opens new", async () => {
    const data = {
      url: `${SITE}/x/`,
      actions: [{ action: "open", title: "Open", navigate: `${SITE}/x/` }],
    };
    const sw = serviceWorker({}, [`${SITE}/x/`]);
    await sw.tap(data, "open", "focus-end");
    expect(sw.focused).toEqual([`${SITE}/x/`]);
    await sw.tap({ url: `${SITE}/y/` }, "", "focus-end");
    expect(sw.opened).toEqual([`${SITE}/y/`]);
    expect(sw.posted).toEqual([]);
  });

  it("on snooze sets a one-off under a tag of its own, so a repeating alert stays", async () => {
    const env = { NOTIFY: fakeNotify() };
    const sw = serviceWorker(env);
    // It rings, as notify sends it, and a tap snoozes it.
    const ring = async (tag: string) => {
      await sw.push({
        title: "Water",
        navigate: `${SITE}/`,
        tag,
        actions: [{ action: "snooze", title: "Snooze 5 min" }],
      });
      await sw.tap(sw.shown[sw.shown.length - 1]?.data, "snooze");
    };
    for (const tag of ["morning", "m".repeat(64)]) {
      const alert = { title: "Water", tag, buttons: [{ id: "snooze", title: "Snooze 5 min" }] };
      const when = { time: "07:30", zone: "Asia/Kolkata" };
      expect((await call(env, "at", { subscription: phone, alert, when })).status).toBe(200);
      await ring(tag);
    }
    // A snooze snoozed again stays one, under the same tag.
    await ring("morning:snooze");
    const listed = (await json(await call(env, "list", { subscription: phone }))).alerts as {
      tag: string;
      repeats: boolean;
      next: number;
    }[];
    expect(listed.map((a) => [a.tag, a.repeats])).toEqual([
      ["morning", true],
      ["morning:snooze", false],
      ["m".repeat(64), true],
      [`${"m".repeat(57)}:snooze`, false],
    ]);
    for (const a of listed.filter((x) => !x.repeats)) expect(a.next).toBeGreaterThan(Date.now());
  });
});
// #endif
