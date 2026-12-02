// The watch's runs (ADR 0019, docs/watch.md): what watch.yml runs when the watch (the edge's check
// every 5 minutes) or you press one of its buttons. Each is one job:
//   due      what's due now (lib: taskDue starts each due task's own run and closes a quiet part),
//            each box's weekly clean-up once its last is a week old, and once a week in all the
//            weekly steps: closed chats' files and the 30-day close (task/sweep.ts, ADR 0069),
//            here so they never wait for a box (task #876), this box's runner's cache of
//            actions filled (lib/action-cache.ts), its own setup update when main's is newer
//            (lib/box-update.ts), its health, and the schedule (the soonest time is
//            `watch.next`, which the watch reads)
//   cleanup  one box's weekly clean-up: its own setup update when it's due, closed or deleted
//            tasks' folders, the agents' leftover run folders (lib/sandbox.ts), old agent
//            installs, the runner's cache of actions kept to the pins, doctor (the workflow
//            prunes the package caches after, while no other slot runs)
//   alert    what the watch saw change: a box offline, back, new or gone (its console link then
//            taken out by the status task's github job); an app failing or back; the backup
//            switch to follow the boxes (the status task's github job flips it, ADR 0083)
// A box knows none of this: it runs what the queue hands it. The status issue is the record.
import { readdirSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { backupFound, NEEDS_YOU_LABEL, STATUS_LABEL, whose } from "../contracts/index.ts";
import { doorLogin } from "../kernel/snapshot.ts";
import { actionsSaid, boxPins, keepActions } from "../lib/action-cache.ts";
import { agentNews, tidyTools } from "../lib/agent-install.ts";
import { loadExecutors } from "../lib/agents.ts";
import { boxFacts } from "../lib/box-facts.ts";
import { otherSlotBusy, type Updated, updateBox } from "../lib/box-update.ts";
import { findStack } from "../lib/catalog.ts";
import { copySetting, PLATFORM_ROOT } from "../lib/config.ts";
import { CONSOLES, consolesOf } from "../lib/consoles.ts";
import { platformRepo } from "../lib/github.ts";
import { readKeyDates } from "../lib/key-dates.ts";
import { nodeEnding } from "../lib/node-support.ts";
import { ok, type Result } from "../lib/output.ts";
import { cleanStaleRuns, onGitHubMachine, pruneContainers } from "../lib/sandbox.ts";
import {
  addEvent,
  applyFindings,
  keepRepos,
  readFindings,
  readStatusIssue,
  type StatusIssueState,
  setBox,
  setCleanup,
  setSwept,
  setUpcoming,
  updateStatusIssue,
} from "../lib/status-issue.ts";
import { findStatus, type TaskState } from "../lib/task.ts";
import { newer } from "../lib/versions.ts";
import { cleanupsUnderWay, pressWatch, watchRuns } from "../lib/watch.ts";
import { doctor } from "./doctor.ts";
import { alertReply, toYourChats } from "./task/alert.ts";
import { BACKUP_MACHINE, rec, timeZone, tryOr } from "./task/context.ts";
import {
  countSkills,
  type DigestFacts,
  digestDue,
  digestNext,
  digestText,
  lapsedLists,
  projectsWeek,
} from "./task/digest.ts";
import { type Due, keepRecipes } from "./task/due.ts";
import { jobReasons, startLeftovers } from "./task/leftovers.ts";
import { nearlyFull, readNotebook } from "./task/notebook.ts";
import { weeklySteps } from "./task/sweep.ts";
import { cleanUpTasks, runUrl, taskDue } from "./task.ts";

const WEEK = 7 * 24 * 60 * 60_000;
const inActions = () => process.env.GITHUB_ACTIONS === "true";
/** In a job on a box: not GitHub's machine, where a due run goes while no box is online (ADR 0083)
 * and has no box of its own to clean up, update or report on. */
const onABox = () => inActions() && !onGitHubMachine();
/**
 * The runner's cache of actions (box setup 19, lib/action-cache.ts), kept to the box's workflows'
 * pins; `prune` removes the rest. Nothing on a box before setup 19, or a PC.
 */
const keepCache = (prune: boolean) =>
  keepActions(
    tryOr(() => boxPins(), []),
    process.env.ACTIONS_RUNNER_ACTION_ARCHIVE_CACHE,
    { prune },
  ).catch(() => undefined);
/**
 * The box this run is on: the box its slot belongs to (SHIPIFY_BOX, from the slot's `.env`, ADR
 * 0020), else its runner's name in a job, else this machine's name.
 */
const thisBox = () =>
  onGitHubMachine()
    ? BACKUP_MACHINE
    : process.env.SHIPIFY_BOX || process.env.RUNNER_NAME || hostname();

/** The due run: what's due, each box's clean-up once a week, this box's health, the schedule. */
export async function watchDue(): Promise<Result> {
  const repo = platformRepo();
  const at = new Date();
  const box = thisBox();
  const due = taskDue(at);
  const data = due.data ?? { upcoming: [], events: [], apps: [] };
  // Recipes and their tasks, kept in step with recipes/ on main (ADR 0032).
  const recipes = keepRecipes();
  const events = [...data.events, ...recipes.events];
  // Each box the record knows, and this one: a clean-up when its last one is a week old (or it has
  // none yet), unless it's offline or one is already under way.
  const record = readStatusIssue();
  const boxes = new Set(Object.keys(record.boxes));
  if (onABox()) boxes.add(box);
  const underWay = cleanupsUnderWay(watchRuns(repo));
  const started: string[] = [];
  for (const name of [...boxes].sort()) {
    const last = record.cleanups[name]?.at;
    if (record.boxes[name]?.offline || underWay.has(name)) continue;
    if (last && at.getTime() - Date.parse(last) < WEEK) continue;
    const r = pressWatch({ run: "cleanup", box: name }, repo);
    if (r.ok) started.push(name);
    events.push(
      r.ok
        ? `started ${name}'s weekly clean-up`
        : `couldn't start ${name}'s clean-up: ${r.error.slice(0, 200)}`,
    );
  }
  // The weekly steps (ADR 0069), once a week in all: here, wherever this run is, so they never
  // wait for a box (task #876). From this run's start, so a week missed catches up. Whether they're
  // due comes from the record read above; the update reads it again to take them.
  const swept = await weeklySteps(at, {
    read: () => record,
    update: (change) => updateStatusIssue(change, { timeZone: timeZone() }),
  });
  if (swept) events.push(`Weekly clean-up: ${swept.said}`);
  // The weekly digest (ADR 0053): its next time kept in the record, and what waits on you read only
  // when it's said.
  const digestAt = digestNext(copySetting("SHIPIFY_DIGEST"), at, timeZone());
  const sayDigest = digestDue(record.watch.digest, digestAt, at);
  const waiting = sayDigest
    ? tryOr(
        () =>
          rec()
            .issues({ labels: [NEEDS_YOU_LABEL] })
            // A guest's chat waits on them, not you (ADR 0071).
            .filter((i) => !i.pull_request && !whose(i))
            .map((i) => ({ n: i.number, title: i.title })),
        [] as { n: number; title: string }[],
      )
    : [];
  // The week's tasks, for the digest's skills (their run rows) and the lists that lapsed (task
  // #786), and your projects (ADR 0070), one read each: read only when it's said.
  const week = sayDigest ? tryOr(() => weekTasks(at), undefined) : undefined;
  const rows = week?.flatMap((t) => t.state.runs ?? []);
  const projects = sayDigest
    ? tryOr(() => projectsWeek(rec().liveProjects(), at), undefined)
    : undefined;
  // The agents' pins beside their newest, and any advisory against one (task #673): the reads
  // executors.json names, with no key, only when it's said.
  const agents = sayDigest ? ((await agentNews(loadExecutors())) ?? null) : undefined;
  // The runner's cache of actions on this box (box setup 19): a pin new since, downloaded once.
  const cached = onABox() ? actionsSaid(await keepCache(false)) : "";
  if (cached) events.push(`${box}: ${cached}`);
  // This box's own setup update (box setup 14), when main's is newer: last, as it takes minutes.
  const updated = onABox() ? tryOr(() => updateBox(box), undefined) : undefined;
  const posted = updateStatusIssue(
    (s) => {
      s.watch = { ...s.watch, last: at.toISOString(), box, run: runUrl(), digest: digestAt };
      setUpcoming(s, data.upcoming);
      for (const e of events) addEvent(s, e, at.toISOString());
      const update = sayUpdate(s, updated, at.toISOString());
      // What the weekly steps did, for the digest's Files line; two that failed in a row: said.
      const sweptSays = swept ? setSwept(s, swept) : undefined;
      // Every app, for the edge's /apps and its health guard (ADR 0031), keeping what the watch saw.
      // What the watch saw (failing) and what an operation said (paused) are kept.
      if (data.apps.length)
        s.apps = data.apps.map(({ stack: _, ...a }) => {
          const was = s.apps.find((x) => x.id === a.id);
          const paused = a.paused ?? was?.paused;
          return {
            ...a,
            ...(paused ? { paused: true } : {}),
            ...(was?.failing && !paused ? { failing: was.failing } : {}),
          };
        });
      if (recipes.rows) s.recipes = recipes.rows;
      // Shipify's own repos as just read, for /repos and the web chat's Change a repo (ADR 0047).
      if (data.repos) keepRepos(s, data.repos, at.toISOString());
      const health = onABox() ? setBox(s, box, boxFacts()) : undefined;
      // A recipe file that doesn't read is said once (until it changes): never silent.
      const bad = recipes.problems.filter(
        (p) => !s.alerted.includes(`recipe:${p.file}:${p.problem}`),
      );
      for (const p of bad) s.alerted.push(`recipe:${p.file}:${p.problem}`);
      const said = bad.map((p) => `- \`${p.file}\` doesn't read: ${p.problem}. Fix it in a PR.`);
      const skills = rows ? countSkills(rows, skillsOnMain(), at) : undefined;
      // Each list that lapsed unanswered, named once: its key kept with the notes said.
      const lapsed =
        sayDigest && week
          ? lapsedLists(
              week.filter((t) => !t.guest),
              at,
              s.alerted,
            )
          : [];
      if (lapsed.length) s.alerted = [...s.alerted, ...lapsed.map((l) => l.key)].slice(-100);
      const node = sayDigest ? nodeEnding(process.versions.node, at) : undefined;
      const digest = sayDigest
        ? digestText(
            {
              ...digestFacts(s, data.apps, waiting, at),
              skills,
              ...(projects?.length ? { projects } : {}),
              ...(agents !== undefined ? { agents } : {}),
              ...(lapsed.length ? { lapsed } : {}),
              ...(node ? { node } : {}),
            },
            whenHere,
          )
        : "";
      const text = [
        update,
        health,
        sweptSays,
        said.length ? `**Recipes**\n\n${said.join("\n")}` : "",
        digest,
      ]
        .filter(Boolean)
        .join("\n\n");
      return text ? alertReply(text) : undefined;
    },
    { timeZone: timeZone() },
  );
  await toYourChats(posted);
  const cleaning = started.length ? `; started ${started.join(", ")}'s clean-up` : "";
  return ok("watch due", `${due.summary}${cleaning}`);
}

const DAY = 24 * 3600_000;

/** The week as the digest says it (ADR 0053): from the record and the apps the due run just read. */
function digestFacts(
  s: StatusIssueState,
  apps: Due["apps"],
  waiting: { n: number; title: string }[],
  at: Date,
): DigestFacts {
  const keys = Object.entries(readKeyDates(copySetting("SHIPIFY_KEY_DATES")))
    .map(([name, date]) => ({
      name,
      date,
      days: Math.ceil((Date.parse(date) - at.getTime()) / DAY),
    }))
    .filter((k) => k.days <= 30)
    .sort((a, b) => a.days - b.days);
  return {
    boxes: Object.entries(s.boxes).map(([name, b]) => ({ name, online: !b.offline })),
    apps: apps.map((a) => {
      const seen = s.apps.find((x) => x.id === a.id);
      const now = a.stack
        ? tryOr(() => findStack(a.stack?.id ?? "").version, undefined)
        : undefined;
      return {
        id: a.id,
        ...(seen?.failing ? { failing: true } : {}),
        ...(seen?.paused ? { paused: true } : {}),
        ...(a.stack && now && newer(now, a.stack.version)
          ? { behind: { stack: a.stack.id, from: a.stack.version, to: now } }
          : {}),
      };
    }),
    waiting,
    upcoming: { count: s.upcoming.length, ...(s.upcoming[0] ? { next: s.upcoming[0].next } : {}) },
    keys,
    ...(s.watch.swept ? { files: s.watch.swept } : {}),
  };
}

/**
 * Every task updated this week, with its state from its status comment: its run rows (the skills
 * count only the week's) and its lists (task #786). Eight days back, so a list that lapsed a day
 * after it was made, just after the last digest, is read too. Pull requests have none; a guest's
 * chat (`guest`) waits on them, not you (ADR 0071).
 */
function weekTasks(at: Date): { n: number; title: string; guest: boolean; state: TaskState }[] {
  const since = new Date(at.getTime() - 8 * DAY).toISOString();
  return rec()
    .issues({ state: "all", since })
    .filter((i) => !i.pull_request)
    .map((i) => ({
      n: i.number,
      title: i.title,
      guest: Boolean(whose(i)),
      state: findStatus(rec().comments(i.number)).state,
    }));
}

/** The skills on main: each folder of skills/ in this copy of Shipify. */
const skillsOnMain = (): string[] =>
  tryOr(
    () =>
      readdirSync(join(PLATFORM_ROOT, "skills")).filter((d) =>
        statSync(join(PLATFORM_ROOT, "skills", d)).isDirectory(),
      ),
    [] as string[],
  );

/** A time as your chats read it: the day and the hour, in your copy's time zone. */
const whenHere = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timeZone(),
  }).format(new Date(iso));

