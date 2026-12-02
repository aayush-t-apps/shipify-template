// #if OPTION_NOTIFY
// Stack-owned (Shipify; replaced by `ship upgrade`): the two scripts /api/notify/ serves (AGENTS.md,
// "Notifications"), kept here as text so nothing goes in the app's own asset folder. Plain browser
// JavaScript, with no backslash, backtick or template literal inside.

/**
 * For a page: `<script src="/api/notify/notify.js"></script>`, then `window.notify`. Each call
 * answers `{ ok: true, … }` or `{ ok: false, why }` in plain words, and none throws.
 */
export const NOTIFY_JS = `// This app's notifications (Shipify's notify, ADR 0082). window.notify:
//   allow()           asks for notifications on this phone (best from a tap), and keeps it
//   at(alert, when)   sets an alert on this phone; asks first when it must. alert: { title, body,
//                     tag, url, icon, badge, image, silent, renotify, buttons: [{ id, title, url }] };
//                     when: { at: ms } or { time: "07:30", days: [1, 3, 5], zone: "Asia/Kolkata" }
//   cancel(tag)       one alert by its tag; no tag: all of this phone's
//   list()            this phone, and its alerts: { devices, alerts: [{ tag, title, next, repeats }] }
//   off()             this phone off, with its alerts
//   on()              whether this phone takes them now (asks nothing)
//   onTap(fn)         fn({ tag, url }) when a tap on an alert reaches this page while it's open
//                     (a closed page opens at its url instead); answers a function that stops it
(function () {
  var base = "/api/notify/";
  var key;
  var taps = [];
  // The service worker's word for a tap on an alert, for this page while it's open.
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", function (e) {
      var d = e.data;
      if (!d || d.notify !== "tap") return;
      taps.slice().forEach(function (fn) {
        try {
          fn({ tag: d.tag, url: d.url });
        } catch (x) {
          console.error(x);
        }
      });
    });
  }
  function no(why) {
    return { ok: false, why: why };
  }
  function bytes(s) {
    var b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    var a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  function same(buf, k) {
    if (!buf) return false;
    var a = new Uint8Array(buf);
    var b = bytes(k);
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  async function read(res) {
    try {
      return await res.json();
    } catch (e) {
      return no("notifications didn't answer: try again in a moment");
    }
  }
  async function post(call, body) {
    try {
      return await read(
        await fetch(base + call, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    } catch (e) {
      return no("this phone is offline: try again when it's online");
    }
  }
  function can() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  // The page's service worker: the app's own (with importScripts("/api/notify/sw.js")), or ours.
  async function worker() {
    var reg = await navigator.serviceWorker.getRegistration();
    if (!reg) await navigator.serviceWorker.register(base + "sw.js", { scope: "/" });
    return navigator.serviceWorker.ready;
  }
  async function theKey() {
    if (key) return key;
    try {
      var r = await read(await fetch(base + "key"));
      if (r.ok) key = r.key;
    } catch (e) {}
    return key;
  }
  // This phone's subscription; with ask, made when there's none (asking for permission first).
  async function phone(ask) {
    if (!can()) return no("this browser can't take notifications");
    var k = await theKey();
    if (!k) return no("notifications didn't answer: try again in a moment");
    var reg = await worker();
    var sub = await reg.pushManager.getSubscription();
    // Made with another key: notify can't reach it, so it's made again.
    if (sub && !same(sub.options && sub.options.applicationServerKey, k)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) {
      if (!ask && Notification.permission !== "granted")
        return no("notifications aren't on for this phone: allow them first");
      if ((await Notification.requestPermission()) !== "granted")
        return no("notifications are blocked for this site: allow them in the browser's settings");
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(k) });
    }
    return { ok: true, sub: sub.toJSON() };
  }
  async function on(call, ask, more) {
    try {
      var p = await phone(ask);
      if (!p.ok) return p;
      return await post(call, Object.assign({ subscription: p.sub }, more));
    } catch (e) {
      return no(String((e && e.message) || e));
    }
  }
  window.notify = {
    allow: function () {
      return on("save", true, {});
    },
    at: function (alert, when) {
      return on("at", true, { alert: alert, when: when });
    },
    cancel: function (tag) {
      return on("cancel", false, tag === undefined ? {} : { tag: tag });
    },
    list: function () {
      return on("list", false, {});
    },
    off: async function () {
      try {
        var reg = can() && (await navigator.serviceWorker.getRegistration());
        var sub = reg && (await reg.pushManager.getSubscription());
        if (!sub) return { ok: true, devices: [] };
        var r = await post("off", { subscription: sub.toJSON() });
        await sub.unsubscribe();
        return r;
      } catch (e) {
        return no(String((e && e.message) || e));
      }
    },
    on: function () {
      return can() && Notification.permission === "granted";
    },
    onTap: function (fn) {
      if (typeof fn !== "function") return function () {};
      taps.push(fn);
      return function () {
        taps = taps.filter(function (f) {
          return f !== fn;
        });
      };
    },
  };
})();
`;

