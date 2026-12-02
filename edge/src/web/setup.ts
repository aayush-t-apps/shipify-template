// Status & setup and the model menu (ADR 0036, "☰ Setup"; ADR 0039): what's hard to see on GitHub
// or Telegram, in one place, read-only. The door App can't read the repo's files, so executors.json
// and tools.json are built into the edge when it deploys. Nothing secret is here: names, states and
// public addresses.
import {
  type AgentSeen,
  agentsSeen,
  boxOf,
  CHATS,
  INSTANT,
  zoneName,
  effortsFor,
  gatewayName,
  GUEST_RULES,
  guestLabel,
  guestOwns,
  PERSONALITY_TOPIC,
  PRESETS,
  presetOf,
  voiceOf,
  whose,
  withoutLine,
} from "../../../cli/contracts/index.ts";
import executors from "../../../executors.json" with { type: "json" };
import pkg from "../../../package.json" with { type: "json" };
import tools from "../../../tools.json" with { type: "json" };
import { backupAsked } from "../alerts.ts";
import { CHANNELS } from "../channels/index.ts";
import type { DeviceSeen, Deps, Env } from "../env.ts";
import { bucketOf, build, missing, notifyOf } from "../env.ts";
import { cached } from "../cache.ts";
import { github } from "../github.ts";
import { guestsOf } from "../guests.ts";
import { listed } from "../store.ts";
import { runners, type Settings, statusTask, toBoxes } from "../settings.ts";
import { MOST_BYTES, MOST_FILES } from "./files.ts";
import { REPEAT_KINDS, REPEAT_WHEN, repeatModels } from "./forms.ts";
import { read, reader } from "./gh.ts";
import { type Devices, type Menu, MOST_CHARS, type Setup } from "./shapes.ts";

/** The tool in tools.json that sets the chat up: the one whose way in is the `web` door. */
const tool =
  Object.entries(tools as Record<string, { in?: { door?: string } }>).find(
    ([, t]) => t?.in?.door === "web",
  )?.[0] ?? "";
export const ADD = `pnpm ship add ${tool} --yes`;

type Gateway = { description?: string; key?: string };

/**
 * One agent for the menu: its models, each with its efforts, its Auto, and its efforts (any other
 * model its gateway has takes them).
 */
const menuOf = ([id, e]: readonly [string, AgentSeen]) => ({
  id,
  ...(e.name ? { name: e.name } : {}),
  ...(e.gateway ? { gateway: e.gateway } : {}),
  ...(e.extends ? { of: e.extends } : {}),
  ...(e.gateway ? { via: gatewayName(e.gateway) } : {}),
  efforts: e.efforts ?? [],
  models: (e.models ?? []).map((m) => ({
    id: m,
    efforts: effortsFor(e, m),
    ...(e.about?.[m] ? { about: e.about[m] } : {}),
  })),
  auto: { model: e.auto?.model ?? "", effort: e.auto?.effort ?? "" },
});

/**
 * The agents a `use` line may name, each with its models and Auto, the default one first (the page
 * names any other in a pick: "pi z-ai/glm-5.3"); the default one's models and Auto as before. A
 * guest's (ADR 0074) leave out an agent whose login is a file its commands can read: their runs
 * never start it, as it would think with your own sign-in.
 */
export function models(guest = false) {
  const list = agentsSeen().filter(([, e]) => !guest || !e.login?.file);
  const d = menuOf(list[0] ?? ["", {}]);
  return { agents: list.map(menuOf), models: d.models, auto: d.auto };
}

/** The default agent's id, for a task's model said as a pick ("pi z-ai/glm-5.3" names its agent). */
export const defaultAgentId = () => models().agents[0]?.id ?? "";

/** The gateways, and whether `ship add` set each one's key (SHIPIFY_GATEWAYS: when). */
function gateways(s: Settings) {
  const all = (executors as { gateways?: Record<string, Gateway> }).gateways ?? {};
  return Object.entries(all).map(([id, g]) => ({
    id,
    about: g.description ?? "",
    ...(s.gateways[id] ? { since: s.gateways[id] } : {}),
  }));
}

