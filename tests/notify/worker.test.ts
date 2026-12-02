// notify's whole Worker in workerd (notify/wrangler.jsonc, ADR 0082), as Cloudflare runs it, with a
// small caller bound to it the way an app and the edge are (caller.ts): each binding reaches its
// app's own object by its props, `Page` has no send, a binding with no way in gets only a 404, and
// the alarm wakes the object on time. Nothing here reaches a push service: the device is gone
// before the alarm rings, so the wake has nobody to ring (box.test.ts covers what it sends).
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness, type TestHarness } from "wrangler";
import { ROOT } from "../helpers.ts";
import { browser } from "./browser.ts";

let server: TestHarness;
const bind = (binding: string, entrypoint: string | undefined, app: string) => ({
  binding,
  service: "shipify-notify",
  ...(entrypoint ? { entrypoint } : {}),
  props: { app },
});

beforeAll(async () => {
  server = createTestHarness({
    root: ROOT,
    workers: [
      {
        config: {
          name: "caller",
          main: join(ROOT, "tests/notify/caller.ts"),
          compatibility_date: "2026-09-01",
          services: [
            bind("PAGE", "Page", "playground"),
            bind("NOTIFY", "Notify", "shipify"),
            bind("PLAIN", undefined, "playground"),
          ],
        },
      },
      { configPath: "notify/wrangler.jsonc" },
    ],
  });
  await server.listen();
}, 120_000);
afterAll(() => server?.close());

const call = async (via: string, name: string, ...args: unknown[]) =>
  (await (
    await server.getWorker("caller").fetch("/", {
      method: "POST",
      body: JSON.stringify({ via, call: name, args }),
    })
  ).json()) as { said?: { ok: boolean; [k: string]: unknown }; threw?: string; status?: number };

describe("notify in workerd", () => {
  it("each binding reaches its own app's object: one key each, made once", async () => {
    const page = await call("PAGE", "key");
    expect(page.said?.ok).toBe(true);
    expect(await call("PAGE", "key")).toEqual(page);
    const edge = await call("NOTIFY", "key");
    expect(edge.said?.ok).toBe(true);
    expect(edge.said?.key).not.toBe(page.said?.key);
  });

  it("`Page` has no send; a binding with no way in gets a 404 and nothing else", async () => {
    const phone = await browser();
    const sent = await call("PAGE", "send", phone.subscription, { title: "x", url: "https://x/" });
    expect(sent.threw).toBeTruthy();
    expect((await call("PLAIN", "fetch")).status).toBe(404);
    expect((await call("PLAIN", "key")).threw).toBeTruthy();
  });

  it("a page's alert is its phone's alone; the alarm wakes the object when it's due", async () => {
    const phone = await browser();
    const stranger = await browser("https://web.push.apple.com/stranger");
    const at = Date.now() + 1_500;
    const alert = { title: "Focus done", url: "https://focus.example/", tag: "focus-end" };
    expect((await call("PAGE", "at", phone.subscription, alert, { at })).said).toEqual({
      ok: true,
      tag: "focus-end",
      next: at,
    });
    const mine = await call("PAGE", "list", phone.subscription);
    expect(mine.said?.alerts).toHaveLength(1);
    expect((await call("PAGE", "list", stranger.subscription)).said).toEqual({
      ok: true,
      devices: [],
      alerts: [],
    });
    // The edge's object is another: it sees nothing of the playground's.
    expect((await call("NOTIFY", "list", "me")).said).toEqual({
      ok: true,
      devices: [],
      alerts: [],
    });
    // The phone goes before its alert is due, so the wake has nobody to ring.
    const sql = await server
      .getWorker("shipify-notify")
      .getDurableObjectStorage("Outbox", { name: "playground" });
    await sql.exec("DELETE FROM devices");
    server.clearLogs();
    const until = Date.now() + 15_000;
    while (Date.now() < until && !JSON.stringify(server.getLogs()).includes("notify.woke"))
      await new Promise((r) => setTimeout(r, 250));
    expect(JSON.stringify(server.getLogs())).toContain("notify.woke");
    expect(await sql.exec("SELECT * FROM alerts")).toEqual([]);
  }, 60_000);
});
