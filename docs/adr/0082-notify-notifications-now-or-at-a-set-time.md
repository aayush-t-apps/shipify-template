---
status: accepted (merged #846, its choices as recommended) and built in one PR (task #844, the owner's words of 2026-11-26 after the merge); see [As built](#as-built-2026-11-26)
date: 2026-11-26
amends: 0050 (the web chat's notifications go out through notify, which holds their key and devices; `ship add webchat` makes no key), 0022 (the `_cloudflare` layer offers a fifth option, `notify`)
---

# 0082: notify, an independent Worker for notifications now or at a set time

## The owner's asks (task #841, 2026-11-25 and 26; this part is task #844)

- "Maybe we can make generic layer for all playground apps to pick like a notification layer if
  they want generally"
- "Why can't we have like a common push service does shipify have it similarly playground can and
  such"; "So shipify can also move to that common modular layer for notifications and such simply
  and cleanly strong mobile based flow for better support and execution generally what is best
  here"
- "Basically an on demand notification service worker or logic which can customize modularity
  help send notifications on time or demand and such … can it work as clean common code generally"
- "Simplest clean not unnecessary resources or cost cheap design well handled internal execution";
  "Its independent clean execution worker"; "Plan for all work well clean independent which apps
  and shipify can simply adopt cleanly and well generally"
- "Proper notification sound logo and everything check customization and all properly handled good
  service"
- "Phone and web and such can be later extended to mails telegrams and such for external such
  service with common layer"; "Basically push layer of telegram and such notify can move out from
  shipify later and this can handle cleanly"
- Their Yes on the plan ("Here's the plan for notify", #841), which opened this task and #845
  (Focus rings on time through notify, after this one).
- "notify: a page can alert only its own phone" (2026-11-26, on #841, passed to this task): the
  rule in §3.

## Context

Android's Chrome freezes a web page about a minute after you leave it, and a web page can't
schedule a notification. So the Focus app (playground, `site/x/841-focus/`) can't ring at a
block's end: only a push from a server rings a locked phone on time. Shipify's edge sends Web Push
already (ADR 0050), but only for its own chat, at once, with a key and devices of its own. Its
watch wakes every 5 minutes, and it holds the keys to your GitHub. An app can't keep the timer in
its own Worker either: a Worker that implements a Durable Object gets no PR previews, and the
playground lives on previews.

The owner wants one small, independent service: any app and Shipify send through it, now or at a
set time, with each app's own logo and the phone's sound, on the free plan, with room for Telegram
and mail later, and able to move out of Shipify later.

## What was checked (2026-11-26, `main` at `2f6cf639`)

| Fact | How it was checked |
|---|---|
| A service binding calls another Worker of the same account directly, with no public URL. "Service bindings don't increase costs." Each call counts toward the caller's subrequests; a request has at most 32 Worker invocations | Cloudflare's [service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) docs |
| A Worker reachable only by a binding is a supported case: "not reachable via the public Internet, and can only be reached via an explicit Service binding" | the same page |
| A binding names a `WorkerEntrypoint` (`entrypoint`) and may carry `props`. "ctx.props can only be set by someone who has permission to edit and deploy the worker", so the callee can trust them | Cloudflare's [RPC](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/rpc/) and [context](https://developers.cloudflare.com/workers/runtime-apis/context/) docs |
| A deploy fails while a Worker it binds to doesn't exist: the target deploys first | the service bindings page |
| Cloudflare makes no version (preview) URLs for a Worker that implements a Durable Object. Service bindings aren't among the limits, so an app that only binds to notify keeps its previews | Cloudflare's [preview URLs](https://developers.cloudflare.com/workers/versions-and-deployments/preview-urls/) docs; `cloudflare.mjs` skips a preview only for an app with its own classes (`hasObjects()`) |
| One alarm per Durable Object; `setAlarm` replaces it; at-least-once, retried with backoff from 2 s, up to six times; the constructor runs before `alarm()` after a sleep | Cloudflare's [alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) docs |
| Free plan, SQLite-backed objects: 100,000 requests and 13,000 GB-s a day, 5 million rows read and 100,000 written a day, 5 GB stored. Each `setAlarm` is one row written; an alarm's run is a request. Over a limit, calls fail until 00:00 UTC; nothing is billed | Cloudflare's [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/); ADR 0068 |
| Workers free plan: 100,000 requests a day, 50 subrequests and 10 ms of CPU per invocation, 100 Workers per account | Cloudflare's [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) |
| Shipify's Web Push is one file with no import and no Shipify name in it: RFC 8291 encryption, VAPID, the push services allowed by host, `ok`/`gone`/`failed` | `edge/src/push.ts`; `tests/edge/push.test.ts` checks RFC 8291's own example; `tests/architecture.test.ts` (push.ts imports nothing) |
| The edge keeps up to 5 devices per chat in KV (`push:web:<chat>`) and its key as the secret `WEB_PUSH_KEY`, made on your PC by `ship add webchat` (step 5, **notify**) | `edge/src/env.ts` (`MOST_DEVICES`, `devicesOf`); `tools/web/web.ts` (`newPushKey`); `tools/web/setup.ts` (`notify`); `docs/channels.md` |
| The chat page subscribes again by itself when the edge's key changes: as it opens, `sync` compares the key it subscribed with, and permission already given asks nothing | `edge/public/admin/chat/app.js` (`sync`); `setup.js` (`notify`) |
| A Worker secret can't be read back, by API or by wrangler; only the Worker's own code reads it | Cloudflare's secrets docs; `edge/wrangler.jsonc` ("a deploy never sends or deletes these secrets") |
| The edge deploys from ci.yml's `edge` job: one `wrangler deploy`, a wait on `/health` for the commit, a rollback when it fails | `.github/workflows/ci.yml` (job `edge`) |
| A `_cloudflare` app runs its Worker first for `/api/*`, in ts-worker and ts-static both; options render by `#if OPTION_<NAME>` | `stacks/_cloudflare/files/wrangler.jsonc`; `cli/lib/generate.ts` (`optionVars`) |
| A push subscription's address is a capability URL: "Knowledge of a push URI implies authorization to send push messages", and it carries at least 120 random bits, so it can't be guessed. With an application server key (VAPID), the browser ties a subscription to one application server | RFC 8030, [8.3 and 8.4](https://www.rfc-editor.org/rfc/rfc8030.html#section-8.3) |
| The edge keeps a device under the signed-in chat, never under a chat the request names | `edge/src/web/routes.ts` (`notifications`, called with the sign-in's chat) |
| On Android, the badge is Chrome's small status-bar icon; `silent` wins over `renotify`; `renotify` needs a tag; the sound and vibration follow Android's channel settings, never a file from the page | web.dev, [Notification behavior](https://web.dev/articles/push-notifications-notification-behaviour) and [Displaying a notification](https://web.dev/articles/push-notifications-display-a-notification); the Chrome team on [web notifications and Android's channels](https://medium.com/dev-channel/changes-to-web-notifications-in-android-o-6055bf8bac90) |

Not checked yet, so the build checks them first: `props` and `entrypoint` on a binding with
Shipify's pinned wrangler; the 10 ms of CPU for a wake that sends 20 pushes (WebCrypto's ECDH and
signing, measured in workerd); and whether wrangler can list and delete the edge's KV keys from
the job with no namespace id in `edge/wrangler.jsonc`.

## Decision

### 1. One Worker of its own, `shipify-notify`

- **Its folder:** `notify/` at the repo's root, beside `edge/`: `wrangler.jsonc`, `src/`, and its
  tests in `tests/notify/`. It imports nothing outside `notify/`, and the architecture test holds
  it to that. To move it out of Shipify later, you move the folder: the Workers that call it know
  only its name.
- **No public address:** `workers_dev: false`, `preview_urls: false`, no routes. Its `fetch`
  answers 404. Only a Worker with a binding to it can call it.
- **No secret and no setup:** it makes its own key (below). Nothing goes on your PC.

### 2. One class; one object per app

- One SQLite-backed Durable Object class, `Outbox`, declared in `exports` (ADR 0068's way). Each
  app has its own object, named by the app: `shipify` for the edge, `playground`, and so on.
- Each object holds that app's key, its devices, its alerts and **one alarm**, set for the next
  alert due. It wakes only then, sends what's due, and sets the alarm for the next one. Nothing
  polls, and nothing runs between alerts.
- The plan said "one Durable Object". One object per app is the same code, and it keeps apps apart
  by structure, not by a filter in every query: an app can't read, change or cancel another app's
  alerts, even by a bug.

### 3. The calls, by service binding: a page alerts only its own phone

notify has two ways in. Each is a `WorkerEntrypoint` that a caller names in its binding, `NOTIFY`,
with `props: { "app": "<id>" }`. notify reads the app from the props and opens that app's object.

- **`Notify`, for a caller with a sign-in: the edge.** Each call names `to`, who gets an alert: a
  chat (`me`, a guest's `g-…`). The edge takes it from the sign-in, never from a request, as it
  does today. `send` reaches each device of that chat, so a Shipify reply rings all your phones.
- **`Page`, for an app's pages, which anyone can open.** Each call carries the page's own push
  subscription in place of `to`, and notify works out `to` itself: the SHA-256 of the
  subscription's address. No call takes a `to`, and `Page` has no `send`. So **a page can alert
  only the phone it's open on**, and read, change or cancel only that phone's alerts. A stranger
  who opens your app can't make your phone ring or read your reminders: their alerts ring their
  own phone.

| Call | What it does | On `Page` |
|---|---|---|
| `key()` | The app's public key, which a page subscribes with | the same |
| `save(to, subscription)` | Keeps a device for `to` (a sixth replaces the oldest, as today) | `save(subscription)` |
| `drop(to, endpoint?)` | Drops one device, or all of `to`'s devices and alerts | `drop(subscription)`: this phone and its alerts |
| `send(to, alert)` | Sends now to each device of `to`: how many took it, were gone, or failed | none |
| `at(to, alert, when)` | Sets an alert, once or on days at a local time; the next time it rings. The same tag replaces it | `at(subscription, alert, when)` |
| `cancel(to, tag?)` | Cancels one alert, or all of `to`'s | `cancel(subscription, tag?)` |
| `list(to)` | `to`'s devices (a short id, the push service, since when) and its alerts (tag, title, next) | `list(subscription)` |

**Why the rule holds:**

- **A phone's address is its secret.** Its push service makes each subscription's address with at
  least 120 random bits, for one browser on one phone, and whoever knows it may send to it
  (RFC 8030). Only that page, its push service and notify know it. notify never gives it back and
  never logs it: `list` shows a short id.
- **Only notify can push to it.** The browser ties a subscription to the app's key, which only
  that app's object holds, and each push is encrypted for that one phone (RFC 8291), so the push
  service can't read the words either.
- **notify holds the rule, not each app.** An app's binding names only `Page`: the stack renders
  it so (§7), and `cloudflare.mjs` refuses any other. So even the app's own Worker code reaches
  only a phone whose subscription a page sent it. An app that
  wants Shipify's way, alerts to all of a signed-in person's phones, needs a sign-in and a design
  of its own, later.

A refusal comes back as `{ ok: false, why }` in plain words; only a bug throws. The types are in
`notify/src/api.ts`, which the edge imports as types only.

**When:**

- Once: `{ at: <ms> }`, up to a year ahead.
- On days: `{ time: "07:30", days: [1, 3, 5], zone: "Asia/Kolkata" }` (1 is Monday, 7 is Sunday;
  no `days` is every day). Its next time is worked out in the zone, so it keeps local time through a
  change of summer time. A time that doesn't exist that day (clocks forward) rings at the first
  minute after it; a time that comes twice (clocks back) rings once, the first time.

### 4. What an alert can set

| Field | What it does |
|---|---|
| `title`, `body` | The words: a title (100 characters at most) and a line under it (300) |
| `tag` | One on screen per tag: a newer alert replaces the older one. `at` and `cancel` find an alert by it |
| `url` | Where a tap goes: a page of the app's own site. Open already, the app comes to the front |
| `icon`, `badge`, `image` | The app's logo (192 px), a one-colour icon for Android's status bar (96 px), a large picture. Each a page of the app's own site; by default its own logo and badge |
| `silent` | No sound and no vibration, for a notice such as "Ends at 10:30" |
| `renotify` | On by default: a newer alert with the same tag rings again. Off, it replaces the old one quietly |
| `buttons` | At most 2, each `{ id, title, url? }`, such as "Snooze 5 min". A tap goes to the app's service worker: it opens `url`, or acts, as `snooze` sets the same alert again in 5 minutes |

Every push is sent `urgent` (a dozing phone shows it at once), as the edge's are today. It goes out
as the Push API's own message (`web_push: 8030`): a browser that knows it shows it by itself, and
the app's service worker shows it everywhere else.

**What Android decides, not the app:** the sound and the vibration. A web app can't play its own
sound file. It rings with the phone's notification sound, and you can pick another for each
installed app in Android's settings.

### 5. One adapter for each way out

Behind the calls, each way out is one small part in `notify/src/out/`: `webpush.ts` now (today's
`edge/src/push.ts`, moved as it is, with its RFC test). A device records its way out, so Telegram or
mail later is one more part and one more kind of device: no call changes and no app changes. This
build has Web Push only.

### 6. Shipify moves onto it in one go

- The web chat's `send` calls `NOTIFY.send(chat, …)` with the same words as today (state and task,
  the task's title, a tap to its thread). `POST /api/push` calls `save` or `drop`; Setup reads
  `key()` and `list(chat)`.
- **A new key, made by notify:** the edge's key can't be read back, so it doesn't move. notify
  makes a key for the `shipify` object the first time one is asked for, and keeps it in that
  object. Each phone's chat subscribes again by itself the next time it opens (`sync`, no prompt):
  you set up nothing again. Until a phone opens its chat once, Shipify's notifications don't reach
  it.
- **Gone from the edge,** in the same PR: `edge/src/push.ts`, the device functions in `env.ts`,
  `WEB_PUSH_KEY` (in `Env` and the settings list), and the key part of `ship add webchat`.
- **Cleaned up once, at the deploy:** the edge's `WEB_PUSH_KEY` secret and its device lists
  (`push:` keys in `FILES`). If wrangler can't reach the keys from the job, the edge deletes a
  chat's old list when that chat next saves a device.
- **Not moved now:** Shipify's repeats still fire from the watch (a few minutes late at most), and
  Telegram's messages still go from the edge. Each can move onto notify later, as a change of its
  own.

### 7. Apps: the `notify` option

An app takes it with `options: [notify]` in its plan, or `ship upgrade` and the steps in the
stack's `AGENTS.md`. It renders:

- **The binding:** `services` in `wrangler.jsonc`, entrypoint `Page`, with `props.app` the app's
  own Worker name, and staging's own name in `env.staging`. An app's PR previews call notify too,
  as the app itself.
- **`/api/notify/` on the app's own site** (stack-owned, in `src/worker/notify/`, which
  `src/worker/index.ts` routes to): `key`, `save`, `drop`, `at`, `cancel` and `list`. It passes
  the page's subscription and the call's words to `Page`, and nothing else, so a page reaches only
  its own phone (§3). No `send`: a page shows its own notification while it's open. A `POST`
  needs the app's own `Origin`.
- **`/api/notify/notify.js`** for the page: `allow()`, `at(alert, when)`, `cancel(tag)`, `list()`
  and `off()`. **`/api/notify/sw.js`** for the service worker: it shows an alert with the app's
  defaults, opens only the app's own pages on a tap, and handles the buttons. An app with its own
  `sw.js` adds one line, `importScripts("/api/notify/sw.js")`; one without gets it registered by
  `notify.js`. The Worker serves both, cached by the browser, so nothing goes in the app's own
  asset folder.
- **Tests:** the stack's test support gives a stand-in `NOTIFY` with the same calls, kept in
  memory, so an app's tests need no notify.
- **No Durable Object in the app,** so it keeps its PR previews.

### 8. Deploy

ci.yml's `edge` job deploys notify first (`wrangler deploy --config notify/wrangler.jsonc`), then
the edge, which binds to it. It runs when `notify/` or `edge/` changed. The edge's `/health` says
whether notify answers (`key()`), so the job's wait covers both. A failed check rolls back the edge,
and notify too when it has a version to go back to. Each copy of Shipify gets notify the same way,
from its own CI.

### 9. Limits and clean-up, by themselves

- **Each `to`** (a chat, or a page's phone): 5 devices and 20 alerts. **Each app:** 1,000
  devices. Past a limit, a call is refused with why. These hold an app's public route: anyone can
  call it, and notify's storage and the free plan must not grow without end. They're constants in
  code, not settings.
- **A late alarm** (an outage, a retry): a one-off alert rings if it's under an hour late, and is
  dropped after. A repeating one rings once if under an hour late, then moves to its next time.
- **At most 20 pushes per wake:** more due, and it wakes again at once for the rest. That keeps
  each wake under the free plan's 50 subrequests (the build measures the CPU).
- **Devices:** one its push service calls gone (404, 410) is dropped at once, with its alerts. One
  that took no push and wasn't saved again for 90 days is dropped at the next wake.
- **Logs:** one line per wake and per refusal: counts, the push services' answers and the app.
  Never an alert's words or a device's address.

## Options

**Where notify runs**
- **A: a Worker of its own** (chosen). (+ deploys, fails and moves on its own; apps keep their
  previews; nothing of the app's reaches the Worker that holds your GitHub keys / − one more Worker
  for CI to deploy)
- **B: inside the edge.** (+ no new Worker; the edge has no previews to lose / − apps call the
  Worker that holds your GitHub keys, and every Shipify update can break your apps' alerts)
- **C: inside each app's Worker.** (− a Durable Object costs the app its PR previews; the push code
  copied into every app)
- **D: an outside service** (Pushy, OneSignal, ntfy). (− another account, a company that handles
  your alerts, sometimes a bill; ntfy needs one more app on the phone)

**The timer**
- **A: a Durable Object alarm** (chosen). (+ wakes only when an alert is due, on the second; free
  / − one object per app)
- **B: a cron each minute, reading a table.** (− 1,440 wakes a day for nothing, and up to a minute
  late)
- **C: Queues with a delay.** (− no cancel, so Pause and Stop can't take an alert back)
- **D: the edge's watch, every 5 minutes.** (− up to 5 minutes late)

**Objects**
- **A: one per app** (chosen). (+ apps apart by structure / − one alarm per app, which costs nothing
  while it sleeps)
- **B: one for everything,** as the plan said. (+ one alarm / − every query filters by app, and a
  bug in one can reach another's alerts)
- **C: one per device.** (− a reply to your 5 devices touches 5 objects; more alarms)

**What a page can reach**
- **A: only its own phone, held by notify** (chosen; your rule). An app's calls go through `Page`,
  keyed by the page's own subscription. (+ holds whatever an app's own code does; a stranger
  reaches only their own phone / − two ways in; an app can't alert a person's other phones)
- **B: the same, held only by the stack's route.** (+ one way in / − an app's own code, or a route
  an agent writes, could name any `to`)
- **C: any `to`, behind a sign-in for each app.** (− the playground has none; a sign-in is setup
  and upkeep for every small app)

**Shipify's key**
- **A: notify makes a new one; each chat subscribes again as it opens** (chosen). (+ nothing to
  set up, no key passes between Workers, nothing old left / − a phone gets no Shipify
  notification until its chat opens once after the deploy)
- **B: the edge hands its key and devices to notify once.** (+ no gap / − a call that carries a
  private key between Workers, and code in both kept for one move)
- **C: a secret on notify, put from your PC.** (− a setup step; the old key can't be read back, so
  every device subscribes again anyway)

## Edge cases

- **notify not deployed yet** (a copy of Shipify before its CI ran): the edge's deploy fails on the
  binding, so the job deploys notify first. An app's deploy with the option checks first and says
  "notify isn't deployed on this account: Shipify's CI deploys it".
- **notify down or over a free limit:** a reply still reaches the chat (it's read in place) and the
  edge logs that the notification wasn't taken, as now. An app's `at` gets the error, and
  `notify.js` says alerts are off for now.
- **Two `at` with one tag at once:** the object runs them one at a time; the last one stays.
- **Cancel after the alert rang:** nothing to cancel; it says so, with `ok`.
- **A phone that turned notifications off:** its push service answers gone; the device and its
  alerts are dropped. Turned on again, `allow()` saves it again.
- **A page's storage cleared:** its alerts stay in notify; `list()` shows them, and the page can
  cancel them.
- **The same device in two apps:** each app's page has its own subscription and key, so they're
  two devices in two objects.
- **A stranger on your app:** they open a playground page on their phone and set an alert. It
  rings their phone only. Your phone's address never leaves your browser, its push service and
  notify.
- **A bot fills an app's 1,000 devices:** a phone saved already keeps its alerts; a new one is
  refused, with why. A device that takes no push is dropped after 90 days, so the room comes back
  by itself.
- **Several small apps on one site** (the playground's `x/…`): on one phone they can share one
  subscription, so one device. That's still only your phone; each app uses tags of its own
  (`focus-…`), so one app's alert doesn't replace another's.
- **A wrong binding** (a PR that names another app, or `Notify`): `cloudflare.mjs` refuses an
  app's `NOTIFY` binding unless its entrypoint is `Page` and its `app` is the project's own Worker
  name, for a deploy and a preview. A tap opens only the app's own pages, as the chat's service
  worker does today.
- **Any Worker in your account can bind to notify:** the account is the boundary, as for every
  binding. Only your Workers, deployed from your reviewed PRs, are there, and the check above keeps
  each app to `Page`.
- **A deploy while an alarm is due:** the alarm runs after the deploy; an alarm survives a deploy.

## Setup

Nothing to set up. CI deploys notify with the edge, and notify makes its own key. After that
deploy, open Shipify's chat once on each phone: it subscribes again by itself, with no question.
An app takes the option in its plan, or by `ship upgrade` with the steps in its stack's `AGENTS.md`.
The check: the chat's Setup lists your devices, and the next reply rings your phone.

## Docs and clean-up

- **Removed:** `edge/src/push.ts` (moved to `notify/src/out/webpush.ts`), `tests/edge/push.test.ts`
  (moved to `tests/notify/`), the device functions in `edge/src/env.ts`, `WEB_PUSH_KEY` in
  `edge/setup/settings.ts` and `Env`, `newPushKey` and `PUSH_KEY` in `tools/web/web.ts`, the key
  part of step 5 in `tools/web/setup.ts`.
- **Updated:** `docs/channels.md` (step 5, and how the chat's notifications work), `docs/settings.md`
  (made again from the settings list), `docs/security.md` (where the key lives, and that a page
  alerts only its own phone), `docs/door.md`, `docs/glossary.md` (notify), `docs/design.md` and
  `docs/tour.md` (the edge has two Workers),
  `docs/setup.md`, `docs/troubleshooting.md` ("no notifications after the update: open the chat
  once"), `docs/roadmap.md` (Telegram and mail through notify, repeats on the minute: later),
  `plugins/_template/channel/README.md` (a channel no longer imports `push.ts`), `AGENTS.md` (the
  web chat's row names `notify/`, and a row for notify), `stacks/_cloudflare/layer.json` (the
  option), both stacks' `AGENTS.md` (a Notifications part), `guides/plan-template.md` (the option
  list), `tests/architecture.test.ts` (notify imports only itself; the edge only `notify/src/api.ts`,
  as types), `.github/workflows/ci.yml` (notify first; a workflow change, held for your Yes).
- **Each stack:** `stack.json` bumped, and a migration note (nothing changes for an app without the
  option; how to add it).
- `CHANGELOG.md`, and this ADR's row in `docs/adr/README.md`.

## Consequences

- **Easier:** any app rings a locked phone on time with one option and a few lines, and keeps its
  previews. Shipify's own push code lives in one place, with one test. Telegram, mail and on-time
  repeats each have a place to go. notify can move out of Shipify by moving its folder. A stranger
  on a page of yours reaches only their own phone.
- **Harder:** a second Worker to deploy, in order. Each phone opens Shipify's chat once after the
  switch-over. An app's alerts depend on notify's deploy, which Shipify's CI owns. An app can't
  alert a person's other phones: that needs a sign-in and a design of its own.

## Open for the owner

1. **The key (Options, "Shipify's key"):** a new key, and each phone opens its chat once (A,
   recommended); or a one-time handover with no gap and code kept for one move (B).
2. **One object per app** (recommended) where the plan said one object for everything.
3. **Its name, `shipify-notify`:** a plain `notify` could clash with an app you name notify.

Your merge accepts the recommended choices, unless you say otherwise on the task first.

## Confirmation

- `tests/notify/`: the RFC 8291 example; next times in a zone (each weekday, the summer-time
  changes, late alarms); each call against the object's real SQL (Node's own `node:sqlite` behind
  the same `exec`); the limits; a gone device dropped; `Page`: one phone's subscription can't
  list, change or cancel another phone's alerts, and `Page` has no `send`; and one test of the
  whole Worker in workerd
  (wrangler's `unstable_startWorker`, a small caller bound to it), with an alarm that sends.
- `tests/edge/`: a reply goes to `NOTIFY.send` with today's words; `/api/push` and Setup go through
  `save`, `drop`, `key` and `list`.
- `tests/storage.test.ts` and `pnpm test:golden`: an app with `notify` renders its binding, route
  and stand-in; one without is unchanged; a binding to another app, or to `Notify`, is refused.
- On your phone, after the deploy: a Shipify reply rings the locked phone (after the chat opened
  once). The on-time app alert is checked with Focus, in #845.

## How it's built

One PR after your merge (and `go`: this task is a part of a split): notify and its tests, the
edge's switch-over, the clean-up, the app option, and the docs above. The ci.yml change is held
for your Yes, as every workflow change is. Then #845 wires Focus to it.

## As built (2026-11-26)

Built in one PR on task #844, after you merged #846 ("Done"). Sections 1 to 9 as "Decision" says.
What the three checks found, what differs, and what wasn't said there:

- **The checks first.** `props` and `entrypoint` on a service binding work with Shipify's pinned
  wrangler (4.142.0): `tests/notify/worker.test.ts` runs notify in workerd (wrangler's
  `createTestHarness`) with a small caller bound to `Page` and `Notify`, and an alarm that wakes on
  time. A wake's CPU: 20 pushes took about 35 ms in workerd on a Raspberry Pi 4 (about 1.75 ms
  each; no crypto extensions there), so **a wake sends 10 pushes at most**, not 20, and wakes again
  at once for the rest: well inside the free plan's 10 ms on Cloudflare's faster machines. The
  edge's old device lists are taken off through Cloudflare's API from the job (the Worker's
  bindings give the namespace's id), not by wrangler: the edge keeps no code for the move.
- **The code.** `notify/src/api.ts` (the calls' types: the edge imports them as types, alone),
  `box.ts` (an app's box on SQLite: key, devices, alerts, the alarm, the limits), `calls.ts` (the
  two ways in), `when.ts` (times in a zone), `out/webpush.ts` (the edge's `push.ts`, moved as it
  is, with `newKey`), and `index.ts` (the Worker, the Durable Object `Outbox`, and `Notify` and
  `Page`). Tests run `box.ts` on Node's own SQLite behind the same `exec`, and the edge's tests use
  it as their `NOTIFY`, so a reply goes through notify's real code.
- **`drop` is called `off`** (`off(to, endpoint?)`, and `off(subscription)` on `Page`): `drop` is
  the Drop tool's name, which the core may not say in its code (`tests/core.test.ts`). `off` is
  also what the chat already sends (`{ "off": <address> }`) and the page calls (`notify.off()`).
- **An alert's `url` is required,** an https address: a tap needs one, the Push API's message
  needs one, and its origin signs the push (VAPID's subject), so notify keeps no site of its own.
  With no `tag`, notify makes one and says it.
- **`Page.at` keeps the phone first,** so a page sets an alert in one call. `Notify.at` refuses a
  `to` with no device. An alert whose `to` has no device left (gone, or idle 90 days) goes with it.
- **The app's route** is `src/worker/notify/` (stack-owned), which `src/worker/index.ts` sends
  `/api/notify/*` to, before the app's own routes. It makes an alert's addresses whole (a path is
  this site's) and refuses another site's. `notify.js` asks for permission when `at` needs it;
  `sw.js` shows an alert with `/icon-192.png` and `/badge-96.png` unless it names others. The app's
  `Env` has `NOTIFY` (its type from the route), so an app with notify alone renders cleanly.
- **The stacks' `AGENTS.md`:** the storage part's first line now reads for any option (a
  notify-only app keeps no data), and a Notifications part says how to call it, or how to add it.
- **Shipify's `/health`** says `notify`: `ok`, `not bound` or `not answering`, kept a minute.
  `ship add webchat --check` reads it. Its step 5 makes no key: it only makes `web` your default
  channel when you have none.
- **CI's clean-up step** (the old `WEB_PUSH_KEY` and device lists) stays until Shipify 0.2.0,
  when every copy has run it (`docs/roadmap.md`).
- **Not checked here:** the stacks' golden tests (this box has no Chromium libraries; CI runs them
  after the merge). Two apps with the option, rendered and checked here instead: `make check` and
  the unit tests pass (98% of branches), and `wrangler deploy --dry-run` binds `shipify-notify#Page`.
