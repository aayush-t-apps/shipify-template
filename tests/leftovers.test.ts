// What a closed task leaves in your repos (task #779, cli/commands/task/leftovers.ts): its open PRs
// closed and its branches deleted, 7 days after it closed, in every repo of Shipify's own account,
// by the weekly clean-up on GitHub's machines. An open task's, one closed since, and a branch named
// so by hand are kept.
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { atWork, BACKUP_RETRY, boxDown } from "../cli/contracts/index.ts";
import {
  type BackupIo,
  backupSaid,
  type ConsolesIo,
  clearLeftovers,
  closedWhy,
  dropGoneConsoles,
  goneLinked,
  jobReasons,
  type LeftoversIo,
  leftovers,
  switchBackup,
  taskOf,
} from "../cli/commands/task/leftovers.ts";
import { type BoxRunner, keepBackup, onceOnly } from "../cli/lib/backup.ts";
import { consolesOf, goneConsoles, keepConsoles, readConsoles } from "../cli/lib/consoles.ts";
import { branchesOf, type TaskBranch } from "../cli/lib/github.ts";
import { parseStatusIssue } from "../cli/lib/status-issue.ts";

const AT = new Date("2026-11-23T03:00:00.000Z");
const ago = (days: number) => new Date(AT.getTime() - days * 24 * 3600_000).toISOString();
const url = (repo: string, n: number) => `https://github.com/o/${repo}/pull/${n}`;
const branch = (repo: string, name: string, over: Partial<TaskBranch> = {}): TaskBranch => ({
  repo: `o/${repo}`,
  name,
  ours: true,
  prs: [],
  ...over,
});

// As GitHub had them on 18 Nov: a closed task's open PR (#759's #760), branches of merged and
// closed PRs, branches with no PR, in Shipify's repo, projects and repos that keep their own rules.
const BRANCHES = [
  branch("shipify", "task/759-hide-app-names", {
    prs: [{ number: 760, url: url("shipify", 760) }],
  }),
  branch("shipify", "task/506-old-idea"),
  branch("drop", "task/642-share-folders"),
  branch("homelab", "task/538-backups"),
  branch("vault", "task/706-rotate-keys"),
  branch("vault", "task/706-rotate-keys-r2"),
  // An open task's branch and PR, and a task closed 3 days ago: kept.
  branch("shipify", "task/779-close-what-closed-tasks-leave", {
    prs: [{ number: 781, url: url("shipify", 781) }],
  }),
  branch("drop", "task/770-a-fresh-one"),
  // A branch someone named so by hand: its newest commit isn't Shipify's.
  branch("homelab", "task/12-mine", { ours: false }),
];
const CLOSED = new Map([
  [759, ago(4 * 7)],
  [506, ago(30)],
  [642, ago(20)],
  [538, ago(25)],
  [706, ago(7)],
  [770, ago(3)],
  [12, ago(400)],
]);

