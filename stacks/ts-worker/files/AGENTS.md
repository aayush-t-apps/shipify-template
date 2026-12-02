# {{APP_NAME}}: agent guide

{{APP_DESCRIPTION}}

A Shipify **app** (stack `ts-worker` {{STACK_VERSION}}, on Cloudflare Workers). It installs, runs,
tests and deploys on its own through `make`.

## Commands

`make setup` · `make dev` (http://localhost:8787, same as production) · `make verify`
(everything CI checks; it must pass before every push). `make verify` serves its end-to-end
tests on a port of this checkout's own (`E2E_PORT` to choose one), so checkouts can verify in
parallel; two `make dev` at once need different ports. They open the home page; one behind a
sign-in names a public page instead (`export E2E_HOME := /a-public-page` in `project.mk`).

## Layout

- `src/web/`: React UI. `App.tsx` is the main screen; primitives and tokens are in `src/web/ui/`. Follow `DESIGN.md`.
- `src/web/lib/`: pure UI logic, unit tested.
- `src/worker/app.ts`: this app's API routes (under `/api/*`), and its timer when it has one:
  `export const scheduled` runs on the cron triggers in `wrangler.jsonc` (`triggers.crons`).
  `src/worker/index.ts` is stack-owned and only hands these to Cloudflare; `ship upgrade` replaces
  it, so never add code there.
- `src/shared/`: platform-owned Worker core (`/health`, `/.well-known/shipify.json`, logs,
  request ids). Don't edit it; `ship upgrade` replaces it.
- `tests/unit/` (Vitest, at least 80% coverage) and `tests/e2e/` (Playwright plus axe, and the
  quality bar).
- `Makefile` and `scripts/shipify/`: the Shipify contract for this stack. CI runs only `make`
  targets; `cloudflare.mjs` deploys, previews, rolls back and pauses. Stack-owned: `ship upgrade`
  replaces them. Add project-specific targets in `project.mk`.
- `shipify.json`: project settings (version, kind, stack, staging, URLs, secret names). `ship`
  writes it; don't hand-edit ids. The version lives here, and `make version` copies it into
  `package.json`.

## Storage

<!-- #if OPTIONS -->
This app's stack options are in `shipify.json`. Shipify's `stacks/_cloudflare/storage.md` has the
details of its storage, if any.
<!-- #endif -->
<!-- #if OPTION_KV -->
- **KV** (`env.KV`): key-value data. Free: 100,000 reads and 1,000 writes a day.
<!-- #endif -->
<!-- #if OPTION_D1 -->
- **D1** (`env.DB`): SQL. Tables come only from `migrations/NNNN_<what>.sql`, applied before each
  deploy, before `make dev` and in the unit tests. A migration only adds (a table, a column that may
  be empty or has a default, an index), since a rollback runs the old code on the new tables; never
  edit one that has shipped.
<!-- #endif -->
<!-- #if OPTION_R2 -->
- **R2** (`env.R2`): files and objects. `r2-lifecycle.json` (yours) maps a prefix to days, like
  `{"tmp/": 7}`: each deploy makes the bucket if it is missing and replaces its expiry rules with
  this file. Free: 10 GB, 1 million writes and 10 million reads a month.
<!-- #endif -->
<!-- #if OPTION_DO -->
- **Durable Objects** (`env.COUNTER`, the starter class `Counter`): live state and WebSockets, one
  object per name (a room, a chat), each with its own SQLite storage. Classes live in
  `src/worker/objects/` (yours), each exported from its `index.ts` and named in `wrangler.jsonc`'s
  `exports` with `"storage": "sqlite"`; `src/worker/index.ts` gives them to the runtime. Rename or
  replace `Counter` before the first deploy: after that, **classes only add**. The deploy stops on
  a deleted or renamed class, non-SQLite storage, or `migrations`; a class you no longer use stays
  and costs nothing.
- A deploy closes every WebSocket: clients reconnect by themselves (with backoff), and the object
  keeps what it needs in storage, not only in memory. A rollback can't cross a new class: merge a
  fix instead.
- **No PR previews** (Cloudflare makes none for Durable Objects): try a change with `make dev`, then
  on staging after the merge.
- Tests: `localWorker()` in `tests/unit/support/` starts the whole Worker, as `wrangler dev` does,
  with `fetch` and `url` (for a WebSocket). That code runs outside Node, so coverage leaves
  `src/worker/objects/` out: put logic that needs branch tests in plain modules beside it.
- Free: 100,000 requests and 13,000 GB-s a day; an object that sleeps (hibernating WebSockets)
  costs nothing.
<!-- #endif -->
<!-- #if OPTIONS -->
- Unit tests get the bindings as `wrangler dev` runs them, storage empty on each run:
  `localBindings()` in `tests/unit/support/`.
- `wrangler.jsonc` names the bindings without ids: each deploy finds or makes them.
<!-- #endif -->
<!-- #if !OPTIONS -->
None. To keep data, add a stack option (KV for key-value, D1 for SQL, R2 for files, DO for live state and WebSockets) as a change: Shipify's
`stacks/_cloudflare/storage.md` says how.
<!-- #endif -->

## Notifications

<!-- #if OPTION_NOTIFY -->
This app rings a phone, locked too, now or at a set time, through Shipify's notify Worker (the
`notify` option; Shipify's `stacks/_cloudflare/notify.md` has the details). A page alerts only the
phone it's open on: its own subscription goes with each call, and notify holds that rule.
- In `index.html`: `<script src="/api/notify/notify.js"></script>`; in the UI,
  `await window.notify.at({ title: "Done", body: "30 min of study", tag: "focus-end", url: "/" }, { at: Date.now() + 30 * 60_000 })`.
  On days at a local time: `{ time: "07:30", days: [1, 3, 5], zone: "Asia/Kolkata" }` (1 is
  Monday). Also `notify.cancel(tag)` (no tag: all), `notify.list()`, `notify.allow()` (ask from a
  tap), `notify.off()` and `notify.on()`. Each answers `{ ok: true, … }` or `{ ok: false, why }`
  in plain words, and none throws: show `why`. Type it once in `src/web/lib/` (`declare global`).
- An alert: `title` (100), `body` (300), `tag` (the same tag replaces it; use your own prefix),
  `url` (a page of this site, where a tap goes), `icon` and `badge` (by default `/icon-192.png`,
  your logo, and `/badge-96.png`, one colour for Android's status bar: put both in `public/`),
  `image`, `silent`, `renotify`, and up to 2 `buttons`: `{ id: "snooze", title: "Snooze 5 min" }`
  rings it again in 5 minutes, once, under its own tag `<tag>:snooze` (a repeating alert keeps its
  days; `cancel(tag)` leaves the snooze); another opens its `url`. Android picks the sound.
- A tap opens the alert's `url`. When that page is open already (on a computer, often in front),
  the tap only brings it forward, so the page shows what the tap means itself:
  `window.notify.onTap(({ tag, url }) => …)` (it answers a function that stops it). A button calls
  no `onTap`.
- A service worker of the app's own: `importScripts("/api/notify/sw.js");` at its top. Without
  one, `notify.js` registers that one.
- `src/worker/notify/` (the route `/api/notify/` and both scripts) is stack-owned: `ship upgrade`
  replaces it, so never add code there. Unit tests: `fakeNotify()` in `tests/unit/support/`.
- Limits: 20 alerts per phone; one over an hour late (an outage) doesn't ring. Free, and PR
  previews call notify too.
<!-- #endif -->
<!-- #if !OPTION_NOTIFY -->
None. To ring a phone now or at a set time, locked too, add the `notify` option as a change:
Shipify's `stacks/_cloudflare/notify.md` says how.
<!-- #endif -->

## Rules

1. Every behaviour change comes with a test. Put logic where it can be unit tested.
2. Never commit secrets or `.dev.vars`. Never log headers, cookies, tokens or request bodies (use
   `src/shared/logger.ts`).
3. Never force-push, push to `production`, or edit `.github/workflows/`: the pipeline is this
   app's own, its stack's (it runs this app's `make` targets), and changes only by `ship upgrade`.
4. Pin new dependencies to exact versions at least 2 days old.
5. Keep `/health` backward compatible. CI checks its `commit` after each deploy.

## History and how to change this app

Read, in this order: `docs/spec.md` (what it is now), `docs/changes/` (why; never edited after
approval), `CHANGELOG.md` and the `vX.Y.Z` tags (what shipped when). Tooling is in shipify; run it
from there.

- **A new or changed story:** a change doc, `pnpm ship change new {{APP_ID}} <slug>` → fill it in →
  `pnpm ship change check {{APP_ID}} <n>`. It goes in the same PR as the code. For something hard to
  undo (data, sign-in, a new service), submit the doc alone first
  (`pnpm ship change submit {{APP_ID}} <n> --yes`) and **wait for the owner to merge it**.
<!-- #if !NO_RELEASES -->
- **A fix or a small tweak:** no change doc. Make it with a test, and add a line under
  `## [Unreleased]`.
<!-- #endif -->
<!-- #if NO_RELEASES -->
- **A fix or a small tweak:** no change doc. Make it with a test.
<!-- #endif -->
- **Ship it:** every change is a PR the owner merges (a preview link when asked); work in a
  worktree for parallel changes.
<!-- #if STAGING -->
  `pnpm ship pr <checkout> --yes` (no version bump: merging deploys staging). The owner says
  "release", and `pnpm ship release {{APP_ID}} --yes` opens "Release vX.Y.Z". The owner merges it.
<!-- #endif -->
<!-- #if BUMPS -->
  `pnpm ship version <checkout> <patch|minor|major>`, then `pnpm ship pr <checkout> --yes`. The
  owner merges it, and it goes live and is tagged. If main moved meanwhile,
  `pnpm ship refresh <checkout>` first.
<!-- #endif -->
<!-- #if NO_RELEASES -->
  `pnpm ship pr <checkout> --yes`: no version, changelog or tag (`shipify.json` says
  `"releases": false`, and `ship version` refuses). The owner merges it, and it goes live. If main
  moved meanwhile, `pnpm ship refresh <checkout>` first.
<!-- #endif -->