/**
 * For the service worker: an app with its own sw.js adds `importScripts("/api/notify/sw.js")`; one
 * without gets this one, registered by notify.js. It shows an alert (the app's /icon-192.png and
 * /badge-96.png unless the alert names others). A tap opens only the app's own pages: the window
 * already open on the page (whatever its #hash), which also gets `{ notify: "tap", tag, url }` for
 * the page's `notify.onTap`, else a new one; with no page named, its scope. A button acts: `snooze` sets the alert again in 5 minutes, as a one-off under its own tag
 * (`<tag>:snooze`), so a repeating alert keeps its days; another opens its page.
 */
export const SW_JS = `// This app's notifications in its service worker (Shipify's notify, ADR 0082).
(function () {
  var sw = self;
  var origin = sw.location.origin;
  // A page of this site, whole. None (a notification a page showed itself), or another site's:
  // the service worker's own scope.
  function own(u) {
    var home = sw.registration.scope;
    if (typeof u !== "string" || !u) return home;
    try {
      var x = new URL(u, origin);
      return x.origin === origin ? x.href : home;
    } catch (e) {
      return home;
    }
  }
  // A snooze is a one-off under a tag of its own, so it never replaces a repeating alert; a
  // snooze's snooze keeps it. 64 characters at most, as notify's tags.
  var LATER = ":snooze";
  function later(tag) {
    if (!tag) return undefined;
    return tag.endsWith(LATER) ? tag : tag.slice(0, 64 - LATER.length) + LATER;
  }
  sw.addEventListener("push", function (e) {
    var m = {};
    try {
      m = e.data.json() || {};
    } catch (x) {}
    var n = m.notification;
    if (!n || !n.title) return;
    var actions = n.actions || [];
    // What it was set with, for a snooze.
    var alert = {
      title: n.title,
      body: n.body,
      tag: n.tag,
      url: n.navigate,
      icon: n.icon,
      badge: n.badge,
      image: n.image,
      silent: n.silent,
      renotify: n.renotify,
      lang: n.lang,
      buttons: actions.map(function (a) {
        return { id: a.action, title: a.title, url: a.navigate };
      }),
    };
    e.waitUntil(
      sw.registration.showNotification(n.title, {
        body: n.body || "",
        tag: n.tag || "",
        renotify: Boolean(n.tag && n.renotify && !n.silent),
        silent: Boolean(n.silent),
        icon: n.icon || "/icon-192.png",
        badge: n.badge || "/badge-96.png",
        image: n.image,
        lang: n.lang || "",
        actions: actions.map(function (a) {
          return { action: a.action, title: a.title };
        }),
        data: { url: own(n.navigate), actions: actions, alert: alert },
      }),
    );
  });
  // The window open on this page, whatever its #hash, comes to the front; else a new one opens.
  // On a tap (not a button), that window also hears of it (notify.onTap), as it's often in front
  // already and so would show nothing.
  function page(u) {
    return u.split("#")[0];
  }
  async function open(url, tap) {
    var list = await sw.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (var i = 0; i < list.length; i++)
      if (page(list[i].url) === page(url)) {
        if (tap) list[i].postMessage({ notify: "tap", tag: tap.tag, url: url });
        return list[i].focus();
      }
    return sw.clients.openWindow(url);
  }
  async function snooze(alert) {
    var sub = await sw.registration.pushManager.getSubscription();
    if (!sub || !alert) return;
    await fetch("/api/notify/at", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        alert: Object.assign({}, alert, { tag: later(alert.tag) }),
        when: { at: Date.now() + 5 * 60000 },
      }),
    });
  }
  sw.addEventListener("notificationclick", function (e) {
    e.notification.close();
    var d = e.notification.data || {};
    if (e.action === "snooze") return e.waitUntil(snooze(d.alert));
    var b = (d.actions || []).filter(function (a) {
      return a.action === e.action;
    })[0];
    var tap = e.action ? undefined : { tag: e.notification.tag || "" };
    e.waitUntil(open(own((b && b.navigate) || d.url), tap));
  });
})();
`;
// #endif
