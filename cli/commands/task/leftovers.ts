// What a closed task leaves in your repos, cleared with no agent (task #779): its open PRs and its
// `task/…` branches, 7 days after the task closed, in every repo of Shipify's own account. `close`
// keeps a task's PRs, and a merge or a close can leave a branch: before this, each stayed for good.
// The weekly clean-up starts it once a week in all (sweep.ts): task.yml's `github` job on the status
// task, on GitHub's machines with the bot's key, which a box never holds; no new workflow, no new
// key. Its reads: your repos (one), their task branches with their open PRs (one query per 50
// repos), and those tasks' states (one, from the record); then a write for each PR and each branch.
// The same job takes out a gone box's console link (task #803; the watch's alert starts it too):
// one write when a box is gone. And first, the backup switch (ADR 0083; the alert starts it for
// that too): SHIPIFY_BACKUP set while no box is online, deleted when one is, from the runners it
// reads itself (one read, shared with the consoles); when it turns on, the runs that wait for a box
// are moved: cancelled and started again on GitHub's machines.
// The status task's Recent says what it did, and an alert the switch.
import {
  BACKUP_REFUSED,
  BACKUP_RETRY,
  type BackupFinding,
  boxesUp,
  LEFT_DAYS,
} from "../../contracts/index.ts";
import {
  BACKUP,
  BACKUP_ON,
  type BoxRunner,
  cancelRun,
  keepBackup,
  onceOnly,
  readRunners,
  runJobs,
  type WaitingRun,
  waitingRuns,
} from "../../lib/backup.ts";
import { copySetting } from "../../lib/config.ts";
import {
  boxesOnGitHub,
  CONSOLES,
  consolesOf,
  goneConsoles,
  keepConsoles,
  readConsoles,
} from "../../lib/consoles.ts";
import {
  closePr,
  deleteBranch,
  platformRepo,
  type TaskBranch,
  taskBranches,
} from "../../lib/github.ts";
import { fail, ok, type Result } from "../../lib/output.ts";
import type { TaskRecord } from "../../lib/plugins/record.ts";
import { liveRepos } from "../../lib/projects-on-github.ts";
import {
  addEvent,
  type StatusIssueState,
  statusIssueNumber,
  updateStatusIssue,
} from "../../lib/status-issue.ts";
import { alertReply, toYourChats } from "./alert.ts";
import { queue, rec, timeZone } from "./context.ts";

const DAY = 24 * 3600_000;

