# Notifications for a Cloudflare app: the `notify` option (ADR 0082)

Stack-side, read from shipify (not copied into projects). The ts-worker and ts-static stacks offer
the `notify` option: the app rings a phone, locked too, now or at a set time (once, or on days at a
local time), through Shipify's notify Worker, `shipify-notify`. Shipify's CI deploys notify with
the edge; the app only binds to it. Free, and the app keeps its PR previews (it holds no Durable
Object of its own).

## What the app gets

| Part | What it is |
|---|---|
| The binding | `NOTIFY` in `wrangler.jsonc`: `shipify-notify`, its way in for pages (`"entrypoint": "Page"`), and `"props": { "app": "<this Worker's name>" }` (staging's own name in `env.staging`) |
| `/api/notify/` | On the app's own site, stack-owned (`src/worker/notify/`): `key`, `save`, `off`, `at`, `cancel`, `list`. Each passes the page's own subscription and the call's words. A `POST` must come from the app's own pages |
| `notify.js` | `/api/notify/notify.js`, for a page: `notify.allow()`, `at(alert, when)`, `cancel(tag)`, `list()`, `off()`, `on()`, and `onTap(fn)`: `fn({ tag, url })` when a tap reaches the page while it's open |
| `sw.js` | `/api/notify/sw.js`, for the service worker: it shows an alert, opens only the app's own pages on a tap (the window open on the page, whatever its `#hash`, which also hears of the tap, for its `notify.onTap`, as it's often in front already; with no page named, the service worker's scope), and acts on a button (`snooze`: 5 minutes, under the tag `<tag>:snooze`, so a repeating alert stays). An app with its own `sw.js` adds `importScripts("/api/notify/sw.js")`; `notify.js` registers it for one without |
| A stand-in | `fakeNotify()` in `tests/unit/support/notify.ts`: the same calls, in memory, for the app's unit tests |

The app's `AGENTS.md` ("Notifications") says how to call it, and what an alert can set.

## A page alerts only its own phone

notify works out which phone a call is for from the page's own push subscription: no call names a
phone, and there's no "send now". So a stranger who opens the app sets alerts for their own phone
only, and reads, changes or cancels only those. notify holds the rule itself, so it holds whatever
the app's own code does. `cloudflare.mjs` refuses a deploy or a preview whose binding to notify
names another way in, another app, or more in its props.

An app can't alert a person's *other* phones: that needs a sign-in, and a design of its own.

## A new app

The plan's front matter says `options: [notify]` (with any storage options), and its `### API`
section says what rings when. `ship build` (or `ship new --options notify`) adds the binding, the
route, the scripts, the stand-in and their tests.

## Adding it to an app that has none

A new service for the app, so a change in its lane (`playbooks/task.md`). The build, in the app's
checkout:

1. `shipify.json`: `"notify"` in `"options"`. It records the choice; upgrades read it.
2. `wrangler.jsonc`, at the top level:
   `"services": [{ "binding": "NOTIFY", "service": "shipify-notify", "entrypoint": "Page", "props": { "app": "<worker>" } }],`
   and inside `env.staging`, when the app has staging, the same with `"<worker>-staging"` (a
   binding isn't inherited).
3. `pnpm ship upgrade <id> --yes`: it writes the stack-owned files (`src/worker/index.ts`,
   `src/worker/notify/`, `tests/unit/notify.test.ts`, `tests/unit/support/notify.ts`).
4. `src/worker/app.ts`: `NOTIFY: NotifyPage;` in `interface Env`, with
   `import type { NotifyPage } from "./notify";`.
5. The page: `<script src="/api/notify/notify.js"></script>`, and a service worker of its own
   imports `/api/notify/sw.js`. `/icon-192.png` and `/badge-96.png` in the site are the alerts'
   default logo and badge.

## Limits, on the free plan

20 alerts per phone, 1,000 phones per app. An alert over an hour late (an outage) doesn't ring; a
repeating one moves to its next time. A phone whose push service says it's gone goes at once, with
its alerts; one that took no alert for 90 days goes by itself. Android picks the sound: a web app
can't play its own.
