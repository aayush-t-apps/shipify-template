// The backup switch (ADR 0083): one repo variable, SHIPIFY_BACKUP, `github` while no box is online,
// absent otherwise. task.yml's run job and watch.yml's due run read it in `runs-on`. Only the status
// task's github job writes it, with the bot's key (task/leftovers.ts), from the runners it reads
// itself; then it moves the runs that wait for a box. These are its calls on GitHub.
import {
  atWork,
  boxDown,
  type JobOn,
  RUNS_AT_WORK,
  runJobsPath,
  runsAtWorkPath,
  type Slot,
} from "../contracts/index.ts";
import { ghJson, ghRun } from "./github.ts";
import { ShipError } from "./output.ts";

export const BACKUP = "SHIPIFY_BACKUP";
/** Its one value: GitHub's machines take the runs. */
export const BACKUP_ON = "github";

/** A runner as GitHub lists it. */
export type BoxRunner = Slot;

/**
 * shipify's runners, as GitHub has them now: one read. While a box has no slot up on that list, the
 * jobs in progress too: a slot one runs on is busy, and so up (atWork, task #876). Those jobs
 * unread, the list as it is.
 */
export function readRunners(repo: string, token?: string): BoxRunner[] {
  const as = token ? { token } : {};
  const list =
    ghJson<{ runners?: BoxRunner[] }>(["api", `repos/${repo}/actions/runners?per_page=100`], as)
      .runners ?? [];
  if (!boxDown(list)) return list;
  try {
    const runs =
      ghJson<{ workflow_runs?: { id: number }[] }>(["api", runsAtWorkPath(repo)], as)
        .workflow_runs ?? [];
    const jobs = runs
      .slice(0, RUNS_AT_WORK)
      .flatMap((r) => ghJson<{ jobs?: JobOn[] }>(["api", runJobsPath(repo, r.id)], as).jobs ?? []);
    return atWork(list, jobs);
  } catch {
    return list;
  }
}

/** A read made once, its answer or its error kept: the job's reads share it. */
export function onceOnly<T>(read: () => T): () => T {
  let done: { ok: true; value: T } | { ok: false; error: unknown } | undefined;
  return () => {
    if (!done)
      try {
        done = { ok: true, value: read() };
      } catch (error) {
        done = { ok: false, error };
      }
    if (!done.ok) throw done.error;
    return done.value;
  };
}

/** The switch on (`github`) or off (deleted; one deleted already is as good). Throws when refused. */
export function keepBackup(repo: string, on: boolean, token?: string) {
  const args = on
    ? ["variable", "set", BACKUP, "-R", repo, "--body", BACKUP_ON]
    : ["variable", "delete", BACKUP, "-R", repo];
  const r = ghRun(args, token ? { token } : {});
  if (r.code !== 0 && !(!on && /HTTP 404/.test(r.stderr)))
    throw new ShipError(`${BACKUP} not written: ${r.stderr.trim().slice(0, 200)}`);
}

/** A run that waits, as a workflow's runs list gives it. */
export interface WaitingRun {
  id: number;
  /** Its run-name: "task #12", "plans merged", "due". */
  display_title: string;
  event?: string;
}

/** A workflow's runs with this status, 50 at most. */
export const waitingRuns = (
  repo: string,
  workflow: string,
  status: "queued" | "pending",
  token?: string,
): WaitingRun[] =>
  ghJson<{ workflow_runs?: WaitingRun[] }>(
    ["api", `repos/${repo}/actions/workflows/${workflow}/runs?status=${status}&per_page=50`],
    token ? { token } : {},
  ).workflow_runs ?? [];

/** A run's latest jobs: each one's status and the labels it asks a machine for. */
export const runJobs = (repo: string, run: number, token?: string) =>
  ghJson<{ jobs?: { status: string; labels: string[] }[] }>(
    ["api", `repos/${repo}/actions/runs/${run}/jobs?filter=latest`],
    token ? { token } : {},
  ).jobs ?? [];

/** A run cancelled. Throws when GitHub refuses (it started meanwhile, say). */
export function cancelRun(repo: string, run: number, token?: string) {
  const r = ghRun(
    ["api", "-X", "POST", `repos/${repo}/actions/runs/${run}/cancel`],
    token ? { token } : {},
  );
  if (r.code !== 0)
    throw new ShipError(`run ${run} not cancelled: ${r.stderr.trim().slice(0, 200)}`);
}
