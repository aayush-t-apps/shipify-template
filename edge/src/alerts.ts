// How the edge rings shipify's runs and says what it found (ADR 0031, "The watch"). It has no
// Actions write: it adds a label on the status task, and watch.yml's run for that label starts.
// Each ring removes the label first, so adding it always fires an event. What it found goes in a
// comment of the door App's on the status task: a hidden findings line the alert run reads (it
// checks the comment is the door App's), then the same in words, so the comment itself tells you.
// The door rings one thing itself: the backup switch, when your words wait and no box is online;
// the watch's ask counts for it too (keepBackupAsked).
import {
  BACKUP_REFUSED,
  type Findings,
  findingsLine,
  noFindings,
  renderProblem,
  WATCH_LABELS,
} from "../../cli/contracts/index.ts";
import { forget, recall, remember, share, shared } from "./cache.ts";
import type { GitHub } from "./github.ts";
import { type StatusTask, statusTask } from "./settings.ts";

/** Remove the label, then add it: an event fires even when it was there. */
export async function ring(gh: GitHub, issue: number, label: string) {
  await gh.call("DELETE", `repos/${gh.repo}/issues/${issue}/labels/${encodeURIComponent(label)}`);
  await gh.json("POST", `repos/${gh.repo}/issues/${issue}/labels`, { labels: [label] });
}

/** Findings, in words: a line per change, then each note's problem. */
export function findingsText(f: Findings): string {
  const lines = [
    ...Object.entries(f.boxes).map(([b, s]) =>
      s === "offline" ? `- ${b} is offline` : s === "online" ? `- ${b} is back` : `- ${b} is gone`,
    ),
    ...Object.entries(f.apps).map(([a, s]) =>
      s === "failing"
        ? `- ${a} is failing`
        : s === "fine"
          ? `- ${a} is fine again`
          : `- ${a}: ${s}`,
    ),
    ...Object.entries(f.channels).map(([c, s]) =>
      s.state === "failing" ? `- ${c} is failing: ${s.error}` : `- ${c} is fine again`,
    ),
    ...(f.backup === "on" ? ["- every box is offline: tasks go to GitHub's machines"] : []),
    ...(f.backup === "off" ? ["- a box is back: tasks go to your boxes again"] : []),
  ];
  return ["**The watch found:**", lines.join("\n"), ...f.notes.map((n) => renderProblem(n.problem))]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Findings on the status task, then the alert run rung: on a box when one is online, else on
 * GitHub's machines. When an alert run is rung already, the comment is still written (the alert
 * run reads every one), but it isn't rung twice.
 */
export async function sayFindings(
  gh: GitHub,
  status: StatusTask,
  findings: Findings,
  online: boolean,
): Promise<boolean> {
  if (noFindings(findings)) return false;
  await gh.json("POST", `repos/${gh.repo}/issues/${status.number}/comments`, {
    body: `${findingsLine(findings)}\n${findingsText(findings)}`,
  });
  const pending = status.labels.some(
    (l) => l === WATCH_LABELS.alert || l === WATCH_LABELS.alertGithub,
  );
  if (!pending)
    await ring(gh, status.number, online ? WATCH_LABELS.alert : WATCH_LABELS.alertGithub);
  return true;
}

export const emptyFindings = (): Findings => ({
  v: 1,
  boxes: {},
  apps: {},
  channels: {},
  notes: [],
});

/** The door rings the backup switch at most once in this long, for all your words together. */
export const BACKUP_ASKED_MS = 10 * 60_000;

const askedKey = (gh: GitHub) => `door:backup:${gh.repo}`;

/**
 * Whether the switch was asked for in the last BACKUP_ASKED_MS, by this instance or another in its
 * place: from memory, with no read of GitHub's.
 */
export async function backupAsked(gh: GitHub, now: number): Promise<boolean> {
  const key = askedKey(gh);
  return Boolean(recall(key, now) || (await shared(key)));
}

/** A switch not asked for (refused in the record, no status task, a failed ring): asked again after this. */
export const BACKUP_AGAIN_MS = 60_000;

/**
 * The switch asked for, by your words or by the watch (its findings say `backup: on`): your words
 * in the next BACKUP_ASKED_MS ring it no more (ADR 0084: on 28 November, words 40 s after the
 * watch's ask rang it again). A box back (`off`), or a ring GitHub didn't take: forgotten, so the
 * next words find every box offline and ring it at once.
 */
export async function keepBackupAsked(gh: GitHub, backup: "on" | "off", now: number) {
  const key = askedKey(gh);
  if (backup === "on") {
    remember(key, 1, BACKUP_ASKED_MS, now);
    await share(key, 1, BACKUP_ASKED_MS);
  } else {
    forget(key);
    // 0 reads as nothing kept, for the other instances.
    await share(key, 0, 1_000);
  }
}

/**
 * Your words, or a task's run, wait and no box is online (ADR 0083): the door rings the backup
 * switch at once (as your words come in, or as the web chat's list sees the run wait), as the watch
 * would after its next look, so the run moves to GitHub's machines in a minute or two, not ten. The
 * status task's github job reads the runners itself before it switches.
 * Once in BACKUP_ASKED_MS at most (this instance and the others in its place), and not while the
 * record says GitHub refused the switch's write (the watch asks again hourly then). One not asked
 * for is tried again after BACKUP_AGAIN_MS, not at each look of the list's. Whether the switch is
 * asked for: now, or a moment ago.
 */
export async function askBackup(gh: GitHub, now: number): Promise<boolean> {
  const key = askedKey(gh);
  if (await backupAsked(gh, now)) return true;
  if (recall(`${key}:not`, now)) return false;
  remember(`${key}:not`, 1, BACKUP_AGAIN_MS, now);
  const status = await statusTask(gh);
  if (!status || status.record?.alerted.includes(BACKUP_REFUSED)) return false;
  // Kept before the ring: words that come together ring once.
  await keepBackupAsked(gh, "on", now);
  try {
    return await sayFindings(gh, status, { ...emptyFindings(), backup: "on" }, false);
  } catch (e) {
    // Not rung: asked again a minute on.
    await keepBackupAsked(gh, "off", now);
    throw e;
  }
}