/** The most repos a new chat's "Change a repo" offers: past that, you type its name. */
const MOST_STARTERS = 40;

/**
 * The key a page subscribes with for notifications (ADR 0050), from notify (ADR 0082), which makes
 * it once and keeps it: read once an hour. None without notify, or when it doesn't answer.
 */
export const pushKey = (env: Env, deps: Deps): Promise<string | undefined> => {
  const notify = notifyOf(env);
  if (!notify) return Promise.resolve(undefined);
  return cached(
    "web:notify:key",
    3_600_000,
    async () => {
      const r = await notify.key();
      if (!r.ok) throw new Error(r.why);
      return r.key;
    },
    deps.now(),
  ).catch(() => undefined);
};

/**
 * Devices kept, as notify lists them, for people: a short id (its address's SHA-256, 8 hex, never
 * the address; the page makes it too), its push service, and since when.
 */
export const devicesSeen = (list: DeviceSeen[]): Devices["devices"] =>
  list.map((d) => ({ id: d.id, service: d.service, since: new Date(d.since).toISOString() }));

/**
 * The status task, with its ETags, kept a minute: the menu, Setup and Repeats read it, and its
 * record changes only when the watch writes it.
 */
export const statusOf = (env: Env, deps: Deps) =>
  cached(
    `web:status:${env.GITHUB_REPO}`,
    60_000,
    () => statusTask(github(env, deps), reader(env, deps)),
    deps.now(),
  );

/** Your screens, by their GET routes' names (ADR 0071, GUEST_RULES): a guest's page never opens them. */
const YOURS = Object.entries(GUEST_RULES.routes).flatMap(([k, rule]) =>
  rule === "owner" && k.startsWith("GET ") ? [k.slice(4)] : [],
);

export async function menu(
  env: Env,
  deps: Deps,
  files: boolean,
  guest?: { name: string },
): Promise<Menu> {
  // A guest's menu holds nothing of yours: no repos, projects, apps or record read for them.
  const record = guest
    ? undefined
    : await statusOf(env, deps)
        .then((s) => s?.record)
        .catch(() => undefined);
  const key = await pushKey(env, deps);
  const commands = [
    ...CHATS.map((c): [string, string] => [c.chat, c.says]),
    ...INSTANT.map(([c, says]): [string, string] => [c, says]),
  ];
  return {
    v: 1,
    ...models(Boolean(guest)),
    // "Change a repo" (ADR 0047): Shipify's own account's repos, as the record keeps them.
    repos: (record?.repos.names ?? []).slice(0, MOST_STARTERS),
    // A project's page (ADR 0065): which are Shipify's projects, and their apps, from the same read.
    projects: record?.repos.projects ?? [],
    apps: (record?.apps ?? []).map((a) => ({
      id: a.id,
      url: a.url,
      failing: Boolean(a.failing),
      paused: Boolean(a.paused),
    })),
    commands: guest ? commands.filter(([c]) => GUEST_RULES.commands.includes(c)) : commands,
    ...(guest ? { guest: { ...guest, yours: YOURS } } : {}),
    files: { on: files, most: MOST_FILES, bytes: MOST_BYTES },
    ...(key ? { notifications: { key } } : {}),
    chars: MOST_CHARS,
    // Times are the owner's zone's: the form says which ("09:00 IST").
    repeat: {
      kinds: [...REPEAT_KINDS],
      models: repeatModels(),
      when: REPEAT_WHEN,
      zone: zoneName(new Date(deps.now()).toISOString()),
    },
    version: build(env),
  };
}

const list = (v: unknown) =>
  Array.isArray(v)
    ? v.map((x) => {
        if (typeof x === "string") return x;
        // A pre-approved form names its call.
        const o = x as { name?: unknown; call?: unknown };
        return String(o?.name ?? o?.call ?? "");
      })
    : v && typeof v === "object"
      ? Object.keys(v)
      : [];

