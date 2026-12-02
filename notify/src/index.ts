// notify's Worker, `shipify-notify` (ADR 0082): notifications now or at a set time, for Shipify and
// any app, on Cloudflare's free plan. It has no public address: only a Worker with a service
// binding to it calls it, and its `fetch` answers 404. A binding names one of its two ways in
// (calls.ts), with `props: { app }`, and each app has its own Durable Object, `Outbox`, named by
// the app: its key, devices, alerts and one alarm (box.ts). The only file that names Workers' own
// types: the rest is plain web code, so tests run it in Node as it is. It imports nothing outside
// notify/, so it can move out of Shipify with its folder.
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import type { Alert, NotifyCalls, PageCalls, When } from "./api.ts";
import { Box, type BoxCalls } from "./box.ts";
import { notifyCalls, pageCalls } from "./calls.ts";

interface Env {
  OUTBOX: DurableObjectNamespace<Outbox>;
}
/** What a caller's binding says, which only someone who may deploy that caller can set. */
interface Props {
  app?: string;
}

/** An app's name, as its Worker's: lower case, digits and dashes. */
const APP = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** An app's box: its key, devices, alerts and one alarm, kept in its own SQLite. */
export class Outbox extends DurableObject<Env> {
  #box?: Box;

  #of(app?: string): Box {
    const storage = this.ctx.storage;
    this.#box ??= new Box(storage.sql, {
      now: Date.now,
      fetch: (input, init) => fetch(input, init),
      alarm: (at) => (at === undefined ? storage.deleteAlarm() : storage.setAlarm(at)),
      write: (line) => console.log(line),
    });
    this.#box.app(app);
    return this.#box;
  }

  key(app: string) {
    return this.#of(app).key();
  }
  save(app: string, who: string, subscription: unknown) {
    return this.#of(app).save(who, subscription);
  }
  off(app: string, who: string, endpoint?: string) {
    return this.#of(app).off(who, endpoint);
  }
  send(app: string, who: string, alert: Alert) {
    return this.#of(app).send(who, alert);
  }
  at(app: string, who: string, alert: Alert, when: When, keep?: unknown) {
    return this.#of(app).at(who, alert, when, keep);
  }
  cancel(app: string, who: string, tag?: string) {
    return this.#of(app).cancel(who, tag);
  }
  list(app: string, who: string) {
    return this.#of(app).list(who);
  }
  /** The alert due rang: send it, and set the alarm for the next one. */
  async alarm() {
    await this.#of().wake();
  }
}

/** The app's box, named by the caller's binding. A binding that names no app is a bug. */
function boxOf(env: Env, props: Props): BoxCalls {
  const app = props.app ?? "";
  if (!APP.test(app)) throw new Error("this binding to notify names no app in its props");
  const o = env.OUTBOX.getByName(app);
  return {
    key: () => o.key(app),
    save: (who, s) => o.save(app, who, s),
    off: (who, endpoint) => o.off(app, who, endpoint),
    send: (who, alert) => o.send(app, who, alert),
    at: (who, alert, when, keep) => o.at(app, who, alert, when, keep),
    cancel: (who, tag) => o.cancel(app, who, tag),
    list: (who) => o.list(app, who),
  } as BoxCalls;
}

/** For a caller with a sign-in, the edge: it names `to`, a chat it took from the sign-in. */
export class Notify extends WorkerEntrypoint<Env, Props> implements NotifyCalls {
  #calls() {
    return notifyCalls(boxOf(this.env, this.ctx.props));
  }
  key() {
    return this.#calls().key();
  }
  save(to: string, subscription: unknown) {
    return this.#calls().save(to, subscription);
  }
  off(to: string, endpoint?: string) {
    return this.#calls().off(to, endpoint);
  }
  send(to: string, alert: Alert) {
    return this.#calls().send(to, alert);
  }
  at(to: string, alert: Alert, when: When) {
    return this.#calls().at(to, alert, when);
  }
  cancel(to: string, tag?: string) {
    return this.#calls().cancel(to, tag);
  }
  list(to: string) {
    return this.#calls().list(to);
  }
}

/** For an app's pages: each call carries the page's own subscription, and there's no send. */
export class Page extends WorkerEntrypoint<Env, Props> implements PageCalls {
  #calls() {
    return pageCalls(boxOf(this.env, this.ctx.props));
  }
  key() {
    return this.#calls().key();
  }
  save(subscription: unknown) {
    return this.#calls().save(subscription);
  }
  off(subscription: unknown) {
    return this.#calls().off(subscription);
  }
  at(subscription: unknown, alert: Alert, when: When) {
    return this.#calls().at(subscription, alert, when);
  }
  cancel(subscription: unknown, tag?: string) {
    return this.#calls().cancel(subscription, tag);
  }
  list(subscription: unknown) {
    return this.#calls().list(subscription);
  }
}

/** No public address: a binding with no entrypoint reaches this, and nothing else does. */
export default {
  fetch: () => new Response("Not found", { status: 404 }),
} satisfies ExportedHandler<Env>;
