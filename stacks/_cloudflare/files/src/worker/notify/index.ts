// #if OPTION_NOTIFY
// Stack-owned (Shipify; replaced by `ship upgrade`): this app's notifications (AGENTS.md,
// "Notifications"), through Shipify's notify Worker (ADR 0082), bound as NOTIFY by its way in for
// pages, `Page`. On the app's own site:
//   GET  /api/notify/key         the key a page subscribes with
//   GET  /api/notify/notify.js   for the page: notify.allow(), at(), cancel(), list(), off(), on()
//   GET  /api/notify/sw.js       for the service worker: an alert shown, a tap, its buttons
//   POST /api/notify/save|off|at|cancel|list    each with the page's own push subscription
// A POST must come from the app's own pages (its Origin). Each passes notify the page's own
// subscription and the call's words, and nothing else: a page alerts only the phone it's open on.
// There's no send: a page shows its own notification while it's open. An alert's addresses (where
// a tap goes, its pictures) are pages of this site: a path is made whole, any other site refused.
import { NOTIFY_JS, SW_JS } from "./client";

/** What notify answers: `{ ok: true, … }`, or `{ ok: false, why }` in plain words. */
export type Answer = { ok: boolean; why?: string; [k: string]: unknown };

/** notify's way in for pages, as the binding gives it. */
export interface NotifyPage {
  key(): Promise<Answer>;
  save(subscription: unknown): Promise<Answer>;
  off(subscription: unknown): Promise<Answer>;
  at(subscription: unknown, alert: unknown, when: unknown): Promise<Answer>;
  cancel(subscription: unknown, tag?: string): Promise<Answer>;
  list(subscription: unknown): Promise<Answer>;
}

const BASE = "/api/notify/";
const CALLS = ["save", "off", "at", "cancel", "list"];
/** The most a call's body may be: a subscription and an alert are well under it. */
const MOST_BODY = 8_192;

const answer = (body: Answer, status = body.ok ? 200 : 400) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const no = (why: string, status: number) => answer({ ok: false, why }, status);

const script = (body: string, more: Record<string, string> = {}) =>
  new Response(body, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
      "x-content-type-options": "nosniff",
      ...more,
    },
  });

/** An address of this site, whole: a path is made whole; another site's is refused. */
function here(v: unknown, origin: string): string | undefined {
  if (typeof v !== "string") return undefined;
  try {
    const u = new URL(v, origin);
    return u.origin === origin ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** An alert whose addresses are all this site's pages, or why not. With no `url`, a tap opens `/`. */
export function ownAlert(v: unknown, origin: string): Record<string, unknown> | string {
  const a = v && typeof v === "object" ? { ...(v as Record<string, unknown>) } : undefined;
  if (!a) return "an alert is an object, with a title";
  for (const k of ["url", "icon", "badge", "image"]) {
    if (a[k] === undefined) continue;
    const u = here(a[k], origin);
    if (!u) return `\`${k}\` is a page of this site`;
    a[k] = u;
  }
  a.url ??= `${origin}/`;
  if (Array.isArray(a.buttons))
    for (const [i, b] of a.buttons.entries()) {
      const o = b && typeof b === "object" ? { ...(b as Record<string, unknown>) } : b;
      if (o && typeof o === "object" && o.url !== undefined) {
        const u = here(o.url, origin);
        if (!u) return "a button's `url` is a page of this site";
        o.url = u;
      }
      a.buttons[i] = o;
    }
  return a;
}

/** /api/notify/…: the page's calls to notify, as the app's own. */
export async function notify(req: Request, env: object): Promise<Response> {
  const url = new URL(req.url);
  const call = url.pathname.slice(BASE.length);
  if (req.method === "GET" && call === "notify.js") return script(NOTIFY_JS);
  // Registered at the site's root by notify.js when the app has no service worker of its own.
  if (req.method === "GET" && call === "sw.js")
    return script(SW_JS, { "service-worker-allowed": "/" });
  const n = (env as { NOTIFY?: NotifyPage }).NOTIFY;
  if (!n) return no("notifications aren't set up here", 503);
  try {
    if (req.method === "GET" && call === "key") return answer(await n.key());
    if (req.method !== "POST" || !CALLS.includes(call)) return no("not here", 404);
    if (req.headers.get("origin") !== url.origin)
      return no("that didn't come from this site's pages", 403);
    const text = await req.text();
    if (text.length > MOST_BODY) return no("that's too long", 413);
    let b: Record<string, unknown> | null;
    try {
      b = JSON.parse(text) as Record<string, unknown> | null;
    } catch {
      b = null;
    }
    if (!b || typeof b !== "object") return no("that doesn't read", 400);
    const s = b.subscription;
    if (call === "save") return answer(await n.save(s));
    if (call === "off") return answer(await n.off(s));
    if (call === "list") return answer(await n.list(s));
    if (call === "cancel")
      return answer(await n.cancel(s, typeof b.tag === "string" ? b.tag : undefined));
    const alert = ownAlert(b.alert, url.origin);
    if (typeof alert === "string") return no(alert, 400);
    return answer(await n.at(s, alert, b.when));
  } catch {
    return no("notifications didn't answer: try again in a moment", 503);
  }
}
// #endif