/**
 * Whether the door still answers, for the weekly clean-up (ADR 0027): an unsigned ping, which a
 * door that's up refuses as unproven (401), so no key is needed. Nothing when there's no door.
 */
export async function doorAnswers(
  url = process.env.SHIPIFY_DOOR_URL,
  get: (u: string) => Promise<number> = async (u) =>
    (await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(10_000) })).status,
): Promise<string | undefined> {
  if (!url) return undefined;
  try {
    const status = await get(`${url.replace(/\/$/, "")}/health`.replace("/door/health", "/health"));
    if (status === 200) return "the door answers";
    if (status >= 300 && status < 400)
      return "the door is behind the sign-in: let /door/* through (docs/door.md)";
    return `the door didn't answer as it should (${status}): pnpm ship door check`;
  } catch (e) {
    return `the door didn't answer (${(e as Error).message.slice(0, 80)}): pnpm ship door check`;
  }
}

/**
 * One box's weekly clean-up: the tasks' leftovers and the agents' old run folders (removed as each
 * slot's agent, who owns them), then doctor, all on the status issue.
 */
export async function watchCleanup(boxArg?: string): Promise<Result> {
  // The box it's on is the truth; the input says which box was meant.
  const box = process.env.SHIPIFY_BOX || process.env.RUNNER_NAME || boxArg || hostname();
  const started = new Date();
  const at = started.toISOString();
  // Its own setup update first (box setup 14), when main's is newer: doctor then sees the result.
  const updated = inActions() ? tryOr(() => updateBox(box), undefined) : undefined;
  const t = cleanUpTasks();
  const runs = cleanStaleRuns();
  // On a box, its shared tools kept to the agents' pinned versions and two Node versions, and each
  // slot's containers' images pruned (ADR 0064), only while no other slot runs (a run in flight
  // keeps what it uses).
  const onBox = Boolean(process.env.RUNNER_TOOL_CACHE);
  const idle = onBox && !otherSlotBusy();
  const tidied = idle ? tryOr(() => tidyTools(loadExecutors()), [] as string[]) : [];
  const images = idle ? pruneContainers() : { pruned: 0, failed: [] as string[] };
  // The runner's cache of actions (box setup 19): filled, and what no workflow pins removed. A
  // job setting up meanwhile that finds its archive gone downloads it, as before.
  const cached = actionsSaid(await keepCache(true));
  // A notebook page nearly full is said.
  const full = tryOr(() => nearlyFull(readNotebook()), [] as string[]);
  const door = await doorAnswers();
  const d = await doctor();
  const checks = (d.checks ?? []).map((c) => ({
    ok: c.ok,
    name: c.name,
    detail: c.detail,
    fix: c.fix,
  }));
  const agents = `${runs.removed ? `, ${runs.removed} old agent run folder(s) removed` : ""}${runs.failed.length ? `; couldn't clean ${runs.failed.join(", ")}` : ""}${tidied.length ? `, old tools removed (${tidied.join(", ")})` : ""}${images.pruned ? `, containers' images removed (${images.pruned} slot(s))` : ""}${images.failed.length ? `; couldn't prune containers of ${images.failed.join(", ")}` : ""}${onBox && !idle ? "; tools and images left as they are (another slot is busy)" : ""}${cached ? `, ${cached}` : ""}`;
  const summary = `${t.folders} task folder(s) removed${agents}${full.length ? `; notebook pages nearly full, to split: ${full.join(", ")}` : ""}${door ? `; ${door}` : ""}`;
  const posted = updateStatusIssue(
    (s) => {
      const update = sayUpdate(s, updated, at);
      const doctorSays = setCleanup(s, box, { at, run: runUrl(), summary, checks });
      const health = inActions() ? setBox(s, box, boxFacts()) : undefined;
      const said = [update, doctorSays, health].filter(Boolean).join("\n\n");
      return said ? alertReply(said) : undefined;
    },
    { timeZone: timeZone() },
  );
  await toYourChats(posted);
  return ok("watch cleanup", `${box}: ${summary}`, { checks: d.checks });
}

