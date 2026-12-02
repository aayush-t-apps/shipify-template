// The weekly clean-up's own steps (ADR 0069 §2, §15), with no agent: the files of chats closed
// 30 to 60 days ago (or since the last clean-up) go from the edge's store with the files no chat
// used, and runs' files 30 days old of what never closes (task #784), a chat quiet for 30 days
// closes, and a closed project's pages left open close (task #744); and the clean-up of closed
// tasks' PRs and branches starts, on GitHub's machines (leftovers.ts).
// Each box runs its own clean-up (watch.ts), so these run once a week in all, however many boxes:
// the status record keeps when they last ran, as it keeps the digest's time, and what they did.
// One read finds it all (the record's `sweep`), and one more for each project closed in the window.
import {
  DEPLOYING_LABEL,
  LIBRARY_LABEL,
  PROJECT_LABEL,
  projectLabel,
  projectNameOf,
  projectOfLabels,
  STATUS_LABEL,
  STAYING_LABEL,
  SUB_TASK_LABEL,
} from "../../contracts/index.ts";
import { type Forgotten, forgetFiles } from "../../kernel/door.ts";
import { NOTEBOOK_LABEL } from "../../lib/notebook.ts";
import type { ProjectItems, SweepRead, SweptIssue, TaskRecord } from "../../lib/plugins/record.ts";
import { RECIPE_LABEL } from "../../lib/recipes.ts";
import { REPEATS_LABEL, WAITING_LABEL } from "../../lib/repeat.ts";
import type { StatusIssueState, Swept } from "../../lib/status-issue.ts";
import { findStatus, TASK_LABELS } from "../../lib/task.ts";
import { rec } from "./context.ts";
import { startLeftovers } from "./leftovers.ts";
import { Status } from "./issue.ts";

const DAY = 24 * 3600_000;
/** The steps run once in this long, in all. */
const SWEEP_EVERY_MS = 7 * DAY;
/** A closed chat's files go this many days after it closes… */
const FILES_AFTER_DAYS = 30;
/**
 * …read from this many at least, so a week the door didn't take is tried again, and a second pass
 * deletes nothing more; from 30 days before the last clean-up, when that's longer ago.
 */
const FILES_UNTIL_DAYS = 60;
/** The edge deletes a file no chat used this many days after it was made (edge/src/store.ts). */
const UNCLAIMED_DAYS = 60;
/** …and a run's file of what never closes (filesToAge) this many days after (edge/src/store.ts). */
const OLD_DAYS = 30;
/**
 * A chat outside a project with no word or change for this long closes (your pick, 2026-11-02: 30,
 * not 90); its files go 30 days after that. A word on it opens it again.
 */
const QUIET_DAYS = 30;
/** Its status line says why, and how to carry it on. */
export const QUIET_CLOSED = `Closed after ${QUIET_DAYS} quiet days: write on it to open it again`;

const PROJECT = PROJECT_LABEL;
const LIBRARY = LIBRARY_LABEL;

/**
 * What the 30-day close leaves open, by label: a project, a page, a split's part, a repeat or an
 * errand, the status task, a recipe, a task a run is on or follows, and a task that waits on you (a
 * question, or a `new:` task's plan PR, which doesn't close it). A chat in an open project is left
 * open by its parent, not a label: one moved in (`in-project`) closes once its project has.
 */
const KEPT = new Set([
  PROJECT,
  NOTEBOOK_LABEL.name,
  LIBRARY,
  SUB_TASK_LABEL,
  REPEATS_LABEL.name,
  WAITING_LABEL.name,
  STATUS_LABEL,
  RECIPE_LABEL.name,
  DEPLOYING_LABEL,
  STAYING_LABEL,
  TASK_LABELS.working.name,
  TASK_LABELS["needs-you"].name,
]);
/** What stays open for good and runs again and again, so its runs' files pile up: by label. */
const LASTING = [REPEATS_LABEL.name, RECIPE_LABEL.name];

/** A week less this is a week: a clean-up started a little early, or a box's clock, skips none. */
const SWEEP_SLACK_MS = 3600_000;

/**
 * Whether the steps are due: never run, or a week ago (less an hour). `last` and `at` are clean-ups'
 * start times, as the due run starts each a week after the last one's start.
 */
