// Platform-owned Worker entry. Keep this file to a default export only: the Workers runtime treats
// every named export of the entry module as an entrypoint. App code lives in ./app.ts: its `app`
// answers requests, and its `scheduled`, when it exports one, runs on the cron triggers in
// wrangler.jsonc.
// #if OPTION_DO
// The one exception: the Durable Object classes, which the runtime needs as named exports.
// #endif
import * as entry from "./app";
// #if OPTION_NOTIFY
import { notify } from "./notify";
// #endif

type Scheduled = ExportedHandlerScheduledHandler<entry.Env>;
const { scheduled } = entry as unknown as { scheduled?: Scheduled };

export default {
  // #if !OPTION_NOTIFY
  fetch: entry.app.fetch,
  // #endif
  // #if OPTION_NOTIFY
  // Notifications (AGENTS.md, "Notifications"): /api/notify/ is the stack's, the rest the app's.
  fetch: (req, env, ctx) =>
    new URL(req.url).pathname.startsWith("/api/notify/")
      ? notify(req, env)
      : entry.app.fetch(req, env, ctx),
  // #endif
  ...(scheduled ? { scheduled } : {}),
} satisfies ExportedHandler<entry.Env>;
// #if OPTION_DO
export * from "./objects";
// #endif
