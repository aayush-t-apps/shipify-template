// Names the core and the edge share (ADR 0031): labels the watch and runs set, the boxes' runner
// labels, reply kinds, and the event names logs use. One list each, so the box and the edge can't
// drift.

/**
 * Stopped: a task whose run ended before it finished, or whose words waited with no run. The watch
 * marks it and alerts once; nothing starts it but your `continue`, whose run takes it off.
 */
export const STUCK_LABEL = "stuck";
/**
 * On a task while its run stays after an answer (ADR 0057): task.yml starts no run for its events,
 * since the staying run answers them. Off when it leaves, however its job ends, as the door closes
 * the task, and as the watch marks it Stopped.
 */
export const STAYING_LABEL = "staying";
/**
 * On a part of a split task (ADR 0066): the box opened it on your `yes`, its run gets its parent's
 * goal, and its close tells its parent. Its body's first line is `Part of #<parent>`.
 */
export const SUB_TASK_LABEL = "sub-task";
/**
 * On a task a run opened on your yes, not a split's part (ADR 0080). With `sub-task`, a task first
 * (ADR 0075): a fix on main another task waits for. It never makes that task's PR `part-of`; its
 * merge carries that task on. Alone, separate work: nothing waits for it.
 */
export const FIRST_LABEL = "first";
/**
 * On a split task once your yes opened its parts, or your `go` (ADR 0066, 0080): a part's merge
 * starts the next. `stop` takes it off.
 */
export const STARTED_LABEL = "started";
/** On a task while its merged PR's deploy is followed by the due run. */
export const DEPLOYING_LABEL = "deploying";
/** On a task waiting for you (a question, a list for your yes, a PR to merge): the status page lists them. */
export const NEEDS_YOU_LABEL = "needs you";
/** A task's state as its runs label it; a closed task drops them (its run, or the door as it closes it). */
export const STATE_LABELS = ["working", NEEDS_YOU_LABEL, "failed", "answered"] as const;
/** On the status task (ADR 0017): Shipify's own status, never a task. */
export const STATUS_LABEL = "shipify-status";

/** Runners with this label are boxes (ADR 0020): one runner per slot, grouped by `box-<name>`. */
export const BOX_LABEL = "shipify-box";
/** The box a runner belongs to: its `box-<name>` label, which every slot has, or else its name. */
export const boxOf = (r: { name: string; labels: { name: string }[] }) =>
  r.labels.map((l) => /^box-(.+)$/.exec(l.name)?.[1]).find(Boolean) ?? r.name;

/** A runner as GitHub lists it: a box's slot when it has BOX_LABEL. */
export interface Slot {
  name: string;
  status: string;
  busy?: boolean;
  labels: { name: string }[];
}

/**
 * A slot is up when GitHub lists it online or busy. GitHub's list can say a slot is offline for many
 * minutes while it takes and runs jobs (task #876): what the slot does wins, so a slot that runs a
 * job is busy (`atWork`), and up. The door, the watch, the chat and the backup switch all ask this.
 */
export const slotUp = (r: Pick<Slot, "status" | "busy">) =>
  r.status === "online" || r.busy === true;

/** Each box up or not, from its slots (one runner each): up when any slot is. */
export function boxesUp(list: Slot[]): Map<string, boolean> {
  const up = new Map<string, boolean>();
  for (const r of list.filter((x) => x.labels.some((l) => l.name === BOX_LABEL)))
    up.set(boxOf(r), (up.get(boxOf(r)) ?? false) || slotUp(r));
  return up;
}

/** Whether a box has no slot up on the list alone: only then are the runs in progress read. */
export const boxDown = (list: Slot[]) => [...boxesUp(list).values()].some((up) => !up);

/** Runs in progress whose jobs are read (`atWork`): each box slot runs one job at a time. */
export const RUNS_AT_WORK = 5;
/** The runs in progress, newest first, RUNS_AT_WORK of them. */
export const runsAtWorkPath = (repo: string) =>
  `repos/${repo}/actions/runs?status=in_progress&per_page=${RUNS_AT_WORK}`;
/** A run's latest jobs, each with the runner it runs on. */
export const runJobsPath = (repo: string, run: number) =>
  `repos/${repo}/actions/runs/${run}/jobs?filter=latest&per_page=20`;

/** A job as a run's jobs list gives it. */
export interface JobOn {
  status: string;
  runner_name?: string | null;
}

/**
 * The slots as their jobs show them: a slot that a job in progress runs on is busy, and so up,
 * whatever GitHub's runner list says (task #876).
 */
export function atWork<T extends Slot>(list: T[], jobs: JobOn[]): T[] {
  const on = new Set(
    jobs.flatMap((j) => (j.status === "in_progress" && j.runner_name ? [j.runner_name] : [])),
  );
  return list.map((r) => (on.has(r.name) && !r.busy ? { ...r, busy: true } : r));
}

/**
 * Who a run's own steps write the record as: the workflow's token (SHIPIFY_ISSUES_TOKEN). The agent
 * never holds it (it has the bot's token, for PRs), so replies and status comments count only from
 * this login, and only its words can carry the door's mark (ADR 0027).
 */
export const RUN_WRITER = "github-actions[bot]";

/** Doorbells the watch rings on the status task; each watch.yml run removes its own. */
export const WATCH_LABELS = {
  due: "watch:due",
  alert: "watch:alert",
  /** The alert, on GitHub's machines: no box is online. */
  alertGithub: "watch:alert-github",
} as const;

/** What a reply is: it decides who hears it besides the chat it came from. */
export const REPLY_KINDS = ["answer", "needs-you", "live", "alert", "failed"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];
/**
 * These reach your default channels (SHIPIFY_SEND) too: the watch's alerts, which no one asked
 * for. A task's reply goes back where you wrote (route.ts), even when it needs you.
 */
export const TO_DEFAULTS: ReplyKind[] = ["alert"];
/** A comment this long after a close carries the task on ("Close with comment" comes just after). */
export const AFTER_CLOSE_MS = 60_000;
/**
 * A closed task's open PRs and its branches stay this many days; the weekly clean-up closes and
 * deletes them after (task #779). Words on it before then carry it on, its PRs and all.
 */
export const LEFT_DAYS = 7;

/** Every log event's name, the same on a box and in the edge. */
export const EVENTS = [
  "door.in.written",
  "door.in.answered",
  "door.in.refused",
  "door.in.backup",
  "door.out.sent",
  "door.out.failed",
  "door.file.served",
  "page.served",
  "page.refused",
  "run.plan.decided",
  "run.plan.nothing",
  "run.stay.handover",
  "run.stay.left",
  "run.plan.reopen",
  "run.think.started",
  "run.think.ended",
  "run.apply.wrote",
  "run.apply.failed",
  "run.problem",
  "watch.due",
  "watch.stopped",
  "watch.again",
  "watch.stay.cleared",
  "watch.notice",
  "watch.guard",
] as const;
export type EventName = (typeof EVENTS)[number];