export async function setup(env: Env, deps: Deps, s: Settings, chat: string): Promise<Setup> {
  const gh = github(env, deps);
  const notify = notifyOf(env);
  const [raw, record, runs, devices, guests, personality] = await Promise.all([
    runners(gh, deps.now(), 30_000, reader(env, deps)).catch(() => []),
    statusOf(env, deps)
      .then((x) => x?.record)
      .catch(() => undefined),
    read<{ workflow_runs?: { id: number; status: string; display_title: string }[] }>(
      env,
      deps,
      `repos/${gh.repo}/actions/workflows/task.yml/runs?per_page=20`,
    ).catch(() => ({ workflow_runs: [] })),
    // The devices the chat notifies (ADR 0050), as notify lists them (ADR 0082): one call.
    notify
      ? notify
          .list(chat)
          .then((r) => (r.ok ? devicesSeen(r.devices) : []))
          .catch(() => [])
      : undefined,
    guestsSeen(env, deps, s).catch(() => undefined),
    personalitySeen(env, deps).catch(() => undefined),
  ]);
  // Which task each busy slot is on: each live run's job names its runner (four runs at most).
  const live = (runs.workflow_runs ?? []).filter((r) => r.status === "in_progress").slice(0, 4);
  const onBox = new Map<string, number[]>();
  await Promise.all(
    live.map(async (r) => {
      const n = Number(/^task #(\d+)$/.exec(r.display_title)?.[1] ?? 0);
      const jobs = await read<{ jobs?: { runner_name?: string | null }[] }>(
        env,
        deps,
        `repos/${gh.repo}/actions/runs/${r.id}/jobs?per_page=5`,
      ).catch(() => ({ jobs: [] }));
      for (const j of jobs.jobs ?? []) {
        const runner = raw.find((x) => x.name === j.runner_name);
        if (!runner || !n) continue;
        const box = boxOf(runner);
        onBox.set(box, [...(onBox.get(box) ?? []), n]);
      }
    }),
  );
  const repo = `https://github.com/${gh.repo}`;
  // Where tasks go while no box is online (ADR 0083): GitHub's machines, or the switch on its way.
  const all = toBoxes(raw);
  const away = all.length > 0 && !all.some((b) => b.online);
  const backup = s.backup
    ? ("on" as const)
    : away && (await backupAsked(gh, deps.now()))
      ? ("asked" as const)
      : undefined;
  return {
    v: 1,
    door: {
      closed: s.closed,
      version: pkg.version,
      commit: env.GIT_SHA ?? "dev",
      repo: gh.repo,
    },
    boxes: all.map((b) => {
      const seen = record?.boxes[b.name];
      const console = s.consoles[b.name];
      return {
        ...b,
        tasks: onBox.get(b.name) ?? [],
        look: (seen?.facts ?? []).flatMap((f) => (f.look ? [`${f.name}: ${f.look}`] : [])),
        ...(seen?.at ? { at: seen.at } : {}),
        ...(console ? { console } : {}),
      };
    }),
    ...(backup ? { backup } : {}),
    // The watch's own view, from the record already read: when it last looked, what's due, what
    // happened lately (the status page has the rest).
    watch: {
      ...(record?.watch.last ? { last: record.watch.last } : {}),
      ...(record?.watch.next ? { next: record.watch.next } : {}),
      events: (record?.events ?? []).slice(0, 5),
    },
    chats: Object.values(CHANNELS).map((ch) => ({
      id: ch.id,
      name: ch.name,
      ready: missing(env, ch.needs).length === 0,
      people: s.people.filter((p) => p.on[ch.id]).length,
    })),
    ...models(),
    gateways: gateways(s),
    apps: (record?.apps ?? []).map((a) => ({
      id: a.id,
      url: a.url,
      failing: Boolean(a.failing),
      paused: Boolean(a.paused),
    })),
    tools: Object.entries(tools as Record<string, unknown>).flatMap(([id, v]) => {
      if (id === "version" || typeof v !== "object" || !v) return [];
      const t = v as {
        description?: string;
        look?: unknown;
        act?: unknown;
        pre?: unknown;
        in?: { door?: string };
      };
      // A chat (its way in is a door) is in Chats, not here.
      if (t.in?.door) return [];
      return [
        {
          id,
          about: t.description ?? "",
          look: list(t.look),
          act: list(t.act),
          pre: list(t.pre),
        },
      ];
    }),
    keyDates: Object.entries(s.keyDates)
      .map(([name, date]) => ({ name, date }))
      .sort((a, b) => a.date.localeCompare(b.date)),
    links: {
      variables: `${repo}/settings/variables/actions`,
      actions: `${repo}/actions`,
      issues: `${repo}/issues`,
    },
    ...(devices ? { devices } : {}),
    ...(guests ? { guests } : {}),
    ...(personality ? { personality } : {}),
  };
}

/**
 * Setup → Personality (ADR 0078): your page as it is now, from one listing of the notebook's pages
 * (their raw text), and the presets. The menu changes it with the word `personality: …`, which the
 * box writes with no run, so this only reads.
 */
async function personalitySeen(env: Env, deps: Deps) {
  const gh = github(env, deps);
  type Page = {
    title?: string;
    body?: string | null;
    html_url?: string;
    labels?: { name?: string }[];
    pull_request?: unknown;
  };
  const pages = await read<Page[]>(
    env,
    deps,
    `repos/${gh.repo}/issues?labels=notebook&state=open&per_page=100`,
    { html: false },
  );
  const page = pages.find(
    (p) =>
      !p.pull_request &&
      new RegExp(`^Notebook:\\s*${PERSONALITY_TOPIC}\\s*$`, "i").test(p.title ?? "") &&
      !whose({ labels: p.labels }),
  );
  const words = page ? voiceOf(withoutLine(page.body)) : "";
  return {
    presets: PRESETS.map(({ id, name, words }) => ({ id, name, words })),
    preset: words ? (presetOf(words)?.id ?? "custom") : "default",
    words,
    ...(page?.html_url ? { url: page.html_url } : {}),
  };
}

/** Where guests sign in: the guests' door, at your edge's own address (ADR 0071). */
export const guestLink = (env: Env) =>
  `${env.SHIPIFY_DOOR_URL ? new URL(env.SHIPIFY_DOOR_URL).origin : ""}/guest/`;

/**
 * Setup → Guests (ADR 0071): on once SHIPIFY_ACCESS names the guests' Access application, the link
 * to send, and each guest with their chats (one issue list a guest, by their label), their files'
 * size (from the Files list, kept a minute) and when they were last in. None with no file store.
 */
async function guestsSeen(env: Env, deps: Deps, s: Settings) {
  const bucket = bucketOf(env);
  if (!bucket) return undefined;
  const gh = github(env, deps);
  const [g, files] = await Promise.all([
    guestsOf(env, deps),
    cached("web:files", 60_000, () => listed(bucket), deps.now()).catch(() => undefined),
  ]);
  const list = await Promise.all(
    g.guests.map(async (x) => {
      const chats = await read<unknown[]>(
        env,
        deps,
        `repos/${gh.repo}/issues?labels=${encodeURIComponent(guestLabel(x.id))}&state=all&per_page=100`,
        { html: false },
      ).catch(() => []);
      const bytes = (files?.files ?? [])
        .filter((f) => guestOwns(x.id, f.ref))
        .reduce((n, f) => n + f.meta.size, 0);
      return {
        id: x.id,
        email: x.email,
        name: x.name,
        added: new Date(x.added).toISOString(),
        ...(x.seen ? { seen: new Date(x.seen).toISOString() } : {}),
        chats: chats.length,
        bytes,
      };
    }),
  );
  return { on: Boolean(s.access?.guests), link: guestLink(env), list };
}
