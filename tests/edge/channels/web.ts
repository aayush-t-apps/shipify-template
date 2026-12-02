// The web chat's fixtures for the channel conformance suite (ADR 0036): messages as the chat's own
// routes hand them to the door, proven with the door App's key, and its "platform": the file store
// (R2, ADR 0069), since its replies are read in place on the task, notify, which keeps the devices
// it notifies (ADR 0082: its real code, on Node's SQLite), and a push service for them (ADR 0050).
import type { Deps, NotifyCalls } from "../../../edge/src/env.ts";
import { browser, pushService } from "../../notify/browser.ts";
import { localBox } from "../../notify/local.ts";
import { memoryKv } from "../kv.ts";
import { memoryR2 } from "../r2.ts";
import type { ChannelFixture, Mode } from "./fixture.ts";

const KEY = "door-app-key";
const store = memoryKv();
const r2 = memoryR2();
const NOW = Date.parse("2026-10-05T12:00:00Z");
const UP = "f-8000000000000-0123456789abcdef0123";

/** The proof the chat's routes make (edge/src/web/routes.ts), made here by hand. */
async function proof(secret: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode("shipify web chat v1"),
  );
  return Buffer.from(mac).toString("hex");
}
const PROOF = await proof(KEY);

const call = (body: string, p?: string) =>
  new Request("https://shipify.example.com/door/web", {
    method: "POST",
    headers: p === undefined ? {} : { "x-shipify-web-proof": p },
    body,
  });
const msg = (m: Record<string, unknown>) =>
  JSON.stringify({ id: "abc12345", chat: "me", user: "me", words: "", forwarded: false, ...m });

// notify as the edge's binding: each platform's own box, reaching that platform's push service.
let box = localBox();
let notifyDown = false;
const NOTIFY = new Proxy({} as NotifyCalls, {
  get:
    (_, call: keyof NotifyCalls) =>
    (...args: never[]) =>
      notifyDown
        ? Promise.reject(new Error("notify is down"))
        : (box.notify[call] as (...a: never[]) => unknown)(...args),
});

export const web: ChannelFixture = {
  env: {
    SHIPIFY_DOOR_APP_KEY: KEY,
    SHIPIFY_DOOR_URL: "https://shipify.example.com",
    FILES: store.kv as unknown as string,
    BUCKET: r2.bucket as unknown as string,
    NOTIFY: NOTIFY as unknown as string,
  },
  proven: (body) => call(body, PROOF),
  unproven: (body) => [call(body), call(body, "0".repeat(64))],
  messages: {
    text: {
      body: msg({ words: "hello there" }),
      want: { id: "abc12345", chat: "me", user: "me", words: "hello there" },
    },
    file: {
      body: msg({ words: "this", file: { ref: UP, name: "shot.png", type: "image/png", size: 3 } }),
      want: { ref: UP, kind: "a photo" },
    },
    reply: { body: msg({ words: "more", repliesTo: 12 }), task: 12 },
    forwarded: { body: msg({ words: "theirs", forwarded: true }) },
    ignored: [
      "not json",
      "[]",
      msg({ chat: "Not A Chat" }),
      msg({ words: 5 }),
      msg({ file: { ref: "../../etc/passwd", name: "x" } }),
    ],
  },
  chat: "me",
  file: { ref: UP, bytes: "png" },
  platform() {
    store.items.clear();
    store.state.down = false;
    r2.items.clear();
    r2.state.down = false;
    void r2.keep(UP, "png", { name: "shot.png", type: "image/png", size: 3, by: "you", at: 0 });
    const service = pushService();
    const deps: Deps = {
      now: () => NOW,
      sleep: async () => {},
      write: () => {},
      fetch: async (input, init) =>
        (await service.take(input, init)) ?? new Response(null, { status: 599 }),
    };
    box = localBox("shipify", { now: deps.now, fetch: deps.fetch });
    notifyDown = false;
    return {
      deps,
      mode(m: Mode) {
        store.state.down = m === "down";
        r2.state.down = m === "down";
        notifyDown = m === "down";
        service.status = m === "refused" ? 410 : 201;
      },
      async device() {
        const b = await browser();
        await box.notify.save("me", b.subscription);
        return () => Promise.all(service.got.map((g) => b.read(g.body)));
      },
      texts: () => [],
      files: () =>
        [...r2.items.entries()]
          .filter(([k, v]) => k.startsWith("f-") && v.meta.by === "run")
          .map(([, v]) => v.meta.name ?? ""),
      healthy() {},
    };
  },
};
