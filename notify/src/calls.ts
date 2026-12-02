// notify's two ways in (ADR 0082 §3), on an app's box. `Notify` takes `to` from its caller, who
// took it from a sign-in (the edge). `Page` takes the page's own subscription instead, and works
// out `to` itself: its address's SHA-256. No `Page` call takes a `to`, and `Page` has no send, so
// a page alerts only the phone it's open on, and reads, changes or cancels only that phone's
// alerts. Plain web code: index.ts hands each the app's Durable Object, the tests a Box.
import type { NotifyCalls, PageCalls, Refused } from "./api.ts";
import { type BoxCalls, idOf } from "./box.ts";
import { deviceOf } from "./out/webpush.ts";

const no = (why: string): Refused => ({ ok: false, why });
/** A chat's id, as a caller with a sign-in names it ("me", a guest's "g-…"). */
const TO = /^[A-Za-z0-9_.:-]{1,64}$/;

export function notifyCalls(box: BoxCalls): NotifyCalls {
  const bad = (to: unknown) => typeof to !== "string" || !TO.test(to);
  const NO_TO = no("`to` is 64 letters, digits, _ . : or - at most");
  return {
    key: () => box.key(),
    save: async (to, s) => (bad(to) ? NO_TO : box.save(to, s)),
    off: async (to, endpoint) =>
      bad(to) || (endpoint !== undefined && typeof endpoint !== "string")
        ? NO_TO
        : box.off(to, endpoint),
    send: async (to, alert) => (bad(to) ? NO_TO : box.send(to, alert)),
    at: async (to, alert, when) => (bad(to) ? NO_TO : box.at(to, alert, when)),
    cancel: async (to, tag) => (bad(to) ? NO_TO : box.cancel(to, tag)),
    list: async (to) => (bad(to) ? NO_TO : box.list(to)),
  };
}

export function pageCalls(box: BoxCalls): PageCalls {
  const NO_DEVICE = no("that isn't a subscription on a push service notify sends to");
  /** The phone a subscription is: its address's SHA-256. */
  const phone = async (s: unknown) => {
    const d = deviceOf(s);
    return d ? await idOf(d.endpoint) : undefined;
  };
  const on =
    <T>(fn: (who: string) => Promise<T>) =>
    async (s: unknown): Promise<T | Refused> => {
      const who = await phone(s);
      return who ? fn(who) : NO_DEVICE;
    };
  return {
    key: () => box.key(),
    save: async (s) => on((who) => box.save(who, s))(s),
    off: async (s) => on((who) => box.off(who))(s),
    at: async (s, alert, when) => on((who) => box.at(who, alert, when, s))(s),
    cancel: async (s, tag) =>
      tag !== undefined && typeof tag !== "string"
        ? no("`tag` is a string")
        : on((who) => box.cancel(who, tag))(s),
    list: async (s) => on((who) => box.list(who))(s),
  };
}