/** The task a branch is for: `task/12-a-few-words` is #12's. */
export function taskOf(branch: string): number | undefined {
  const n = Number(/^task\/(\d+)(?:-|$)/.exec(branch)?.[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/**
 * The branches to clear: Shipify's (one named so by hand is left), of a task closed 7 days ago or
 * more. An open task's, one closed since, and one whose task isn't an issue are kept.
 */
export function leftovers(
  branches: TaskBranch[],
  closed: Map<number, string>,
  at: Date,
): TaskBranch[] {
  return branches.filter((b) => {
    const n = taskOf(b.name);
    const when = Date.parse((n && closed.get(n)) || "");
    return b.ours && at.getTime() - when >= LEFT_DAYS * DAY;
  });
}

/** What the clean-up reads and writes. */
export interface LeftoversIo {
  record: Pick<TaskRecord, "closedAt">;
  /** Every task branch in your repos, with its open PRs. */
  branches(): TaskBranch[];
  closePr(url: string, comment: string): void;
  deleteBranch(repo: string, branch: string): void;
}

/** A PR's closing comment: why, and how to carry the work on. */
export const closedWhy = (task: string) =>
  `Its task, ${task}, closed ${LEFT_DAYS} days ago or more, so Shipify's weekly clean-up closes this PR and deletes its branch. To carry it on: **Restore branch** below, then write on the task.`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** `drop#3`, a PR as its link says it. */
const prName = (url: string) =>
  /github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)$/.exec(url)?.slice(1).join("#") ?? url;

/**
 * The clean-up: each leftover's open PRs closed with a comment, then its branch deleted. A PR that
 * didn't close keeps its branch, for next week. Its summary says what it did: "closed 1 PR
 * (shipify#760) and deleted 7 branches of tasks closed 7 days ago or more", "nothing left by
 * closed tasks", and what it couldn't, to try next week.
 */
export function clearLeftovers(
  at: Date,
  io: LeftoversIo,
  platform = platformRepo(),
): { said: string; closed: string[]; deleted: number; failed: number } {
  const branches = io.branches();
  const ns = [...new Set(branches.filter((b) => b.ours).flatMap((b) => taskOf(b.name) ?? []))];
  const picked = leftovers(branches, ns.length ? io.record.closedAt(ns) : new Map(), at);
  const closed: string[] = [];
  const failed: string[] = [];
  let deleted = 0;
  for (const b of picked) {
    let shut = true;
    for (const pr of b.prs)
      try {
        io.closePr(pr.url, closedWhy(`${platform}#${taskOf(b.name)}`));
        closed.push(pr.url);
      } catch {
        shut = false;
        failed.push(prName(pr.url));
      }
    if (!shut) continue;
    try {
      io.deleteBranch(b.repo, b.name);
      deleted++;
    } catch {
      failed.push(`${b.repo.split("/")[1]}:${b.name}`);
    }
  }
  const did = [
    closed.length ? `closed ${plural(closed.length, "PR")} (${closed.map(prName).join(", ")})` : "",
    deleted ? `deleted ${plural(deleted, "branch", "branches")}` : "",
  ].filter(Boolean);
  const said = [
    did.length
      ? `${did.join(" and ")} of tasks closed ${LEFT_DAYS} days ago or more`
      : failed.length
        ? ""
        : "nothing left by closed tasks",
    failed.length ? `couldn't clear ${failed.join(", ")}: next week` : "",
  ]
    .filter(Boolean)
    .join("; ");
  return { said, closed, deleted, failed: failed.length };
}

/** The clean-up's reads and writes on GitHub, with the bot's key (the `github` job's). */
export const liveLeftovers = (record: LeftoversIo["record"], token: string): LeftoversIo => ({
  record,
  branches: () => taskBranches(liveRepos(token), token),
  closePr: (url, comment) => closePr(url, comment, token),
  deleteBranch: (repo, branch) => deleteBranch(repo, branch, token),
});

// ---------------------------------------------------------------- what a gone box leaves

/** What the consoles' clean-up reads and writes. */
export interface ConsolesIo {
  /** The consoles as this job's variables had them at its start (SHIPIFY_VARS): no call. */
  kept(): Record<string, string>;
  /** The boxes GitHub has now. */
  boxes(): Set<string>;
  /** These boxes' consoles taken out of what GitHub keeps now. */
  takeOut(boxes: string[]): void;
}

/**
 * A gone box's console link (task #803): each box in SHIPIFY_CONSOLES with no runner on GitHub (14
 * days off, or removed there with no `box remove`) taken out, so `box list` and the web chat link
 * only boxes there are. An offline box keeps its own. No call when none is kept. What it did, for
 * Recent, or "" when it had nothing to do.
 */
export function dropGoneConsoles(io: ConsolesIo): string {
  const kept = io.kept();
  if (!Object.keys(kept).length) return "";
  const gone = goneConsoles(kept, io.boxes());
  if (!gone.length) return "";
  io.takeOut(gone);
  const one = gone.length === 1;
  const links = one
    ? `${gone[0]}'s console link`
    : `the console links of ${gone.slice(0, -1).join(", ")} and ${gone.at(-1)}`;
  return `took out ${links}: ${one ? "the box has" : "those boxes have"} no runner on GitHub`;
}

/**
 * The boxes the watch found gone that have a console link kept (SHIPIFY_CONSOLES): for them, the
 * alert starts the status task's github job.
 */
export const goneLinked = (found: Record<string, string>, kept: Record<string, string>) =>
  Object.keys(found)
    .filter((box) => found[box] === "gone" && box in kept)
    .sort();

/**
 * Why the alert starts the status task's github job: a gone box's console link, the backup switch
 * (ADR 0083). None: it doesn't. Started once, whatever the reasons.
 */
export const jobReasons = (
  found: { boxes: Record<string, string>; backup?: BackupFinding | undefined },
  kept: Record<string, string>,
): string[] => {
  const linked = goneLinked(found.boxes, kept);
  return [
    ...(linked.length ? [`${linked.join(", ")}'s console link goes`] : []),
    ...(found.backup ? ["the backup switch"] : []),
  ];
};

/** The consoles' reads and writes on GitHub, with the bot's key (the `github` job's). */
export const liveConsoles = (
  token: string,
  repo = platformRepo(),
  runners: () => BoxRunner[] = () => readRunners(repo, token),
): ConsolesIo => ({
  kept: () => consolesOf(copySetting(CONSOLES)),
  boxes: () => boxesOnGitHub(repo, token, runners()),
  takeOut: (boxes) => {
    const all = readConsoles(repo, token);
    if (!boxes.some((b) => b in all)) return;
    for (const b of boxes) delete all[b];
    keepConsoles(repo, all, token);
  },
});

// ---------------------------------------------------------------- the backup switch (ADR 0083)

/** What the switch reads and writes. */
export interface BackupIo {
  /** The runners GitHub has now: one read, shared with the consoles' clean-up. */
  runners(): BoxRunner[];
  /** The switch as this job's variables had it at its start (SHIPIFY_VARS): no call. */
  kept(): string | undefined;
  /** The switch set (`github`) or deleted, with the bot's key. Throws when GitHub refuses. */
  turn(on: boolean): void;
  /** A workflow's runs that wait: queued, or pending behind their task's own run. */
  runs(workflow: "task.yml" | "watch.yml", status: "queued" | "pending"): WaitingRun[];
  /** A run's latest jobs: each one's status and the labels it asks a machine for. */
  jobs(run: number): { status: string; labels: string[] }[];
  cancel(run: number): void;
  /** Whether the run started. */
  dispatch(workflow: string, inputs: Record<string, string>): boolean;
}

/**
 * What the switch did: turned on (and moved those runs), turned off, or refused; while it's on, the
 * runs that still waited for a box, moved; {} for nothing.
 */
export type Switched =
  | { turned?: never; refused?: never; moved?: string[]; failed?: string[] }
  | { turned: "on"; moved: string[]; failed: string[]; refused?: never }
  | { turned: "off"; back: string[]; refused?: never }
  | { refused: BackupFinding; why: string; turned?: never };

/** A task's run, by its run-name ("task #12"). */
const taskRun = (r: WaitingRun) => {
  const n = Number(/^task #(\d+)$/.exec(r.display_title)?.[1]);
  return r.event !== "push" && Number.isSafeInteger(n) && n > 0 ? n : undefined;
};

/**
 * The runs that wait for a box, started again on GitHub's machines: each run whose queued job asks
 * for a box is cancelled, then its task dispatched once (it reads all your unread words, ADR 0040),
 * and a due run likewise, once. A task's run pending behind the one moved is cancelled first, so it
 * can't take the freed turn. A push of merged plans isn't moved: a dispatch can't carry it.
 */
function moveWaiting(io: BackupIo): { moved: string[]; failed: string[] } {
  const queued = io.runs("task.yml", "queued");
  const pending = io.runs("task.yml", "pending");
  const dues = io.runs("watch.yml", "queued");
  const forBox = (r: WaitingRun) =>
    io.jobs(r.id).some((j) => j.status === "queued" && j.labels.includes("shipify-box"));
  const failed: string[] = [];
  const cancelled = (r: WaitingRun, name: string) => {
    try {
      io.cancel(r.id);
      return true;
    } catch (e) {
      failed.push(`${name} (${(e as Error).message.slice(0, 80)})`);
      return false;
    }
  };
  const tasks: number[] = [];
  for (const r of queued) {
    const n = taskRun(r);
    if (!n || !forBox(r)) continue;
    const held = tasks.includes(n) ? [] : pending.filter((p) => taskRun(p) === n);
    for (const p of held) cancelled(p, `#${n}`);
    if (cancelled(r, `#${n}`) && !tasks.includes(n)) tasks.push(n);
  }
  let due = false;
  for (const r of dues)
    if (r.display_title === "due" && forBox(r) && cancelled(r, "the due run")) due = true;
  const moved: string[] = [];
  for (const n of tasks.sort((a, b) => a - b))
    if (io.dispatch("task.yml", { issue: String(n), job: "run" })) moved.push(`#${n}`);
    else failed.push(`#${n} (not started again)`);
  if (due)
    if (io.dispatch("watch.yml", { run: "due" })) moved.push("the due run");
    else failed.push("the due run (not started again)");
  return { moved, failed };
}

/** The runs that wait for a box moved, a read GitHub refuses said as runs that didn't move. */
function moveAll(io: BackupIo): { moved: string[]; failed: string[] } {
  try {
    return moveWaiting(io);
  } catch (e) {
    return { moved: [], failed: [`the waiting runs (${(e as Error).message.slice(0, 120)})`] };
  }
}

/**
 * The switch, from the runners it reads itself, never the finding's words: no box at all, nothing;
 * a box online, SHIPIFY_BACKUP deleted if it's there; every box offline, set to `github` if it
 * isn't, then the runs that wait for a box moved; already on, what still waits for a box (a move
 * that didn't take) moved. A write GitHub refuses moves nothing.
 */
export function switchBackup(io: BackupIo): Switched {
  const up = boxesUp(io.runners());
  if (!up.size) return {};
  const back = [...up].flatMap(([box, online]) => (online ? [box] : [])).sort();
  const on = io.kept()?.trim() === BACKUP_ON;
  if (on && !back.length) {
    const m = moveAll(io);
    return m.moved.length || m.failed.length ? m : {};
  }
  if (!on && back.length) return {};
  try {
    io.turn(!back.length);
  } catch (e) {
    return { refused: back.length ? "off" : "on", why: (e as Error).message.slice(0, 200) };
  }
  if (back.length) return { turned: "off", back };
  return { turned: "on", ...moveAll(io) };
}

/** The key of the refusal said once, in the record's `alerted`, until a write succeeds. */
const REFUSED_KEY = BACKUP_REFUSED;
const and = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");

/**
 * What the switch did, on the status task: a Recent line each time, and what your chats are told,
 * once each way (a refusal once, with the fix, until a write succeeds).
 */
export function backupSaid(s: StatusIssueState, sw: Switched, at: string): string | undefined {
  if (sw.refused) {
    addEvent(s, `Backup: couldn't turn it ${sw.refused}: ${sw.why}`, at);
    if (s.alerted.includes(REFUSED_KEY)) return undefined;
    s.alerted = [...s.alerted, REFUSED_KEY].slice(-100);
    return [
      sw.refused === "on"
        ? `Every box is offline, but Shipify couldn't turn on GitHub's machines as the backup (${sw.why}).`
        : `A box is back, but Shipify couldn't turn off GitHub's machines as the backup (${sw.why}).`,
      "Fix: give the bot **Variables: Read and write** on its App's permissions, then accept the change on its install (docs/setup.md, the bot).",
      sw.refused === "on"
        ? "Meanwhile, tasks wait for a box, as before."
        : "Meanwhile, tasks still run on GitHub's machines.",
    ].join("\n");
  }
  // A run it couldn't move keeps the mark for the watch's hourly try (BACKUP_RETRY) until a move
  // takes: said in your chats once, then in Recent alone.
  const retry = (failed: string[]) => {
    const was = s.alerted.includes(BACKUP_RETRY);
    s.alerted = s.alerted.filter((k) => k !== BACKUP_RETRY);
    if (!failed.length) return "";
    s.alerted = [...s.alerted, BACKUP_RETRY].slice(-100);
    return was ? "" : `Couldn't move ${failed.join(", ")} yet: Shipify tries again hourly.`;
  };
  const movedSaid = (moved: string[], failed: string[]) =>
    `${moved.length ? `; moved ${moved.join(", ")}` : ""}${failed.length ? `; couldn't move ${failed.join(", ")}` : ""}`;
  if (!sw.turned) {
    const moved = sw.moved ?? [];
    const failed = sw.failed ?? [];
    if (!moved.length && !failed.length) return undefined;
    addEvent(s, `Backup: on${movedSaid(moved, failed)}`, at);
    const told = [
      moved.length ? `Moved to GitHub's machines: ${moved.join(", ")}.` : "",
      retry(failed),
    ];
    return told.filter(Boolean).join(" ") || undefined;
  }
  s.alerted = s.alerted.filter((k) => k !== REFUSED_KEY);
  if (sw.turned === "off") {
    s.alerted = s.alerted.filter((k) => k !== BACKUP_RETRY);
    const names = `${and(sw.back)} ${sw.back.length > 1 ? "are" : "is"} back`;
    addEvent(s, `Backup: off, ${names}`, at);
    return `${names}, so tasks run on your boxes again.`;
  }
  addEvent(s, `Backup: on, every box is offline${movedSaid(sw.moved, sw.failed)}`, at);
  return [
    "Every box is offline, so tasks run on GitHub's machines until one is back.",
    sw.moved.length ? `Moved there: ${sw.moved.join(", ")}.` : "",
    retry(sw.failed),
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * The switch's reads and writes on GitHub: the variable with the bot's key (the `github` job's),
 * the runs with the workflow's own (SHIPIFY_ISSUES_TOKEN, which may cancel and start them).
 */
export const liveBackup = (
  token: string,
  runners: () => BoxRunner[],
  repo = platformRepo(),
): BackupIo => {
  const runsKey = process.env.SHIPIFY_ISSUES_TOKEN || undefined;
  return {
    runners,
    kept: () => copySetting(BACKUP),
    turn: (on) => keepBackup(repo, on, token),
    runs: (workflow, status) => waitingRuns(repo, workflow, status, runsKey),
    jobs: (run) => runJobs(repo, run, runsKey),
    cancel: (run) => cancelRun(repo, run, runsKey),
    dispatch: (workflow, inputs) => queue().dispatch(workflow, inputs).ok,
  };
};

// ---------------------------------------------------------------- the job

/**
 * task.yml's `github` job on the status task, which runs `leftoversJob` on GitHub's machines: the
 * weekly clean-up starts it on a box (sweep.ts), and so does the watch's alert when a box it knew
 * is gone and had a console link. Whether it started.
 */
export function startLeftovers(): boolean {
  const n = statusIssueNumber();
  return n ? queue().dispatch("task.yml", { issue: String(n), job: "github" }).ok : false;
}

/**
 * The `github` job on the status task (run.ts), with the job's bot key (GH_TOKEN): first the
 * backup switch (ADR 0083), then what closed tasks left, then what gone boxes left. Each is safe to
 * repeat, and none stops the others. The status task's Recent says what each did, or why it
 * stopped; the next one tries again. The switch is said in your chats too.
 */
export async function leftoversJob(token = process.env.GH_TOKEN): Promise<Result> {
  const at = new Date();
  let said: string;
  let consoles = "";
  let backup: Switched = {};
  let unread = "";
  let failed = false;
  const repo = onceOnly(platformRepo);
  const runners = onceOnly(() => readRunners(repo(), token));
  // The switch first: tasks waiting for a box move sooner. A failed one never fails the job.
  if (token)
    try {
      backup = switchBackup(liveBackup(token, runners, repo()));
    } catch (e) {
      unread = (e as Error).message.slice(0, 160);
    }
  try {
    if (!token) throw new Error("no bot key");
    said = clearLeftovers(at, liveLeftovers(rec(), token)).said;
  } catch (e) {
    failed = true;
    said = `stopped: ${(e as Error).message.slice(0, 160)}: next week`;
  }
  // A link only: one not taken out is said in Recent, and never fails the job.
  if (token)
    try {
      consoles = dropGoneConsoles(liveConsoles(token, repo(), runners));
    } catch (e) {
      consoles = `couldn't take out gone boxes' console links: ${(e as Error).message.slice(0, 160)}: next time`;
    }
  const posted = updateStatusIssue(
    (s) => {
      const when = at.toISOString();
      const told = backupSaid(s, backup, when);
      if (unread) addEvent(s, `Backup: couldn't read the runners: ${unread}: next time`, when);
      addEvent(s, `Closed tasks' PRs and branches: ${said}`, when);
      if (consoles) addEvent(s, `Box consoles: ${consoles}`, when);
      return told ? alertReply(told) : undefined;
    },
    { timeZone: timeZone() },
  );
  await toYourChats(posted);
  const switched = backup.turned
    ? `backup ${backup.turned}${backup.turned === "on" && backup.moved.length ? ` (moved ${backup.moved.join(", ")})` : ""}`
    : backup.refused
      ? `backup not turned ${backup.refused}: ${backup.why}`
      : backup.moved?.length
        ? `backup: moved ${backup.moved.join(", ")}`
        : "";
  return (failed ? fail : ok)("run github", [switched, said, consoles].filter(Boolean).join("; "));
}