/**
 * A box's own setup update (lib/box-update.ts) on the status task: an event, and what to say in
 * your chats, once per version (a failure that's tried again a day later says nothing new).
 */
function sayUpdate(s: StatusIssueState, u: Updated | undefined, at: string): string | undefined {
  if (!u || s.alerted.includes(u.key)) return undefined;
  s.alerted = [...s.alerted, u.key].slice(-100);
  addEvent(s, u.event, at);
  return u.said;
}

/**
 * The watch saw something change (ADR 0031): written on the status task, and, when you'd care, a
 * reply there that the door copies to your default channels. The findings come as the argument, or
 * from the newest findings comment the door App left on the status task with its doorbell.
 */
export async function watchAlert(json: string | undefined): Promise<Result> {
  const raw = json ?? latestFindings();
  if (!raw) return ok("watch alert", "no findings to note");
  const { findings, dropped } = readFindings(raw);
  if (dropped.length)
    process.stderr.write(`  … dropped, not a known name or state: ${dropped.join(", ")}\n`);
  // A gone box's console link goes with it (task #803), and the backup switch follows the boxes
  // (ADR 0083): only the bot's key writes a variable, so the status task's github job does each,
  // on GitHub's machines, started once for both. The job says what it did. Started first: once it
  // is, the switch's own message says the boxes offline or back, and this comment leaves their
  // lines to it (ADR 0084), one message each way; if it can't be started, they stay here.
  const backup = backupFound(raw);
  const why = jobReasons({ boxes: findings.boxes, backup }, consolesOf(copySetting(CONSOLES)));
  const started = why.length > 0 && startLeftovers();
  let changed = false;
  const posted = updateStatusIssue(
    (s) => {
      const before = JSON.stringify([s.boxes, s.apps, s.channels, s.alerted]);
      const comment = applyFindings(s, findings, undefined, started ? backup : undefined);
      changed = JSON.stringify([s.boxes, s.apps, s.channels, s.alerted]) !== before;
      return comment ? alertReply(comment) : undefined;
    },
    { timeZone: timeZone() },
  );
  await toYourChats(posted);
  const seen = [
    ...Object.entries(findings.boxes).map(([n, st]) => `${n} ${st}`),
    ...Object.entries(findings.apps).map(([n, st]) => `${n} ${st}`),
    ...Object.entries(findings.channels ?? {}).map(([n, c]) => `${n} ${c.state}`),
  ];
  return ok(
    "watch alert",
    `${seen.length ? `${seen.join(", ")}${changed ? "" : " (nothing new)"}` : "nothing to note"}${started ? `; ${why.join(" and ")} (the status task's github job)` : ""}`,
  );
}

/** The newest findings the door App left on the status task with its doorbell: a hidden JSON line. */
function latestFindings(): string | undefined {
  const door = doorLogin();
  const s = tryOr(() => rec().issues({ labels: [STATUS_LABEL] })[0], undefined);
  if (!s || !door) return undefined;
  const found = [...rec().comments(s.number)]
    .reverse()
    .find((c) => c.user.login === door && c.body.includes("<!-- shipify-findings "));
  const m = found ? /<!-- shipify-findings (\{[^\n]*\}) -->/.exec(found.body) : null;
  return m?.[1];
}
