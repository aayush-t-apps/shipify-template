// notify in a test (ADR 0082): an app's box on Node's own SQLite, behind the same `exec` as a
// Durable Object's, with a clock, a network and an alarm of the test's own. The edge's tests use it
// as their NOTIFY, so a reply goes through notify's real code to a test's push service.
import { DatabaseSync } from "node:sqlite";
import type { NotifyCalls, PageCalls } from "../../notify/src/api.ts";
import { Box, type Outside, type Sql } from "../../notify/src/box.ts";
import { notifyCalls, pageCalls } from "../../notify/src/calls.ts";

/** A Durable Object's SQL, on Node's SQLite in memory: each statement runs as it's called. */
export function sqlite(): Sql & { db: DatabaseSync } {
  const db = new DatabaseSync(":memory:");
  return {
    db,
    exec: (q, ...b) => {
      const rows = db.prepare(q).all(...b);
      return { toArray: () => rows };
    },
  };
}

/** An app's box, with its clock (`t.now`), its alarm (`t.alarm`) and its log lines (`t.logs`). */
export function localBox(app = "shipify", outside: Partial<Outside> = {}) {
  const t = {
    now: Date.parse("2026-11-26T10:00:00Z"),
    alarm: undefined as number | undefined,
    logs: [] as string[],
  };
  const sql = sqlite();
  const box = new Box(sql, {
    now: () => t.now,
    fetch: async () => new Response(null, { status: 201 }),
    alarm: (at) => {
      t.alarm = at;
    },
    write: (line) => t.logs.push(line),
    ...outside,
  });
  box.app(app);
  const notify: NotifyCalls = notifyCalls(box);
  const page: PageCalls = pageCalls(box);
  return { t, box, sql, notify, page };
}
