// #if OPTION_NOTIFY
// Stack-owned (Shipify; replaced by `ship upgrade`): a stand-in for Shipify's notify in this app's
// unit tests (AGENTS.md, "Notifications"): the same calls as its way in for pages, kept in memory,
// one phone per subscription, so the tests need no notify. `phones` holds each phone's alerts.
import type { Answer, NotifyPage } from "../../../src/worker/notify";

type Kept = { alert: Record<string, unknown>; when: Record<string, unknown> };

export function fakeNotify(): NotifyPage & { phones: Map<string, Map<string, Kept>> } {
  const phones = new Map<string, Map<string, Kept>>();
  const no: Answer = { ok: false, why: "that isn't a subscription on a push service" };
  const phoneOf = (s: unknown) => {
    const e = (s as { endpoint?: unknown } | null)?.endpoint;
    return typeof e === "string" && e.startsWith("https://") ? e : undefined;
  };
  const devices = (p: string) =>
    phones.has(p) ? [{ id: p.slice(-8), service: "Google", since: 0 }] : [];
  return {
    phones,
    key: async () => ({ ok: true, key: "BFakeKeyOfNotifyForTests" }),
    save: async (s) => {
      const p = phoneOf(s);
      if (!p) return no;
      if (!phones.has(p)) phones.set(p, new Map());
      return { ok: true, devices: devices(p) };
    },
    off: async (s) => {
      const p = phoneOf(s);
      if (!p) return no;
      phones.delete(p);
      return { ok: true, devices: [] };
    },
    at: async (s, alert, when) => {
      const p = phoneOf(s);
      if (!p) return no;
      const a = alert as Record<string, unknown>;
      const tag = typeof a.tag === "string" ? a.tag : `a${phones.size}`;
      const kept = phones.get(p) ?? new Map<string, Kept>();
      kept.set(tag, { alert: a, when: when as Record<string, unknown> });
      phones.set(p, kept);
      const next = Number((when as { at?: unknown }).at ?? 0);
      return { ok: true, tag, next };
    },
    cancel: async (s, tag) => {
      const p = phoneOf(s);
      if (!p) return no;
      const kept = phones.get(p) ?? new Map<string, Kept>();
      const n = tag === undefined ? kept.size : Number(kept.has(tag));
      if (tag === undefined) kept.clear();
      else kept.delete(tag);
      return { ok: true, cancelled: n };
    },
    list: async (s) => {
      const p = phoneOf(s);
      if (!p) return no;
      const alerts = [...(phones.get(p) ?? new Map<string, Kept>()).entries()].map(([tag, k]) => ({
        tag,
        title: k.alert.title,
        next: Number(k.when.at ?? 0),
        repeats: !("at" in k.when),
      }));
      return { ok: true, devices: devices(p), alerts };
    },
  };
}
// #endif