describe("what a closed task leaves behind (task #779)", () => {
  it("reads a branch's task from its name", () => {
    expect(taskOf("task/759-hide-app-names")).toBe(759);
    expect(taskOf("task/706-rotate-keys-r2")).toBe(706);
    expect(taskOf("task/12")).toBe(12);
    expect(taskOf("task/12x")).toBeUndefined();
    expect(taskOf("task/-1")).toBeUndefined();
    expect(taskOf("feature/12-x")).toBeUndefined();
  });

  it("picks Shipify's branches of tasks closed 7 days ago or more, with their open PRs, in every repo", () => {
    expect(leftovers(BRANCHES, CLOSED, AT).map((b) => `${b.repo}:${b.name}`)).toEqual([
      "o/shipify:task/759-hide-app-names",
      "o/shipify:task/506-old-idea",
      "o/drop:task/642-share-folders",
      "o/homelab:task/538-backups",
      "o/vault:task/706-rotate-keys",
      "o/vault:task/706-rotate-keys-r2",
    ]);
  });

  it("closes each open PR with a comment that says why, then deletes its branch; the record's line says what it did", () => {
    const calls: string[] = [];
    const asked: number[][] = [];
    const io: LeftoversIo = {
      record: {
        closedAt: (ns) => {
          asked.push(ns);
          return CLOSED;
        },
      },
      branches: () => BRANCHES,
      closePr: (u, comment) => {
        calls.push(`close ${u}`);
        expect(comment).toBe(closedWhy("o/shipify#759"));
      },
      deleteBranch: (repo, name) => {
        calls.push(`delete ${repo}:${name}`);
      },
    };
    const done = clearLeftovers(AT, io, "o/shipify");
    // One read of the tasks' states, for Shipify's branches only.
    expect(asked).toEqual([[759, 506, 642, 538, 706, 779, 770]]);
    expect(calls).toEqual([
      `close ${url("shipify", 760)}`,
      "delete o/shipify:task/759-hide-app-names",
      "delete o/shipify:task/506-old-idea",
      "delete o/drop:task/642-share-folders",
      "delete o/homelab:task/538-backups",
      "delete o/vault:task/706-rotate-keys",
      "delete o/vault:task/706-rotate-keys-r2",
    ]);
    expect(done.said).toBe(
      "closed 1 PR (shipify#760) and deleted 6 branches of tasks closed 7 days ago or more",
    );
    expect(closedWhy("o/shipify#759")).toContain("**Restore branch**");
  });

  it("keeps a branch whose PR didn't close, and says what it couldn't clear, for next week", () => {
    const deleted: string[] = [];
    const io: LeftoversIo = {
      record: { closedAt: () => CLOSED },
      branches: () => BRANCHES.slice(0, 3),
      closePr: () => {
        throw new Error("HTTP 403");
      },
      deleteBranch: (_repo, name) => {
        if (name.startsWith("task/642")) throw new Error("HTTP 422");
        deleted.push(name);
      },
    };
    const done = clearLeftovers(AT, io, "o/shipify");
    expect(deleted).toEqual(["task/506-old-idea"]);
    expect(done.said).toBe(
      "deleted 1 branch of tasks closed 7 days ago or more; couldn't clear shipify#760, drop:task/642-share-folders: next week",
    );
    expect(done.failed).toBe(2);
  });

  it("says when nothing is left, and reads no task when no branch is Shipify's", () => {
    const io: LeftoversIo = {
      record: {
        closedAt: () => {
          throw new Error("not read");
        },
      },
      branches: () => [branch("homelab", "task/12-mine", { ours: false })],
      closePr: () => {},
      deleteBranch: () => {},
    };
    expect(clearLeftovers(AT, io, "o/shipify").said).toBe("nothing left by closed tasks");
  });

  it("reads each repo's task branches from GitHub's answer: Shipify's by its commits or its PR's author", () => {
    const ref = (
      name: string,
      email: string,
      prs: { number: number; url: string; author: { __typename: string } }[] = [],
    ) => ({
      name,
      target: { author: { email } },
      associatedPullRequests: { nodes: prs },
    });
    const got = branchesOf(["o/shipify", "o/gone", "o/homelab"], {
      r0: {
        refs: {
          nodes: [
            ref("task/759-hide-app-names", "1+shipify-pi[bot]@users.noreply.github.com", [
              { number: 760, url: url("shipify", 760), author: { __typename: "Bot" } },
            ]),
            // You pressed Update branch on its PR: still Shipify's, by the PR's author.
            ref("task/761-x", "you@example.com", [
              { number: 762, url: url("shipify", 762), author: { __typename: "Bot" } },
            ]),
            ref("task/506-old-idea", "shipify@users.noreply.github.com"),
            // The `task/` filter matches anywhere in a name: only a task's branch as Shipify names
            // one is read.
            ref("old-task/12-x", "1+shipify-pi[bot]@users.noreply.github.com"),
            ref("task/notes", "1+shipify-pi[bot]@users.noreply.github.com"),
            null,
          ],
        },
      },
      // A repo GitHub couldn't read has none.
      r1: null,
      r2: { refs: { nodes: [ref("task/12-mine", "you@example.com")] } },
    });
    expect(got).toEqual([
      branch("shipify", "task/759-hide-app-names", {
        prs: [{ number: 760, url: url("shipify", 760) }],
      }),
      branch("shipify", "task/761-x", { prs: [{ number: 762, url: url("shipify", 762) }] }),
      branch("shipify", "task/506-old-idea"),
      branch("homelab", "task/12-mine", { ours: false }),
    ]);
  });
});

