// notify's calls (ADR 0082 §3), as a caller sees them: types only, so a caller imports this file
// alone, as types (the edge does), and nothing of notify runs in it. Two ways in, each a
// WorkerEntrypoint a binding names, with `props: { app }`:
//   Notify  for a caller with a sign-in (the edge): each call names `to`, who gets an alert
//   Page    for an app's pages, which anyone can open: each call carries the page's own push
//           subscription, and notify works out `to` from it, so a page alerts only its own phone
// A refusal is `{ ok: false, why }` in plain words; only a bug throws.

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** A button on an alert: `snooze` sets it again in 5 minutes; any other opens `url`. */
export interface Button {
  /** Lower case, digits and dashes, 20 at most. */
  id: string;
  /** 30 characters at most. */
  title: string;
  /** A page of the app's own site (https); none opens the alert's own `url`. */
  url?: string;
}

/** What an alert says and does (ADR 0082 §4). */
export interface Alert {
  /** 100 characters at most. */
  title: string;
  /** 300 characters at most. */
  body?: string;
  /** One on screen per tag; `at` and `cancel` find an alert by it. None: notify makes one. */
  tag?: string;
  /** Where a tap goes: a page of the app's own site (https). Its origin signs the push. */
  url: string;
  /** The app's logo (192 px), the status bar's one-colour icon (96 px), a large picture (https). */
  icon?: string;
  badge?: string;
  image?: string;
  /** No sound and no vibration. */
  silent?: boolean;
  /** On by default: a newer alert with the same tag rings again. Off, it replaces it quietly. */
  renotify?: boolean;
  /** Its language, as a tag ("en"). */
  lang?: string;
  /** Two at most. */
  buttons?: Button[];
}

/**
 * When an alert rings: once, at a time (ms since 1970, up to a year ahead); or on days at a local
 * time in a zone (1 is Monday, 7 is Sunday; no days is every day).
 */
export type When = { at: number } | { time: string; days?: number[]; zone: string };

export type Refused = { ok: false; why: string };

/** A device, for people: a short id (its address's SHA-256, 8 hex), its push service, since (ms). */
export interface DeviceSeen {
  id: string;
  service: string;
  since: number;
}

/** An alert set, for people: its tag, title, next time (ms), and whether it repeats. */
export interface AlertSeen {
  tag: string;
  title: string;
  next: number;
  repeats: boolean;
}

export type Key = { ok: true; key: string } | Refused;
export type Devices = { ok: true; devices: DeviceSeen[] } | Refused;
/** How a send went: devices that took it, were gone (dropped), or didn't; each push service's answer. */
export type Sent =
  | { ok: true; sent: number; gone: number; failed: number; answers: string[] }
  | Refused;
export type Scheduled = { ok: true; tag: string; next: number } | Refused;
export type Cancelled = { ok: true; cancelled: number } | Refused;
export type Listed = { ok: true; devices: DeviceSeen[]; alerts: AlertSeen[] } | Refused;

/** `Notify`: for a caller with a sign-in, which names `to` from it (a chat). */
export interface NotifyCalls {
  /** The app's public key, which a page subscribes with (base64url). */
  key(): Promise<Key>;
  /** Keeps a device for `to`: a sixth replaces the oldest. Back come `to`'s devices. */
  save(to: string, subscription: unknown): Promise<Devices>;
  /** Turns one device off by its address, or all of `to`'s devices, with their alerts. */
  off(to: string, endpoint?: string): Promise<Devices>;
  /** Sends now to each device of `to`. */
  send(to: string, alert: Alert): Promise<Sent>;
  /** Sets an alert for `to`; the same tag replaces it. */
  at(to: string, alert: Alert, when: When): Promise<Scheduled>;
  /** Cancels one alert by its tag, or all of `to`'s. */
  cancel(to: string, tag?: string): Promise<Cancelled>;
  list(to: string): Promise<Listed>;
}

/** `Page`: for an app's pages. Each call carries the page's own subscription; there's no send. */
export interface PageCalls {
  key(): Promise<Key>;
  save(subscription: unknown): Promise<Devices>;
  /** This phone off, with its alerts. */
  off(subscription: unknown): Promise<Devices>;
  /** Keeps this phone too, so an alert set is one call. */
  at(subscription: unknown, alert: Alert, when: When): Promise<Scheduled>;
  cancel(subscription: unknown, tag?: string): Promise<Cancelled>;
  list(subscription: unknown): Promise<Listed>;
}