export const sweepDue = (last: string | undefined, at: Date) =>
  !last || at.getTime() - Date.parse(last) >= SWEEP_EVERY_MS - SWEEP_SLACK_MS;

/** A chat in an open project: its parent is one (its sub-issue, or moved in with `in-project`). */
const inOpenProject = (i: SweptIssue) =>
  Boolean(i.parent?.labels.includes(PROJECT) && i.parent.state === "open");
/** The open projects' names, as their pages' `project:<name>` labels say them. */
const openNames = (read: SweepRead) =>
  new Set(read.projects.map((p) => projectNameOf(p.title)).filter(Boolean));
/** The most open projects the read takes: past it, one more may be open. */
const MOST_PROJECTS = 100;

/**
 * The open pages of a project that isn't open (task #744): a project's pages close with it, so
 * these are what a close left open (on GitHub's own button, which starts no run; one GitHub
 * refused; a project closed before its pages followed it). None when the open projects fill the
 * read, as a project past it may be open.
 */
export function pagesToClose(read: SweepRead): SweptIssue[] {
  if (read.projects.length >= MOST_PROJECTS) return [];
  const open = openNames(read);
  return read.pages.filter((i) => {
    const name = projectOfLabels(i.labels);
    return Boolean(name && !open.has(name));
  });
}

/**
 * The chats whose files go (ADR 0069 §15): each one closed in the window that isn't in an open
 * project (its parent an open `project`, or, for a page, its `project:<name>` label naming one),
 * and the closed chats and every page of a project closed in the window (`items`, by the project's
 * number). An open chat of a closed project keeps its files: it's still yours.
 */