// A box GitHub dropped (14 days off, or removed there with no `box remove`) left its console link
// in SHIPIFY_CONSOLES: homepi's stayed after the watch saw it gone on 14 Nov (task #803).
describe("what a gone box leaves behind (task #803)", () => {
  const LINKS = { homepi: "https://homepi.tail1.ts.net", workpi: "https://workpi.tail1.ts.net" };
  /** The job's reads and writes, counted. */
  const io = (kept: Record<string, string>, boxes: string[]) => {
    const seen = { boxes: 0, dropped: [] as string[][] };
    const it: ConsolesIo = {
      kept: () => kept,
      boxes: () => {
        seen.boxes++;
        return new Set(boxes);
      },
      takeOut: (gone) => {
        seen.dropped.push(gone);
      },
    };
    return { it, seen };
  };

  it("takes out each console whose box has no runner on GitHub; an offline box keeps its own", () => {
    // workpi's runners are on GitHub, online or not: only homepi's link goes.
    const t = io(LINKS, ["workpi"]);
    expect(dropGoneConsoles(t.it)).toBe(
      "took out homepi's console link: the box has no runner on GitHub",
    );
    expect(t.seen.dropped).toEqual([["homepi"]]);
    const two = io(LINKS, []);
    expect(dropGoneConsoles(two.it)).toBe(
      "took out the console links of homepi and workpi: those boxes have no runner on GitHub",
    );
    expect(two.seen.dropped).toEqual([["homepi", "workpi"]]);
  });

  it("writes nothing when every box is there, and reads nothing when no link is kept", () => {
    const all = io(LINKS, ["homepi", "workpi"]);
    expect(dropGoneConsoles(all.it)).toBe("");
    expect(all.seen.dropped).toEqual([]);
    const none = io({}, []);
    expect(dropGoneConsoles(none.it)).toBe("");
    expect(none.seen).toEqual({ boxes: 0, dropped: [] });
  });

  it("starts the job from the alert only for a gone box that has a link", () => {
    expect(goneLinked({ homepi: "gone", workpi: "offline" }, LINKS)).toEqual(["homepi"]);
    expect(goneLinked({ pi3: "gone" }, LINKS)).toEqual([]);
    expect(goneLinked({ workpi: "online" }, LINKS)).toEqual([]);
  });

  it("starts the job from the alert for the backup switch too, once for both reasons (ADR 0083)", () => {
    expect(jobReasons({ boxes: { homepi: "gone" } }, LINKS)).toEqual([
      "homepi's console link goes",
    ]);
    expect(jobReasons({ boxes: { workpi: "offline" }, backup: "on" }, LINKS)).toEqual([
      "the backup switch",
    ]);
    expect(jobReasons({ boxes: { homepi: "gone" }, backup: "off" }, LINKS)).toEqual([
      "homepi's console link goes",
      "the backup switch",
    ]);
    expect(jobReasons({ boxes: { workpi: "offline" } }, LINKS)).toEqual([]);
  });

  it("reads a missing variable as no link, never writes over one it couldn't read, and deletes it when none is left", () => {
    // gh as it answers: a 404 is "was not found"; another refusal, its HTTP status.
    const bin = mkdtempSync(join(tmpdir(), "consoles-gh-"));
    const log = join(bin, "calls");
    const gh = (answer: string) =>
      writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\n${answer}\n`, {
        mode: 0o755,
      });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      gh('echo "variable SHIPIFY_CONSOLES was not found" >&2; exit 1');
      expect(readConsoles("o/shipify")).toEqual({});
      gh('echo "failed to get variable SHIPIFY_CONSOLES: HTTP 403: Forbidden" >&2; exit 1');
      expect(() => readConsoles("o/shipify")).toThrow("HTTP 403");
      gh(`echo '${JSON.stringify(LINKS)}'`);
      expect(readConsoles("o/shipify", "bot-full")).toEqual(LINKS);
      keepConsoles("o/shipify", {}, "bot-full");
      expect(readFileSync(log, "utf8").trim().split("\n").at(-1)).toBe(
        "variable delete SHIPIFY_CONSOLES -R o/shipify",
      );
    } finally {
      process.env.PATH = path;
    }
  });

  it("reads the links as kept: a box's https address each; anything else is none", () => {
    expect(consolesOf(JSON.stringify(LINKS))).toEqual(LINKS);
    expect(consolesOf(undefined)).toEqual({});
    expect(consolesOf("")).toEqual({});
    expect(consolesOf("not json")).toEqual({});
    expect(consolesOf("[1]")).toEqual({});
    expect(consolesOf('{"homepi":"https://h","odd":3}')).toEqual({ homepi: "https://h" });
    expect(goneConsoles(LINKS, new Set(["workpi"]))).toEqual(["homepi"]);
  });
});

// ADR 0083: while no box is online, GitHub's machines take the runs. The status task's github job
// reads the runners itself, sets or deletes SHIPIFY_BACKUP with the bot's key, and moves the runs
// that wait for a box when it turns it on.
describe("the backup switch: the status task's github job (ADR 0083)", () => {
  const runner = (name: string, status: string, box = true): BoxRunner => ({
    name,
    status,
    labels: box ? [{ name: "shipify-box" }, { name: `box-${name.split("-")[0]}` }] : [],
  });
  const BOX = ["self-hosted", "shipify-box", "sandbox"];
  type Run = { id: number; display_title: string; event?: string };
  /** The job's reads and writes, each call in order. */
  const io = (
    runners: BoxRunner[],
    kept: string | undefined,
    runs: Partial<Record<string, Run[]>> = {},
    jobs: Record<number, { status: string; labels: string[] }[]> = {},
    refuse?: string,
  ) => {
    const calls: string[] = [];
    const it: BackupIo = {
      runners: () => {
        calls.push("runners");
        return runners;
      },
      kept: () => kept,
      turn: (on) => {
        calls.push(on ? "set" : "delete");
        if (refuse) throw new Error(refuse);
      },
      runs: (workflow, status) => {
        calls.push(`runs ${workflow} ${status}`);
        return runs[`${workflow} ${status}`] ?? [];
      },
      jobs: (id) => {
        calls.push(`jobs ${id}`);
        return jobs[id] ?? [];
      },
      cancel: (id) => {
        calls.push(`cancel ${id}`);
      },
      dispatch: (workflow, inputs) => {
        calls.push(`dispatch ${workflow} ${JSON.stringify(inputs)}`);
        return true;
      },
    };
    return { it, calls };
  };

  it("changes nothing with no box at all: a copy with no box gets no backup", () => {
    const none = io([runner("ci", "offline", false)], undefined);
    expect(switchBackup(none.it)).toEqual({});
    expect(none.calls).toEqual(["runners"]);
    // Set by hand on a copy with no box: left alone too.
    expect(switchBackup(io([], "github").it)).toEqual({});
  });

  it("deletes the switch when a box is back, and names it; leaves it alone while they agree", () => {
    const back = io([runner("workpi-1", "offline"), runner("workpi-2", "online")], "github");
    const sw = switchBackup(back.it);
    expect(back.calls).toEqual(["runners", "delete"]);
    expect(sw).toEqual({ turned: "off", back: ["workpi"] });
    const two = switchBackup(
      io([runner("workpi-1", "online"), runner("homepi-1", "online")], "github").it,
    );
    expect(two).toEqual({ turned: "off", back: ["homepi", "workpi"] });
    // A box online and no switch, or every box offline and the switch on: nothing to do.
    const same = io([runner("workpi-1", "online")], undefined);
    expect(switchBackup(same.it)).toEqual({});
    expect(same.calls).toEqual(["runners"]);
    // Every box offline and the switch on: nothing to turn, only what still waits for a box read.
    const on = io([runner("workpi-1", "offline")], "github");
    expect(switchBackup(on.it)).toEqual({});
    expect(on.calls).toEqual([
      "runners",
      "runs task.yml queued",
      "runs task.yml pending",
      "runs watch.yml queued",
    ]);
  });

  // Task #876: on 30 Nov GitHub listed every workpi slot offline for half an hour while two of them
  // ran tasks, and the switch went on with the box at work.
  it("counts a slot GitHub lists offline as up while it's busy, or a job in progress runs on it", () => {
    const busy = io(
      [{ ...runner("workpi-1", "offline"), busy: true }, runner("workpi-2", "offline")],
      undefined,
    );
    expect(switchBackup(busy.it)).toEqual({});
    expect(busy.calls).toEqual(["runners"]);
    // The jobs say it too: a job in progress makes its slot busy; one done, or on GitHub's own
    // machine, or still queued, makes none.
    const list = ["workpi-1", "workpi-2", "workpi-3"].map((n) => runner(n, "offline"));
    const seen = atWork(list, [
      { status: "in_progress", runner_name: "workpi-2" },
      { status: "completed", runner_name: "workpi-3" },
      { status: "in_progress", runner_name: "GitHub Actions 1000001345" },
      { status: "queued", runner_name: null },
    ]);
    expect(seen.map((r) => [r.name, r.busy ?? false])).toEqual([
      ["workpi-1", false],
      ["workpi-2", true],
      ["workpi-3", false],
    ]);
    expect([boxDown(list), boxDown(seen)]).toEqual([true, false]);
    // With the switch on, a box at work turns it off.
    expect(switchBackup(io(seen, "github").it)).toEqual({ turned: "off", back: ["workpi"] });
  });

  it("moves, while it's on, a run that still waits for a box: one a move before didn't take", () => {
    const t = io(
      [runner("workpi-1", "offline")],
      "github",
      { "task.yml queued": [{ id: 101, display_title: "task #15", event: "issue_comment" }] },
      { 101: [{ status: "queued", labels: BOX }] },
    );
    expect(switchBackup(t.it)).toEqual({ moved: ["#15"], failed: [] });
    expect(t.calls.slice(-2)).toEqual([
      "cancel 101",
      'dispatch task.yml {"issue":"15","job":"run"}',
    ]);
    // A read GitHub refuses: said as a move that didn't happen.
    const broken = io([runner("workpi-1", "offline")], "github");
    broken.it.runs = () => {
      throw new Error("HTTP 502");
    };
    expect(switchBackup(broken.it)).toEqual({ moved: [], failed: ["the waiting runs (HTTP 502)"] });
  });

  it("says a run it couldn't move in your chats, once, and keeps its mark for the watch's hourly try until one works", () => {
    const at = "2026-11-28T10:00:00.000Z";
    const s = parseStatusIssue(null);
    expect(backupSaid(s, { turned: "on", moved: ["#12"], failed: ["#15 (HTTP 500)"] }, at)).toBe(
      "Every box is offline, so tasks run on GitHub's machines until one is back. Moved there: #12. Couldn't move #15 (HTTP 500) yet: Shipify tries again hourly.",
    );
    expect(s.alerted).toEqual([BACKUP_RETRY]);
    // Failed again: Recent only, the mark kept.
    expect(backupSaid(s, { moved: [], failed: ["#15 (HTTP 500)"] }, at)).toBeUndefined();
    expect(s.events[0]?.text).toBe("Backup: on; couldn't move #15 (HTTP 500)");
    expect(s.alerted).toEqual([BACKUP_RETRY]);
    // Moved: said, and the mark off.
    expect(backupSaid(s, { moved: ["#15"], failed: [] }, at)).toBe(
      "Moved to GitHub's machines: #15.",
    );
    expect(s.alerted).toEqual([]);
    expect(s.events[0]?.text).toBe("Backup: on; moved #15");
    // Nothing waiting, nothing said; a box back takes the mark off too.
    expect(backupSaid(s, {}, at)).toBeUndefined();
    s.alerted = [BACKUP_RETRY];
    backupSaid(s, { turned: "off", back: ["workpi"] }, at);
    expect(s.alerted).toEqual([]);
  });

  it("sets it when every box is offline, then moves the runs that wait for a box", () => {
    const t = io(
      [runner("workpi-1", "offline"), runner("homepi-1", "offline")],
      // A hand edit that isn't the value: put right.
      "yes",
      {
        "task.yml queued": [
          { id: 101, display_title: "task #12", event: "issue_comment" },
          // Queued for GitHub's machine already: left.
          { id: 102, display_title: "task #14", event: "issue_comment" },
          // A push of merged plans: a dispatch can't carry it, so it waits for a box.
          { id: 103, display_title: "plans merged", event: "push" },
          { id: 104, display_title: "task #15", event: "workflow_dispatch" },
        ],
        "task.yml pending": [
          // Held behind #12's run: cancelled first, and #12 started once.
          { id: 105, display_title: "task #12", event: "issue_comment" },
          // Held behind a run that isn't moved: left.
          { id: 106, display_title: "task #20", event: "issue_comment" },
        ],
        "watch.yml queued": [
          { id: 201, display_title: "due", event: "issues" },
          { id: 202, display_title: "due", event: "workflow_dispatch" },
          { id: 203, display_title: "alert", event: "issues" },
        ],
      },
      {
        101: [{ status: "queued", labels: BOX }],
        102: [{ status: "queued", labels: ["ubuntu-24.04-arm"] }],
        103: [{ status: "queued", labels: BOX }],
        104: [
          { status: "completed", labels: ["ubuntu-latest"] },
          { status: "queued", labels: BOX },
        ],
        201: [{ status: "queued", labels: ["self-hosted", "shipify-box"] }],
        202: [{ status: "queued", labels: ["self-hosted", "shipify-box"] }],
        203: [{ status: "queued", labels: ["self-hosted", "shipify-box"] }],
      },
    );
    const sw = switchBackup(t.it);
    expect(t.calls).toEqual([
      "runners",
      "set",
      "runs task.yml queued",
      "runs task.yml pending",
      "runs watch.yml queued",
      "jobs 101",
      "cancel 105",
      "cancel 101",
      "jobs 102",
      "jobs 104",
      "cancel 104",
      "jobs 201",
      "cancel 201",
      "jobs 202",
      "cancel 202",
      'dispatch task.yml {"issue":"12","job":"run"}',
      'dispatch task.yml {"issue":"15","job":"run"}',
      'dispatch watch.yml {"run":"due"}',
    ]);
    expect(sw).toEqual({ turned: "on", moved: ["#12", "#15", "the due run"], failed: [] });
  });

  it("reads no run when it turns it off, or when it turns on with nothing waiting says no move", () => {
    const quiet = io([runner("workpi-1", "offline")], undefined);
    expect(switchBackup(quiet.it)).toEqual({ turned: "on", moved: [], failed: [] });
    expect(quiet.calls).toEqual([
      "runners",
      "set",
      "runs task.yml queued",
      "runs task.yml pending",
      "runs watch.yml queued",
    ]);
  });

  it("says it once each way, in your chats, and adds it to Recent", () => {
    const at = "2026-11-28T10:00:00.000Z";
    const s = parseStatusIssue(null);
    expect(backupSaid(s, { turned: "on", moved: ["#12", "#15"], failed: [] }, at)).toBe(
      "Every box is offline, so tasks run on GitHub's machines until one is back. Moved there: #12, #15.",
    );
    expect(backupSaid(s, { turned: "on", moved: [], failed: [] }, at)).toBe(
      "Every box is offline, so tasks run on GitHub's machines until one is back.",
    );
    expect(backupSaid(s, { turned: "off", back: ["workpi"] }, at)).toBe(
      "workpi is back, so tasks run on your boxes again.",
    );
    expect(backupSaid(s, { turned: "off", back: ["homepi", "workpi"] }, at)).toBe(
      "homepi and workpi are back, so tasks run on your boxes again.",
    );
    expect(backupSaid(s, {}, at)).toBeUndefined();
    expect(s.events.map((e) => e.text)).toEqual([
      "Backup: off, homepi and workpi are back",
      "Backup: off, workpi is back",
      "Backup: on, every box is offline",
      "Backup: on, every box is offline; moved #12, #15",
    ]);
    const odd = parseStatusIssue(null);
    backupSaid(odd, { turned: "on", moved: ["#12"], failed: ["#15 (HTTP 500)"] }, at);
    expect(odd.events[0]?.text).toBe(
      "Backup: on, every box is offline; moved #12; couldn't move #15 (HTTP 500)",
    );
  });

  it("says a refused write once, with the fix, until a write succeeds", () => {
    const at = "2026-11-28T10:00:00.000Z";
    const t = io([runner("workpi-1", "offline")], undefined, {}, {}, "HTTP 403: Forbidden");
    const sw = switchBackup(t.it);
    expect(sw).toEqual({ refused: "on", why: "HTTP 403: Forbidden" });
    // Refused: no run read or moved.
    expect(t.calls).toEqual(["runners", "set"]);
    const s = parseStatusIssue(null);
    const said = backupSaid(s, sw, at);
    expect(said).toBe(
      [
        "Every box is offline, but Shipify couldn't turn on GitHub's machines as the backup (HTTP 403: Forbidden).",
        "Fix: give the bot **Variables: Read and write** on its App's permissions, then accept the change on its install (docs/setup.md, the bot).",
        "Meanwhile, tasks wait for a box, as before.",
      ].join("\n"),
    );
    expect(s.alerted).toEqual(["backup:refused"]);
    expect(s.events[0]?.text).toBe("Backup: couldn't turn it on: HTTP 403: Forbidden");
    // The next time: Recent only.
    expect(backupSaid(s, sw, at)).toBeUndefined();
    expect(s.events).toHaveLength(2);
    // Off refused: the same key, said once.
    expect(backupSaid(s, { refused: "off", why: "HTTP 403" }, at)).toBeUndefined();
    // A write that works: said as usual, and a refusal is said again later.
    expect(backupSaid(s, { turned: "on", moved: [], failed: [] }, at)).toContain("Every box");
    expect(s.alerted).toEqual([]);
    expect(
      backupSaid(parseStatusIssue(null), { refused: "off", why: "HTTP 403" }, at)?.split("\n"),
    ).toEqual([
      "A box is back, but Shipify couldn't turn off GitHub's machines as the backup (HTTP 403).",
      "Fix: give the bot **Variables: Read and write** on its App's permissions, then accept the change on its install (docs/setup.md, the bot).",
      "Meanwhile, tasks still run on GitHub's machines.",
    ]);
  });

  it("reads the runners once for the switch and the consoles' clean-up, a failure too", () => {
    let reads = 0;
    const read = onceOnly(() => {
      reads++;
      return [runner("workpi-1", "online")];
    });
    read();
    read();
    expect(reads).toBe(1);
    let fails = 0;
    const broken = onceOnly(() => {
      fails++;
      throw new Error("HTTP 502");
    });
    expect(() => broken()).toThrow("HTTP 502");
    expect(() => broken()).toThrow("HTTP 502");
    expect(fails).toBe(1);
  });

  it("writes the switch with the bot's key: set to github, or deleted (one gone already is as good)", () => {
    const bin = mkdtempSync(join(tmpdir(), "backup-gh-"));
    const log = join(bin, "calls");
    const gh = (answer: string) =>
      writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\n${answer}\n`, {
        mode: 0o755,
      });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    const last = () => readFileSync(log, "utf8").trim().split("\n").at(-1);
    try {
      gh("exit 0");
      keepBackup("o/shipify", true, "bot-full");
      expect(last()).toBe("variable set SHIPIFY_BACKUP -R o/shipify --body github");
      keepBackup("o/shipify", false, "bot-full");
      expect(last()).toBe("variable delete SHIPIFY_BACKUP -R o/shipify");
      gh('echo "HTTP 404: Not Found" >&2; exit 1');
      keepBackup("o/shipify", false, "bot-full");
      expect(() => keepBackup("o/shipify", true, "bot-full")).toThrow("HTTP 404");
      gh('echo "HTTP 403: Resource not accessible by integration" >&2; exit 1');
      expect(() => keepBackup("o/shipify", false, "bot-full")).toThrow("HTTP 403");
    } finally {
      process.env.PATH = path;
    }
  });
});