export function filesToForget(read: SweepRead, items: Map<number, ProjectItems>): number[] {
  const names = openNames(read);
  const kept = (i: SweptIssue) =>
    inOpenProject(i) ||
    i.labels.some((l) => l.startsWith(`${PROJECT}:`) && names.has(l.slice(PROJECT.length + 1)));
  const out = new Set(read.closed.filter((i) => !kept(i)).map((i) => i.number));
  for (const { chats, pages } of items.values()) {
    for (const c of chats) if (c.state === "closed") out.add(c.number);
    for (const n of pages) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The open chats whose runs' files go 30 days after they were made (task #784): what never closes,
 * so a close never takes its files: a repeat, a recipe, an open project and its open chats.
 */
export const filesToAge = (read: SweepRead): number[] =>
  [
    ...new Set([
      ...read.lasting.map((i) => i.number),
      ...read.projects.flatMap((p) => [p.number, ...p.openParts]),
    ]),
  ].sort((a, b) => a - b);

/**
 * The open chats the 30-day close takes (ADR 0069 §2): quiet that long, in no open project (one
 * left open under a closed project is a chat like any other), with no open PR or open part, and
 * none of the kinds it leaves open (KEPT). The search leaves KEPT out already; the check stays
 * here, as a search can't leave out a parent or a `project:<name>` label.
 */
export const quietToClose = (read: SweepRead): SweptIssue[] =>
  read.quiet.filter(
    (i) =>
      !inOpenProject(i) &&
      !i.labels.some((l) => KEPT.has(l) || l.startsWith(`${PROJECT}:`)) &&
      !i.openParts.length &&
      !i.openPrs,
  );

/** A clean start's chat (ADR 0070): its number, title and labels, and its last change. */
export interface Cleanable {
  n: number;
  title: string;
  labels: string[];
  updatedAt?: string;
}

/**
 * A clean start's list (ADR 0070 §7): the open chats the 30-day close would take, whatever their
 * age (its own rules: no open project, nothing it leaves open), but the one asking; the oldest
 * 100, in the clean-up's one read.
 */
export function cleanable(record: Pick<TaskRecord, "sweep">, n: number, at: string): Cleanable[] {
  const tomorrow = new Date(Date.parse(at) + DAY).toISOString().slice(0, 10);
  const read = record.sweep({
    closedFrom: tomorrow,
    closedTo: tomorrow,
    quietBefore: tomorrow,
    quietWithout: [...KEPT],
    lasting: LASTING,
  });
  return quietToClose(read)
    .filter((i) => i.number !== n)
    .map((i) => ({
      n: i.number,
      title: i.title,
      labels: i.labels,
      ...(i.updatedAt ? { updatedAt: i.updatedAt } : {}),
    }));
}

/** What the steps read and write. */
export interface SweepIo {
  record: Pick<TaskRecord, "sweep" | "projectItems">;
  /**
   * The edge's word: these chats' files deleted, those no chat used, and the old runs' files of
   * these (`old`, filesToAge) (forgetFiles).
   */
  forget(chats: number[], old: number[]): Promise<Forgotten>;
  /** Closed as completed, with its status line; whether it was. */
  close(i: SweptIssue, at: string): Promise<boolean>;
  /** A page closed as completed (a page has no status line); whether it was. */
  closePage(n: number): Promise<boolean>;
  /**
   * The clean-up of closed tasks' PRs and branches started on GitHub's machines (leftovers.ts: the
   * `github` job on the status task, as it takes the bot's key, which a box never holds); whether
   * it was.
   */
  leftovers?(): boolean;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const megabytes = (bytes: number) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${Math.round(bytes / 1e6)} MB`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const numbers = (ns: number[]) => ns.map((n) => `#${n}`).join(", ");

/**
 * The steps, as the clean-up's summary says what each really did: "deleted 12 files (8 MB) of
 * 4 closed chats", "no files to delete for 3 closed chats" (none had any, or a pass before took
 * them), "2 files no chat used (1 MB), 60 days old", "3 run files (2 MB) of repeats, recipes and
 * open projects, 30 days old", "closed 2 chats quiet for 30 days (#20, #31)", "closed 3 pages of
 * closed projects (#40, #41, #42)", and what didn't happen, to try next week. With the files
 * deleted in all, for the status record; `last` is the last clean-up's start.
 */
export async function sweep(
  at: Date,
  io: SweepIo = liveIo(),
  last?: string,
): Promise<Swept & { said: string }> {
  const ago = (days: number) => at.getTime() - days * DAY;
  const from = ago(FILES_UNTIL_DAYS);
  const read = io.record.sweep({
    closedFrom: day(last ? Math.min(from, Date.parse(last) - FILES_AFTER_DAYS * DAY) : from),
    closedTo: day(ago(FILES_AFTER_DAYS)),
    quietBefore: day(ago(QUIET_DAYS)),
    // What stays open for ever can't fill the search's 100, so the real quiet chats are reached.
    quietWithout: [...KEPT],
    lasting: LASTING,
  });
  // A project closed in the window takes its closed chats' and its pages' files with it.
  const items = new Map<number, ProjectItems>();
  for (const p of read.closed.filter((i) => i.labels.includes(PROJECT))) {
    const name = projectNameOf(p.title);
    if (name) items.set(p.number, io.record.projectItems(p.number, projectLabel(name)));
  }
  const said: string[] = [];
  const chats = filesToForget(read, items);
  // Asked with no chats too: the door deletes the files no chat used all the same.
  const gone = await io.forget(chats, filesToAge(read));
  const of = plural(chats.length, "closed chat");
  if (gone.deleted)
    said.push(`deleted ${plural(gone.deleted, "file")} (${megabytes(gone.bytes)}) of ${of}`);
  else if (chats.length && !gone.failed) said.push(`no files to delete for ${of}`);
  if (gone.unclaimed)
    said.push(
      `${gone.deleted ? "" : "deleted "}${plural(gone.unclaimed, "file")} no chat used (${megabytes(gone.unclaimedBytes)}), ${UNCLAIMED_DAYS} days old`,
    );
  if (gone.old)
    said.push(
      `${gone.deleted || gone.unclaimed ? "" : "deleted "}${plural(gone.old, "run file")} (${megabytes(gone.oldBytes)}) of repeats, recipes and open projects, ${OLD_DAYS} days old`,
    );
  const failed = gone.failed ? "the door didn't take the files" : undefined;
  if (failed) said.push(`${failed}${chats.length ? ` of ${of}` : ""}: next week`);
  const quiet = quietToClose(read);
  const closed: number[] = [];
  const left: number[] = [];
  for (const i of quiet) ((await io.close(i, at.toISOString())) ? closed : left).push(i.number);
  if (closed.length)
    said.push(
      `closed ${plural(closed.length, "chat")} quiet for ${QUIET_DAYS} days (${numbers(closed)})`,
    );
  if (left.length)
    said.push(`couldn't close ${plural(left.length, "quiet chat")} (${numbers(left)}): next week`);
  // A closed project's pages left open close (task #744), so none waits to be closed by hand.
  const shut: number[] = [];
  const open: number[] = [];
  for (const p of pagesToClose(read)) ((await io.closePage(p.number)) ? shut : open).push(p.number);
  if (shut.length)
    said.push(`closed ${plural(shut.length, "page")} of closed projects (${numbers(shut)})`);
  if (open.length)
    said.push(
      `couldn't close ${plural(open.length, "page")} of closed projects (${numbers(open)}): next week`,
    );
  // A closed task's open PRs and branches (task #779): cleared on GitHub's machines, said there.
  if (io.leftovers)
    said.push(
      io.leftovers()
        ? "closed tasks' PRs and branches: started on GitHub"
        : "couldn't start the clean-up of closed tasks' PRs and branches: next week",
    );
  return {
    said: said.join("; ") || "nothing to clear",
    deleted: gone.deleted + gone.unclaimed + gone.old,
    bytes: gone.bytes + gone.unclaimedBytes + gone.oldBytes,
    unclaimed: gone.unclaimed,
    ...(failed ? { failed } : {}),
  };
}

/**
 * The weekly steps, once a week in all: taken when the record says they're a week old, and the
 * time written at once, in the same read and write, so a second run that reads it next skips them.
 * The steps get the last one's start, as it was. Undefined when they're not due.
 */
export async function sweepOnce<T>(
  at: Date,
  record: {
    read: () => StatusIssueState;
    update: (change: (s: StatusIssueState) => string | undefined) => unknown;
  },
  steps: (last?: string) => Promise<T>,
): Promise<T | undefined> {
  if (!sweepDue(record.read().watch.sweep, at)) return undefined;
  let mine = false;
  let last: string | undefined;
  record.update((s) => {
    last = s.watch.sweep;
    mine = sweepDue(last, at);
    if (mine) s.watch.sweep = at.toISOString();
    return undefined;
  });
  return mine ? steps(last) : undefined;
}

/**
 * The weekly steps as the due run takes them (task #876): wherever it runs, a box or GitHub's
 * machine while none is online (ADR 0083), so the web chat's files and the 30-day close never wait
 * for a box. Once a week in all (`sweepOnce`), from the due run's start. A step that throws, or a
 * record that can't be read, is said as failed, never thrown: the due run carries on.
 */
export async function weeklySteps(
  at: Date,
  record: Parameters<typeof sweepOnce>[1],
  steps: (last?: string) => Promise<Swept & { said: string }> = (last) =>
    sweep(at, undefined, last),
): Promise<(Swept & { said: string }) | undefined> {
  try {
    return await sweepOnce(at, record, steps);
  } catch (e) {
    const failed = `the weekly steps stopped: ${(e as Error).message.slice(0, 160)}`;
    return { said: failed, deleted: 0, bytes: 0, unclaimed: 0, failed };
  }
}

/** A clean start's close says so on its status line (ADR 0070). */
export const CLEAN_CLOSED = "Closed by your clean start: write on it to open it again";

/**
 * The 30-day close (ADR 0069 §2), and a clean start's (ADR 0070): closed as completed, never not
 * planned (that closes its PRs), and its status says why on its Last action line (`why`). Its state
 * labels go with the status's `done`. It starts no job: the close is the workflow's own.
 */
export async function closeQuiet(
  i: Pick<SweptIssue, "number" | "labels">,
  at: string,
  why = QUIET_CLOSED,
): Promise<boolean> {
  try {
    rec().updateIssue(i.number, { state: "closed", state_reason: "completed" });
  } catch {
    return false;
  }
  try {
    const { comment, state } = findStatus(rec().comments(i.number));
    state.action = { text: why, at };
    state.closes = undefined;
    const issue = { number: i.number, labels: i.labels.map((name) => ({ name })) };
    await new Status(issue, comment?.id, state).save("done", {}, { keepRun: true });
  } catch {
    // Closed all the same: its status catches up when a run next reads it.
  }
  return true;
}

/** A page closed as completed, with no status line: a page has none (task #744). */
async function closePage(n: number): Promise<boolean> {
  try {
    rec().updateIssue(n, { state: "closed", state_reason: "completed" });
    return true;
  } catch {
    return false;
  }
}

const liveIo = (): SweepIo => ({
  record: rec(),
  forget: forgetFiles,
  close: closeQuiet,
  closePage,
  leftovers: startLeftovers,
});
