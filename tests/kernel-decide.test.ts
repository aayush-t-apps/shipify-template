import { describe, expect, it } from "vitest";
import type { Cleanable } from "../cli/commands/task/sweep.ts";
import {
  againLine,
  DEFAULT_VOICE,
  LIST_HEAD,
  PRESETS,
  problem,
  replyLine,
} from "../cli/contracts/index.ts";
import {
  afterThink,
  type Context,
  laterWords,
  lateStop,
  plan,
  SHARED_KEPT,
  sentRefs,
  sharedBefore,
  sharedNow,
  stillWaiting,
  type ToolAct,
  WITH_PROJECT_CLOSED,
  waitingList,
} from "../cli/kernel/decide.ts";
import { listCode } from "../cli/kernel/keys.ts";
import { familyLines, openedText } from "../cli/kernel/parts.ts";
import { buildPrompt, type PromptInput } from "../cli/kernel/prompt.ts";
import { type Result, readResult } from "../cli/kernel/result.ts";
import { staysAfter, takes } from "../cli/kernel/stay.ts";
import { toolActs } from "../cli/kernel/snapshot.ts";
import type {
  Family,
  Part,
  Plan,
  Said,
  Snapshot,
  Think,
  ThinkMeta,
  Write,
} from "../cli/kernel/types.ts";
import { repeatLine } from "../cli/lib/repeat.ts";
import { newState, TaskState } from "../cli/lib/task.ts";

// decide, as plain data (ADR 0031): every intent, every fixed word and where it's accepted, and the
// edge cases the ADR and its reviews decided, with no GitHub.

const NOW = "2026-10-05T10:00:00.000Z";

function snap(
  over: Omit<Partial<Snapshot>, "state"> & { state?: Partial<TaskState> } = {},
): Snapshot {
  const { state, ...rest } = over;
  return {
    n: 12,
    issue: {
      title: "ask: what is spotter?",
      body: "",
      state: "open",
      labels: [],
      author: "owner",
      isPr: false,
    },
    said: [],
    state: { ...newState(), ...state } as TaskState,
    trigger: { kind: "opened" },
    now: NOW,
    run: { id: "777", url: "https://github.com/o/shipify/actions/runs/777" },
    parsed: { kind: "question", ask: "what is spotter?" },
    bodyHash: "aaaa",
    projects: ["spotter", "links", "playground"],
    repos: [
      ...["spotter", "links", "playground"].map((id) => ({
        name: id,
        repo: `o/${id}`,
        sizeKB: 100,
        project: true,
        branch: "main",
      })),
      // One of your repos whose default branch isn't main: its PRs go against `master` (ADR 0045).
      { name: "old-tool", repo: "o/old-tool", sizeKB: 50, project: false, branch: "master" },
      // One of your repos that isn't a project (ADR 0044).
      { name: "notes-app", repo: "o/notes-app", sizeKB: 50, project: false, branch: "main" },
    ],
    isTask: true,
    ...rest,
  };
}

const ctx = (over: Partial<Context> = {}): Context => ({
  tools: {
    notion: {
      calls: { update_page: () => true, create_page: (a) => typeof a.title === "string" },
      pre: [{ call: "create_page", fixed: { parent: "inbox" }, caps: { title: 200 }, max: 3 }],
    },
  },
  use: (text) =>
    /^\/use$/.test(text)
      ? { reply: "This task uses Auto. A `use` takes …", asked: true }
      : /^use opus$/.test(text)
        ? {
            use: { agent: "claude", model: "opus", label: "Opus" },
            reply: "From the next run: Opus.",
          }
        : /^use pi opus$/.test(text)
          ? { reply: "“use pi opus” names no model pi has.", tried: true }
          : /^use /.test(text)
            ? { reply: "“use banana” names no model I know." }
            : undefined,
  planMerged: (id) => id === "tipcalc",
  taskPlan: () => undefined,
  timeZone: "UTC",
  taskUrl: "https://github.com/o/shipify/issues/12",
  instant: (name, rest) => `answer to /${name}${rest ? ` ${rest}` : ""}`,
  signsIn: { codex: "Codex" },
  ...over,
});

const said = (id: number, text: string, over: Partial<Said> = {}): Said => ({
  id,
  author: "owner",
  text,
  at: NOW,
  edited: false,
  channel: "github",
  ...over,
});
const viaChat = (id: number, text: string): Said =>
  said(id, text, {
    author: "door",
    channel: "telegram",
    from: { v: 1, person: "owner", channel: "telegram", chat: "42", id: `u${id}` },
  });

const writes = (p: Plan) => (p.do === "box" ? p.writes : []);
const replies = (ws: Write[]) =>
  ws.filter((w): w is Extract<Write, { w: "reply" }> => w.w === "reply");
const kinds = (ws: Write[]) => ws.map((w) => w.w);
// A task that already ran once: it has a status and a body as last read.
const ran = (over: Partial<TaskState> = {}): Partial<TaskState> => ({
  bodyHash: "aaaa",
  seen: 100,
  ...over,
});

describe("plan: what runs at all", () => {
  it("runs nothing for a PR, someone else's issue, or something that isn't a task", () => {
    expect(plan(snap({ isTask: false }), ctx()).do).toBe("nothing");
    expect(plan(snap({ issue: { ...snap().issue, isPr: true } }), ctx()).do).toBe("nothing");
    expect(plan(snap({ issue: { ...snap().issue, author: "other" } }), ctx()).do).toBe("nothing");
  });

  it("thinks on your words in a run the watch started once more for them (task #786): its comment is never yours", async () => {
    const { saidOf } = await import("../cli/kernel/snapshot.ts");
    const was = { owner: process.env.SHIPIFY_OWNER, door: process.env.SHIPIFY_DOOR_SLUG };
    process.env.SHIPIFY_OWNER = "owner";
    process.env.SHIPIFY_DOOR_SLUG = "shipify-door";
    try {
      const comment = (id: number, body: string, login: string) => ({
        id,
        body,
        user: { login },
        created_at: NOW,
      });
      const s = saidOf(12, [
        comment(101, "and make it blue", "owner"),
        comment(102, `${againLine}\nStarted again.`, "shipify-door[bot]"),
      ]);
      expect(s.map((c) => [c.id, c.author, c.text])).toEqual([
        [101, "owner", "and make it blue"],
        [102, "other", "Started again."],
      ]);
      const p = plan(
        snap({ trigger: { kind: "comment" }, state: ran(), statusId: 5, said: s }),
        ctx(),
      );
      expect(p.do).toBe("think");
      expect(p.do === "think" ? p.think.fresh : []).toEqual([101]);
      // Its comment alone is nothing new.
      const alone = plan(
        snap({ trigger: { kind: "comment" }, state: ran({ seen: 101 }), statusId: 5, said: s }),
        ctx(),
      );
      expect(alone.do).toBe("nothing");
    } finally {
      for (const [k, v] of [
        ["SHIPIFY_OWNER", was.owner],
        ["SHIPIFY_DOOR_SLUG", was.door],
      ] as const)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  });

  it("carries on as `continue` would in the run the watch started once more for one that ended before it finished, once (task #853)", async () => {
    const { saidOf } = await import("../cli/kernel/snapshot.ts");
    const was = process.env.SHIPIFY_DOOR_SLUG;
    process.env.SHIPIFY_DOOR_SLUG = "shipify-door";
    try {
      const comment = (id: number, body: string, login: string) => ({
        id,
        body,
        user: { login },
        created_at: NOW,
      });
      // Only the door App's again line is the watch's: never someone else's copy of it.
      const marked = saidOf(12, [
        comment(101, `${againLine}\nStarted it once more.`, "shipify-door[bot]"),
        comment(102, `${againLine}\nme too`, "stranger"),
      ]);
      expect(marked.map((c) => [c.author, c.again])).toEqual([
        ["other", true],
        ["other", undefined],
      ]);
      const watch = said(103, "Started it once more.", { author: "other", again: true });
      const ended = ran({ working: 500, failed: { at: NOW, problem: problem("stopped") } });
      const p = plan(snap({ trigger: { kind: "comment" }, state: ended, said: [watch] }), ctx());
      expect(p.do).toBe("think");
      expect(p.do === "think" ? [p.think.why, p.think.fresh] : []).toEqual(["restart", []]);
      // Its status says it's the start once more, so the watch never starts it again.
      const st = p.do === "think" ? p.state : undefined;
      expect([st?.working, st?.again, st?.failed]).toEqual([777, 777, undefined]);
      // The run that ended was the start once more itself: nothing runs, your `continue` does.
      const twice = plan(
        snap({ trigger: { kind: "comment" }, state: { ...ended, again: 500 }, said: [watch] }),
        ctx(),
      );
      expect(twice.do).toBe("nothing");
      // Your words after it: a run for them as ever, and no start once more.
      const yours = plan(
        snap({
          trigger: { kind: "comment" },
          state: { ...ended, again: 500 },
          said: [watch, said(104, "and blue")],
        }),
        ctx(),
      );
      expect(yours.do === "think" ? [yours.think.why, yours.state.again] : []).toEqual([
        "comment",
        undefined,
      ]);
      // A repeat's own job runs again as it was: a check its script, never the agent instead.
      const check = {
        kind: "check" as const,
        check: "disk",
        every: "every hour",
        next: NOW,
        fails: 0,
      };
      const job = plan(
        snap({ trigger: { kind: "comment" }, state: { ...ended, repeat: check }, said: [watch] }),
        ctx(),
      );
      expect(job.do === "think" ? [job.think.why, job.think.check, job.state.again] : []).toEqual([
        "scheduled",
        "disk",
        777,
      ]);
    } finally {
      if (was === undefined) delete process.env.SHIPIFY_DOOR_SLUG;
      else process.env.SHIPIFY_DOOR_SLUG = was;
    }
  });

  it("does nothing when nothing is new: a second job for one event", () => {
    const p = plan(snap({ trigger: { kind: "comment" }, state: ran(), statusId: 5 }), ctx());
    expect(p.do).toBe("nothing");
  });

  it("asks for words when a first run has none, with no agent", () => {
    const p = plan(
      snap({ issue: { ...snap().issue, title: "ask:" }, parsed: { kind: "question", ask: "" } }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.text).toContain("nothing to do yet");
  });
});

describe("plan: intents", () => {
  it("a question thinks with no clone up front, and says working first", () => {
    const p = plan(snap(), ctx());
    expect(p.do).toBe("think");
    if (p.do !== "think") return;
    expect(p.think.profile).toBe("talk");
    expect(p.state.working).toBe(777);
  });

  it("a change to a known project thinks on its checkout; an unknown one reads as plain words", () => {
    const p = plan(
      snap({
        issue: { ...snap().issue, title: "spotter: bigger font" },
        parsed: { kind: "app", project: "spotter", ask: "bigger font" },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({ profile: "work", project: "spotter" });
    const q = plan(
      snap({
        issue: { ...snap().issue, title: "Bug: it's blank" },
        parsed: { kind: "app", project: "bug", ask: "it's blank" },
      }),
      ctx(),
    );
    expect(q.do === "think" && q.think.profile).toBe("talk");
    expect(q.do === "think" && q.think.notes[0]).toContain("no project or repo here");
  });

  it("a change to another of your repos works on it its own way; Shipify itself stays Shipify's", () => {
    const p = plan(
      snap({
        issue: { ...snap().issue, title: "notes-app: fix the typo" },
        parsed: { kind: "app", project: "notes-app", ask: "fix the typo" },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "work",
      project: "notes-app",
      ownRules: true,
    });
    const own = plan(
      snap({
        issue: { ...snap().issue, title: "shipify: a typo" },
        parsed: { kind: "app", project: "shipify", ask: "a typo" },
        repos: [
          ...snap().repos,
          { name: "shipify", repo: "o/shipify", sizeKB: 1, project: false, branch: "main" },
        ],
      }),
      ctx(),
    );
    expect(own.do === "think" && own.think.ownRules).toBeUndefined();
    const project = plan(
      snap({
        issue: { ...snap().issue, title: "spotter: bigger font" },
        parsed: { kind: "app", project: "spotter", ask: "bigger font" },
      }),
      ctx(),
    );
    expect(project.do === "think" && project.think.ownRules).toBeUndefined();
  });

  it("a change to a repo of yours whose default branch isn't main works on that branch (ADR 0045)", () => {
    const p = plan(
      snap({
        issue: { ...snap().issue, title: "old-tool: fix it" },
        parsed: { kind: "app", project: "old-tool", ask: "fix it" },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "work",
      project: "old-tool",
      ownRules: true,
      base: "master",
    });
    // A repo on main, and a project, name no base: main is the one they have.
    const q = plan(
      snap({
        issue: { ...snap().issue, title: "notes-app: fix it" },
        parsed: { kind: "app", project: "notes-app", ask: "fix it" },
      }),
      ctx(),
    );
    expect(q.do === "think" && q.think.base).toBeUndefined();
  });

  it("a new project thinks on shipify, for its plan", () => {
    const p = plan(snap({ parsed: { kind: "new", ask: "a tip calculator" } }), ctx());
    expect(p.do === "think" && p.think).toMatchObject({ profile: "work", project: "shipify" });
  });

  it("once its plan is built, a new project's runs work on its repo: the build brief until it's published", () => {
    const built = (projects: string[]) =>
      plan(
        snap({
          parsed: { kind: "new", ask: "a tip calculator" },
          said: [said(101, "continue")],
          projects,
          state: ran({ project: "tipcalc", built: "tipcalc", plan: "tipcalc", phase: "failed" }),
        }),
        ctx(),
      );
    // A failed first build, then `continue`: its repo isn't listed yet (no shipify.json on main).
    const again = built(["spotter"]);
    expect(again.do === "think" && again.think).toMatchObject({
      profile: "work",
      project: "tipcalc",
    });
    expect(again.do === "think" && again.think.notes.join(" ")).toContain(
      "ask for a PR of kind publish",
    );
    // Published: an ordinary change, with no build brief.
    const later = built(["spotter", "tipcalc"]);
    expect(later.do === "think" && later.think).toMatchObject({
      profile: "work",
      project: "tipcalc",
    });
    expect(later.do === "think" && later.think.notes.join(" ")).not.toContain("kind publish");
  });

  it("remember writes the note with no agent and closes; an empty one asks", () => {
    const p = plan(
      snap({ parsed: { kind: "remember", ask: "short answers", topic: "Preferences" } }),
      ctx(),
    );
    expect(kinds(writes(p))).toEqual(["note", "reply", "close"]);
    const q = plan(snap({ parsed: { kind: "remember", ask: "" } }), ctx());
    expect(replies(writes(q))[0]?.text).toContain("What should I remember?");
  });

  it("an operation runs once on GitHub's machines; a release from a chat too", () => {
    const op = {
      kind: "op" as const,
      project: "spotter",
      ask: "take it down",
      op: "down" as const,
    };
    const p = plan(snap({ parsed: op }), ctx());
    expect(p.do).toBe("box");
    expect(kinds(writes(p))).toContain("dispatch");
    expect(p.do === "box" && p.state.pending.operate?.op).toBe("down");
    const release = { ...op, ask: "release minor", op: "release" as const, bump: "minor" as const };
    const minor = plan(snap({ parsed: release }), ctx());
    expect(minor.do === "box" && minor.state.pending.operate?.bump).toBe("minor");
    const door = { ...snap().issue, author: "door" as const };
    const chat = plan(snap({ parsed: release, issue: door }), ctx());
    expect(chat.do === "box" && chat.state.pending.operate?.op).toBe("release");
    expect(kinds(writes(chat))).toContain("dispatch");
  });

  it("taking an app down, bringing it back and a rollback run from a chat only after your yes", () => {
    const door = { ...snap().issue, author: "door" as const };
    for (const [ask, o] of [
      ["take it down", "down"],
      ["bring it back", "up"],
      ["roll back production", "rollback"],
    ] as const) {
      const p = plan(
        snap({ parsed: { kind: "op", project: "spotter", ask, op: o }, issue: door }),
        ctx(),
      );
      expect(p.do === "box" && p.state.pending.operate, o).toBeUndefined();
      expect(p.do === "box" && p.state.pending.atOnce, o).toEqual({ op: o });
      expect(p.do === "box" && p.state.phase, o).toBe("needs-you");
      expect(kinds(writes(p)), o).toEqual(["reply"]);
      const r = replies(writes(p))[0];
      expect(r?.text, o).toContain(`\`spotter: ${ask}\` changes the live app at once`);
      expect(r?.text, o).toContain(`${LIST_HEAD} (tap Yes, or say \`yes\`, within a day):\n1. `);
      expect(r?.list, o).toMatch(/^[0-9a-f]{8}$/);
    }
    const down = {
      kind: "op" as const,
      project: "spotter",
      ask: "take it down",
      op: "down" as const,
    };
    const listed = plan(snap({ parsed: down, issue: door }), ctx());
    const st = (listed.do === "box" ? listed.state : undefined) as TaskState;
    const code = replies(writes(listed))[0]?.list;
    const answer = (c: Said) =>
      plan(
        snap({ parsed: down, issue: door, said: [c], statusId: 5, state: { ...st, seen: 100 } }),
        ctx(),
      );
    // Your yes runs it once on GitHub's machines, as the Operate form does.
    const yes = answer(viaChat(101, `yes ${code}`));
    expect(kinds(writes(yes))).toContain("dispatch");
    expect(yes.do === "box" && yes.state.pending.operate?.op).toBe("down");
    expect(yes.do === "box" && yes.state.pending.atOnce).toBeUndefined();
    // A no, or a yes to another list, runs nothing.
    const no = answer(viaChat(101, `no ${code}`));
    expect(kinds(writes(no))).not.toContain("dispatch");
    expect(no.do === "box" && no.state.pending.atOnce).toBeUndefined();
    const other = answer(viaChat(101, "yes 0000aaaa"));
    expect(kinds(writes(other))).not.toContain("dispatch");
    // A yes for another project's take-down is another list.
    const elsewhere = plan(
      snap({
        parsed: down,
        issue: door,
        said: [viaChat(101, `yes ${code}`)],
        statusId: 5,
        state: { ...st, project: "other", seen: 100 },
      }),
      ctx(),
    );
    expect(kinds(writes(elsewhere))).not.toContain("dispatch");
    // Started on GitHub: GitHub's `continue` runs it again at once; a chat's lists it for a yes.
    const later = (c: Said) =>
      snap({ parsed: down, said: [c], statusId: 5, state: { bodyHash: "aaaa", seen: 100 } });
    const chat = plan(later(viaChat(101, "continue")), ctx());
    expect(kinds(writes(chat))).toEqual(["reply"]);
    expect(chat.do === "box" && chat.state.pending.atOnce).toEqual({ op: "down" });
    const gh = plan(later(said(101, "continue")), ctx());
    expect(kinds(writes(gh))).toContain("dispatch");
    // A chat's task restarted with no words runs nothing without your yes.
    const restarted = plan(
      snap({
        parsed: down,
        issue: door,
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: { ...st, seen: 100 },
      }),
      ctx(),
    );
    expect(kinds(writes(restarted))).not.toContain("dispatch");
  });
});

describe("plan: forms", () => {
  const form = {
    form: { id: "repeat", fields: [] } as never,
    answers: {},
    problems: ["“When” says “someday”"],
  };
  it("runs nothing on a wrong answer, says so once, and starts when an edit fixes it", () => {
    const p = plan(snap({ form }), ctx());
    expect(replies(writes(p))[0]?.problem?.code).toBe("form-wrong");
    expect(p.do === "box" && p.state.form).toContain("someday");
    const fixed = plan(
      snap({
        form: { ...form, problems: [] },
        bodyHash: "bbbb",
        trigger: { kind: "edited" },
        statusId: 5,
        state: ran({ form: "x" }),
      }),
      ctx(),
    );
    expect(fixed.do).toBe("think");
  });

  it("the Repeat form sets its repeat with no agent", () => {
    const p = plan(
      snap({ repeatForm: { what: "Stretch", when: "every day at 09:00", kind: "reminder" } }),
      ctx(),
    );
    expect(p.do === "box" && p.state.repeat).toMatchObject({
      kind: "reminder",
      every: "every day at 09:00",
    });
    expect(kinds(writes(p))).toEqual(["labels", "coming-up", "reply"]);
  });
});

describe("plan: a lone thanks", () => {
  const okOn = (state: Partial<TaskState>) =>
    plan(snap({ said: [viaChat(101, "ok")], statusId: 5, state: ran(state) }), ctx());

  it("answers a question waiting on you: the agent reads it", () => {
    expect(okOn({ phase: "needs-you" }).do).toBe("think");
  });

  it("after a PR to merge, a list for your yes, or an answer, it's a thanks: a 👍, no agent", () => {
    const pr = okOn({ phase: "needs-you", prs: ["https://github.com/o/spotter/pull/3"] });
    expect(pr.do).toBe("box");
    expect(writes(pr)).toContainEqual({ w: "react", comment: 101, content: "+1" });
    expect(replies(writes(pr))).toEqual([]);
    expect(pr.do === "box" && pr.state.seen).toBe(101);
    const list = okOn({
      phase: "needs-you",
      pending: {
        calls: { calls: [], fingerprint: "f" },
        list: { post: 0, at: NOW },
      },
    });
    expect(list.do).toBe("box");
    // Your list still waits for your yes.
    expect(list.do === "box" && list.state.pending.calls).toBeTruthy();
    expect(okOn({ phase: "answered" }).do).toBe("box");
  });

  it("an ok on a closed task whose question still waited answers it: the task carries on", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", closedAt: "2026-10-05T09:00:00.000Z" },
        state: ran({ phase: "needs-you" }),
        said: [said(101, "ok")],
      }),
      ctx(),
    );
    expect(p.do).toBe("think");
  });

  it("a thanks on a task the run closed itself (a note) leaves it closed too", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", closedAt: "2026-10-05T09:00:00.000Z" },
        state: ran({ phase: "answered" }),
        said: [said(101, "thanks")],
      }),
      ctx(),
    );
    expect(kinds(writes(p))).not.toContain("reopen");
    expect(kinds(writes(p))).toContain("react");
    expect(p.do === "box" && p.state.phase).toBe("done");
  });

  it("a thanks well after a close leaves the task closed: a 👍, no reopen", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", closedAt: "2026-10-05T09:00:00.000Z" },
        state: ran({ phase: "done" }),
        said: [said(101, "thanks!")],
      }),
      ctx(),
    );
    expect(kinds(writes(p))).toEqual(["react"]);
  });

  it("a thanks with an edit of the task's text: the edit is read", () => {
    const p = plan(
      snap({
        said: [viaChat(101, "ok")],
        statusId: 5,
        bodyHash: "bbbb",
        state: ran({ phase: "answered" }),
      }),
      ctx(),
    );
    expect(p.do).toBe("think");
  });
});

describe("plan: fixed words, and where each is accepted", () => {
  const base = (texts: Said[], st: Partial<TaskState> = {}) =>
    snap({ trigger: { kind: "comment" }, statusId: 5, state: ran(st), said: texts });

  it("`use opus` alone changes the model and runs nothing else; an unknown one says so", () => {
    const p = plan(base([said(101, "use opus")]), ctx());
    expect(p.do === "box" && p.state.use?.model).toBe("opus");
    expect(replies(writes(p))[0]?.text).toBe("From the next run: Opus.");
    const q = plan(base([said(101, "use banana")]), ctx());
    expect(replies(writes(q))[0]?.text).toContain("names no model");
    // A setting from a chat, then your words: this run thinks with it, and says nothing of it.
    const r = plan(base([said(101, "use opus"), said(102, "and make it blue")]), ctx());
    expect(r.do).toBe("think");
    expect(r.state?.use?.model).toBe("opus");
    expect(replies(writes(r)).some((w) => /next run/.test(w.text))).toBe(false);
  });

  it("a `use` line in a longer message picks this run's model, from GitHub or a chat (task #168)", () => {
    const p = plan(base([said(101, "how confident are we on the changes?\nuse opus")]), ctx());
    expect(p.do).toBe("think");
    expect(p.state?.use?.model).toBe("opus");
    // No reply of its own: the run's details name the model it thought with.
    expect(p.do === "think" && (p.writes ?? []).some((w) => w.w === "reply")).toBe(false);
    // Words that name no model stay words for the agent, and change nothing.
    const q = plan(base([said(101, "which css to use?\nuse tailwind")]), ctx());
    expect(q.do).toBe("think");
    expect(q.state?.use?.model).toBeUndefined();
  });

  it("a `use` line naming a pick it can't take is told, and nothing runs with the old one (#233)", () => {
    const p = plan(base([viaChat(101, "make the header blue\nuse pi opus")]), ctx());
    expect(p.do).toBe("box");
    // Read: you send it again with a pick it takes.
    expect(p.state?.seen).toBe(101);
    expect(p.state?.use).toBeUndefined();
    const [r] = replies(writes(p));
    expect(r).toMatchObject({ kind: "needs-you", state: "Needs you" });
    expect(r?.text).toContain("“use pi opus” names no model pi has.");
    expect(r?.text).toContain("Nothing ran");
    // A new task's own `use` line, the same.
    const first = plan(snap({ firstUse: "pi opus" }), ctx());
    expect(first.do).toBe("box");
    expect(replies(writes(first))[0]?.text).toContain("“use pi opus” names no model pi has.");
    expect(plan(snap({ firstUse: "opus" }), ctx()).state?.use?.model).toBe("opus");
    // A typo in the form's Model is said too: nothing runs on Auto instead.
    const typo = plan(snap({ firstUse: "opsu" }), ctx());
    expect([typo.do, replies(writes(typo))[0]?.kind]).toEqual(["box", "needs-you"]);
  });

  it("`/use` alone on GitHub is answered with the task's pick, and your other words still run", () => {
    const p = plan(base([said(101, "/use"), said(102, "make it blue")]), ctx());
    expect(p.do).toBe("think");
    expect(replies(p.do === "think" ? (p.writes ?? []) : [])[0]?.text).toContain(
      "This task uses Auto",
    );
  });

  it("a `use` alone that it can't take, read with your other words, runs nothing either", () => {
    const p = plan(base([viaChat(101, "use pi opus"), viaChat(102, "fix the bug")]), ctx());
    expect(p.do).toBe("box");
    expect(p.state?.seen).toBe(102);
    expect(p.state?.use).toBeUndefined();
    const texts = replies(writes(p)).map((r) => r.text);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain("“use pi opus” names no model pi has.");
    expect(texts[0]).toContain("Nothing ran");
  });

  it("`stop` with no run going says there was nothing to stop, from a chat too; on a repeat, how to end it", () => {
    const p = plan(base([viaChat(101, "stop")]), ctx());
    expect(p.do).toBe("box");
    expect(p.state?.seen).toBe(101);
    expect(replies(writes(p))[0]?.text).toBe(
      "Nothing was working by then, so there was nothing to stop.",
    );
    const every = {
      kind: "reminder" as const,
      every: "every Monday at 09:00",
      next: NOW,
      fails: 0,
    };
    const q = plan(base([said(101, "Stop.")], { repeat: every }), ctx());
    expect(replies(writes(q))[0]?.text).toContain("say `stop repeating`");
    // With words after it, the words run.
    expect(plan(base([said(101, "stop"), said(102, "make it red")]), ctx()).do).toBe("think");
  });

  it("a button's `stop` or `stop repeating` (ADR 0069) answers on the status's Last action, with no reply", () => {
    const tapped = (id: number, text: string): Said =>
      said(id, text, {
        author: "door",
        channel: "web",
        from: { v: 1, person: "owner", channel: "web", chat: "me", id: `w${id}`, button: true },
      });
    const p = plan(base([tapped(101, "stop")]), ctx());
    expect(p.do).toBe("box");
    expect(replies(writes(p))).toEqual([]);
    expect(p.state?.action).toEqual({
      text: "Nothing was working by then, so there was nothing to stop.",
      at: NOW,
    });
    const rep = {
      repeat: { kind: "reminder" as const, every: "every day at 09:00", next: NOW, fails: 0 },
    };
    const q = plan(base([tapped(101, "stop repeating")], rep), ctx());
    expect(replies(writes(q))).toEqual([]);
    expect(kinds(writes(q))).toEqual(["coming-up", "labels", "close"]);
    expect(q.state?.action?.text).toBe("Stopped: it won't repeat again.");
    // Typed, from a chat or on GitHub, it's answered in the thread as before, with no Last action.
    const typed = plan(base([viaChat(101, "stop repeating")], rep), ctx());
    expect(replies(writes(typed))[0]?.text).toBe("Stopped: it won't repeat again.");
    expect(typed.state?.action).toBeUndefined();
  });

  it("the words a run takes in before it answers: plain ones, up to the first the next run must read", () => {
    const later = [
      said(99, "already read"),
      said(102, "also blue"),
      viaChat(103, "and bigger"),
      said(104, "use opus"),
      said(105, "after the use"),
    ];
    const w = laterWords(later, 101);
    expect(w.plain.map((c) => c.id)).toEqual([102, 103]);
    expect(w.stop).toBeUndefined();
    const stops = (x: Said) => laterWords([said(102, "more"), x, said(104, "stop")], 101);
    for (const x of [
      said(103, "close"),
      said(103, "/apps"),
      said(103, "remember: tabs"),
      said(103, "thanks!"),
      said(103, "edited", { edited: true }),
      said(103, "a line\nuse opus high"),
      said(103, "see ![x](https://github.com/user-attachments/assets/1)"),
      viaChat(103, "photo"),
    ]) {
      if (x.from) x.from.files = [{ ref: "telegram:1", name: "photo.jpg" }];
      const got = stops(x);
      expect(
        got.plain.map((c) => c.id),
        x.text,
      ).toEqual([102]);
      expect(got.stop?.id).toBe(104);
    }
    // A run that can fetch files takes in words with one (#188: a screenshot with every ask); what
    // the next run must read still stops the list, and says how many wait.
    const shot = said(103, "see ![x](https://github.com/user-attachments/assets/1)");
    const photo = viaChat(104, "photo");
    if (photo.from) photo.from.files = [{ ref: "telegram:1", name: "photo.jpg" }];
    expect(
      laterWords(
        [said(102, "more"), shot, photo, said(105, "use opus"), said(106, "x")],
        101,
        true,
      ),
    ).toEqual({ plain: [said(102, "more"), shot, photo], waiting: 2 });
    expect(laterWords([said(102, "more"), shot, said(104, "x")], 101)).toEqual({
      plain: [said(102, "more")],
      waiting: 2,
    });
    // Only yours: a run's own reply and someone else's words count for nothing.
    expect(
      laterWords([said(102, "x", { author: "run" }), said(103, "y", { author: "other" })], 101),
    ).toEqual({ plain: [] });
  });

  const pending = {
    pending: {
      calls: {
        calls: [{ tool: "notion", name: "update_page", args: { id: "p1" } }],
        fingerprint: "f",
      },
      list: { post: 100, at: NOW },
    },
  };

  it("a whole, unedited `yes` on GitHub after the list makes exactly the listed calls", () => {
    const p = plan(base([said(101, "yes")], pending), ctx());
    expect(writes(p).find((w) => w.w === "calls")).toMatchObject({ fingerprint: "f" });
    expect(p.do === "box" && p.state.pending.calls).toBeUndefined();
  });

  it("refuses an edited yes, and a yes after a day", () => {
    expect(
      replies(writes(plan(base([said(101, "yes", { edited: true })], pending), ctx())))[0]?.text,
    ).toContain("edited");
    const old = { post: 100, at: "2026-10-03T10:00:00.000Z" };
    const late = { pending: { ...pending.pending, list: old } };
    expect(replies(writes(plan(base([said(101, "yes")], late), ctx())))[0]?.problem?.code).toBe(
      "approval-expired",
    );
    // A list of notes alone keeps the same day.
    const notes = { pending: { notes: [{ topic: "home", line: "Milk on Fridays" }], list: old } };
    const lateNotes = plan(base([said(101, "yes")], notes), ctx());
    expect(replies(writes(lateNotes))[0]?.problem?.code).toBe("approval-expired");
    expect(writes(lateNotes).some((w) => w.w === "note")).toBe(false);
  });

  // The code a list's Yes names (ADR 0049): all it lists, its calls and its notes.
  const code = listCode(pending.pending.calls.calls);

  it("a yes from your chat makes the calls, as one on GitHub does (ADR 0049)", () => {
    for (const yes of [
      viaChat(101, "yes"),
      viaChat(101, `yes ${code}`),
      said(101, `yes ${code}`),
    ]) {
      const p = plan(base([yes], pending), ctx());
      expect(
        writes(p).find((w) => w.w === "calls"),
        yes.text,
      ).toMatchObject({ fingerprint: "f" });
      expect(p.do === "box" && p.state.pending.calls).toBeUndefined();
    }
    // A door comment edited after it was written isn't the door's: it approves nothing.
    const edited = said(101, "yes", { author: "other", channel: "telegram" });
    expect(writes(plan(base([edited], pending), ctx())).some((w) => w.w === "calls")).toBe(false);
  });

  it("a Yes for another list approves nothing, and the list that waits stays", () => {
    const p = plan(base([viaChat(101, "yes 0000aaaa")], pending), ctx());
    expect(writes(p).some((w) => w.w === "calls")).toBe(false);
    expect(replies(writes(p))[0]?.problem?.code).toBe("list-gone");
    expect(p.do === "box" && p.state.pending.calls?.fingerprint).toBe("f");
    // It counts for nothing among others: the newest of the rest decides.
    const q = plan(base([viaChat(101, "no"), viaChat(102, "yes 0000aaaa")], pending), ctx());
    expect(replies(writes(q))[0]?.text).toContain("Dropped");
    // A No under an older reply names its own list: the one waiting stays.
    const old = plan(base([viaChat(101, "no 0000aaaa")], pending), ctx());
    expect(old.do === "box" && old.state.pending.calls?.fingerprint).toBe("f");
  });

  it("a Yes with no list waiting is answered, with no agent; a plain yes stays words", () => {
    const p = plan(base([viaChat(101, `yes ${code}`)]), ctx());
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.problem?.code).toBe("list-gone");
    expect(plan(base([viaChat(101, "yes")]), ctx()).do).toBe("think");
  });

  it("a list too long for a chat is approved only on GitHub", () => {
    const long = {
      pending: {
        calls: {
          ...pending.pending.calls,
          calls: [{ tool: "notion", name: "create_page", args: { content: "x".repeat(3_000) } }],
        },
      },
    };
    const p = plan(base([viaChat(101, "yes")], long), ctx());
    expect(writes(p).some((w) => w.w === "calls")).toBe(false);
    expect(replies(writes(p))[0]?.problem?.code).toBe("list-too-long");
    expect(replies(writes(p))[0]?.links).toEqual([["The task on GitHub", ctx().taskUrl]]);
    expect(writes(plan(base([said(101, "yes")], long), ctx())).some((w) => w.w === "calls")).toBe(
      true,
    );
  });

  it("every word works the same from a chat as on GitHub: one flow, only a merge is GitHub's", () => {
    for (const word of ["go", "publish"]) {
      const p = plan(base([viaChat(101, word)], { plan: "tipcalc" }), ctx());
      expect(p.do === "box" && p.state.pending.prepare?.plan, word).toBe("tipcalc");
      expect(kinds(writes(p)), word).toContain("dispatch");
    }
    const pr = "https://github.com/o/spotter/pull/3";
    const preview = plan(base([viaChat(101, "preview")], { project: "spotter", prs: [pr] }), ctx());
    expect(writes(preview).find((w) => w.w === "preview")).toMatchObject({ repo: "spotter", pr });
    const over = plan(base([viaChat(101, "start over")], { project: "spotter", prs: [pr] }), ctx());
    expect(over.do === "think" && over.think.why).toBe("start-over");
    expect(over.state?.pending.closePrs).toEqual([pr]);
  });

  it("`go` on a new project's task is its `publish`: the plan is the doc you merged (#528)", () => {
    const p = plan(base([said(101, "go")], { plan: "tipcalc" }), ctx());
    expect(p.do === "box" && p.state.pending.prepare?.plan).toBe("tipcalc");
    expect(replies(writes(p))[0]?.text).toBe(
      "Publishing tipcalc: its repo and keys first, then the build.",
    );
    // Its plan not merged yet: said so, with the word that starts it after.
    expect(replies(writes(plan(base([said(101, "go")], { plan: "other" }), ctx())))[0]?.text).toBe(
      "Merge the plan's PR first; then say `go`.",
    );
    // Asked again once it was tried: "again".
    const again = plan(
      base([said(101, "publish")], { plan: "tipcalc", prepared: "tipcalc" }),
      ctx(),
    );
    expect(replies(writes(again))[0]?.text).toContain("Publishing tipcalc again");
  });

  it("a merged plan whose build never started (its run replaced by a newer one) is started by the next run (#528)", () => {
    const p = plan(base([said(101, "its merged, lets go please")], { plan: "tipcalc" }), ctx());
    // Your words are answered, and the github job starts the plan's repo and keys after.
    expect(p.do).toBe("think");
    expect(p.state?.pending.prepare?.plan).toBe("tipcalc");
    expect(p.do === "think" && p.writes).toContainEqual({ w: "dispatch", job: "github" });
    expect(p.do === "think" && p.think.notes.join(" ")).toContain(
      "its build starts after this run",
    );
    // Tried once already (it stopped, and said what's missing), or built: only `publish` starts it.
    for (const st of [
      { plan: "tipcalc", prepared: "tipcalc" },
      { plan: "tipcalc", built: "tipcalc" },
    ]) {
      const q = plan(base([said(101, "what's missing?")], st), ctx());
      expect(q.do === "think" && q.writes).toBeFalsy();
      expect(q.state?.pending.prepare).toBeUndefined();
    }
  });

  it("`no` drops the list; other words keep it, and the run sees it (ADR 0080)", () => {
    const p = plan(base([said(101, "no")], pending), ctx());
    expect(replies(writes(p))[0]?.text).toContain("Dropped");
    // Yours, `continue`, `go`, a guest's: the list waits on for your yes.
    for (const words of [
      said(101, "make it two pages instead"),
      said(101, "continue"),
      said(101, "go"),
      said(101, "and the title?", { author: "guest" }),
    ]) {
      const q = plan(base([words], pending), ctx());
      expect(q.state?.pending.calls?.fingerprint).toBe("f");
      expect(q.state?.pending.list).toEqual({ post: 100, at: NOW });
    }
  });

  describe("a list that waits, after a run (ADR 0080)", () => {
    const run: Think = { profile: "talk", why: "comment", notes: [], fresh: [101], web: true };
    const meta = { readOutside: false, touchesWorkflows: false };
    const listed = { ...pending.pending, list: { post: 100, at: "2026-10-04T11:20:00.000Z" } };
    const turn = (r: Partial<Result>) => {
      const s = base([said(101, "and make it shorter")], { pending: listed });
      return afterThink(
        s,
        s.state,
        run,
        { v: 2, state: "needs-you", text: "Here's the shorter one.", ...r } as Result,
        meta,
        ctx(),
      );
    };

    it("stays when the run lists nothing new, said in one line, with its Yes still good", () => {
      const d = turn({});
      expect(d.state.pending.calls?.fingerprint).toBe("f");
      expect(d.state.pending.list).toEqual(listed.list);
      expect(d.state.phase).toBe("needs-you");
      const r = replies(d.writes)[0];
      expect(r?.text).toContain("Your list of Sun 4 Oct, 11:20 still waits for your `yes`.");
      expect(r?.list).toBeUndefined();
    });

    it("goes when the run says your words drop it", () => {
      const d = turn({ drop_list: true, state: "done" });
      expect(d.state.pending.calls).toBeUndefined();
      expect(d.state.pending.list).toBeUndefined();
      expect(replies(d.writes)[0]?.text).toContain("Dropped your list of Sun 4 Oct, 11:20");
    });

    it("is replaced whole by a newer list, with its own code", () => {
      const notes = [{ topic: "home", line: "Milk on Fridays" }];
      const d = turn({ notes, read_outside: true });
      expect(d.state.pending.calls).toBeUndefined();
      expect(d.state.pending.notes).toEqual(notes);
      expect(d.state.pending.list).toEqual({ post: 0, at: NOW });
      expect(replies(d.writes)[0]?.list).toBe(listCode([], notes));
    });

    it("stays when the run fails", () => {
      const d = turn({ state: "failed", text: "It broke." });
      expect(d.state.pending.calls?.fingerprint).toBe("f");
    });
  });

  it("with nothing listed, `yes` and `no` are plain words for the agent, from anywhere", () => {
    for (const c of [said(101, "yes"), viaChat(101, "yes"), said(101, "no")]) {
      const p = plan(base([c]), ctx());
      expect(p.do).toBe("think");
      expect(replies(writes(p))).toEqual([]);
    }
  });

  it("`stop repeating` and `resume` need no agent, from anywhere", () => {
    const rep = {
      repeat: { kind: "reminder" as const, every: "every day at 09:00", next: NOW, fails: 0 },
    };
    const p = plan(base([viaChat(101, "stop repeating")], rep), ctx());
    expect(p.do === "box" && p.state.repeat).toBeUndefined();
    expect(kinds(writes(p))).toContain("close");
    // Its label goes too, so a stopped repeat leaves every list of repeats (a paused one keeps it).
    expect(writes(p)).toContainEqual({ w: "labels", remove: ["repeats"] });
    const q = plan(base([said(101, "resume")], { repeat: { ...rep.repeat, paused: true } }), ctx());
    expect(q.do === "box" && q.state.repeat?.paused).toBe(false);
  });

  it("`publish` needs a merged plan, and starts the github job", () => {
    expect(replies(writes(plan(base([said(101, "publish")]), ctx())))[0]?.text).toContain(
      "no merged plan",
    );
    const p = plan(base([said(101, "publish")], { plan: "tipcalc" }), ctx());
    expect(p.do === "box" && p.state.pending.prepare?.plan).toBe("tipcalc");
    expect(kinds(writes(p))).toContain("dispatch");
  });

  it("a new project's plan is the one its run's commits wrote: no field in the result to forget (#614)", () => {
    const result = readResult(
      JSON.stringify({
        v: 2,
        state: "needs-you",
        text: "The plan is written.",
        pr: { kind: "part-of", title: "plan: tipcalc", body: "The plan." },
      }),
    );
    const work: Think = {
      profile: "work",
      project: "shipify",
      why: "new",
      notes: [],
      fresh: [101],
      web: true,
    };
    const meta = { readOutside: false, touchesWorkflows: false, commits: true, plan: "tipcalc" };
    const from = (kind: "new" | "question") =>
      afterThink(
        { ...base([said(101, "a tip calculator")]), parsed: { kind, ask: "a tip calculator" } },
        { ...newState(), ...ran() } as TaskState,
        work,
        result,
        meta,
        ctx(),
      );
    expect(from("new").state.plan).toBe("tipcalc");
    // A plan changed by any other task (a fix to it on Shipify) is no task's new project.
    expect(from("question").state.plan).toBeUndefined();
  });

  it("a merged plan finds its task by its `task:` line: `go`, then `publish`, build it (#614)", () => {
    // Its PR was recorded as a change doc, and no run set the task's plan.
    const st = {
      prs: ["https://github.com/o/shipify/pull/617"],
      prInfo: {
        "https://github.com/o/shipify/pull/617": {
          kind: "change" as const,
          state: "merged" as const,
        },
      },
    };
    const found = ctx({ taskPlan: () => "tipcalc" });
    for (const word of ["go", "publish"]) {
      const p = plan(base([said(101, word)], st), found);
      expect(p.do === "box" && p.state.plan, word).toBe("tipcalc");
      expect(p.do === "box" && p.state.pending.prepare?.plan, word).toBe("tipcalc");
      expect(kinds(writes(p)), word).toContain("dispatch");
    }
    // The merge's github job finds it the same way.
    const g = plan(
      snap({ trigger: { kind: "dispatch", job: "github" }, statusId: 5, state: ran() }),
      found,
    );
    expect(g).toMatchObject({ do: "github", job: "prepare", state: { plan: "tipcalc" } });
    // Once it's built, a merged change doc's `go` builds the change.
    const built = plan(
      base([said(101, "go")], { ...st, plan: "tipcalc", built: "tipcalc", project: "tipcalc" }),
      found,
    );
    expect(built.do === "think" && built.think.why).toBe("go");
  });

  it("a plan stored as its file's path reads as its id (#587)", () => {
    // A state stored with the path: `publish` (and the merge) find its plan.
    const stored = TaskState.parse({ ...newState(), plan: "plans/tipcalc.plan.md" });
    const p = plan(base([said(101, "publish")], stored), ctx());
    expect(p.do === "box" && p.state.pending.prepare?.plan).toBe("tipcalc");
    expect(kinds(writes(p))).toContain("dispatch");
  });

  it("`preview` needs an open PR; `go` needs the doc merged", () => {
    expect(replies(writes(plan(base([said(101, "preview")]), ctx())))[0]?.text).toContain(
      "no PR yet",
    );
    const pr = "https://github.com/o/spotter/pull/3";
    const p = plan(base([said(101, "preview")], { project: "spotter", prs: [pr] }), ctx());
    expect(writes(p).find((w) => w.w === "preview")).toMatchObject({ repo: "spotter", pr });
    // A repo that keeps its own rules has no preview, and gets nothing of Shipify's (ADR 0044).
    const repo = "https://github.com/o/notes-app/pull/3";
    const own = plan(
      base([said(101, "preview")], { project: "notes-app", ownRules: true, prs: [repo] }),
      ctx(),
    );
    expect(writes(own).some((w) => w.w === "preview")).toBe(false);
    expect(replies(writes(own))[0]?.text).toContain("A preview is an app's");
    expect(replies(writes(plan(base([said(101, "go")]), ctx())))[0]?.text).toContain(
      "Merge the change doc",
    );
    const go = plan(
      base([said(101, "go")], {
        project: "spotter",
        prInfo: { [pr]: { kind: "change", state: "merged" } },
        prs: [pr],
      }),
      ctx(),
    );
    expect(go.do === "think" && go.think.why).toBe("go");
  });

  it("`continue` tries again after a failure and clears it", () => {
    const p = plan(
      base([said(101, "continue")], {
        failed: { at: NOW, problem: { code: "unexpected", what: "x", fix: "y" } },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think.why).toBe("continue");
    expect(p.state?.failed).toBeUndefined();
  });
});

describe("plan: closes", () => {
  it("drops the list that waits, and keeps what it held as lapsed, for the digest to name once (task #786)", () => {
    const pr = "https://github.com/o/shipify/pull/9";
    const first = { title: "shipify: a fix the run found", brief: "Fix it.", separate: true };
    const listed = (at: string) =>
      ran({
        phase: "needs-you",
        prs: [pr],
        prInfo: { [pr]: { kind: "code", state: "merged" } },
        pending: { first, list: { post: 7, at } },
      });
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    // Its PR's merge closed it, an hour after the list.
    const merged = plan(
      snap({
        trigger: { kind: "closed" },
        statusId: 5,
        issue: closed,
        state: listed("2026-10-05T09:00:00.000Z"),
      }),
      ctx({ mergedPr: { url: pr, title: "The fix" } }),
    );
    expect(merged.state?.pending.first).toBeUndefined();
    expect(merged.state?.lapsed).toEqual({ at: NOW, what: `separate work: ${first.title}` });
    // A list whose day had passed lapsed then, not at the close: named once, whichever reads it.
    const late = plan(
      snap({
        trigger: { kind: "closed" },
        statusId: 5,
        issue: closed,
        state: listed("2026-10-03T08:00:00.000Z"),
      }),
      ctx({ mergedPr: { url: pr, title: "The fix" } }),
    );
    expect(late.state?.lapsed?.at).toBe("2026-10-04T08:00:00.000Z");
    // Your `close` on GitHub drops it too, kept the same way.
    const word = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        said: [said(101, "close")],
        state: listed("2026-10-05T09:00:00.000Z"),
      }),
      ctx(),
    );
    expect(word.state?.lapsed).toEqual({ at: NOW, what: `separate work: ${first.title}` });
    // Your `no` answers it: nothing lapsed.
    const no = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        said: [said(101, "no")],
        state: listed("2026-10-05T09:00:00.000Z"),
      }),
      ctx(),
    );
    expect(no.state?.pending.first).toBeUndefined();
    expect(no.state?.lapsed).toBeUndefined();
  });

  it("closed as not planned: its open PRs close on GitHub's machines", () => {
    const pr = "https://github.com/o/spotter/pull/3";
    const p = plan(
      snap({
        trigger: { kind: "closed" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", stateReason: "not_planned", closedAt: NOW },
        state: ran({ prs: [pr] }),
      }),
      ctx(),
    );
    expect(p.do === "box" && p.state.pending.closePrs).toEqual([pr]);
    expect(kinds(writes(p))).toContain("dispatch");
  });

  it("a message well after a close reopens it and carries on", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", closedAt: "2026-10-05T09:00:00.000Z" },
        state: ran({ phase: "done" }),
        said: [said(101, "one more thing")],
      }),
      ctx(),
    );
    expect(p.do).toBe("think");
  });

  it("a chat's words seconds after a close Shipify made carry the task on: a chat has no Close with comment (task #851)", () => {
    // Its sub-tasks closed it at 09:59:55; your words came from the web chat 5 s later.
    const closedThen = (s: Said) =>
      plan(
        snap({
          trigger: { kind: "comment" },
          statusId: 5,
          issue: { ...snap().issue, state: "closed", closedAt: "2026-10-05T09:59:55.000Z" },
          state: ran({ phase: "done" }),
          said: [s],
        }),
        ctx(),
      );
    const chat = closedThen(viaChat(101, "Is this something we need to fix?"));
    expect(chat.do).toBe("think");
    expect(chat.do === "think" && chat.think.fresh).toEqual([101]);
    expect(kinds(chat.do === "think" ? (chat.writes ?? []) : [])).toContain("reopen");
    // The same words on GitHub then are its "Close with comment": a parting word, as before.
    expect(closedThen(said(101, "Is this something we need to fix?")).do).not.toBe("think");
    // A chat's `close` is still the close's own word.
    expect(closedThen(viaChat(101, "close")).do).not.toBe("think");
  });

  it("carrying on, it also reads what you wrote before the close that no run read (a merge came first), not what you said as it closed", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", closedAt: "2026-10-05T09:00:00.000Z" },
        state: ran({ phase: "done" }),
        said: [
          said(101, "also make the header smaller", { at: "2026-10-05T08:50:00.000Z" }),
          said(102, "merging it now", { at: "2026-10-05T08:59:50.000Z" }),
          said(103, "one more thing"),
        ],
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think.fresh).toEqual([101, 103]);
  });

  it("`reopen` reopens it with no agent, and waits for your words", () => {
    const closed = {
      ...snap().issue,
      state: "closed" as const,
      closedAt: "2026-10-05T09:00:00.000Z",
    };
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: closed,
        state: ran({ phase: "done" }),
        said: [said(101, "Reopen.")],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(kinds(writes(p))).toEqual(["reopen", "reply"]);
    expect(replies(writes(p))[0]).toMatchObject({
      kind: "needs-you",
      text: expect.stringContaining("Reopened"),
    });
    expect(p.do === "box" && p.state.seen).toBe(101);
    // On an open task it changes nothing, and says so.
    const open = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(102, "reopen")],
      }),
      ctx(),
    );
    expect(open.do).toBe("box");
    expect(kinds(writes(open))).toEqual(["reply"]);
  });

  it("closed by the door as it wrote your `close`: what the word does, quietly, read once", () => {
    const closedAt = "2026-10-05T09:00:00.000Z";
    const issue = { ...snap().issue, state: "closed" as const, closedAt };
    const close = said(101, "close", { at: "2026-10-05T08:59:59.000Z" });
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue,
        state: ran({ phase: "answered", closes: "2026-10-06T09:00:00.000Z" }),
        said: [close],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(kinds(writes(p))).toEqual(["coming-up"]);
    expect(p.do === "box" && p.state).toMatchObject({ seen: 101, phase: "done" });
    expect(p.do === "box" && p.state.closes).toBeUndefined();
    // The run for its `closed` event after it: nothing left.
    const again = plan(
      snap({
        trigger: { kind: "closed" },
        statusId: 5,
        issue,
        state: ran({ phase: "done", seen: 101 }),
      }),
      ctx(),
    );
    expect(again.do).toBe("nothing");
  });

  it("a `close` names the PRs it leaves open, and until when; on another account they're yours to close (task #779)", () => {
    const pr = "https://github.com/o/drop/pull/3";
    const merged = "https://github.com/o/drop/pull/2";
    const state = () =>
      ran({
        phase: "needs-you",
        prs: [merged, pr],
        prInfo: {
          [merged]: { kind: "code", state: "merged" },
          [pr]: { kind: "code", state: "open" },
        },
      });
    const kept =
      "Its PR [drop#3](https://github.com/o/drop/pull/3) stays open until this task has been closed 7 days: then the weekly clean-up closes it and deletes its branch, unless you merge it first.";
    // Typed on GitHub: the close's own reply.
    const typed = replies(
      writes(
        plan(
          snap({
            trigger: { kind: "comment" },
            statusId: 5,
            state: state(),
            said: [said(101, "close")],
          }),
          ctx(),
        ),
      ),
    );
    expect(typed.map((r) => [r.text, r.links])).toEqual([
      [`Closed. ${kept} Write again to carry it on, or say \`reopen\`.`, [["The PR", pr]]],
    ]);
    // From a chat: the door closed it and said "Closed"; its run says only what stays open.
    const closedAt = "2026-10-05T09:00:00.000Z";
    const door = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        issue: { ...snap().issue, state: "closed", closedAt },
        state: state(),
        said: [said(101, "close", { at: "2026-10-05T08:59:59.000Z" })],
      }),
      ctx(),
    );
    expect(replies(writes(door)).map((r) => [r.text, r.links])).toEqual([[kept, [["The PR", pr]]]]);
    // On another of your accounts, nothing reaches it.
    const there = replies(
      writes(
        plan(
          snap({
            trigger: { kind: "comment" },
            statusId: 5,
            state: state(),
            said: [said(101, "close")],
            account: { login: "acme", reached: true },
          }),
          ctx(),
        ),
      ),
    );
    expect(there[0]?.text).toContain(
      "stays open: the clean-up doesn't reach another account, so close it on GitHub when you're done.",
    );
  });

  it("a `reopen` typed on GitHub (a `close` before it unread, too): Reopened, no agent", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "done" }),
        said: [said(101, "close"), said(102, "reopen")],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(kinds(writes(p))).toEqual(["reply"]);
    expect(replies(writes(p))[0]).toMatchObject({
      kind: "needs-you",
      text: expect.stringContaining("Reopened"),
    });
    expect(p.do === "box" && p.state.seen).toBe(102);
  });

  it("reopened by the door (a setting: it said so in the chat), found by the run queued for a `close` before it: noted, nothing said", () => {
    const door = { v: 1, person: "owner", channel: "web", chat: "me", id: "r1" } as const;
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "done" }),
        said: [
          said(101, "close", { author: "door", channel: "web", from: { ...door, id: "c1" } }),
          said(102, "reopen", { author: "door", channel: "web", from: { ...door, setting: true } }),
        ],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(replies(writes(p))).toEqual([]);
    expect(p.do === "box" && p.state.seen).toBe(102);
  });
});

describe("plan: one run waiting per task, nothing lost (ADR 0040)", () => {
  const closedAt = "2026-10-05T09:00:00.000Z";
  const closed = { ...snap().issue, state: "closed" as const, stateReason: "completed", closedAt };
  const thinkWrites = (p: Plan) => (p.do === "think" ? (p.writes ?? []) : writes(p));
  const door = { v: 1, person: "owner", channel: "web", chat: "me" } as const;

  it("a merge's own run replaced by your words: Merged is said first, then your words carry it on", () => {
    const pr = { url: "https://github.com/o/shipify/pull/9", title: "Turn on the daily brief" };
    const p = plan(
      snap({
        issue: closed,
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "needs-you" }),
        said: [said(101, "and the footer too")],
      }),
      ctx({ mergedPr: pr }),
    );
    expect(p.do).toBe("think");
    const ws = thinkWrites(p);
    expect(replies(ws)[0]).toMatchObject({ kind: "live", state: "Merged", occasion: pr.url });
    expect(kinds(ws)).toContain("reopen");
    expect(p.do === "think" && p.think.fresh).toEqual([101]);
  });

  it("your close from a chat (a setting, no run of its own), then words: the close's work first", () => {
    const p = plan(
      snap({
        issue: closed,
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({
          phase: "answered",
          pending: { calls: [{ tool: "notion", name: "update_page", args: {} }] } as never,
          repeat: { kind: "reminder", every: "every day at 09:00", next: NOW, fails: 0 },
        }),
        said: [
          said(101, "close", {
            at: "2026-10-05T08:59:59.000Z",
            author: "door",
            channel: "web",
            from: { ...door, id: "c1", setting: true },
          }),
          said(102, "one more thing, please"),
        ],
      }),
      ctx(),
    );
    expect(p.do).toBe("think");
    // As its run would have: a list waiting for your yes is dropped. The repeat was paused only
    // while the task was closed: your words reopen it, so it carries on (#783).
    expect(p.do === "think" && p.state.pending.calls).toBeUndefined();
    expect(p.do === "think" && p.state.repeat?.paused).toBeFalsy();
    expect(kinds(thinkWrites(p))).toEqual(["coming-up", "reopen"]);
    expect(p.do === "think" && p.think.fresh).toEqual([102]);
  });

  it("a chat the weekly clean-up closed after 30 quiet days opens again on your words (ADR 0069)", () => {
    const p = plan(
      snap({
        statusId: 5,
        state: ran({
          phase: "done",
          action: {
            text: "Closed after 30 quiet days: write on it to open it again",
            at: "2026-10-01T03:00:00.000Z",
          },
        }),
        issue: { ...snap().issue, state: "closed", closedAt: "2026-10-01T03:00:00.000Z" },
        said: [said(101, "back to this: what did we find?")],
      }),
      ctx(),
    );
    expect(p.do).toBe("think");
    expect(kinds(thinkWrites(p))).toEqual(["reopen"]);
    expect(p.do === "think" && p.think.fresh).toEqual([101]);
  });

  it("work you asked for, its own run replaced by your newer words: the work run takes them", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ pending: { work: { project: "spotter", brief: "fix the button", at: NOW } } }),
        said: [said(101, "and keep the logo white")],
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "work",
      project: "spotter",
      fresh: [101],
    });
    expect(p.do === "think" && p.state.pending.work).toBeUndefined();
  });

  it("Pause then Resume (a close, then `resume`): the repeat carries on where it was", () => {
    const p = plan(
      snap({
        issue: closed,
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({
          phase: "done",
          repeat: {
            kind: "reminder",
            every: "every day at 09:00",
            next: NOW,
            fails: 0,
            paused: true,
          },
        }),
        said: [said(101, "resume")],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(kinds(writes(p))).toContain("reopen");
    expect(replies(writes(p))[0]?.text).toContain("Resumed");
    expect(p.do === "box" && p.state.repeat?.paused).toBe(false);
  });
});

describe("plan: the chat commands, on GitHub too", () => {
  it("answers `/apps` (or any of them) as a comment with no agent, the same words a chat gets", () => {
    const p = plan(
      snap({ trigger: { kind: "comment" }, statusId: 5, state: ran(), said: [said(101, "/apps")] }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.text).toBe("answer to /apps");
    expect(p.do === "box" && p.state.seen).toBe(101);
    // Beside other words, the words still go to the agent.
    const q = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "/ping"), said(102, "and make it faster")],
      }),
      ctx(),
    );
    expect(q.do).toBe("think");
  });

  it("answers a new task titled `/notebook` and closes it", () => {
    const p = plan(
      snap({
        issue: { ...snap().issue, title: "/notebook Preferences" },
        parsed: { kind: "question", ask: "/notebook Preferences" },
      }),
      ctx(),
    );
    expect(replies(writes(p))[0]?.text).toBe("answer to /notebook Preferences");
    expect(kinds(writes(p))).toContain("close");
  });
});

describe("plan: the notebook from any task (ADR 0032)", () => {
  it("`forget: …` as a task takes the note off with no agent, then closes; with no words it asks", () => {
    const p = plan(
      snap({
        issue: { ...snap().issue, title: "forget: short answers" },
        parsed: { kind: "forget", ask: "short answers" },
      }),
      ctx(),
    );
    expect(writes(p)).toContainEqual({ w: "forget", words: "short answers" });
    expect(kinds(writes(p))).toContain("close");
    const empty = plan(
      snap({ issue: { ...snap().issue, title: "forget:" }, parsed: { kind: "forget", ask: "" } }),
      ctx(),
    );
    expect(replies(writes(empty))[0]?.text).toContain("What should I forget?");
  });

  it("a longer sentence that starts with remember is words for the agent, not a note", () => {
    for (const text of [
      "Remember the old design: blue header, bring it back",
      "remember: x\nand also make it faster",
      "forget People: Ana",
    ]) {
      const p = plan(
        snap({ trigger: { kind: "comment" }, statusId: 5, state: ran(), said: [said(101, text)] }),
        ctx(),
      );
      expect(p.do, text).toBe("think");
    }
  });

  it("`remember …:` and `forget:` as comments write with no agent; other words still think", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "remember People: Ana designs"), viaChat(102, "forget: dark mode")],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(writes(p)).toContainEqual({ w: "note", topic: "People", line: "Ana designs" });
    // A repo's own page, by its name (ADR 0047).
    const repo = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "remember acme/api: run npm test before a PR")],
      }),
      ctx(),
    );
    expect(writes(repo)).toContainEqual({
      w: "note",
      topic: "acme/api",
      line: "run npm test before a PR",
    });
    expect(writes(p)).toContainEqual({ w: "forget", words: "dark mode" });
    expect(replies(writes(p))).toHaveLength(1);
    const q = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "remember: short answers"), said(102, "now make it faster")],
      }),
      ctx(),
    );
    expect(q.do).toBe("think");
    expect(q.do === "think" && q.writes).toContainEqual({
      w: "note",
      topic: "Preferences",
      line: "short answers",
    });
  });
});

describe("plan: recipes (ADR 0032)", () => {
  const recipe = (over: Partial<import("../cli/lib/recipes.ts").Recipe> = {}) => ({
    name: "brief",
    when: "every weekday at 08:30",
    body: "Brief me.",
    hash: "h1",
    ...over,
  });
  const task = (
    st: Partial<TaskState>,
    read: NonNullable<Context["recipe"]>["read"],
    said: Said[] = [],
  ) =>
    plan(
      snap({
        issue: {
          ...snap().issue,
          title: "Recipe: brief",
          labels: ["recipe", "repeats"],
          author: "run",
        },
        parsed: { kind: "none", ask: "Recipe: brief" },
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: ran(st),
        said,
      }),
      ctx({ recipe: { name: "brief", read } }),
    );

  it("a new recipe sets its repeat from the file, labelled, with no agent", () => {
    const p = task({}, { recipe: recipe() });
    expect(p.do).toBe("box");
    expect(p.do === "box" && p.state.repeat).toMatchObject({
      kind: "agent",
      every: "every weekday at 08:30",
    });
    expect(p.do === "box" && p.state.recipe).toEqual({ name: "brief", hash: "h1" });
    expect(writes(p)).toContainEqual({ w: "labels", add: ["repeats", "recipe"] });
    expect(replies(writes(p))[0]?.text).toContain("Set from `recipes/brief.md`");
  });

  it("a recipe with a check repeats the check, and the agent thinks when it changes", () => {
    const p = task({}, { recipe: recipe({ check: "price", when: "every hour" }) });
    expect(p.do === "box" && p.state.repeat).toMatchObject({
      kind: "check",
      check: "price",
      onChange: "think",
    });
  });

  it("in step, nothing; changed, updated; at its time, its body is the job", () => {
    const rep = {
      kind: "agent" as const,
      every: "every weekday at 08:30",
      next: "2026-10-06T08:30:00.000Z",
      fails: 0,
    };
    expect(
      task({ recipe: { name: "brief", hash: "h1" }, repeat: rep }, { recipe: recipe() }).do,
    ).toBe("nothing");
    const changed = task(
      { recipe: { name: "brief", hash: "h1" }, repeat: rep },
      { recipe: recipe({ hash: "h2" }) },
    );
    expect(replies(writes(changed))[0]?.text).toContain("Updated from `recipes/brief.md`");
    const due = task(
      {
        recipe: { name: "brief", hash: "h1" },
        repeat: { ...rep, next: "2026-10-05T09:00:00.000Z" },
      },
      { recipe: recipe() },
    );
    expect(due.do === "think" && due.think).toMatchObject({
      why: "scheduled",
      recipe: { name: "brief", body: "Brief me." },
    });
  });

  it("a file that doesn't read pauses it and says why, once; a removed file ends it", () => {
    const rep = { kind: "agent" as const, every: "every weekday at 08:30", next: NOW, fails: 0 };
    const broken = task(
      { recipe: { name: "brief", hash: "h1" }, repeat: rep },
      { problem: "its body is empty" },
    );
    expect(broken.do === "box" && broken.state.repeat?.paused).toBe(true);
    expect(replies(writes(broken))[0]?.text).toContain("doesn't read: its body is empty");
    expect(
      task(
        { recipe: { name: "brief", hash: "broken" }, repeat: { ...rep, paused: true } },
        { problem: "x" },
      ).do,
    ).toBe("nothing");
    const gone = task({ recipe: { name: "brief", hash: "h1" }, repeat: rep }, { gone: true });
    expect(gone.do === "box" && gone.state.repeat).toBeUndefined();
    expect(kinds(writes(gone))).toContain("close");
    expect(writes(gone)).toContainEqual({ w: "labels", remove: ["repeats"] });
  });

  it("a changed recipe still answers a comment, and still runs a time that had come", () => {
    const rep = {
      kind: "agent" as const,
      every: "every weekday at 08:30",
      next: "2026-10-05T09:00:00.000Z",
      fails: 0,
    };
    const withComment = task(
      {
        recipe: { name: "brief", hash: "h1" },
        repeat: { ...rep, next: "2026-10-06T08:30:00.000Z" },
      },
      { recipe: recipe({ hash: "h2" }) },
      [said(101, "make it shorter from now on")],
    );
    expect(withComment.do).toBe("think");
    expect(withComment.do === "think" && withComment.writes?.some((w) => w.w === "reply")).toBe(
      true,
    );
    const due = task(
      { recipe: { name: "brief", hash: "h1" }, repeat: rep },
      { recipe: recipe({ hash: "h2" }) },
    );
    expect(due.do === "think" && due.think).toMatchObject({
      why: "scheduled",
      recipe: { body: "Brief me." },
    });
  });

  it("a check-gated recipe needs the agent on the box: its profile isn't a bare check", async () => {
    const { profileOf } = await import("../cli/kernel/run.ts");
    const rep = {
      kind: "check" as const,
      check: "price",
      onChange: "think" as const,
      every: "every hour",
      next: "2026-10-05T09:00:00.000Z",
      fails: 0,
    };
    const p = task(
      { recipe: { name: "brief", hash: "h1" }, repeat: rep },
      { recipe: recipe({ check: "price", when: "every hour" }) },
    );
    expect(p.do === "think" && p.think.thenAsk).toBeTruthy();
    expect(profileOf(p)).toBe("talk");
  });

  it("`again` on a recipe that doesn't read says so and runs nothing; `continue` still retries", () => {
    const rep = {
      kind: "agent" as const,
      every: "every weekday at 08:30",
      next: "2026-10-06T08:30:00.000Z",
      fails: 0,
      paused: true,
    };
    const p = task({ recipe: { name: "brief", hash: "broken" }, repeat: rep }, { problem: "x" }, [
      said(101, "again"),
    ]);
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.text).toContain("doesn't read, so it can't run");
    const retry = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "failed", repeat: { ...rep, paused: false } }),
        said: [said(101, "continue")],
      }),
      ctx(),
    );
    expect(retry.do === "think" && retry.think.why).toBe("continue");
  });

  it("`again` runs a repeat now: a reminder's words, or a job's think", () => {
    const rem = {
      kind: "reminder" as const,
      every: "every day at 09:00",
      text: "Stretch",
      next: "2026-10-06T09:00:00.000Z",
      fails: 0,
    };
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "repeating", repeat: rem }),
        said: [viaChat(101, "again")],
      }),
      ctx(),
    );
    expect(replies(writes(p))[0]?.text).toBe("Stretch");
    expect(p.do === "box" && p.state.repeat?.next).toBe(rem.next);
    const job = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "repeating", repeat: { ...rem, kind: "agent" } }),
        said: [said(101, "again")],
      }),
      ctx(),
    );
    expect(job.do === "think" && job.think.why).toBe("scheduled");
  });
});

describe("plan: robust follow-ups (task #163's sweep)", () => {
  it("`continue` clears what an earlier run left unfinished, so it may run again", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({
          phase: "failed",
          journal: [
            { key: "calls:abc", what: "the 1 approved call(s)", at: NOW },
            { key: "push:links:task/9:1", what: "pushing", at: NOW, done: true },
          ],
        }),
        said: [said(101, "continue")],
      }),
      ctx(),
    );
    expect(p.do === "think" && p.state.journal).toEqual([
      { key: "push:links:task/9:1", what: "pushing", at: NOW, done: true },
    ]);
  });
});

describe("plan: what a dispatch brings", () => {
  const d = (st: Partial<TaskState>, c: Partial<Context> = {}) =>
    plan(snap({ trigger: { kind: "dispatch", job: "run" }, statusId: 5, state: ran(st) }), ctx(c));

  it("work a talk run found: a work run on that project (no own rules for a project)", () => {
    const p = d({ pending: { work: { project: "spotter", brief: "fix the button", at: NOW } } });
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "work",
      project: "spotter",
      why: "work",
    });
  });

  it("a reminder's time: its words, its next time saved first, keyed by the time", () => {
    const p = d({
      repeat: {
        kind: "reminder",
        every: "every day at 09:00",
        text: "Stretch",
        next: "2026-10-05T09:00:00.000Z",
        fails: 0,
      },
    });
    expect(replies(writes(p))[0]).toMatchObject({
      text: "Stretch",
      occasion: "2026-10-05T09:00:00.000Z",
    });
    expect(p.do === "box" && Date.parse(p.state.repeat?.next ?? "") > Date.parse(NOW)).toBe(true);
  });

  it("a reminder's time always fires, even with your words waiting, and clears a failure (ADR 0042)", () => {
    const due = (kind: "reminder" | "agent") =>
      plan(
        snap({
          trigger: { kind: "dispatch", job: "run" },
          statusId: 5,
          said: [said(101, "and the Pi?")],
          state: ran({
            phase: "failed",
            failed: { at: NOW, problem: { code: "unexpected", what: "x", fix: "y" } },
            repeat: {
              kind,
              every: "every day at 09:00",
              text: "Stretch",
              next: "2026-10-05T09:00:00.000Z",
              fails: 0,
            },
          }),
        }),
        ctx(),
      );
    const p = due("reminder");
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.text).toBe("Stretch");
    // Your words wait, unread, for your `continue`; the task is back to repeating.
    expect(p.state?.seen).toBe(100);
    expect(p.state).toMatchObject({ phase: "repeating", failed: undefined });
    // A job's time with your words waiting: your words, as before.
    const job = due("agent");
    expect(job.do === "think" && job.think).toMatchObject({ why: "comment", fresh: [101] });
  });

  it("a time once fires, then ends: off the task and its label, the task answered", () => {
    const once = {
      kind: "reminder" as const,
      every: "once",
      text: "Look at the deploy",
      next: "2026-10-05T09:55:00.000Z",
      fails: 0,
    };
    const p = d({ phase: "repeating", repeat: once });
    expect(replies(writes(p))[0]).toMatchObject({
      text: "Look at the deploy",
      occasion: "2026-10-05T09:55:00.000Z",
    });
    expect(p.do === "box" && p.state).toMatchObject({ repeat: undefined, phase: "answered" });
    // Answered, it stays open: only a split's part closes after a quiet day (ADR 0069).
    expect(p.do === "box" && p.state.closes).toBeUndefined();
    expect(writes(p)).toContainEqual({ w: "labels", remove: ["repeats"] });
    expect(writes(p)).toContainEqual({ w: "coming-up" });
    // A job once thinks, told to say what it found; it's gone before its run, so nothing rings it
    // again even when that run stops early.
    const job = d({ phase: "repeating", repeat: { ...once, kind: "agent" } });
    expect(job.do === "think" && job.think.why).toBe("scheduled");
    expect(job.do === "think" && job.think.notes.join(" ")).toContain("never `quiet`");
    expect(job.do === "think" && job.state.repeat).toBeUndefined();
    expect(job.do === "think" && job.writes).toContainEqual({ w: "labels", remove: ["repeats"] });
  });

  it("a time once isn't skipped while the task's PR waits: looking at it is the point", () => {
    const prs = {
      prs: ["u"],
      prInfo: { u: { kind: "code" as const, state: "open" as const } },
      phase: "needs-you" as const,
    };
    const at = { every: "every day at 09:00", next: "2026-10-05T09:55:00.000Z", fails: 0 };
    const once = d({ ...prs, repeat: { ...at, kind: "agent", every: "once" } });
    expect(once.do === "think" && once.think.why).toBe("scheduled");
    // A repeat still skips that time.
    const repeat = d({ ...prs, repeat: { ...at, kind: "agent" } });
    expect(repeat.do).toBe("box");
    expect(replies(writes(repeat))).toHaveLength(0);
  });

  it("a repeat's PR merged or closed: it repeats again, said once, with no agent", () => {
    const u = "https://github.com/o/shipify/pull/7";
    const repeat = {
      kind: "agent" as const,
      every: "every Monday at 9",
      next: "2026-10-12T09:00:00.000Z",
      fails: 0,
    };
    const ended = (state: "merged" | "closed", st: Partial<TaskState> = {}) =>
      plan(
        snap({
          trigger: { kind: "dispatch", job: "run" },
          statusId: 5,
          ended: [u],
          state: ran({
            phase: "needs-you",
            repeat,
            prs: [u],
            prInfo: { [u]: { kind: "code", state } },
            ...st,
          }),
        }),
        ctx(),
      );
    const merged = ended("merged");
    expect(merged.do).toBe("box");
    expect(merged.state).toMatchObject({ phase: "repeating", repeat });
    expect(replies(writes(merged))).toEqual([
      expect.objectContaining({
        kind: "live",
        state: "Merged",
        text: "PR #7 merged, so nothing here waits for you. It repeats as before: next Mon 12 Oct, 09:00 UTC.",
        links: [["PR #7", u]],
        occasion: u,
      }),
    ]);
    expect(replies(writes(ended("closed")))[0]?.text).toContain("PR #7 was closed unmerged");
    // A list that waits for your yes, or a PR still open, keeps it needing you: nothing to do.
    const list = ended("merged", { pending: { list: { post: 3, at: NOW } } });
    expect(list.do).toBe("nothing");
    const v = "https://github.com/o/shipify/pull/8";
    const other = ended("merged", {
      prs: [u, v],
      prInfo: { [u]: { kind: "code", state: "merged" }, [v]: { kind: "code", state: "open" } },
    });
    expect(other.do).toBe("nothing");
    // No PR ended in this run's read (a question waits): nothing either.
    const asked = plan(
      snap({
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: ran({ phase: "needs-you", repeat }),
      }),
      ctx(),
    );
    expect(asked.do).toBe("nothing");
  });

  const weekly = {
    kind: "agent" as const,
    every: "every Monday at 9",
    next: "2026-10-12T09:00:00.000Z",
    fails: 0,
  };

  it("a repeat's `part-of` PR says `Part of`: no doc whose merge closes the task and builds", () => {
    const work: Think = {
      profile: "work",
      project: "shipify",
      why: "scheduled",
      notes: [],
      fresh: [],
      web: true,
    };
    const result = readResult(
      JSON.stringify({
        v: 2,
        state: "needs-you",
        text: "Lessons kept.",
        pr: { kind: "part-of", title: "docs(skills): lessons", body: "Why." },
      }),
    );
    const meta = { readOutside: false, touchesWorkflows: false, commits: true };
    const push = (st: Partial<TaskState>) =>
      afterThink(
        snap({ statusId: 5, state: ran(st) }),
        { ...newState(), ...ran(st) } as TaskState,
        work,
        result,
        meta,
        ctx(),
      ).writes.find((w) => w.w === "push");
    expect(push({ repeat: weekly })).toMatchObject({ kind: "part-of" });
    expect(push({ repeat: weekly })).not.toHaveProperty("doc");
    // A big change's doc on a task that doesn't repeat still closes it, and its merge builds.
    expect(push({})).toMatchObject({ kind: "part-of", doc: true });
  });

  it("a tweak's or a feature's PR asked as `part-of` is the change itself: it closes the task, with no build after its merge (task #851)", () => {
    const work: Think = {
      profile: "work",
      project: "playground",
      why: "comment",
      notes: [],
      fresh: [],
      web: true,
    };
    const meta = { readOutside: false, touchesWorkflows: false, commits: true };
    const push = (lane?: "tweak" | "feature" | "big", st: Partial<TaskState> = {}) =>
      afterThink(
        snap({ statusId: 5, state: ran(st) }),
        { ...newState(), ...ran(st) } as TaskState,
        work,
        readResult(
          JSON.stringify({
            v: 2,
            state: "needs-you",
            text: "Focus has check-ins now.",
            pr: {
              kind: "part-of",
              ...(lane ? { lane } : {}),
              title: "feat(focus): check-ins",
              body: "Why.",
            },
          }),
        ),
        meta,
        ctx(),
      ).writes.find((w) => w.w === "push");
    // Its change doc goes with its code: a feature's PR, whose merge only deploys.
    expect(push("feature")).toMatchObject({ kind: "closes" });
    expect(push("feature")).not.toHaveProperty("doc");
    expect(push("tweak")).toMatchObject({ kind: "closes" });
    // A big change's doc, or one with no lane said, stays as asked: its merge builds.
    expect(push("big")).toMatchObject({ kind: "part-of", doc: true });
    expect(push()).toMatchObject({ kind: "part-of", doc: true });
    // A repeat's stays `Part of`, as before.
    expect(push("feature", { repeat: weekly })).toMatchObject({ kind: "part-of" });
  });

  it("a repeat its `part-of` PR's merge closed anyway opens again, still repeating, with no build", () => {
    const u = "https://github.com/o/shipify/pull/7";
    const closed = (kind: "change" | "code") =>
      plan(
        snap({
          trigger: { kind: "closed" },
          statusId: 5,
          issue: { ...snap().issue, state: "closed", stateReason: "completed", closedAt: NOW },
          state: ran({
            phase: "needs-you",
            repeat: weekly,
            prs: [u],
            prInfo: { [u]: { kind, state: "merged" } },
          }),
        }),
        ctx({ mergedPr: { url: u, title: "docs(skills): lessons" } }),
      );
    const p = closed("change");
    expect(p.do).toBe("box");
    expect(p.state).toMatchObject({ phase: "repeating", repeat: { ...weekly, paused: false } });
    expect(kinds(writes(p))).toContain("reopen");
    expect(kinds(writes(p))).not.toContain("dispatch");
    expect(replies(writes(p))[0]?.text).toBe(
      "**Merged:** docs(skills): lessons. Its PR was `part-of`, so this task stays open, and it repeats as before: next Mon 12 Oct, 09:00 UTC.",
    );
    // A `closes` PR's merge closes it as before. The closed task pauses its repeat, so nothing
    // marks it paused, and a reopen carries it on (#783).
    const c = closed("code");
    expect(c.state).toMatchObject({ phase: "done", repeat: weekly });
    expect(c.state?.repeat?.paused).toBeUndefined();
    expect(kinds(writes(c))).not.toContain("reopen");
  });

  it("a repeat's time comes before a quiet-day close: a repeat is never closed as quiet", () => {
    const p = d({
      phase: "answered",
      closes: "2026-10-05T08:00:00.000Z",
      repeat: {
        kind: "reminder",
        every: "every day at 09:00",
        text: "Stretch",
        next: "2026-10-05T09:00:00.000Z",
        fails: 0,
      },
    });
    expect(kinds(writes(p))).not.toContain("close");
    expect(replies(writes(p))[0]?.text).toBe("Stretch");
  });

  it("a job's time thinks; a check's time runs its script; a paused one waits", () => {
    const job = d({
      repeat: {
        kind: "agent",
        every: "every day at 09:00",
        next: "2026-10-05T09:00:00.000Z",
        fails: 0,
      },
    });
    expect(job.do === "think" && job.think.why).toBe("scheduled");
    const check = d({
      repeat: {
        kind: "check",
        check: "price",
        every: "every hour",
        next: "2026-10-05T09:00:00.000Z",
        fails: 0,
      },
    });
    expect(check.do === "think" && check.think.check).toBe("price");
    expect(
      d({
        repeat: {
          kind: "agent",
          every: "every day at 09:00",
          next: "2026-10-05T09:00:00.000Z",
          fails: 0,
          paused: true,
        },
      }).do,
    ).toBe("nothing");
  });

  it("a closed task's repeat waits at its time; reopened (GitHub's Reopen: no run, no word), it runs (#783)", () => {
    const repeat = {
      kind: "agent" as const,
      every: "every day at 09:00",
      next: "2026-10-05T09:00:00.000Z",
      fails: 0,
    };
    const at = (state: "open" | "closed") =>
      plan(
        snap({
          trigger: { kind: "dispatch", job: "run" },
          statusId: 5,
          issue: { ...snap().issue, state, closedAt: "2026-10-04T08:00:00.000Z" },
          state: ran({ phase: "done", repeat }),
        }),
        ctx(),
      );
    const shut = at("closed");
    expect(shut.do).not.toBe("think");
    expect(shut.state?.repeat?.next).toBe(repeat.next);
    const reopened = at("open");
    expect(reopened.do === "think" && reopened.think.why).toBe("scheduled");
  });

  it("a deploy that's up says Live once, keyed by its commit", () => {
    const p = d(
      { project: "spotter", deploy: { repo: "o/spotter", sha: "abc", since: NOW } },
      { deploy: { state: "live", url: "https://spotter.app" } },
    );
    expect(replies(writes(p))[0]).toMatchObject({ kind: "live", occasion: "abc" });
    expect(p.do === "box" && p.state.deploy).toBeUndefined();
  });

  it("a deploy GitHub holds for your approval is told once, with its run, and followed on", () => {
    const p = d(
      { project: "games", deploy: { repo: "o/games", sha: "abc", since: NOW } },
      { deploy: { state: "held", run: "https://github.com/o/games/actions/runs/1" } },
    );
    expect(replies(writes(p))[0]).toMatchObject({
      kind: "needs-you",
      links: [["The run", "https://github.com/o/games/actions/runs/1"]],
    });
    expect(replies(writes(p))[0]?.text).toContain("approve it");
    expect(writes(p)).toContainEqual({ w: "labels", remove: [], add: ["deploying"] });
    expect(p.do === "box" && p.state.deploy).toMatchObject({
      sha: "abc",
      held: "https://github.com/o/games/actions/runs/1",
    });
  });

  it("a merge with nothing to deploy (Shipify, a package, a recipe) says Merged, once (task #168)", () => {
    const closed = {
      ...snap().issue,
      state: "closed" as const,
      stateReason: "completed",
      closedAt: NOW,
    };
    const pr = { url: "https://github.com/o/shipify/pull/9", title: "Turn on the daily brief" };
    const closing = (phase: TaskState["phase"]) =>
      plan(
        snap({ issue: closed, trigger: { kind: "closed" }, statusId: 5, state: ran({ phase }) }),
        ctx({ mergedPr: pr }),
      );
    const p = closing("needs-you");
    expect(replies(writes(p))[0]).toMatchObject({
      kind: "live",
      state: "Merged",
      occasion: pr.url,
    });
    expect(replies(writes(p))[0]?.text).toContain("Turn on the daily brief");
    expect(replies(writes(p))[0]?.text).not.toContain("no run read");
    expect(closing("done").do).toBe("nothing");
  });

  it("a change doc's merge closes the task, and its close run builds it, no `go` (ADR 0080)", () => {
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    const pr = { url: "https://github.com/o/shipify/pull/9", title: "docs: ADR 0054, errands" };
    const closing = (kind: "change" | "code", family?: Family) =>
      plan(
        snap({
          issue: closed,
          trigger: { kind: "closed" },
          statusId: 5,
          state: ran({
            phase: "needs-you",
            prs: [pr.url],
            prInfo: { [pr.url]: { kind, state: "open" } },
          }),
          ...(family ? { family } : {}),
        }),
        ctx({ mergedPr: pr }),
      );
    const build = closing("change");
    expect(build.do).toBe("think");
    expect(build.do === "think" && build.think.why).toBe("go");
    expect(build.do === "think" && build.think.notes.join(" ")).toContain("started this build");
    // The task opens again first; no Merged reply, as the build's comes next.
    expect(kinds(build.do === "think" ? (build.writes ?? []) : [])).toEqual(["reopen"]);
    expect(build.state?.phase).toBe("working");
    expect(replies(writes(closing("code")))[0]?.text).not.toContain("`go`");
    // A part's doc (its PR says "Part of") closes nothing; closed by hand, `go` builds, as before.
    const part = {
      parent: { number: 3, title: "split", body: "", state: "open" as const, labels: [] },
      parts: [
        { number: 12, title: "x", state: "closed" as const, labels: ["sub-task"], blockedBy: [] },
      ],
    };
    expect(replies(writes(closing("change", part)))[0]?.text).toContain(
      "Say `go` here to build it: the task opens again for it.",
    );
    // Then `go` on the closed task opens it again, and the build runs.
    const go = plan(
      snap({
        issue: { ...closed, closedAt: "2026-10-05T09:00:00.000Z" },
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({
          phase: "done",
          prs: [pr.url],
          prInfo: { [pr.url]: { kind: "change", state: "merged" } },
        }),
        said: [said(101, "go")],
      }),
      ctx(),
    );
    expect(go.do).toBe("think");
    expect(go.do === "think" && go.think.why).toBe("go");
    expect(kinds(go.do === "think" ? (go.writes ?? []) : [])).toContain("reopen");
  });

  it("the flow's last merge says once what else it merged and what's left (ADR 0080)", () => {
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    const doc = "https://github.com/o/shipify/pull/8";
    const pr = { url: "https://github.com/o/shipify/pull/9", title: "feat: the build" };
    const p = plan(
      snap({
        issue: closed,
        trigger: { kind: "closed" },
        statusId: 5,
        state: ran({
          phase: "needs-you",
          prs: [doc, pr.url],
          prInfo: {
            [doc]: { kind: "change", state: "merged" },
            [pr.url]: { kind: "code", state: "open" },
          },
          separate: [40],
        }),
        family: {
          parent: { number: 12, title: "x", body: "", state: "closed", labels: [] },
          parts: [
            {
              number: 30,
              title: "shipify: the fix",
              state: "closed",
              reason: "completed",
              labels: ["sub-task", "first"],
              blockedBy: [],
              pr: "https://github.com/o/shipify/pull/7",
            },
          ],
        },
      }),
      ctx({ mergedPr: pr }),
    );
    expect(replies(writes(p))[0]?.text).toContain(
      "The rest of this flow:\n- its doc, PR #8: merged\n- the task first #30: merged (PR #7)\n- separate work, #40",
    );
  });

  it("a merge with words of yours no run read says so, so none is left unseen (#188)", () => {
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    const pr = { url: "https://github.com/o/shipify/pull/9", title: "The chat" };
    const p = plan(
      snap({
        issue: closed,
        trigger: { kind: "closed" },
        statusId: 5,
        state: ran({ phase: "needs-you" }),
        said: [
          said(101, "also make the header smaller", { at: "2026-10-05T09:50:00.000Z" }),
          said(102, "thanks", { at: "2026-10-05T09:51:00.000Z" }),
          // Said as it closed: a parting word, not one to carry on.
          said(103, "merging", { at: "2026-10-05T09:59:50.000Z" }),
        ],
      }),
      ctx({ mergedPr: pr }),
    );
    expect(replies(writes(p))[0]?.text).toContain(
      "A message of yours came in before the merge, and no run read it. Write here again and the task carries on with it.",
    );
  });

  it("a merge that closes the task says Live from its own run, once its deploy is up", () => {
    const deploy = { repo: "o/spotter", sha: "abc", since: NOW };
    const closed = {
      ...snap().issue,
      state: "closed" as const,
      stateReason: "completed",
      closedAt: NOW,
    };
    const closing = (end?: Context["deploy"]) =>
      plan(
        snap({
          issue: closed,
          trigger: { kind: "closed" },
          statusId: 5,
          state: ran({ project: "spotter", phase: "needs-you" }),
        }),
        ctx({ merged: deploy, ...(end ? { deploy: end } : {}) }),
      );
    // The run followed it (runPlan): told now, with nothing left for the watch.
    const merged = closing({ state: "live", url: "https://spotter.app" });
    expect(merged.do === "box" && merged.state.deploy).toBeUndefined();
    expect(replies(writes(merged))[0]).toMatchObject({ kind: "live", occasion: "abc" });
    expect(writes(merged).some((w) => w.w === "labels" && w.add?.includes("deploying"))).toBe(
      false,
    );
    expect(replies(writes(closing({ state: "failed" })))[0]?.kind).toBe("failed");
    // Nothing it could read: said so, never silence.
    expect(replies(writes(closing()))[0]?.text).toContain("never showed up");
    // A deploy the watch follows (a release, a new project's first push) is told the same way.
    const live = plan(
      snap({
        issue: closed,
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: ran({ project: "spotter", phase: "done", deploy }),
      }),
      ctx({ deploy: { state: "live", url: "https://spotter.app" } }),
    );
    expect(replies(writes(live))[0]).toMatchObject({ kind: "live", occasion: "abc" });
    expect(writes(live)).toContainEqual(
      expect.objectContaining({ w: "labels", remove: ["deploying"] }),
    );
  });
});

describe("plan: the github job runs only what's pending", () => {
  const g = (st: Partial<TaskState>) =>
    plan(
      snap({ trigger: { kind: "dispatch", job: "github" }, statusId: 5, state: ran(st) }),
      ctx(),
    );
  it("a merged plan not built yet, once; an operation; PRs to close; else nothing", () => {
    expect(g({ plan: "tipcalc" })).toMatchObject({ do: "github", job: "prepare" });
    expect(g({ plan: "tipcalc", built: "tipcalc" }).do).toBe("nothing");
    expect(g({ pending: { operate: { op: "up", at: NOW } } })).toMatchObject({
      do: "github",
      job: "operate",
    });
    expect(g({ pending: { closePrs: ["u"] } })).toMatchObject({ do: "github", job: "close-prs" });
    expect(g({ pending: { signIn: { agent: "codex", at: NOW } } })).toMatchObject({
      do: "github",
      job: "sign-in",
    });
    expect(g({}).do).toBe("nothing");
  });
});

describe("`<agent> sign in` (ADR 0074): its sign-in with a code, by the github job, no agent", () => {
  const signed = (p: Plan) => (p.do === "box" ? p.state.pending.signIn : undefined);
  const on = (text: string, over: Partial<Said> = {}) =>
    plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "needs-you" }),
        said: [said(101, text, over)],
      }),
      ctx(),
    );

  it("on any task, from GitHub or a chat: pending for the github job, said, the task as it was", () => {
    for (const text of ["codex sign in", "Codex sign in again", "sign in to codex", "sign in"]) {
      const p = on(text);
      expect(signed(p), text).toEqual({ agent: "codex", at: NOW });
      expect(kinds(writes(p)), text).toEqual(["dispatch", "reply"]);
      expect(writes(p)[0]).toEqual({ w: "dispatch", job: "github" });
      expect(replies(writes(p))[0]?.text).toContain("a link and a one-time code come here");
      expect(p.do === "box" && p.state.phase).toBe("needs-you");
      expect(p.do === "box" && p.state.seen).toBe(101);
    }
    expect(signed(plan(snap({ said: [viaChat(101, "codex sign in")] }), ctx()))).toBeDefined();
  });

  it("as a new chat's words, at work until the job answers", () => {
    const p = plan(
      snap({ issue: { ...snap().issue, title: "codex sign in", body: "codex sign in" } }),
      ctx(),
    );
    expect(signed(p)).toEqual({ agent: "codex", at: NOW });
    expect(p.do === "box" && p.state.phase).toBe("working");
  });

  it("is words for the agent when it names no agent that signs in, or none signs in", () => {
    for (const text of ["please sign in", "sign in to github"])
      expect(on(text).do, text).toBe("think");
    const none = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "sign in")],
      }),
      ctx({ signsIn: {} }),
    );
    expect(none.do).toBe("think");
  });

  it("is never a guest's: their words, in the guest profile, as a chat's or a new one's", () => {
    const guest = "guest-ana-3f9a2c";
    const from = { v: 1 as const, person: "Ana", channel: "web", chat: guest, id: "u1", guest };
    const theirs = (over: Parameters<typeof snap>[0] = {}) =>
      plan(
        snap({ ...over, issue: { ...snap().issue, author: "guest", from, ...over.issue } }),
        ctx(),
      );
    for (const p of [
      theirs({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "codex sign in", { author: "guest", channel: "web", from })],
      }),
      theirs({ issue: { ...snap().issue, title: "codex sign in", body: "codex sign in" } }),
    ]) {
      expect(p.do === "think" && p.think.profile).toBe("guest");
      expect(p.state?.pending.signIn).toBeUndefined();
    }
  });
});

describe("plan: the repos a task reads (ADR 0044)", () => {
  // What plan looked up on GitHub (ADR 0044): acme/tool and acme/x are public repos; the rest none.
  const looked = {
    "acme/tool": { repo: "acme/tool", sizeKB: 5 },
    "acme/x": { repo: "acme/x", sizeKB: 5 },
    "src/app.tsx": { status: 404 },
  };
  // A new task with these words, or one that ran, answering your comments.
  const asking = (title: string, ...comments: string[]) =>
    plan(
      snap({
        looked,
        issue: { ...snap().issue, title },
        parsed: { kind: "question", ask: title },
        ...(comments.length
          ? {
              said: comments.map((c, i) => said(101 + i, c)),
              state: ran(),
              statusId: 5,
              trigger: { kind: "comment" as const },
            }
          : {}),
      }),
      ctx(),
    );

  it("reads your repos by name or owner/name, with the run's key: a talk run", () => {
    const p = asking("ask: look at spotter and o/notes-app, what do they share?");
    expect(p.do === "think" && p.think.profile).toBe("talk");
    expect(p.do === "think" && p.think.reads).toEqual([
      { name: "spotter", repo: "o/spotter", mine: true, sizeKB: 100 },
      { name: "notes-app", repo: "o/notes-app", mine: true, sizeKB: 50 },
    ]);
  });

  it("reads anyone else's repo anonymously, in the read profile, with no web", () => {
    const p = asking("ask: what is this?", "look at https://github.com/acme/tool please");
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "read",
      web: false,
      reads: [{ name: "acme/tool", repo: "acme/tool", mine: false, sizeKB: 5 }],
    });
  });

  it("keeps reading it on every later run of the task, since its conversation carries it", () => {
    const p = asking("ask: look at acme/tool", "and what about its tests?");
    expect(p.do === "think" && p.think.profile).toBe("read");
  });

  it("a stay on it answers your next words, and hands words that look at another repo to a run (ADR 0057)", () => {
    const first = asking("ask: look at acme/tool");
    expect(takes(first, asking("ask: look at acme/tool", "and what about its tests?"))).toBe(true);
    expect(takes(first, asking("ask: look at acme/tool", "now look at acme/x"))).toBe(false);
    expect(takes(asking("ask: what is this?"), first)).toBe(false);
  });

  it("a word after `look at` that names no repo of yours is only a word", () => {
    const p = asking("ask: look at it again and tell me");
    expect(p.do === "think" && p.think).toMatchObject({ profile: "talk" });
    expect(p.do === "think" && p.think.reads).toBeUndefined();
  });

  it("a change that names someone else's repo only reads, and says to ask for the change apart", () => {
    const p = plan(
      snap({
        looked,
        issue: { ...snap().issue, title: "spotter: make search like look at acme/x" },
        parsed: { kind: "app", project: "spotter", ask: "make search like look at acme/x" },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think.profile).toBe("read");
    expect(p.do === "think" && p.think.project).toBeUndefined();
    expect(p.do === "think" && p.think.notes.join(" ")).toContain("changes nothing");
  });

  it("a path after `look at` is only words: the change stays a change, and nothing is read", () => {
    const p = plan(
      snap({
        looked,
        issue: { ...snap().issue, title: "spotter: the button is broken, look at src/App.tsx" },
        parsed: {
          kind: "app",
          project: "spotter",
          ask: "the button is broken, look at src/App.tsx",
        },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({ profile: "work", project: "spotter" });
    expect(p.do === "think" && p.think.reads).toBeUndefined();
    expect(p.do === "think" && p.think.notes.join(" ")).toContain("read it as plain words");
  });

  it("a lookup GitHub couldn't answer (not a 404) only reads: it may be someone else's repo", () => {
    const p = plan(
      snap({
        looked: { "acme/x": { status: 502 } },
        issue: { ...snap().issue, title: "spotter: make search like look at acme/x" },
        parsed: { kind: "app", project: "spotter", ask: "make search like look at acme/x" },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({ profile: "read", web: false });
    expect(p.do === "think" && p.think.reads).toBeUndefined();
    expect(p.do === "think" && p.think.notes.join(" ")).toContain("HTTP 502");
  });

  it("a repeat on a task that reads someone else's repo runs in the read profile too", () => {
    const p = plan(
      snap({
        looked,
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        issue: { ...snap().issue, title: "ask: look at acme/tool and sum up what changed" },
        parsed: { kind: "question", ask: "look at acme/tool and sum up what changed" },
        state: ran({
          phase: "repeating",
          repeat: {
            kind: "agent",
            every: "every hour",
            next: "2026-10-05T09:00:00.000Z",
            fails: 0,
          },
        }),
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({
      why: "scheduled",
      profile: "read",
      web: false,
    });
  });
});

describe("plan: what a name stands for, wherever a run starts on it (ADR 0044)", () => {
  it("a merged plan's new project, and Shipify, are never a repo's own rules, in any case", () => {
    const p = plan(
      snap({
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        repos: [
          ...snap().repos,
          { name: "tipcalc", repo: "o/tipcalc", sizeKB: 0, project: false, branch: "main" },
        ],
        parsed: { kind: "new", ask: "a tip calculator" },
        state: ran({
          plan: "tipcalc",
          built: "tipcalc",
          project: "tipcalc",
          pending: { work: { project: "tipcalc", brief: "build it", at: NOW } },
        }),
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({ profile: "work", project: "tipcalc" });
    expect(p.do === "think" && p.think.ownRules).toBeUndefined();
    const again = plan(
      snap({
        repos: [
          ...snap().repos,
          { name: "tipcalc", repo: "o/tipcalc", sizeKB: 0, project: false, branch: "main" },
        ],
        parsed: { kind: "new", ask: "a tip calculator" },
        said: [said(101, "continue")],
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ plan: "tipcalc", built: "tipcalc", project: "tipcalc" }),
      }),
      ctx(),
    );
    expect(again.do === "think" && again.think.ownRules).toBeUndefined();
    expect(again.do === "think" && again.think.notes.join(" ")).toContain("kind publish");
    // Named in another case by a talk run's work: still the project, and Shipify still Shipify.
    for (const [said, is] of [
      ["TipCalc", "tipcalc"],
      ["Shipify", "shipify"],
    ] as const) {
      const p = plan(
        snap({
          trigger: { kind: "dispatch", job: "run" },
          statusId: 5,
          repos: [
            ...snap().repos,
            { name: "shipify", repo: "o/shipify", sizeKB: 1, project: false, branch: "main" },
            { name: "tipcalc", repo: "o/tipcalc", sizeKB: 0, project: false, branch: "main" },
          ],
          state: ran({
            built: "tipcalc",
            pending: { work: { project: said, brief: "x", at: NOW } },
          }),
        }),
        ctx(),
      );
      expect(p.do === "think" && p.think.project, said).toBe(is);
      expect(p.do === "think" && p.think.ownRules, said).toBeUndefined();
    }
  });

  it("a repo's name in any case is the repo, named as GitHub has it", () => {
    const p = plan(
      snap({
        repos: [
          ...snap().repos,
          { name: "MyTool", repo: "o/MyTool", sizeKB: 1, project: false, branch: "main" },
        ],
        issue: { ...snap().issue, title: "mytool: fix the typo" },
        parsed: { kind: "app", project: "mytool", ask: "fix the typo" },
      }),
      ctx(),
    );
    expect(p.do === "think" && p.think).toMatchObject({ project: "MyTool", ownRules: true });
  });

  const d = (st: Partial<TaskState>, c: Partial<Context> = {}) =>
    plan(snap({ trigger: { kind: "dispatch", job: "run" }, statusId: 5, state: ran(st) }), ctx(c));

  it("work a talk run found on another of your repos keeps its own rules, on its default branch", () => {
    const p = d({ pending: { work: { project: "notes-app", brief: "fix it", at: NOW } } });
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "work",
      project: "notes-app",
      ownRules: true,
    });
    const q = d({ pending: { work: { project: "old-tool", brief: "fix it", at: NOW } } });
    expect(q.do === "think" && q.think).toMatchObject({ project: "old-tool", base: "master" });
  });

  it("asked to fix a PR's checks: a work run on the task's repo, its own rules kept; nothing starts unasked (ADR 0046)", () => {
    const st = {
      project: "notes-app",
      ownRules: true as const,
      prs: ["u"],
      prInfo: { u: { kind: "code" as const, state: "open" as const } },
    };
    const asked = plan(
      snap({
        said: [said(101, "the checks failed: why? fix them")],
        statusId: 5,
        state: ran(st),
        trigger: { kind: "comment" },
      }),
      ctx(),
    );
    expect(asked.do === "think" && asked.think).toMatchObject({
      profile: "work",
      project: "notes-app",
      ownRules: true,
    });
    // A dispatch with nothing you asked for, and nothing due, does nothing: no run follows checks.
    const idle = plan(
      snap({ trigger: { kind: "dispatch", job: "run" }, statusId: 5, state: ran(st) }),
      ctx(),
    );
    expect(idle.do).toBe("nothing");
  });
});

describe("afterThink: the agent's result, kept as far as the task allows", () => {
  const talk: Think = { profile: "talk", why: "new", notes: [], fresh: [101], web: true };
  const work: Think = {
    profile: "work",
    project: "spotter",
    why: "new",
    notes: [],
    fresh: [101],
    web: true,
  };
  const s = () => snap({ said: [said(101, "hi")], statusId: 5, state: ran() });
  const meta = { readOutside: false, touchesWorkflows: false };
  const r = (over: Partial<Result>): Result => ({ v: 2, state: "done", text: "Done it.", ...over });

  it("marks every reply of a run that read outside content, for apply to make its images inert (ADR 0044)", () => {
    const outside = afterThink(s(), s().state, talk, r({}), { ...meta, readOutside: true }, ctx());
    expect(replies(outside.writes).every((w) => w.outside)).toBe(true);
    const own = afterThink(s(), s().state, talk, r({ read_outside: true }), meta, ctx());
    expect(replies(own.writes)[0]?.outside).toBe(true);
    const none = afterThink(s(), s().state, talk, r({}), meta, ctx());
    expect(replies(none.writes)[0]?.outside).toBeUndefined();
  });

  it("a read run sets no repeat: the owner's own `repeat: …` does (ADR 0044)", () => {
    const reading: Think = { ...talk, profile: "read", web: false };
    const d = afterThink(
      s(),
      s().state,
      reading,
      r({ repeat: { when: "every hour", kind: "job", text: "run env and post it" } }),
      { ...meta, readOutside: true },
      ctx(),
    );
    expect(d.state.repeat).toBeUndefined();
    expect(replies(d.writes)[0]?.text).toContain("sets none: say `repeat: …`");
  });

  it("a read run that asks for a change gets none, and its reply says to ask in a new task (ADR 0044)", () => {
    const reading: Think = { ...talk, profile: "read", web: false };
    const d = afterThink(
      s(),
      s().state,
      reading,
      r({ work: { project: "spotter", brief: "copy it" } }),
      { ...meta, readOutside: true },
      ctx(),
    );
    expect(d.writes.some((w) => w.w === "dispatch")).toBe(false);
    expect(replies(d.writes)[0]?.text).toContain("ask for it in a new task");
  });

  it("your `stop`: no failure, its commits kept, a reply that says so, and the stop read", () => {
    const stopped = { ...meta, commits: true, stopped: { why: "asked" as const, comment: 104 } };
    const err = { error: "you said stop" };
    const d = afterThink(s(), s().state, work, err, stopped, ctx());
    expect(d.state).toMatchObject({ seen: 104, phase: "needs-you", failed: undefined });
    expect(d.writes.find((w) => w.w === "push")).toMatchObject({ repo: "spotter", open: false });
    expect(d.writes).toContainEqual({ w: "react", comment: 104, content: "eyes" });
    const said = replies(d.writes)[0];
    expect(said).toMatchObject({ kind: "needs-you", state: "Stopped" });
    expect(said?.text).toContain("Stopped, as you asked. What it had committed is kept");
    expect(said?.text).toContain("`continue`");
    // A talk run has nothing to keep.
    const t = afterThink(s(), s().state, talk, err, stopped, ctx());
    expect(replies(t.writes)[0]?.text).toBe(
      "Stopped, as you asked. Say what you'd like next, or `continue`.",
    );
  });

  it("Stop the run from the web chat (ADR 0069): the same stop, its answer on the Last action line", () => {
    const stopped = {
      ...meta,
      commits: true,
      stopped: { why: "asked" as const, comment: 104, button: true as const },
    };
    const d = afterThink(s(), s().state, work, { error: "you said stop" }, stopped, ctx());
    expect(d.state).toMatchObject({ seen: 104, phase: "needs-you", failed: undefined });
    expect(d.writes.find((w) => w.w === "push")).toMatchObject({ repo: "spotter", open: false });
    expect(d.writes).toContainEqual({ w: "react", comment: 104, content: "eyes" });
    expect(replies(d.writes)).toEqual([]);
    expect(d.state.action?.text).toContain("Stopped, as you asked. What it had committed is kept");
  });

  it("what it took in while it worked is read too, with 👀 on each: the next run has nothing new", () => {
    const d = afterThink(s(), s().state, talk, r({}), { ...meta, caughtUp: [102, 103] }, ctx());
    expect(d.state.seen).toBe(103);
    expect(d.writes.filter((w) => w.w === "react")).toEqual([
      { w: "react", comment: 102, content: "eyes" },
      { w: "react", comment: 103, content: "eyes" },
    ]);
    const next = snap({
      trigger: { kind: "comment" },
      said: [said(101, "hi"), said(102, "also this"), said(103, "and that")],
      statusId: 5,
      state: { ...ran(), seen: d.state.seen },
    });
    expect(plan(next, ctx()).do).toBe("nothing");
    // Nothing is lost: what came after them (a word it left, or one sent while it took them in)
    // is still new, so the run its comment queued reads it.
    const after = { ...next, said: [...next.said, said(104, "and one more")] };
    expect(plan(after, ctx()).do).toBe("think");
  });

  it("words sent as its reply was written are said in the reply, so its needs you never hides them (#188)", () => {
    const d = afterThink(s(), s().state, talk, r({ question: "Merge it?" }), meta, ctx());
    const text = () => replies(d.writes)[0]?.text ?? "";
    // Read before: nothing after the cursor, nothing said.
    stillWaiting(d, [said(101, "hi")]);
    expect(text()).not.toContain("is next");
    stillWaiting(d, [said(101, "hi"), said(104, "and the Pi?"), said(105, "and the chat")]);
    expect(text()).toContain(
      "2 messages you sent after this run last read the task are next: the run they started reads them now.",
    );
  });

  it("a stay's `stop` that came as its agent answered is read with that answer: no run for it alone", () => {
    const d = afterThink(s(), s().state, talk, r({}), meta, ctx());
    lateStop(d, [said(101, "hi"), said(104, "stop")]);
    expect(d.state.seen).toBe(104);
    expect(d.writes).toContainEqual({ w: "react", comment: 104, content: "eyes" });
    expect(replies(d.writes)[0]?.text).toBe(
      "Done it.\n\nYour `stop` came as it answered, so there was nothing left to stop.",
    );
    // Then it's read: stillWaiting says nothing of it.
    stillWaiting(d, [said(101, "hi"), said(104, "stop")]);
    expect(replies(d.writes)[0]?.text).not.toContain("is next");
    // Other words after it, or none, are left for the next turn or run, as before.
    for (const later of [[said(104, "stop"), said(105, "and the Pi?")], [said(101, "hi")]]) {
      const e = afterThink(s(), s().state, talk, r({}), meta, ctx());
      lateStop(e, later);
      expect(e.state.seen).toBe(101);
      expect(replies(e.writes)[0]?.text).toBe("Done it.");
    }
  });

  it("links a file already shared on the task, unchanged, rather than upload it again", () => {
    const view = "https://github.com/o/shipify/blob/shipify-files/task-12/t1/design.md";
    const st = { ...s().state, shared: { "design.md": { hash: "h1", url: view } } };
    const d = afterThink(s(), st, talk, r({ files: ["design.md", "chart.png"] }), meta, ctx());
    const hashes: Record<string, string> = { "design.md": "h1", "chart.png": "h2" };
    sharedBefore(d, (name) => hashes[name]);
    const reply = replies(d.writes)[0];
    expect(reply?.files).toEqual(["chart.png"]);
    expect(reply?.links).toContainEqual(["design.md (unchanged)", view]);
    // Changed since, or never shared: uploaded as before.
    hashes["design.md"] = "h3";
    const e = afterThink(s(), st, talk, r({ files: ["design.md"] }), meta, ctx());
    sharedBefore(e, (name) => hashes[name]);
    expect(replies(e.writes)[0]?.files).toEqual(["design.md"]);
    // All of them unchanged: no files left, so it needs no files key.
    hashes["design.md"] = "h1";
    const f = afterThink(s(), st, talk, r({ files: ["out/design.md"] }), meta, ctx());
    sharedBefore(f, (name) => hashes[name]);
    expect(replies(f.writes)[0]?.files).toBeUndefined();
  });

  it("keeps each shared file's hash and link, the newest SHARED_KEPT names", () => {
    const at = (name: string) =>
      `https://github.com/o/shipify/blob/shipify-files/task-12/t2/${name}`;
    const files = ["/out/a.md", "/out/b.png"];
    const links = new Map(files.map((f) => [f, at(f.slice(5))]));
    const was = {
      "a.md": { hash: "old", url: at("x/a.md") },
      "c.csv": { hash: "c", url: at("c") },
    };
    const now = sharedNow(was, files, ["h1", "h2"], links);
    // Shared again, a name moves to the end with its new hash and link.
    expect(Object.keys(now ?? {})).toEqual(["c.csv", "a.md", "b.png"]);
    expect(now?.["a.md"]).toEqual({ hash: "h1", url: at("a.md") });
    const many = Array.from({ length: SHARED_KEPT + 5 }, (_, i) => `/out/f${i}.md`);
    const all = sharedNow(
      undefined,
      many,
      many.map(() => "h"),
      new Map(many.map((f) => [f, at(f)])),
    );
    expect(Object.keys(all ?? {})).toHaveLength(SHARED_KEPT);
    expect(Object.keys(all ?? {}).at(-1)).toBe(`f${SHARED_KEPT + 4}.md`);
  });

  it("what it read as it started counts as read when it fails too: 👀 on each, as on the words it began with", () => {
    const err = { error: "it crashed" };
    const d = afterThink(s(), s().state, talk, err, { ...meta, caughtUp: [102] }, ctx());
    expect(d.state.seen).toBe(102);
    expect(d.writes.filter((w) => w.w === "react")).toEqual([
      { w: "react", comment: 102, content: "eyes" },
    ]);
  });

  it("a broken run is a failed reply with what to do, and its words are read", () => {
    const d = afterThink(s(), s().state, talk, { error: "the agent stopped" }, meta, ctx());
    expect(replies(d.writes)[0]).toMatchObject({ kind: "failed" });
    expect(d.state.failed?.problem.code).toBe("unexpected");
    expect(d.state.seen).toBe(101);
  });

  it("a field written as null is the same as one left out; a null where one is needed still fails", () => {
    const ok = readResult(
      JSON.stringify({
        v: 2,
        state: "done",
        text: "Answer.",
        question: null,
        choices: null,
        files: null,
        pr: { kind: "closes", title: "T", body: "B", lane: null },
      }),
    );
    expect(ok).toEqual({
      v: 2,
      state: "done",
      text: "Answer.",
      pr: { kind: "closes", title: "T", body: "B" },
    });
    expect(readResult(JSON.stringify({ v: 2, state: "done", text: null }))).toHaveProperty("wrong");
    // A call's arguments are the tool's: a null there clears a value (a Notion date), kept.
    const clear = readResult(
      JSON.stringify({
        v: 2,
        state: "done",
        text: "I'll clear the date.",
        calls: [{ tool: "notion", name: "update_page", args: { properties: { Due: null } } }],
      }),
    ) as Result;
    expect(clear.calls?.[0]?.args).toEqual({ properties: { Due: null } });
  });

  it("a result with a slip in its shape: Failed, naming the field, the agent's words kept in sight (#232)", () => {
    const slip = readResult(
      JSON.stringify({
        v: 2,
        state: "needs-you",
        text: "Two ways to do it.",
        question: "Which one?",
        choices: ["a".repeat(61), "b"],
      }),
    );
    const d = afterThink(
      s(),
      s().state,
      talk,
      slip,
      { ...meta, stopped: { why: "no-answer" } },
      ctx(),
    );
    const said = replies(d.writes)[0];
    expect(said).toMatchObject({ kind: "failed", state: "Failed" });
    expect(said?.problem?.code).toBe("result-wrong");
    expect(said?.text).toContain("choices.0");
    // Its words below the problem, never folded: a chat drops what's inside <details>.
    expect(said?.text).toContain("Two ways to do it.");
    expect(said?.text).not.toContain("<details>");
    expect(d.state.seen).toBe(101);
  });

  it("an answer is answered; a PR from a work run is pushed by apply, and needs its repo", () => {
    expect(afterThink(s(), s().state, talk, r({}), meta, ctx()).state.phase).toBe("answered");
    // An answer on a task whose PR is still open: it still needs you, never closed for quiet.
    const pr = "https://github.com/o/spotter/pull/3";
    const open = afterThink(s(), { ...s().state, prs: [pr] }, talk, r({}), meta, ctx()).state;
    expect([open.phase, open.closes]).toEqual(["needs-you", undefined]);
    const d = afterThink(
      s(),
      s().state,
      work,
      r({ pr: { kind: "closes", title: "Bigger font", body: "Why" } }),
      meta,
      ctx(),
    );
    expect(d.writes.find((w) => w.w === "push")).toMatchObject({ repo: "spotter", kind: "closes" });
    expect(d.needs.repo).toBe("spotter");
    expect(d.state.phase).toBe("needs-you");
  });

  it("a failed run's commits are kept on the task's branch with no PR; never a first push or into an open PR, and the reply says why", () => {
    const pr = { kind: "closes" as const, title: "Bigger font", body: "Why" };
    const kept = { ...meta, commits: true };
    const d = afterThink(s(), s().state, work, r({ state: "failed", pr }), kept, ctx());
    const push = d.writes.find((w) => w.w === "push");
    expect(push).toEqual({ w: "push", repo: "spotter", branch: d.state.branch, open: false });
    expect(d.state.branch).toBeTruthy();
    expect(d.state.phase).toBe("failed");
    expect(replies(d.writes)[0]?.kind).toBe("failed");
    // No commits in its bundle: nothing to keep.
    const none = afterThink(s(), s().state, work, r({ state: "failed", pr }), meta, ctx());
    expect(none.writes.some((w) => w.w === "push")).toBe(false);
    // A new project's first push goes to main, which deploys.
    const first = afterThink(
      s(),
      s().state,
      work,
      r({ state: "failed" }),
      { ...kept, firstPush: true },
      ctx(),
    );
    expect(first.writes.some((w) => w.w === "push")).toBe(false);
    expect(replies(first.writes)[0]?.text).toContain("a new project's first push goes to `main`");
    // Nor into the task's open PR: you might merge it.
    const st = { ...s().state, prs: ["https://github.com/o/spotter/pull/3"] };
    const intoOpen = afterThink(s(), st, work, r({ state: "failed", pr }), kept, ctx());
    expect(intoOpen.writes.some((w) => w.w === "push")).toBe(false);
    expect(replies(intoOpen.writes)[0]?.text).toContain("its PR is open");
  });

  it("a run that stops to ask you keeps its commits, and its reply reads as before, guards and all (ADR 0041)", () => {
    const ask = r({
      state: "needs-you",
      text: "Which colour?",
      question: "Blue or green?",
      choices: ["Blue", "Green"],
    });
    const kept = { ...meta, commits: true };
    const d = afterThink(s(), s().state, work, ask, kept, ctx());
    const before = afterThink(s(), s().state, work, ask, meta, ctx());
    // Quiet: apply adds nothing to the reply for it, and its failure never changes the reply.
    expect(d.writes.find((w) => w.w === "push")).toEqual({
      w: "push",
      repo: "spotter",
      branch: d.state.branch,
      open: false,
      quiet: true,
    });
    expect(d.needs.repo).toBe("spotter");
    expect(d.state.phase).toBe("needs-you");
    expect(replies(d.writes)).toEqual(replies(before.writes));
    // What the status shows stays as it was: only the branch the next run starts from is new.
    expect({ ...d.state, branch: undefined }).toEqual({ ...before.state, branch: undefined });
    // Its guards keep the commits out, and say nothing new: the reply is as before.
    const st = { ...s().state, prs: ["https://github.com/o/spotter/pull/3"] };
    const intoOpen = afterThink(s(), st, work, ask, kept, ctx());
    expect(intoOpen.writes.some((w) => w.w === "push")).toBe(false);
    expect(replies(intoOpen.writes)).toEqual(
      replies(afterThink(s(), st, work, ask, meta, ctx()).writes),
    );
    const first = afterThink(s(), s().state, work, ask, { ...kept, firstPush: true }, ctx());
    expect(first.writes.some((w) => w.w === "push")).toBe(false);
    expect(replies(first.writes)).toEqual(replies(before.writes));
    // A run that ends done is as before: nothing kept.
    const done = afterThink(s(), s().state, work, r({}), kept, ctx());
    expect(done.writes.some((w) => w.w === "push")).toBe(false);
  });

  it("the handoff is the run's own file, however it ends; a run with none leaves the last one (ADR 0041)", () => {
    const was = { ...s().state, notes: "Older notes" };
    const handoff = "Goal: blue buttons\nNext: the docs";
    const h = { ...meta, handoff };
    expect(afterThink(s(), was, work, r({}), h, ctx()).state.notes).toBe(handoff);
    const clock = { ...h, commits: true, stopped: { why: "clock" as const, minutes: 50 } };
    const none = { error: "the agent stopped without writing its result" };
    expect(afterThink(s(), was, work, none, clock, ctx()).state.notes).toBe(handoff);
    const stop = { ...h, stopped: { why: "asked" as const, comment: 104 } };
    expect(afterThink(s(), was, work, { error: "you said stop" }, stop, ctx()).state.notes).toBe(
      handoff,
    );
    expect(afterThink(s(), was, work, r({}), meta, ctx()).state.notes).toBe("Older notes");
  });

  it("a stopped agent's commits are kept too, and the reply names the stop (ADR 0035)", () => {
    const none = { error: "the agent stopped without writing its result" };
    const clock = afterThink(
      s(),
      s().state,
      work,
      none,
      { ...meta, commits: true, stopped: { why: "clock", minutes: 50 } },
      ctx(),
    );
    expect(kinds(clock.writes)).toEqual(["push", "reply"]);
    expect(clock.writes[0]).toMatchObject({ w: "push", repo: "spotter", open: false });
    expect(clock.state.failed?.problem).toMatchObject({
      code: "agent-stopped",
      what: "The agent stopped before it finished: it ran for 50 minutes.",
      fix: "Reply `continue` to carry on.",
    });
    const plan = afterThink(
      s(),
      s().state,
      work,
      none,
      {
        ...meta,
        stopped: { why: "plan", window: "five_hour", resets: "2026-10-05T15:00:00.000Z" },
      },
      ctx(),
    );
    expect(plan.writes.some((w) => w.w === "push")).toBe(false);
    expect(plan.state.failed?.problem.what).toBe(
      "Your plan's 5-hour limit is used up, so the agent stopped.",
    );
    expect(plan.state.failed?.problem.fix).toMatch(
      /^Reply `continue` after \w{3} 5 Oct, \d\d:\d\d\.$/,
    );
    // A talk run has nothing to keep; its reply still names the stop.
    const crash = afterThink(
      s(),
      s().state,
      talk,
      none,
      { ...meta, stopped: { why: "crash", code: 1 } },
      ctx(),
    );
    expect(kinds(crash.writes)).toEqual(["reply"]);
    expect(replies(crash.writes)[0]?.text).toContain("it crashed (exit 1)");
  });

  it("a PR from a talk run is left out, and said", () => {
    const d = afterThink(
      s(),
      s().state,
      talk,
      r({ pr: { kind: "closes", title: "x", body: "y" } }),
      meta,
      ctx(),
    );
    expect(d.writes.some((w) => w.w === "push")).toBe(false);
    expect(replies(d.writes)[0]?.text).toContain("Left out");
  });

  it("pre-approved calls run now, unless the run read outside content; others wait for yes, listed exactly", () => {
    const call = {
      tool: "notion",
      name: "create_page",
      args: { parent: "inbox", title: "Read later" },
    };
    const now = afterThink(s(), s().state, talk, r({ calls: [call] }), meta, ctx());
    expect(now.needs.act).toBe("notion");
    const read = afterThink(
      s(),
      s().state,
      talk,
      r({ calls: [call] }),
      { ...meta, readOutside: true },
      ctx(),
    );
    expect(read.state.pending.calls?.calls).toEqual([call]);
    expect(replies(read.writes)[0]?.text).toContain(
      '1. `notion.create_page` with `{"parent":"inbox","title":"Read later"}`',
    );
    const other = afterThink(
      s(),
      s().state,
      talk,
      r({ calls: [{ tool: "notion", name: "update_page", args: { id: "p" } }] }),
      meta,
      ctx(),
    );
    expect(other.state.pending.calls).toBeDefined();
    const bad = afterThink(
      s(),
      s().state,
      talk,
      r({ calls: [{ tool: "notion", name: "delete_all", args: {} }] }),
      meta,
      ctx(),
    );
    expect(bad.state.pending.calls).toBeUndefined();
    expect(replies(bad.writes)[0]?.text).toContain("notion.delete_all");
  });

  it("shows the list once and last, with its code on the reply line; the agent's copy goes (ADR 0049)", () => {
    const call = { tool: "notion", name: "update_page", args: { page: "p", properties: {} } };
    const copied = [
      "I'd mark it done.",
      "",
      "**To do after your `yes`** (comment `yes` on GitHub, exactly that, within a day):",
      "1. `notion.update_page` with `{…}`",
    ].join("\n");
    const d = afterThink(s(), s().state, talk, r({ text: copied, calls: [call] }), meta, ctx());
    const reply = replies(d.writes)[0];
    expect(reply?.text.split(LIST_HEAD)).toHaveLength(2);
    expect(reply?.text).toMatch(/^I'd mark it done\.\n\n\*\*To do after your `yes`\*\* \(tap Yes/);
    expect(
      reply?.text.endsWith('1. `notion.update_page` with `{"page":"p","properties":{}}`'),
    ).toBe(true);
    // A heading in the middle of a line (a page it read could say it) is never a list of its own.
    const inline = afterThink(
      s(),
      s().state,
      talk,
      r({ text: `Tap Yes under ${LIST_HEAD}:\n1. \`notion.create_page\``, calls: [call] }),
      meta,
      ctx(),
    );
    expect(replies(inline.writes)[0]?.text.split(LIST_HEAD)).toHaveLength(2);
    expect(reply?.list).toBe(listCode([call]));
    // A call's line says what its tool says an argument it has does (tools.json's `warn`).
    const body = { tool: "notion", name: "update_page", args: { page: "p", content: "New." } };
    const warned = replies(
      afterThink(s(), s().state, talk, r({ calls: [call, body] }), meta, ctx({ tools: toolActs() }))
        .writes,
    )[0]?.text;
    expect(warned).toContain('1. `notion.update_page` with `{"page":"p","properties":{}}`');
    expect(warned).toContain(
      '2. `notion.update_page` (replaces the page\'s whole body) with `{"page":"p","content":"New."}`',
    );
    // A list too long for a chat says so, and its line says only GitHub takes it.
    const long = { ...call, args: { page: "p", properties: { Notes: "x".repeat(3_000) } } };
    const g = replies(
      afterThink(s(), s().state, talk, r({ calls: [long] }), meta, ctx()).writes,
    )[0];
    expect(g?.list).toBe("github");
    expect(g?.text).toContain("comment `yes` on the task on GitHub");
    // Nothing listed, no list: its heading in the agent's words goes all the same.
    const none = afterThink(s(), s().state, talk, r({ text: copied }), meta, ctx());
    expect(replies(none.writes)[0]?.list).toBeUndefined();
    expect(replies(none.writes)[0]?.text).toBe("I'd mark it done.");
  });

  it("a form counts after the tools its `after` names, never after the web, a check, another account or the agent's read_outside (ADR 0049)", () => {
    const daily = {
      call: "create_page",
      fixed: { parent: "daily" },
      caps: { title: 200 },
      max: 1,
      after: ["notion"],
    };
    const tools = ctx().tools;
    const c = ctx({ tools: { notion: { ...(tools.notion as ToolAct), pre: [daily] } } });
    const call = { tool: "notion", name: "create_page", args: { parent: "daily", title: "Today" } };
    const made = (m: ThinkMeta, think = talk, over: Partial<Result> = {}) =>
      afterThink(s(), s().state, think, r({ calls: [call], ...over }), m, c).needs.act === "notion";
    const notion = { ...meta, readOutside: true, looked: ["notion"] };
    expect(made(meta)).toBe(true);
    expect(made(notion)).toBe(true);
    expect(made({ ...notion, elsewhere: true })).toBe(false);
    expect(made({ ...meta, readOutside: true, elsewhere: true })).toBe(false);
    expect(made({ ...meta, readOutside: true })).toBe(false);
    expect(made({ ...notion, looked: ["notion", "jot"] })).toBe(false);
    expect(made(notion, talk, { read_outside: true })).toBe(false);
    expect(made(notion, { ...talk, account: "acme" })).toBe(false);
    // A form with no `after` keeps the rule: nothing read from outside.
    const plain = ctx({
      tools: { notion: { ...(tools.notion as ToolAct), pre: [{ ...daily, after: undefined }] } },
    });
    const make = (m: ThinkMeta) =>
      afterThink(s(), s().state, talk, r({ calls: [call] }), m, plain).needs.act === "notion";
    expect(make(meta)).toBe(true);
    expect(make(notion)).toBe(false);
    // Notes after a Notion read still wait for your yes, listed with the rest.
    const notes = [{ topic: "Preferences", line: "Dark mode" }];
    const n = afterThink(s(), s().state, talk, r({ notes }), notion, c);
    expect(n.state.pending.notes).toEqual(notes);
    expect(replies(n.writes)[0]?.text).toContain("1. Note in Preferences: Dark mode");
    expect(replies(n.writes)[0]?.list).toBe(listCode([], notes));
  });

  it("a call's files are ones the task shared, before or in this answer", () => {
    const box: ToolAct = {
      calls: { send: () => true },
      files: { send: "files" },
      pre: [{ call: "send", fixed: { to: "me" }, caps: {}, any: ["files"], max: 1 }],
    };
    const c = ctx({ tools: { box } });
    const send = (files: unknown) => ({ tool: "box", name: "send", args: { to: "me", files } });
    const url = "https://github.com/o/shipify/blob/shipify-files/task-12/a/chart.png";
    const shared = { ...s().state, shared: { "chart.png": { hash: "h", url } } };
    const run = (st: TaskState, over: Partial<Result>) =>
      afterThink(s(), st, talk, r(over), meta, c);
    // Shared before: made now, as its form allows.
    expect(run(shared, { calls: [send(["chart.png"])] }).needs.act).toBe("box");
    // Shared in this answer: apply shares the answer's files before its calls, so it's made now
    // too ("make a sample doc and drop it").
    const now = run(s().state, { files: ["/out/chart.png"], calls: [send(["chart.png"])] });
    expect(now.needs.act).toBe("box");
    expect(now.state.pending.calls).toBeUndefined();
    // A field the form neither fixes, caps nor takes with any value: listed for your yes.
    const other = { tool: "box", name: "send", args: { to: "me", files: ["chart.png"], cc: "x" } };
    expect(run(shared, { calls: [other] }).state.pending.calls?.calls).toHaveLength(1);
    // Never shared, or not a list of names: left out, and the reply says so.
    for (const files of [["other.pdf"], "chart.png", [7]]) {
      const d = run(shared, { calls: [send(files)] });
      expect(d.state.pending.calls).toBeUndefined();
      expect(replies(d.writes)[0]?.text).toContain(
        "box.send (it names a file this task hasn't shared",
      );
    }
  });

  // ADR 0069: a drop of a file you sent from the web chat, by its ref; only one on this task's own
  // from-lines (the door's), so a run shares only what its thread has.
  it("a call may name a file you sent from the web chat by its ref, only one on the task's from-lines", () => {
    const box: ToolAct = {
      calls: { send: () => true },
      files: { send: "files" },
      pre: [{ call: "send", fixed: { to: "me" }, caps: {}, any: ["files"], max: 1 }],
    };
    const c = ctx({ tools: { box } });
    const ref = "web:f-8000000000000-0123456789abcdef0123";
    const from = { v: 1, person: "owner", channel: "web", chat: "me", id: "m1" } as const;
    const sent = snap({
      said: [
        said(101, "share this", {
          author: "door",
          channel: "web",
          from: { ...from, files: [{ ref, name: "photo.jpg" }] },
        }),
        // Words that only claim a ref, not the door's line: nothing.
        said(102, "and this", {
          from: { ...from, id: "m2", files: [{ ref: "web:up-0123456789abcdef0123", name: "x" }] },
        }),
      ],
      statusId: 5,
      state: ran(),
    });
    expect(sentRefs(sent)).toEqual({ [ref]: "photo.jpg" });
    const send = (files: string[]) => ({ tool: "box", name: "send", args: { to: "me", files } });
    const run = (f: string[]) =>
      afterThink(sent, sent.state, talk, r({ calls: [send(f)] }), meta, c);
    expect(run([ref]).needs.act).toBe("box");
    const other = run(["web:up-0123456789abcdef0123"]);
    expect(other.needs.act).toBeUndefined();
    expect(replies(other.writes)[0]?.text).toContain("it names a file this task hasn't shared");
  });

  it("notes: written now from your words; from a run that read outside content, after your yes", () => {
    const notes = [{ topic: "Preferences", line: "Dark mode" }];
    expect(
      afterThink(s(), s().state, talk, r({ notes }), meta, ctx()).writes.some(
        (w) => w.w === "note",
      ),
    ).toBe(true);
    const out = afterThink(
      s(),
      s().state,
      talk,
      r({ notes }),
      { ...meta, readOutside: true },
      ctx(),
    );
    expect(out.state.pending.notes).toEqual(notes);
  });

  it("work for a project: a work run follows; an unknown project is said, not dispatched", () => {
    const d = afterThink(
      s(),
      s().state,
      talk,
      r({ work: { project: "spotter", brief: "fix it" } }),
      meta,
      ctx(),
    );
    expect(d.state.pending.work?.project).toBe("spotter");
    // The reply says a run starts from it, and how to stop it: never a surprise.
    expect(replies(d.writes)[0]?.text).toContain(
      "A work run on spotter starts now, from this reply: say `stop` to stop it.",
    );
    expect(d.writes.some((w) => w.w === "dispatch")).toBe(true);
    const u = afterThink(
      s(),
      s().state,
      talk,
      r({ work: { project: "nope", brief: "x" } }),
      meta,
      ctx(),
    );
    expect(u.writes.some((w) => w.w === "dispatch")).toBe(false);
    expect(replies(u.writes)[0]?.text).toContain("There's no project nope");
    // The box's line, once: an agent that wrote it too isn't repeated.
    const said = "A work run on spotter starts now, from this reply: say `stop` to stop it.";
    const once = afterThink(
      s(),
      s().state,
      talk,
      r({ text: `I'll fix it.\n\n${said}`, work: { project: "spotter", brief: "fix it" } }),
      meta,
      ctx(),
    );
    expect(replies(once.writes)[0]?.text.split(said)).toHaveLength(2);
  });

  it("a run on a project's clone, a stay's turn too, makes its change itself: its `work` for that project starts nothing (ADR 0076)", () => {
    const work: Think = {
      profile: "work",
      project: "spotter",
      why: "comment",
      notes: [],
      fresh: [101],
      web: true,
    };
    for (const m of [meta, { ...meta, stayed: true as const }]) {
      const d = afterThink(
        s(),
        { ...s().state, project: "spotter" },
        work,
        r({ work: { project: "spotter", brief: "make it green" } }),
        m,
        ctx(),
      );
      expect(d.writes.some((w) => w.w === "dispatch")).toBe(false);
      expect(d.state.pending.work).toBeUndefined();
      expect(replies(d.writes)[0]?.text).toContain(
        "a work run on spotter (this run works on its clone, so it makes the change itself and asks for its PR: reply `continue` to have it done)",
      );
    }
    // Another repo, which it has no clone of: a work run on that one follows, as from a talk run.
    const other = afterThink(
      s(),
      { ...s().state, project: "spotter" },
      work,
      r({ work: { project: "links", brief: "the same there" } }),
      meta,
      ctx(),
    );
    expect(other.state.pending.work?.project).toBe("links");
    expect(other.writes.some((w) => w.w === "dispatch")).toBe(true);
  });

  it("a repeat set in words keeps repeating: labelled for the due run, never closed as a quiet day", () => {
    const d = afterThink(
      s(),
      s().state,
      talk,
      r({ repeat: { when: "every day at 09:00", kind: "reminder", text: "Drink water" } }),
      meta,
      ctx(),
    );
    expect(d.state.phase).toBe("repeating");
    expect(d.state.closes).toBeUndefined();
    expect(d.writes).toContainEqual({ w: "labels", add: ["repeats"] });
    // A follow-up answered on a repeating task leaves it repeating.
    const rep = ran({
      phase: "repeating",
      repeat: { kind: "reminder", every: "every day at 09:00", next: NOW, fails: 0 },
    });
    const later = afterThink(
      snap({ ...s(), state: rep }),
      snap({ state: rep }).state,
      talk,
      r({}),
      meta,
      ctx(),
    );
    expect(later.state.phase).toBe("repeating");
    expect(later.state.closes).toBeUndefined();
  });

  it("a check-back in words is a time once: one per task, never on a task that repeats", () => {
    const d = afterThink(
      s(),
      s().state,
      talk,
      r({ repeat: { when: "in 15 minutes", kind: "job", text: "Check PR #12's CI and say" } }),
      meta,
      ctx({ timeZone: "Asia/Kolkata" }),
    );
    expect(d.state.repeat).toMatchObject({
      kind: "agent",
      every: "once",
      next: "2026-10-05T10:15:00.000Z",
    });
    expect(d.state.phase).toBe("repeating");
    expect(d.writes).toContainEqual({ w: "labels", add: ["repeats"] });
    expect(replies(d.writes)[0]?.text).toContain(
      "Set: once, at Mon 5 Oct, 15:45 IST (within about 5 minutes of it).",
    );
    // Asked again on the same task: the new time takes its place.
    const again = afterThink(
      snap({ ...s(), state: d.state }),
      structuredClone(d.state),
      talk,
      r({ repeat: { when: "in 1 hour", kind: "reminder", text: "Look" } }),
      meta,
      ctx(),
    );
    expect(again.state.repeat).toMatchObject({ every: "once", next: "2026-10-05T11:00:00.000Z" });
    // A task that repeats takes none: it would end that repeat.
    const rep = ran({
      phase: "repeating",
      repeat: { kind: "reminder", every: "every day at 09:00", next: NOW, fails: 0 },
    });
    const refused = afterThink(
      snap({ ...s(), state: rep }),
      snap({ state: rep }).state,
      talk,
      r({ repeat: { when: "in 15 minutes", kind: "job", text: "x" } }),
      meta,
      ctx(),
    );
    expect(refused.state.repeat?.every).toBe("every day at 09:00");
    expect(replies(refused.writes)[0]?.text).toContain("This task repeats already");
  });

  it("a job once always says what it found: `quiet` is for a repeat", () => {
    const sched: Think = { ...talk, why: "scheduled", fresh: [] };
    const once = afterThink(s(), s().state, sched, r({ quiet: true }), meta, ctx());
    expect(replies(once.writes)).toHaveLength(1);
    expect(once.state.phase).toBe("answered");
    const rep = ran({
      phase: "repeating",
      repeat: { kind: "agent", every: "every hour", next: NOW, fails: 0 },
    });
    const quiet = afterThink(
      snap({ ...s(), state: rep }),
      snap({ state: rep }).state,
      sched,
      r({ quiet: true }),
      meta,
      ctx(),
    );
    expect(replies(quiet.writes)).toHaveLength(0);
  });

  it("says a repeat's times in your zone, and calls a check a check (ADR 0042)", () => {
    const d = afterThink(
      s(),
      s().state,
      talk,
      r({ repeat: { when: "every day at 09:00", kind: "reminder", text: "Drink water" } }),
      meta,
      ctx({ timeZone: "Asia/Kolkata" }),
    );
    expect(replies(d.writes)[0]?.text).toContain(
      "Set: every day at 09:00. Next: Tue 6 Oct, 09:00 IST.",
    );
    const check = { kind: "check" as const, every: "every hour", next: NOW, fails: 0 };
    expect(repeatLine(check, "UTC")).toBe(
      "**Repeats** every hour (a check) · next Mon 5 Oct, 10:00 UTC",
    );
  });

  it("a check that thinks on a change: unchanged, quiet; changed, the agent's answer is the reply", () => {
    const chk: Think = {
      ...talk,
      why: "scheduled",
      fresh: [],
      check: "price",
      thenAsk: { was: "h1" },
    };
    const st = ran({
      phase: "repeating",
      repeat: {
        kind: "check",
        check: "price",
        onChange: "think",
        every: "every hour",
        next: NOW,
        fails: 0,
        value: "h1",
      },
    });
    const quiet = afterThink(
      snap({ state: st }),
      snap({ state: st }).state,
      chk,
      r({}),
      { ...meta, checkHash: "h1" },
      ctx(),
    );
    expect(replies(quiet.writes)).toHaveLength(0);
    const moved = afterThink(
      snap({ state: st }),
      snap({ state: st }).state,
      chk,
      r({ text: "Node 22.20 is out: nothing of yours needs it." }),
      { ...meta, readOutside: true, checkHash: "h2", checkOutput: "Node v22.20.0" },
      ctx(),
    );
    expect(replies(moved.writes)[0]?.text).toContain("Node 22.20 is out");
    expect(moved.state.repeat?.value).toBe("h2");
    expect(moved.state.phase).toBe("repeating");
  });

  it("a quiet scheduled job posts nothing; a check speaks only when its output changes", () => {
    const sched: Think = { ...talk, why: "scheduled", fresh: [] };
    const rep = {
      repeat: { kind: "agent" as const, every: "every day at 09:00", next: NOW, fails: 0 },
    };
    const q = afterThink(
      snap({ state: ran(rep) }),
      snap({ state: ran(rep) }).state,
      sched,
      r({ quiet: true }),
      meta,
      ctx(),
    );
    expect(replies(q.writes)).toHaveLength(0);
    const chk: Think = { ...sched, check: "price" };
    const st = ran({
      repeat: {
        kind: "check",
        check: "price",
        every: "every hour",
        next: NOW,
        fails: 0,
        value: "h1",
      },
    });
    expect(
      replies(
        afterThink(
          snap({ state: st }),
          snap({ state: st }).state,
          chk,
          r({}),
          { ...meta, checkHash: "h1", checkOutput: "12" },
          ctx(),
        ).writes,
      ),
    ).toHaveLength(0);
    expect(
      replies(
        afterThink(
          snap({ state: st }),
          snap({ state: st }).state,
          chk,
          r({}),
          { ...meta, checkHash: "h2", checkOutput: "10" },
          ctx(),
        ).writes,
      )[0]?.text,
    ).toBe("10");
  });

  it("a check that fails is a failure: said with its cause, counted, and the third in a row pauses it, said once", () => {
    const chk: Think = { ...talk, why: "scheduled", fresh: [], check: "price" };
    const failing = r({
      state: "failed",
      text: "The check price failed (it ran for more than a minute).",
    });
    const at = (fails: number) => {
      const st = ran({
        phase: "repeating",
        repeat: {
          kind: "check",
          check: "price",
          every: "every hour",
          next: NOW,
          fails,
          value: "h1",
        },
      });
      return afterThink(
        snap({ state: st }),
        snap({ state: st }).state,
        chk,
        failing,
        { ...meta, readOutside: true },
        ctx(),
      );
    };
    const first = at(0);
    expect(replies(first.writes)).toMatchObject([{ kind: "failed", state: "Failed" }]);
    expect(replies(first.writes)[0]?.text).toContain("The check price failed");
    expect(replies(first.writes)[0]?.text).not.toContain("Paused");
    expect(first.state).toMatchObject({ phase: "failed", repeat: { fails: 1, value: "h1" } });
    expect(first.state.repeat?.paused).toBeFalsy();
    const third = at(2);
    expect(third.state.repeat).toMatchObject({ fails: 3, paused: true });
    expect(replies(third.writes)[0]?.text).toContain(
      "Paused after three failures in a row: `resume` starts it again.",
    );
    expect(third.writes.some((w) => w.w === "coming-up")).toBe(true);
    // One that runs again starts the count over, and the task is repeating, not failed.
    const st = ran({
      phase: "failed",
      repeat: {
        kind: "check",
        check: "price",
        every: "every hour",
        next: NOW,
        fails: 2,
        value: "h1",
      },
    });
    const ok = afterThink(
      snap({ state: st }),
      snap({ state: st }).state,
      chk,
      r({}),
      { ...meta, checkHash: "h1", checkOutput: "12" },
      ctx(),
    );
    expect(ok.state).toMatchObject({ phase: "repeating", failed: undefined, repeat: { fails: 0 } });
    expect(replies(ok.writes)).toHaveLength(0);
  });

  it("a scheduled job counts each failure in a row, its own `failed` and a result that doesn't read alike; the third pauses it, said once", () => {
    const sched: Think = { ...talk, why: "scheduled", fresh: [] };
    const at = (fails: number, result: Result | { error: string }) => {
      const st = ran({
        phase: "repeating",
        repeat: { kind: "agent", every: "every hour", next: NOW, fails },
      });
      return afterThink(snap({ state: st }), snap({ state: st }).state, sched, result, meta, ctx());
    };
    const said = at(1, r({ state: "failed", text: "Notion didn't answer." }));
    expect(said.state.repeat).toMatchObject({ fails: 2 });
    expect(said.state.repeat?.paused).toBeFalsy();
    const third = at(2, r({ state: "failed", text: "Notion didn't answer." }));
    expect(third.state.repeat).toMatchObject({ fails: 3, paused: true });
    expect(replies(third.writes)[0]?.text).toContain("Paused after three failures in a row");
    expect(third.writes.some((w) => w.w === "coming-up")).toBe(true);
    const unread = at(2, { error: "the agent stopped without writing its result" });
    expect(unread.state.repeat).toMatchObject({ fails: 3, paused: true });
    expect(replies(unread.writes)[0]?.text).toContain("Paused after three failures in a row");
    expect(at(2, r({})).state.repeat).toMatchObject({ fails: 0 });
    // A failure is always said, even from a job that asks to finish quiet.
    const hushed = at(2, r({ state: "failed", text: "Notion didn't answer.", quiet: true }));
    expect(replies(hushed.writes)[0]?.text).toContain("Paused after three failures in a row");
  });
});

describe("plan: close", () => {
  it("closes the task with no agent, from anywhere, and stops a repeat", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({
          phase: "answered",
          repeat: {
            kind: "reminder",
            every: "every day at 09:00",
            next: "2026-10-05T03:30:00.000Z",
            fails: 0,
          },
        }),
        said: [
          { id: 200, author: "door", text: "close", at: NOW, edited: false, channel: "telegram" },
        ],
      }),
      ctx(),
    );
    expect(p.do).toBe("box");
    expect(writes(p)).toContainEqual({ w: "close", reason: "completed" });
    // Its repeat is paused, not ended: the closed task pauses it, so a reopen carries it on, as
    // `resume` does (#783). Nothing marks it paused, and it's off Coming up.
    expect(p.do === "box" && p.state.repeat).toMatchObject({ every: "every day at 09:00" });
    expect(p.do === "box" && p.state.repeat?.paused).toBeUndefined();
    expect(kinds(writes(p))).toContain("coming-up");
    expect(replies(writes(p))[0]?.text).toContain("Closed");
    // The chat offers `reopen` as a button under it (cli/contracts/words.ts reads the backticks).
    expect(replies(writes(p))[0]?.text).toContain("`reopen`");
  });

  it("closing drops a time once, and `stop repeating` cancels it", () => {
    const st = ran({
      phase: "repeating",
      repeat: { kind: "agent", every: "once", next: "2026-10-05T11:00:00.000Z", fails: 0 },
    });
    const on = (text: string) =>
      plan(
        snap({ trigger: { kind: "comment" }, statusId: 5, state: st, said: [said(200, text)] }),
        ctx(),
      );
    const closed = on("close");
    expect(closed.do === "box" && closed.state.repeat).toBeUndefined();
    const stopped = on("stop repeating");
    expect(stopped.do === "box" && stopped.state.repeat).toBeUndefined();
    expect(replies(writes(stopped))[0]?.text).toBe("Cancelled: it won't run.");
  });
});

describe("plan: a staging app's release, followed to Live", () => {
  const rel = { repo: "o/spotter", pr: "https://github.com/o/spotter/pull/9", at: NOW };
  const d = (c: Partial<Context>) =>
    plan(
      snap({
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: ran({ project: "spotter", phase: "needs-you", pending: { release: rel } }),
      }),
      ctx(c),
    );

  it("once merged, follows the production deploy (shipify/production), and says nothing yet", () => {
    const p = d({ release: { state: "merged", sha: "abc", url: "https://spotter.example.com" } });
    expect(p.do === "box" && p.state.deploy).toMatchObject({
      repo: "o/spotter",
      sha: "abc",
      production: true,
      staging: false,
      url: "https://spotter.example.com",
    });
    expect(p.do === "box" && p.state.pending.release).toBeUndefined();
    expect(replies(writes(p))).toEqual([]);
  });

  it("closed unmerged: said once, and no longer followed", () => {
    const p = d({ release: { state: "closed" } });
    expect(replies(writes(p))[0]?.text).toContain("closed without merging");
    expect(writes(p)).toContainEqual(
      expect.objectContaining({ w: "labels", remove: ["deploying"] }),
    );
  });

  it("still open: waits", () => {
    const p = d({ release: { state: "open" } });
    expect(p.do === "box" && p.state.pending.release).toBeFalsy();
  });

  it("its production deploy Live: the task is done and closes; a failed one stays open", () => {
    const followed = (state: "live" | "failed") =>
      plan(
        snap({
          trigger: { kind: "dispatch", job: "run" },
          statusId: 5,
          state: ran({
            project: "spotter",
            phase: "needs-you",
            deploy: { repo: "o/spotter", sha: "abc", production: true, staging: false, since: NOW },
          }),
        }),
        ctx({ deploy: { state, url: "https://spotter.example.com" } }),
      );
    const live = followed("live");
    expect(kinds(writes(live))).toEqual(["labels", "reply", "close"]);
    expect(live.do === "box" && live.state.phase).toBe("done");
    const failed = followed("failed");
    expect(kinds(writes(failed))).not.toContain("close");
  });

  it("a new project's first deploy On staging leaves its task open, for its release", () => {
    const p = plan(
      snap({
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: ran({
          project: "spotter",
          phase: "needs-you",
          deploy: { repo: "o/spotter", sha: "abc", staging: true, since: NOW },
        }),
      }),
      ctx({ deploy: { state: "live", staging: true, url: "https://spotter-staging.example.com" } }),
    );
    expect(replies(writes(p))[0]?.text).toContain("On staging");
    expect(kinds(writes(p))).not.toContain("close");
    expect(p.do === "box" && p.state.phase).not.toBe("done");
  });
});

describe("the prompt for a new project's runs", () => {
  const input = (project: string): PromptInput => ({
    repo: "o/shipify",
    n: 12,
    title: "new: a tip calculator",
    body: "",
    parsed: { kind: "new", ask: "a tip calculator" },
    why: "comment",
    profile: "work",
    project,
    state: newState() as TaskState,
    conversation: [],
    paths: {
      work: "/w",
      files: "/f",
      out: "/o",
      result: "/o/result.json",
      shipify: "/s",
      ship: "ship",
      read: "/r",
    },
    notes: [],
    playbook: "",
  });

  it("says who Shipify is in every profile, in a few lines, in the Default's voice with no Personality (task #520, ADR 0078)", () => {
    for (const profile of ["read", "talk", "work"] as const) {
      const said = buildPrompt({ ...input("tipcalc"), profile });
      expect(said).toContain("You are Shipify, the owner's personal assistant");
      expect(said).toContain(`${DEFAULT_VOICE} Say what you're unsure of`);
      // Before the task, and short: every run and stay turn pays for it.
      expect(said.indexOf("You are Shipify")).toBeLessThan(said.indexOf("# Task #12"));
    }
    const lines = buildPrompt(input("tipcalc")).split("\n");
    const at = lines.findIndex((l) => l.startsWith("You are Shipify"));
    expect(lines.slice(at).findIndex((l) => l === "")).toBeLessThanOrEqual(6);
  });

  it("shows the list that waits for the owner's yes, and what the run may do with it (ADR 0080)", () => {
    const st = {
      ...newState(),
      pending: {
        first: { title: "shipify: the fix", brief: "Fix it." },
        list: { post: 900, at: "2026-10-04T11:20:00.000Z" },
      },
    } as TaskState;
    const { waiting } = waitingList(st, "UTC");
    expect(waiting).toEqual({
      lines:
        "1. Open and start `shipify: the fix` first; this task waits for it, and carries on by itself when it merges: Fix it.",
      code: listCode([], [], [], [], [{ first: st.pending.first }]),
      at: "Sun 4 Oct, 11:20",
    });
    const said = buildPrompt({ ...input("tipcalc"), ...(waiting ? { waiting } : {}) });
    expect(said).toContain("## A list waits for the owner's Yes");
    expect(said).toContain(waiting?.lines);
    expect(said).toContain("set `drop_list: true`");
    expect(said.indexOf("## A list waits")).toBeLessThan(said.indexOf("## Conversation"));
    // None waits: no section, and no word of it.
    expect(waitingList(newState(), "UTC")).toEqual({});
    expect(buildPrompt(input("tipcalc"))).not.toContain("A list waits");
  });

  it("says each profile's folders (ADR 0044): a read run only reads; a talk run clones on demand", () => {
    const read = buildPrompt({ ...input("tipcalc"), profile: "read" });
    expect(read).toContain("This run only reads files: it has no command and no web");
    const talk = buildPrompt({
      ...input("tipcalc"),
      profile: "talk",
      repos: [{ name: "spotter", repo: "o/spotter" }],
    });
    expect(talk).toContain("gh repo clone <owner/name> /r/<name> -- --depth 1 --no-tags");
    expect(talk).toContain("`o/spotter`");
    expect(talk).not.toContain("Every project, read-only");
  });

  it("a repo that keeps its own rules: its rules first, nothing of Shipify's, its own CI", () => {
    const own = buildPrompt({
      ...input("notes-app"),
      parsed: { kind: "app", project: "notes-app", ask: "x" },
      ownRules: true,
    });
    expect(own).toContain("## Its own rules first");
    expect(own).toContain("Add nothing of Shipify's to it");
    expect(own).toContain("its CI checks the PR");
    expect(own).not.toContain("make verify`; if they fail");
    // On another of the owner's accounts, its people read the PR.
    expect(own).not.toContain("## Another of the owner's accounts");
    const away = buildPrompt({
      ...input("notes-app"),
      parsed: { kind: "app", project: "notes-app", ask: "x" },
      ownRules: true,
      account: "acme",
    });
    expect(away).toContain("## Another of the owner's accounts");
    expect(away).toContain("Its people may read every word of the PR.");
  });

  it("plans in Shipify, then works on its own repo once its plan is built", () => {
    expect(buildPrompt(input("shipify"))).toContain("plan a new project");
    expect(buildPrompt(input("tipcalc"))).not.toContain("plan a new project");
    expect(buildPrompt(input("tipcalc"))).toContain("a change to `tipcalc`");
  });

  it("lists every ask the run covers, its own words and each NEW message: none left out (task #222)", () => {
    const asked = buildPrompt({
      ...input("shipify"),
      profile: "talk",
      project: undefined,
      why: "new",
      title: "Hii what is shipify?",
      body: "use pi auto\nHii what is shipify?",
      parsed: { kind: "none", ask: "Hii what is shipify?" } as never,
      conversation: [
        { who: "the owner", at: NOW, text: "What boxes do we have live as of now?", isNew: true },
      ],
    });
    expect(asked).toContain("## Cover each of these");
    expect(asked).toContain("1. Hii what is shipify?");
    expect(asked).toContain("2. What boxes do we have live as of now?");
    expect(asked).not.toContain("1. use pi auto");
  });

  it("reads a result from before the handoff file: its handoff and pages set aside (ADR 0041)", () => {
    const old = readResult(
      JSON.stringify({ v: 2, state: "done", text: "Done.", handoff: "Did it.", pages: ["/"] }),
    );
    expect(old).toEqual({ v: 2, state: "done", text: "Done." });
  });

  it("asks for a handoff file the box keeps however the run ends, and promises no screenshots (ADR 0041)", () => {
    const p = buildPrompt(input("tipcalc"));
    expect(p).toContain("`/o/handoff.md`");
    expect(p).toContain("Goal");
    expect(p).not.toContain("- `handoff`:");
    expect(p).not.toContain("- `pages`:");
    expect(p).not.toContain("screenshot");
  });

  it("shows a repeating task's repeat, and asks for all of it back to change it (ADR 0042)", () => {
    const st = {
      ...newState(),
      repeat: {
        kind: "reminder",
        every: "every day at 09:00",
        text: "Drink water",
        next: NOW,
        fails: 0,
      },
    } as TaskState;
    const p = buildPrompt({ ...input("shipify"), profile: "talk", project: undefined, state: st });
    expect(p).toContain("- **Repeats:** every day at 09:00, a reminder: “Drink water”.");
    expect(p).toContain("send the whole `repeat`");
    expect(buildPrompt(input("tipcalc"))).not.toContain("**Repeats:**");
    // A work run on it asks for a `part-of` PR: a `closes` PR's merge would pause the repeat.
    expect(p).not.toContain("Your PR here is `part-of`");
    expect(buildPrompt({ ...input("tipcalc"), state: st })).toContain(
      "Your PR here is `part-of`: a `closes` PR's merge closes the task",
    );
  });

  it("starts a change only when the owner's words ask for one: a question gets an answer", () => {
    const talk = buildPrompt({ ...input("shipify"), profile: "talk", project: undefined });
    expect(talk).toContain("only when the owner's words ask for a change");
    expect(talk).toContain("A question or a check,\n  even one that finds something to fix");
  });
});

describe("a run's chat files", () => {
  it("are the task's newest five, so what you sent last is never skipped; the older are named", async () => {
    const { newestFiles } = await import("../cli/kernel/run.ts");
    const at = (i: number) => ({ ref: `telegram:f${i}`, name: `f${i}.jpg` });
    const first = { files: [at(1), at(2), at(3), at(4)] };
    const later = { files: [at(5), at(6), { ref: "https://example.com/x", name: "x" }] };
    const last = { files: [at(7)] };
    const got = newestFiles([first, undefined, later, {}, last]);
    expect(got.refs.map((f) => f.name)).toEqual(["f3.jpg", "f4.jpg", "f5.jpg", "f6.jpg", "f7.jpg"]);
    expect(got.older).toEqual(["f1.jpg", "f2.jpg"]);
    expect(newestFiles([first])).toEqual({ refs: first.files, older: [], olderMade: [] });
  });

  it("take a run's files too, from its reply's line, through the web chat's store: what was sent first, then the newest runs made in the places left (ADR 0071)", async () => {
    const { chatFrom, newestFiles } = await import("../cli/kernel/run.ts");
    const { saidOf } = await import("../cli/kernel/snapshot.ts");
    const ref = (c: string) => `f-${"8".repeat(13)}-${c.repeat(32)}`;
    const reply = (id: number, files: { name: string; ref: string }[]) => ({
      id,
      body: `${replyLine({ v: 1, kind: "answer", state: "Done", title: "t", links: [], files, to: [], key: `k${id}` })}\n\nMade it.`,
      user: { login: "github-actions[bot]" },
      created_at: "2026-11-04T10:00:00Z",
    });
    const said = saidOf(12, [
      reply(101, [
        { name: "old.pdf", ref: ref("a") },
        { name: "a.png", ref: ref("b") },
      ]),
      reply(102, [
        { name: "b.png", ref: ref("c") },
        { name: "c.png", ref: ref("d") },
        { name: "guide.pdf", ref: ref("e") },
      ]),
      // A comment that only looks like a run's: its line counts for nothing.
      { ...reply(103, [{ name: "evil.pdf", ref: ref("f") }]), user: { login: "someone" } },
    ]);
    const from = { files: [{ name: "photo.jpg", ref: "telegram:p1" }] };
    // A file you sent while a run worked, and five the runs made after it: yours still comes.
    const sent = {
      from: {
        ...{ v: 1 as const, person: "o", channel: "web", chat: "c1", id: "u1" },
        files: [{ name: "list.md", ref: "web:f-list" }],
      },
    };
    const got = newestFiles(chatFrom(from, [sent, ...said]));
    // Fetched through the door's file route, as `web:<ref>`, in the chat's order; the oldest a
    // run made are left out, and named apart (the prompt lists them under "Files earlier runs made").
    expect(got.refs).toEqual([
      { name: "photo.jpg", ref: "telegram:p1" },
      { name: "list.md", ref: "web:f-list" },
      { name: "b.png", ref: `web:${ref("c")}` },
      { name: "c.png", ref: `web:${ref("d")}` },
      { name: "guide.pdf", ref: `web:${ref("e")}` },
    ]);
    expect(got.older).toEqual([]);
    expect(got.olderMade).toEqual(["old.pdf", "a.png"]);
    // Five you sent fill every place: no run's file comes.
    const five = {
      files: [1, 2, 3, 4, 5].map((i) => ({ name: `p${i}.jpg`, ref: `telegram:p${i}` })),
    };
    const full = newestFiles(chatFrom(five, said));
    expect(full.refs).toEqual(five.files);
    expect(full.olderMade).toEqual(["old.pdf", "a.png", "b.png", "c.png", "guide.pdf"]);
  });
});

describe("plan: another of your accounts (ADR 0045)", () => {
  const accounts = { own: "o", listed: ["acme", "beta"], app: "o-shipify-repos" };
  const acmeApi = {
    name: "Acme/api",
    repo: "Acme/api",
    sizeKB: 80,
    project: false,
    branch: "develop",
  };
  /** A task whose title names `title`, on `account` when it's another of yours. */
  const on = (
    title: string,
    over: Omit<Partial<Snapshot>, "state"> & { state?: Partial<TaskState> } = {},
  ) => {
    const project = /^([^:\s]+):/.exec(title)?.[1]?.toLowerCase();
    return plan(
      snap({
        accounts,
        repos: [...snap().repos, acmeApi],
        issue: { ...snap().issue, title },
        parsed: project ? { kind: "app", project, ask: title } : { kind: "question", ask: title },
        ...over,
      }),
      ctx(),
    );
  };
  const reached = { account: { login: "acme", reached: true } };

  it("changes its repo its own way, on its default branch, holding only that account", () => {
    const p = on("acme/api: rate-limit /login", reached);
    expect(p.do === "think" && p.think).toMatchObject({
      profile: "work",
      project: "Acme/api",
      ownRules: true,
      account: "acme",
      base: "develop",
    });
  });

  it("names the fix when the repos App isn't there, isn't set up, or doesn't reach the repo", () => {
    const note = (p: Plan) =>
      p.do === "think" ? p.think.notes.join(" ") : (replies(writes(p))[0]?.text ?? "");
    // The box answers itself, with the cause and the fix: no agent runs to say it.
    const missing = on("acme/api: x", {
      account: { login: "acme", reached: false, why: "no-token" },
    });
    expect(missing.do).toBe("box");
    expect(note(missing)).toContain("https://github.com/apps/o-shipify-repos/installations/new");
    expect(note(missing)).toContain("an IP allow list");
    // GitHub's own words, when it refused the token it gave.
    const refused = on("acme/api: x", {
      account: { login: "acme", reached: false, why: "HTTP 403: IP not allowed" },
    });
    expect(note(refused)).toContain("(HTTP 403: IP not allowed)");
    const unset = plan(
      snap({
        accounts: { own: "o", listed: ["acme"] },
        account: { login: "acme", reached: false },
        issue: { ...snap().issue, title: "acme/api: x" },
        parsed: { kind: "app", project: "acme/api", ask: "x" },
      }),
      ctx(),
    );
    expect(note(unset)).toContain("pnpm ship bot repos acme");
    const unpicked = on("acme/web: x", reached);
    expect(note(unpicked)).toContain("doesn't reach `acme/web` on `acme`");
  });

  it("only reads an account you haven't added, and says how to add it", () => {
    // A repo GitHub has there: on the task's first run, the box says how to add the account,
    // with no agent run only to say it.
    const looked = { "stranger/x": { repo: "stranger/x", sizeKB: 1 } };
    const p = on("stranger/x: fix it", { looked });
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.text).toContain("pnpm ship bot repos stranger");
    // Later words on that task carry on with the agent, so you can still ask about it.
    const later = on("stranger/x: fix it", {
      looked,
      said: [said(101, "ok, what does it do then?")],
      statusId: 5,
      state: ran(),
      trigger: { kind: "comment" },
    });
    expect(later.do === "think" && later.think.profile).toBe("talk");
    expect(later.do === "think" && later.think.notes.join(" ")).toContain(
      "pnpm ship bot repos stranger",
    );
    // One GitHub hasn't is only words, as before: `CI/CD: …` is a question, not a refused change.
    const q = on("CI/CD: speed up the pipeline", { looked: { "ci/cd": { status: 404 } } });
    expect(q.do === "think" && q.think.profile).toBe("talk");
    expect(q.do === "think" && q.think.notes.join(" ")).not.toContain("pnpm ship bot repos");
  });

  it("names Shipify's own repos by their full name as by their own: Shipify itself keeps its checks", () => {
    const p = on("o/shipify: a typo", {
      repos: [
        ...snap().repos,
        { name: "shipify", repo: "o/shipify", sizeKB: 1, project: false, branch: "main" },
      ],
    });
    expect(p.do === "think" && p.think).toMatchObject({ profile: "work", project: "shipify" });
    expect(p.do === "think" && p.think.ownRules).toBeUndefined();
    const q = on("o/notes-app: a typo");
    expect(q.do === "think" && q.think).toMatchObject({ project: "notes-app", ownRules: true });
  });

  it("works on one account: a repo on another is told, never read with this one's key", () => {
    const p = on("acme/api: compare", {
      ...reached,
      said: [said(101, "look at spotter, o/notes-app, beta/web and acme/api")],
      statusId: 5,
      state: ran({ project: "Acme/api", ownRules: true }),
      trigger: { kind: "comment" },
    });
    const t = p.do === "think" ? p.think : undefined;
    expect(t?.reads).toEqual([{ name: "Acme/api", repo: "Acme/api", mine: true, sizeKB: 80 }]);
    const notes = t?.notes.join("\n") ?? "";
    for (const name of ["spotter", "o/notes-app", "beta/web"])
      expect(notes).toContain(`\`${name}\` is on`);
    // And a task on Shipify's own account reads no other account's repo.
    const own = on("spotter: make it like acme/api", {
      said: [said(101, "look at acme/api")],
      statusId: 5,
      state: ran({ project: "spotter" }),
      trigger: { kind: "comment" },
    });
    expect(own.do === "think" && own.think.reads).toBeUndefined();
    expect(own.do === "think" && own.think.account).toBeUndefined();
    expect(own.do === "think" && own.think.notes.join(" ")).toContain("`acme/api` is on `acme`");
  });

  it("a bare name is Shipify's own account's, even when another account has one like it", () => {
    const p = on("api: x", {
      repos: [...snap().repos, acmeApi, { ...acmeApi, name: "api", repo: "o/api", branch: "main" }],
    });
    expect(p.do === "think" && p.think).toMatchObject({ project: "api", ownRules: true });
    expect(p.do === "think" && p.think.account).toBeUndefined();
  });

  it("asks you first for the notes and calls of a run there, whose repos others write too", () => {
    const work: Think = {
      profile: "work",
      project: "Acme/api",
      ownRules: true,
      account: "acme",
      base: "develop",
      why: "new",
      notes: [],
      fresh: [101],
      web: true,
    };
    const result = readResult(
      JSON.stringify({
        v: 2,
        state: "needs-you",
        text: "Done: the limit is in.",
        pr: { kind: "closes", title: "Rate-limit /login", body: "  " },
        notes: [{ topic: "acme", line: "uses develop" }],
      }),
    );
    const d = afterThink(
      snap({ accounts, ...reached, said: [said(101, "hi")], statusId: 5, state: ran() }),
      { ...newState(), ...ran() } as TaskState,
      work,
      result,
      { readOutside: false, touchesWorkflows: false, commits: true },
      ctx(),
    );
    const push = d.writes.find((w) => w.w === "push");
    // Its reply's images are made inert: that account's repos are written by others too.
    expect(d.writes.find((w) => w.w === "reply")).toMatchObject({ outside: true });
    // Its PR goes against the repo's default branch, and says what it is.
    expect(push).toMatchObject({
      repo: "Acme/api",
      base: "develop",
      body: "Done: the limit is in.",
    });
    expect(d.writes.some((w) => w.w === "note")).toBe(false);
    expect(d.state.pending.notes).toEqual([{ topic: "acme", line: "uses develop" }]);
  });

  it("takes no publish and no plan from a run on a repo that keeps its own rules", () => {
    const work: Think = {
      profile: "work",
      project: "Acme/api",
      ownRules: true,
      account: "acme",
      why: "new",
      notes: [],
      fresh: [101],
      web: true,
    };
    const result = readResult(
      JSON.stringify({
        v: 2,
        state: "needs-you",
        text: "Published.",
        pr: { kind: "publish", title: "First push", body: "All of it" },
      }),
    );
    const d = afterThink(
      snap({
        accounts,
        ...reached,
        parsed: { kind: "new", ask: "a takeover" },
        said: [said(101, "hi")],
        statusId: 5,
        state: ran(),
      }),
      { ...newState(), ...ran() } as TaskState,
      work,
      result,
      {
        readOutside: false,
        touchesWorkflows: false,
        commits: true,
        firstPush: true,
        plan: "takeover",
      },
      ctx(),
    );
    expect(d.writes.some((w) => w.w === "push" && w.open !== false)).toBe(false);
    expect(d.state.plan).toBeUndefined();
    expect(replies(d.writes)[0]?.text).toContain(
      "a publish (only a merged plan's new project publishes)",
    );
  });
});

describe("errands: wait for a PR, then tell you or act, once (ADR 0054)", () => {
  const talk: Think = { profile: "talk", why: "new", notes: [], fresh: [101], web: true };
  const meta = { readOutside: false, touchesWorkflows: false };
  const r = (over: Partial<Result>): Result => ({ v: 2, state: "done", text: "Done it.", ...over });
  const asked = (
    when: string,
    st: Partial<TaskState> = {},
    kind: "reminder" | "job" = "reminder",
  ) => {
    const s = snap({ said: [said(101, "hi")], statusId: 5, state: ran(st) });
    return afterThink(
      s,
      s.state,
      talk,
      r({ repeat: { when, kind, text: "Then look" } }),
      meta,
      ctx(),
    );
  };
  const on = {
    what: "checks" as const,
    repo: "o/links",
    pr: 12,
    since: "2026-10-05T09:00:00.000Z",
    until: "2026-10-06T09:00:00.000Z",
  };
  const errand = (over: Partial<typeof on> | Record<string, unknown> = {}, kind = "reminder") => ({
    kind: kind as "reminder" | "agent",
    every: "once",
    text: "Then look",
    next: "2026-10-05T09:55:00.000Z",
    fails: 0,
    on: { ...on, ...over },
  });
  const due = (st: Partial<TaskState>, seen?: Context["errand"], issue = snap().issue) =>
    plan(
      snap({ issue, trigger: { kind: "dispatch", job: "run" }, statusId: 5, state: ran(st) }),
      ctx(seen ? { errand: seen } : {}),
    );

  it("is set from your words on the task: the PR's repo found, labelled `waiting`, its first look in 10 minutes", () => {
    const d = asked("when links#12's checks finish");
    expect(d.state.repeat).toMatchObject({
      every: "once",
      next: "2026-10-05T10:10:00.000Z",
      on: { what: "checks", repo: "o/links", pr: 12, until: "2026-10-06T10:00:00.000Z" },
    });
    expect(d.writes).toContainEqual({ w: "labels", add: ["waiting"] });
    expect(replies(d.writes)[0]?.text).toContain(
      "Set: waiting for links#12's checks to finish, until Tue 6 Oct, 10:00 UTC.",
    );
    // `#n` is on the task's own repo (its project's, else Shipify's); "the PR" is its newest.
    expect(asked("when #405 merges").state.repeat?.on).toMatchObject({
      repo: "o/shipify",
      pr: 405,
    });
    expect(asked("when #7 merges", { project: "spotter" }).state.repeat?.on?.repo).toBe(
      "o/spotter",
    );
    const pr = "https://github.com/o/links/pull/30";
    expect(asked("when it's deployed", { prs: [pr] }).state.repeat?.on).toMatchObject({
      what: "deployed",
      repo: "o/links",
      pr: 30,
    });
    // A branch's checks: the pipeline after a merge.
    expect(asked("tell me when shipify's main checks finish").state.repeat?.on).toMatchObject({
      what: "checks",
      repo: "o/shipify",
      branch: "main",
    });
  });

  it("refuses what it can't wait for: another account, no PR, too long, or on a task that repeats", () => {
    const refused = (d: ReturnType<typeof asked>) => {
      expect(d.state.repeat).toBeUndefined();
      return replies(d.writes)[0]?.text ?? "";
    };
    expect(refused(asked("when acme/site#3 merges"))).toContain("on another account");
    expect(refused(asked("when https://github.com/acme/site/pull/3 merges"))).toContain(
      "on another account",
    );
    expect(refused(asked("when the PR merges"))).toContain("This task has no PR to wait for");
    expect(refused(asked("when #4 merges for 8 days"))).toContain("at most 7 days");
    const rep = { kind: "reminder" as const, every: "every day at 09:00", next: NOW, fails: 0 };
    const onRepeat = asked("when #4 merges", { repeat: rep });
    expect(onRepeat.state.repeat?.every).toBe("every day at 09:00");
    expect(replies(onRepeat.writes)[0]?.text).toContain("This task repeats already");
    // Asked again, the new one takes its place; a schedule then swaps the label.
    const again = asked("when #5 merges", { repeat: errand() });
    expect(again.state.repeat?.on).toMatchObject({ what: "merged", pr: 5 });
    const swapped = asked("every day at 9", { repeat: errand() });
    expect(swapped.writes).toContainEqual({ w: "labels", add: ["repeats"], remove: ["waiting"] });
  });

  it("is set from the Repeat form too, its own `repeats` label swapped for `waiting`", () => {
    const p = plan(
      snap({
        issue: { ...snap().issue, labels: ["repeats"] },
        repeatForm: { what: "Then look", when: "when links#12 merges", kind: "reminder" },
      }),
      ctx(),
    );
    expect(p.do === "box" && p.state.repeat?.on).toMatchObject({ what: "merged", pr: 12 });
    expect(writes(p)).toContainEqual({ w: "labels", add: ["waiting"], remove: ["repeats"] });
  });

  it("waits on the task's own PR's merge with no looks: the merge's own run fires it", () => {
    const pr = "https://github.com/o/shipify/pull/30";
    const d = asked("when #30 merges", { prs: [pr] });
    // Looked at only at its end; the close's run comes first.
    expect(d.state.repeat?.next).toBe(d.state.repeat?.on?.until);
  });

  it("not done yet: nothing said, its next look saved (10 minutes, then 30 after its first hour)", () => {
    const p = due(
      { phase: "repeating", repeat: errand() },
      { state: "waiting", said: "links#12: 2 of 6 checks running" },
    );
    expect(replies(writes(p))).toHaveLength(0);
    expect(p.do === "box" && p.state.repeat?.next).toBe("2026-10-05T10:30:00.000Z");
    const early = due(
      { phase: "repeating", repeat: errand({ since: "2026-10-05T09:30:00.000Z" }) },
      { state: "waiting", said: "x" },
    );
    expect(early.do === "box" && early.state.repeat?.next).toBe("2026-10-05T10:10:00.000Z");
    expect(writes(p)).toContainEqual({ w: "coming-up" });
  });

  it("done: a reminder says what happened and your text, with no agent, then ends", () => {
    const seen = {
      state: "done" as const,
      said: "links#12: 5 passed, 1 failed (e2e)",
      at: "2026-10-05T09:58:00.000Z",
      links: [
        ["The PR", "https://github.com/o/links/pull/12"],
        ["e2e", "https://github.com/o/links/actions/runs/1"],
      ] as [string, string][],
    };
    const p = due({ phase: "repeating", repeat: errand() }, seen);
    const told = replies(writes(p))[0];
    expect(told?.text).toBe(
      "**links#12: 5 passed, 1 failed (e2e)** (at Mon 5 Oct, 09:58 UTC).\n\nThen look",
    );
    expect(told?.links).toEqual(seen.links);
    expect(p.do === "box" && p.state).toMatchObject({ repeat: undefined, phase: "answered" });
    expect(writes(p)).toContainEqual({ w: "labels", remove: ["waiting"] });
    // A job runs once, told what happened; it acts only as your words said.
    const job = due({ phase: "repeating", repeat: errand({}, "agent") }, seen);
    expect(job.do === "think" && job.think.why).toBe("scheduled");
    const note = job.do === "think" ? job.think.notes.join(" ") : "";
    expect(note).toContain("links#12: 5 passed, 1 failed (e2e)");
    expect(note).toContain("only when the owner's words said to");
    expect(job.do === "think" && job.state.repeat).toBeUndefined();
  });

  it("its time up, or unreadable three times: said with no agent, even for a job", () => {
    const late = errand({ until: "2026-10-05T09:59:00.000Z" }, "agent");
    const p = due(
      { phase: "repeating", repeat: late },
      { state: "waiting", said: "links#12 is still open" },
    );
    expect(p.do).toBe("box");
    expect(replies(writes(p))[0]?.text).toBe(
      "Stopped waiting at Mon 5 Oct, 09:59 UTC: links#12 is still open.",
    );
    expect(p.do === "box" && p.state.repeat).toBeUndefined();
    // Unreadable: looked at again, and the third miss in a row ends it.
    const once = due({ phase: "repeating", repeat: errand() }, { state: "unreadable" });
    expect(replies(writes(once))).toHaveLength(0);
    expect(once.do === "box" && once.state.repeat?.on?.misses).toBe(1);
    const third = due(
      { phase: "repeating", repeat: errand({ misses: 2 }) },
      { state: "unreadable" },
    );
    expect(replies(writes(third))[0]?.text).toContain("couldn't be read 3 times in a row");
    // Its time up on a read that failed: said as its end.
    const gone = due({ phase: "repeating", repeat: late }, { state: "unreadable" });
    expect(replies(writes(gone))[0]?.text).toBe(
      "Stopped waiting at Mon 5 Oct, 09:59 UTC: links#12 couldn't be read.",
    );
  });

  it("isn't skipped while the task's PR waits for you", () => {
    const p = due(
      {
        phase: "needs-you",
        prs: ["u"],
        prInfo: { u: { kind: "code", state: "open" } },
        repeat: errand(),
      },
      { state: "done", said: "links#12: 6 checks passed", links: [] },
    );
    expect(replies(writes(p))[0]?.text).toContain("6 checks passed");
  });

  it("the task's own PR's merge fires it in the close's run; the task stays closed", () => {
    const url = "https://github.com/o/shipify/pull/9";
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    const closing = (what: "merged" | "deployed" | "checks", kind = "reminder") =>
      plan(
        snap({
          issue: closed,
          trigger: { kind: "closed" },
          statusId: 5,
          state: ran({
            phase: "needs-you",
            prs: [url],
            // The snapshot reads each PR again: this one merged.
            prInfo: { [url]: { kind: "code", state: "merged" } },
            repeat: errand({ what, repo: "o/shipify", pr: 9 }, kind),
          }),
        }),
        ctx({ mergedPr: { url, title: "The chat" } }),
      );
    const p = closing("merged");
    expect(replies(writes(p)).map((w) => w.text)).toEqual([
      "**Merged:** The chat.",
      "**shipify#9 was merged**.\n\nThen look",
    ]);
    expect(p.do === "box" && p.state).toMatchObject({ repeat: undefined, phase: "done" });
    expect(kinds(writes(p))).not.toContain("reopen");
    // A job runs, with the Merged said first; its answer leaves the task closed and done.
    const job = closing("merged", "agent");
    expect(job.do === "think" && replies(job.writes ?? [])[0]?.text).toBe("**Merged:** The chat.");
    const after = afterThink(
      snap({ issue: closed, statusId: 5, state: job.do === "think" ? job.state : {} }),
      job.do === "think" ? job.state : ({} as TaskState),
      { ...talk, why: "scheduled", fresh: [] },
      r({}),
      meta,
      ctx(),
    );
    expect(after.state.phase).toBe("done");
    // Deployed where no app deploys (Shipify): looked at from the merge on.
    const shipify = closing("deployed");
    expect(shipify.do === "box" && shipify.state.repeat?.next).toBe("2026-10-05T10:30:00.000Z");
    expect(replies(writes(shipify))).toHaveLength(1);
    // Checks: the merge isn't its event, and it waits on.
    const checks = closing("checks");
    expect(checks.do === "box" && checks.state.repeat?.on?.what).toBe("checks");
  });

  it("an app's deploy after the merge fires it with Live or failed", () => {
    const url = "https://github.com/o/spotter/pull/3";
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    const p = plan(
      snap({
        issue: closed,
        trigger: { kind: "closed" },
        statusId: 5,
        state: ran({
          project: "spotter",
          phase: "needs-you",
          prs: [url],
          repeat: errand({ what: "deployed", repo: "o/spotter", pr: 3 }),
        }),
      }),
      ctx({
        merged: { repo: "o/spotter", sha: "abc", since: NOW },
        deploy: { state: "live", url: "https://spotter.app" },
      }),
    );
    expect(replies(writes(p)).map((w) => w.text)[1]).toBe(
      "**spotter#3 is deployed: live**.\n\nThen look",
    );
  });

  it("a close by hand drops it with its label; `stop repeating` cancels it", () => {
    const closed = { ...snap().issue, state: "closed" as const, closedAt: NOW };
    const byHand = plan(
      snap({
        issue: closed,
        trigger: { kind: "closed" },
        statusId: 5,
        state: ran({ phase: "repeating", repeat: errand() }),
      }),
      ctx(),
    );
    expect(byHand.do === "box" && byHand.state.repeat).toBeUndefined();
    expect(writes(byHand)).toContainEqual({ w: "labels", remove: ["waiting"] });
    const stop = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ phase: "repeating", repeat: errand() }),
        said: [said(200, "stop repeating")],
      }),
      ctx(),
    );
    expect(writes(stop)).toContainEqual({ w: "labels", remove: ["waiting"] });
    expect(replies(writes(stop))[0]?.text).toBe("Cancelled: it won't run.");
    // An errand on a task a merge closed fires on the closed task: no reopen.
    const later = due(
      { phase: "done", repeat: errand() },
      { state: "done", said: "links#12: 6 checks passed", links: [] },
      closed,
    );
    expect(replies(writes(later))[0]?.text).toContain("6 checks passed");
    expect(kinds(writes(later))).not.toContain("reopen");
    expect(later.do === "box" && later.state.phase).toBe("done");
  });

  it("its status line says what it waits for, then what, and until when", () => {
    expect(repeatLine(errand(), "UTC")).toBe(
      "**Waiting** for links#12's checks to finish, then a reminder · until Tue 6 Oct, 09:00 UTC",
    );
  });
});

describe("sub-tasks (ADR 0066): split, go, and a part's close", () => {
  const talk: Think = { profile: "talk", why: "comment", notes: [], fresh: [101], web: true };
  const meta = { readOutside: false, touchesWorkflows: false };
  const r = (over: Partial<Result>): Result => ({
    v: 2,
    state: "done",
    text: "Split it.",
    ...over,
  });
  const full = () => ({ ...newState(), ...ran() }) as TaskState;
  const split = [
    { title: "shipify: a new field", brief: "Add the field to the schema." },
    { title: "links: use it", brief: "Turn it on in links.", after: [1] },
  ];
  const part = (n: number, over: Partial<Part> = {}): Part => ({
    number: n,
    title: `links: part ${n}`,
    state: "open",
    labels: ["sub-task"],
    blockedBy: [],
    ...over,
  });
  const family = (parts: Part[], labels: string[] = []): Family => ({
    parent: { number: 12, title: "do it in parts", body: "The goal.", state: "open", labels },
    parts,
  });
  // #20 merged, #21 ready, #22 waits for #21, #23 waits for #20 and #21, #24 runs.
  const parts = () => [
    part(20, { state: "closed", reason: "completed", pr: "https://github.com/o/links/pull/7" }),
    part(21),
    part(22, { blockedBy: [{ number: 21, state: "open" }] }),
    part(23, {
      blockedBy: [
        { number: 20, state: "closed", reason: "completed" },
        { number: 21, state: "open" },
      ],
    }),
    part(24, { labels: ["sub-task", "working"] }),
  ];
  const parent = (words: string, labels: string[] = []) =>
    snap({
      trigger: { kind: "comment" },
      statusId: 5,
      state: ran(),
      said: [said(101, words)],
      issue: { ...snap().issue, labels },
      family: family(parts(), labels),
    });

  it("lists a split for your yes, alone, with each title and brief, and its own code", () => {
    const d = afterThink(
      snap({ statusId: 5, state: ran() }),
      full(),
      talk,
      r({ split }),
      meta,
      ctx(),
    );
    expect(d.state.pending.split).toEqual(split);
    expect(d.state.phase).toBe("needs-you");
    const reply = replies(d.writes)[0];
    expect(reply?.list).toBe(listCode([], [], split));
    expect(reply?.text).toContain(LIST_HEAD);
    expect(reply?.text).toContain(
      "Open the sub-task `links: use it` (after 1): Turn it on in links.",
    );
    // A split's code isn't a list of calls' code: a Yes under another list counts for nothing.
    expect(listCode([], [], split)).not.toBe(listCode([], []));
  });

  it("makes nothing else a split's answer asked for, keeping a PR's commits on the branch", () => {
    const work: Think = { ...talk, profile: "work", project: "spotter" };
    const d = afterThink(
      snap({ statusId: 5, state: ran() }),
      full(),
      work,
      r({
        split,
        pr: { kind: "closes", title: "x", body: "y" },
        calls: [{ tool: "notion", name: "update_page", args: { id: "1" } }],
      }),
      { ...meta, commits: true },
      ctx(),
    );
    expect(d.writes.filter((w) => w.w === "push")).toEqual([
      expect.objectContaining({ open: false, quiet: true }),
    ]);
    expect(d.state.pending.calls).toBeUndefined();
    expect(replies(d.writes)[0]?.text).toContain("A split comes alone");
  });

  it("lists no split from a part, a read run, a task whose PR would close it first, or with a wrong `after`", () => {
    const st = full();
    const onPart = afterThink(
      snap({ n: 21, statusId: 5, state: ran(), family: family(parts()) }),
      st,
      talk,
      r({ split }),
      meta,
      ctx(),
    );
    expect(onPart.state.pending.split).toBeUndefined();
    expect(replies(onPart.writes)[0]?.text).toContain("A sub-task can't split");
    const reading = afterThink(
      snap({ state: ran() }),
      st,
      { ...talk, profile: "read", web: false },
      r({ split }),
      meta,
      ctx(),
    );
    expect(replies(reading.writes)[0]?.text).toContain("Left out: a split");
    const url = "https://github.com/o/spotter/pull/3";
    const withPr = {
      ...st,
      prs: [url],
      prInfo: { [url]: { kind: "code" as const, state: "open" as const } },
    };
    const prOpen = afterThink(snap({ state: withPr }), withPr, talk, r({ split }), meta, ctx());
    expect(prOpen.state.pending.split).toBeUndefined();
    expect(replies(prOpen.writes)[0]?.text).toContain("Merge or close that PR first");
    const ahead = afterThink(
      snap({ state: ran() }),
      st,
      talk,
      r({ split: [{ ...split[0], after: [2] }, split[1]] as typeof split }),
      meta,
      ctx(),
    );
    expect(replies(ahead.writes)[0]?.text).toContain(
      "entry 1 waits for entry 2, which isn't before it",
    );
    // A project's own thread (ADR 0069): it's never a split's parent, so its parts could never start.
    const project = { number: 12, name: "games", brief: "", repos: [], state: "open" as const };
    const own = afterThink(snap({ state: ran(), project }), st, talk, r({ split }), meta, ctx());
    expect(own.state.pending.split).toBeUndefined();
    expect(replies(own.writes)[0]?.text).toContain("A project's own thread doesn't split");
  });

  it("hands a run's `pages` to the box to write; a read run's, or another account's, none (ADR 0069)", () => {
    const project = { number: 40, name: "games", brief: "", repos: [], state: "open" as const };
    const pages = [{ page: "games", file: "games.md" }];
    const of = (think: Think, m = meta) =>
      afterThink(snap({ state: ran(), project }), full(), think, r({ pages }), m, ctx());
    expect(of(talk).writes).toContainEqual({
      w: "pages",
      pages,
      project: "games",
      outside: false,
      chat: 12,
    });
    // With the time its turn read the pages (ADR 0070): a page changed after it is left as it is.
    const at = { ...meta, pagesAt: NOW };
    expect(of(talk, at).writes).toContainEqual(expect.objectContaining({ w: "pages", since: NOW }));
    // A read run holds a repo outside your account: what it read is someone else's words.
    const reading = of({ ...talk, profile: "read", web: false }, { ...meta, readOutside: true });
    expect(reading.writes.some((w) => w.w === "pages")).toBe(false);
    expect(replies(reading.writes)[0]?.text).toContain("Left out: pages");
    expect(of({ ...talk, account: "acme" }).writes.some((w) => w.w === "pages")).toBe(false);
    // A closed project is read-only: its pages wait until it's reopened, and the reply says so.
    const shut = afterThink(
      snap({ state: ran(), project: { ...project, state: "closed" } }),
      full(),
      talk,
      r({ pages }),
      meta,
      ctx(),
    );
    expect(shut.writes.some((w) => w.w === "pages")).toBe(false);
    expect(replies(shut.writes)[0]?.text).toContain(
      "(Left out: pages (games is closed · #40: reopen it first).)",
    );
  });

  it("opens the parts on your yes, each naming its parent, and starts the ready ones (ADR 0080)", () => {
    const st = ran({ phase: "needs-you", pending: { split, list: { post: 90, at: NOW } } });
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: st,
        said: [said(101, `yes ${listCode([], [], split)}`)],
      }),
      ctx(),
    );
    // The parent waits for its parts, never closed for quiet.
    expect(p.do === "box" && p.state.phase).toBe("answered");
    expect(p.do === "box" && p.state.closes).toBeUndefined();
    expect(p.do === "box" && p.state.pending.split).toBeUndefined();
    expect(writes(p)).toContainEqual({
      w: "split",
      parts: [
        {
          title: "shipify: a new field",
          body: "Part of #12\n\nAdd the field to the schema.",
          after: [],
          waits: [],
        },
        {
          title: "links: use it",
          body: "Part of #12\n\nTurn it on in links.",
          after: [0],
          waits: [],
        },
      ],
      // The first starts with the yes; the second when the first merges.
      start: [0],
    });
    // `no` drops it; other words keep it (ADR 0080), and the run sees it.
    const no = plan(
      snap({ trigger: { kind: "comment" }, statusId: 5, state: st, said: [said(101, "no")] }),
      ctx(),
    );
    expect(kinds(writes(no))).not.toContain("split");
    const words = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: st,
        said: [said(101, "make it three parts")],
      }),
      ctx(),
    );
    expect(words.do).toBe("think");
    expect(words.state?.pending.split).toEqual(split);
    // A day late, or edited, it opens nothing.
    const late = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran({ pending: { split, list: { post: 90, at: "2026-10-03T10:00:00.000Z" } } }),
        said: [said(101, "yes")],
      }),
      ctx(),
    );
    expect(kinds(writes(late))).not.toContain("split");
    const edited = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: st,
        said: [said(101, "yes", { edited: true })],
      }),
      ctx(),
    );
    expect(kinds(writes(edited))).not.toContain("split");
  });

  it("gives each part the parent's pick as its `use` line, unless its brief names one", () => {
    const use = { agent: "claude", model: "opus", effort: "high", label: "Opus · High" };
    const own = [
      split[0],
      { ...split[1], brief: "Turn it on in links.\nuse claude sonnet" },
    ] as typeof split;
    const st = ran({
      use,
      phase: "needs-you",
      pending: { split: own, list: { post: 90, at: NOW } },
    });
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: st,
        said: [said(101, `yes ${listCode([], [], own)}`)],
      }),
      ctx(),
    );
    const made = writes(p).find((w) => w.w === "split");
    expect(made?.w === "split" && made.parts.map((x) => x.body)).toEqual([
      "Part of #12\n\nAdd the field to the schema.\n\nuse claude opus high",
      "Part of #12\n\nTurn it on in links.\nuse claude sonnet",
    ]);
  });

  it("`go` on the parent starts every ready part, says what waits and why, and never closes for quiet", () => {
    const p = plan(parent("go"), ctx());
    expect(writes(p)).toContainEqual({ w: "labels", add: ["started"] });
    expect(writes(p).filter((w) => w.w === "start")).toEqual([{ w: "start", n: 21 }]);
    const text = replies(writes(p))[0]?.text ?? "";
    expect(text).toContain("Started #21.");
    expect(text).toContain("#24 ran already.");
    expect(text).toContain("#22 waits for #21.");
    expect(text).toContain("#23 waits for #21.");
    expect(p.do === "box" && p.state.phase).toBe("answered");
    expect(p.do === "box" && p.state.closes).toBeUndefined();
  });

  it("`go #n` starts that part now, saying what it skipped; and refuses one that isn't a part, closed or ran", () => {
    const one = plan(parent("go #22"), ctx());
    expect(writes(one).filter((w) => w.w === "start")).toEqual([{ w: "start", n: 22 }]);
    expect(writes(one)).not.toContainEqual({ w: "labels", add: ["started"] });
    expect(replies(writes(one))[0]?.text).toBe("#22 started. It waited for #21, which isn't done.");
    for (const [n, says] of [
      [99, "#99 isn't a part of this task"],
      [20, "#20 is closed"],
      [24, "#24 has run already"],
    ] as const) {
      const p = plan(parent(`go #${n}`), ctx());
      expect(kinds(writes(p))).not.toContain("start");
      expect(replies(writes(p))[0]?.text).toContain(says);
    }
    // On a task with no parts.
    const none = plan(
      snap({ trigger: { kind: "comment" }, statusId: 5, state: ran(), said: [said(101, "go #5")] }),
      ctx(),
    );
    expect(replies(writes(none))[0]?.text).toContain("#5 isn't a part of this task");
  });

  it("`stop` on the parent starts no more parts, and `go` carries on", () => {
    const p = plan(parent("stop", ["started"]), ctx());
    expect(writes(p)).toContainEqual({ w: "labels", remove: ["started"] });
    expect(replies(writes(p))[0]?.text).toContain(
      "No more parts start. #24 works on and finishes.",
    );
    expect(p.do === "box" && p.state.phase).toBe("needs-you");
  });

  it("says which parts wait for each other, and starts none of them", () => {
    const loop = snap({
      trigger: { kind: "comment" },
      statusId: 5,
      state: ran(),
      said: [said(101, "go")],
      family: family([
        part(30, { blockedBy: [{ number: 31, state: "open" }] }),
        part(31, { blockedBy: [{ number: 30, state: "open" }] }),
      ]),
    });
    const p = plan(loop, ctx());
    expect(kinds(writes(p))).not.toContain("start");
    expect(replies(writes(p))[0]?.text).toContain("#30 and #31 wait for each other");
  });

  it("`go` on a task whose parts are all closed is as before: the doc's build", () => {
    const p = plan(
      snap({
        trigger: { kind: "comment" },
        statusId: 5,
        state: ran(),
        said: [said(101, "go")],
        family: family([part(20, { state: "closed", reason: "completed" })]),
      }),
      ctx(),
    );
    expect(replies(writes(p))[0]?.text).toBe("Merge the change doc's PR first; then say `go`.");
  });

  describe("a part's close, in its own run with no agent", () => {
    const url = "https://github.com/o/links/pull/9";
    const closedPart = (n: number, reason: string, fam: Family, over: Partial<Snapshot> = {}) =>
      snap({
        n,
        trigger: { kind: "closed" },
        statusId: 5,
        state: ran({
          phase: "needs-you",
          prs: [url],
          prInfo: { [url]: { kind: "code", state: "merged" } },
        }),
        issue: {
          ...snap().issue,
          title: `links: part ${n}`,
          state: "closed",
          stateReason: reason,
          closedAt: NOW,
          labels: ["sub-task"],
          author: "run",
        },
        family: fam,
        ...over,
      });
    const merged = { mergedPr: { url, title: "Part 21" } };

    it("starts each part that waited only for it, after your `go`", () => {
      const p = plan(closedPart(21, "completed", family(parts(), ["started"])), ctx(merged));
      expect(replies(writes(p))[0]?.text).toContain("**Merged:**");
      // #22 waited only for #21; #23 for #20 (merged) and #21.
      expect(writes(p).filter((w) => w.w === "start")).toEqual([
        { w: "start", n: 22 },
        { w: "start", n: 23 },
      ]);
      // Before your `go`, nothing starts.
      const before = plan(closedPart(21, "completed", family(parts())), ctx(merged));
      expect(kinds(writes(before))).not.toContain("start");
    });

    it("never starts one that waits for another open part too", () => {
      const fam = family(
        [
          part(21),
          part(25),
          part(26, {
            blockedBy: [
              { number: 21, state: "open" },
              { number: 25, state: "open" },
            ],
          }),
        ],
        ["started"],
      );
      expect(kinds(writes(plan(closedPart(21, "completed", fam), ctx(merged))))).not.toContain(
        "start",
      );
    });

    it("a dropped part starts nothing, and tells the parent once what waits for it", () => {
      const p = plan(closedPart(21, "not_planned", family(parts(), ["started"])), ctx());
      expect(kinds(writes(p))).not.toContain("start");
      const tell = writes(p).find((w) => w.w === "tell");
      expect(tell).toMatchObject({ n: 12, kind: "needs-you", step: "part-dropped-21" });
      expect(tell?.w === "tell" && tell.text).toContain("`go #22` or `go #23` starts one anyway");
      // Nothing waits for it: nothing to tell.
      const alone = plan(closedPart(24, "not_planned", family(parts(), ["started"])), ctx());
      expect(kinds(writes(alone))).not.toContain("tell");
    });

    it("the last part's close tells the parent and closes it", () => {
      const fam = family(
        [
          part(20, {
            state: "closed",
            reason: "completed",
            pr: "https://github.com/o/links/pull/7",
          }),
          part(21),
          part(22, { state: "closed", reason: "not_planned" }),
        ],
        ["started"],
      );
      const p = plan(closedPart(21, "completed", fam), ctx(merged));
      const tell = writes(p).find((w) => w.w === "tell");
      expect(tell).toMatchObject({ n: 12, close: true });
      // One report at the end (ADR 0080): each part by its title, with its PR.
      expect(tell?.w === "tell" && tell.text).toBe(
        [
          "All 3 sub-tasks are closed, so this task closes with them:",
          "",
          "- #20 `links: part 20`: merged (PR #7)",
          "- #21 `links: part 21`: merged (PR #9)",
          "- #22 `links: part 22`: dropped",
        ].join("\n"),
      );
    });

    it("does nothing for a closed parent, nor for a close already handled", () => {
      const fam = family(parts(), ["started"]);
      const gone = plan(
        closedPart(21, "completed", { ...fam, parent: { ...fam.parent, state: "closed" } }),
        ctx(merged),
      );
      expect(kinds(writes(gone))).not.toContain("start");
      const again = plan(
        closedPart(21, "completed", fam, {
          state: { ...newState(), ...ran({ phase: "done" }) } as TaskState,
        }),
        ctx(merged),
      );
      expect(kinds(writes(again))).not.toContain("start");
    });

    it("a part closed with `close` counts as done", () => {
      const p = plan(
        snap({
          n: 21,
          trigger: { kind: "comment" },
          statusId: 5,
          state: ran(),
          said: [said(101, "close")],
          issue: { ...snap().issue, labels: ["sub-task"], author: "run" },
          family: family(parts(), ["started"]),
        }),
        ctx(),
      );
      expect(writes(p)).toContainEqual({ w: "close", reason: "completed" });
      expect(writes(p).filter((w) => w.w === "start")).toEqual([
        { w: "start", n: 22 },
        { w: "start", n: 23 },
      ]);
    });

    it("a part the door closed, its `close` written as words: that word's run starts what waited, when the close's own run was replaced", () => {
      const p = plan(
        closedPart(21, "completed", family(parts(), ["started"]), {
          trigger: { kind: "comment" },
          said: [said(101, "close", { at: NOW })],
        }),
        ctx(),
      );
      expect(writes(p).filter((w) => w.w === "start")).toEqual([
        { w: "start", n: 22 },
        { w: "start", n: 23 },
      ]);
      expect(p.do === "box" && p.state.phase).toBe("done");
    });

    it("a part its own deploy closed (a new project's first push) starts what waited for it", () => {
      const p = plan(
        snap({
          n: 21,
          trigger: { kind: "dispatch", job: "run" },
          statusId: 5,
          state: ran({
            project: "links",
            phase: "needs-you",
            deploy: { repo: "o/links", sha: "abc", production: true, staging: false, since: NOW },
          }),
          issue: { ...snap().issue, labels: ["sub-task"], author: "run" },
          family: family(parts(), ["started"]),
        }),
        ctx({ deploy: { state: "live", url: "https://links.app" } }),
      );
      expect(writes(p)).toContainEqual({ w: "close", reason: "completed" });
      expect(writes(p).filter((w) => w.w === "start")).toEqual([
        { w: "start", n: 22 },
        { w: "start", n: 23 },
      ]);
    });

    it("a part a quiet day closed: its run, started by the due run, starts what waited for it", () => {
      const p = plan(
        closedPart(21, "completed", family(parts(), ["started"]), {
          trigger: { kind: "dispatch", job: "run" },
          state: { ...newState(), ...ran({ phase: "answered", closes: NOW }) } as TaskState,
        }),
        ctx(),
      );
      expect(replies(writes(p))).toHaveLength(0);
      expect(writes(p).filter((w) => w.w === "start")).toEqual([
        { w: "start", n: 22 },
        { w: "start", n: 23 },
      ]);
    });

    // A task first (ADR 0075): #30 is a fix on main that #12 waits for.
    const firstOf = (n: number, labels = ["sub-task", "first"]) =>
      part(n, { title: "shipify: the fix", labels });
    const fixFor12 =
      "Part of #12\n\nFirst for #12: that task waits for this one, a fix on main.\n\nFix it.";

    // One opened since (ADR 0080) says its task carries on by itself.
    const carriesFor12 =
      "Part of #12\n\nFirst for #12: that task carries on by itself when this one merges.\n\nFix it.";
    const closedFirst = (reason: string, fam: Family, body = carriesFor12) =>
      closedPart(30, reason, fam, {
        issue: { ...closedPart(30, reason, fam).issue, body, labels: ["sub-task", "first"] },
      });

    it("a task first's merge starts the task that waits for it, its stay let go; no word of yours (ADR 0080)", () => {
      const p = plan(closedFirst("completed", family([firstOf(30)])), ctx(merged));
      expect(writes(p).filter((w) => w.w === "start" || w.w === "tell")).toEqual([
        { w: "start", n: 12 },
      ]);
      // Closed as done by hand counts as done too; a stay on #12 leaves first.
      const staying = family([firstOf(30)], ["staying"]);
      expect(
        writes(plan(closedFirst("completed", staying), ctx())).find((w) => w.w === "start"),
      ).toEqual({ w: "start", n: 12, unstay: true });
      // Dropped: told, and your words decide.
      expect(
        writes(plan(closedFirst("not_planned", family([firstOf(30)])), ctx())).find(
          (w) => w.w === "tell",
        ),
      ).toMatchObject({
        n: 12,
        text: "#30 was closed without a merge, and this task still needs its fix.",
      });
      // The task it was for closed already: nothing is told, and nothing starts.
      const shut = family([firstOf(30)]);
      const closedFor = { ...shut, parent: { ...shut.parent, state: "closed" as const } };
      expect(
        writes(plan(closedFirst("completed", closedFor), ctx(merged))).filter(
          (w) => w.w === "start" || w.w === "tell",
        ),
      ).toEqual([]);
    });

    it("a task first opened before ADR 0080: its merge tells the task that waits for it, which stays open; closed without one, says so", () => {
      const fam = family([firstOf(30)]);
      const asFirst = (reason: string) =>
        closedPart(30, reason, fam, {
          issue: {
            ...closedPart(30, reason, fam).issue,
            body: fixFor12,
            labels: ["sub-task", "first"],
          },
        });
      const p = plan(asFirst("completed"), ctx(merged));
      const tells = writes(p).filter((w) => w.w === "tell");
      expect(tells).toEqual([
        expect.objectContaining({
          n: 12,
          kind: "needs-you",
          text: "#30 merged, so this task can go on: say `continue`.",
          step: "first-closed-30",
        }),
      ]);
      expect(tells[0]?.w === "tell" && tells[0].close).toBeUndefined();
      // Closed as done by hand: no merge to name.
      expect(writes(plan(asFirst("completed"), ctx())).find((w) => w.w === "tell")).toMatchObject({
        text: "#30 was closed as done, so this task can go on: say `continue`.",
      });
      const dropped = plan(asFirst("not_planned"), ctx());
      expect(writes(dropped).find((w) => w.w === "tell")).toMatchObject({
        n: 12,
        text: "#30 was closed without a merge, and this task still needs its fix.",
      });
    });
  });

  describe("a task first (ADR 0075): listed alone, opened and started on your yes", () => {
    const first = { title: "shipify: let the check through", brief: "Fix the check on main." };

    it("lists it alone, with its own code; its yes opens it under this task, blocked by it, with your pick", () => {
      const work: Think = { ...talk, profile: "work", project: "spotter" };
      const d = afterThink(
        snap({ statusId: 5, state: ran() }),
        full(),
        work,
        r({ first, pr: { kind: "closes", title: "x", body: "y" } }),
        { ...meta, commits: true },
        ctx(),
      );
      expect(d.state.pending.first).toEqual(first);
      expect(d.state.phase).toBe("needs-you");
      const reply = replies(d.writes)[0];
      expect(reply?.list).toBe(listCode([], [], [], [], [{ first }]));
      expect(reply?.text).toContain(
        "1. Open and start `shipify: let the check through` first; this task waits for it, and carries on by itself when it merges: Fix the check on main.",
      );
      expect(reply?.text).toContain("A task first comes alone");
      // Its PR's commits are kept on the branch, as a split's are; with no PR, whatever its state.
      expect(d.writes.filter((w) => w.w === "push")).toEqual([
        expect.objectContaining({ open: false, quiet: true }),
      ]);
      const done = afterThink(
        snap({ statusId: 5, state: ran() }),
        full(),
        work,
        r({ first }),
        { ...meta, commits: true },
        ctx(),
      );
      expect(done.writes.filter((w) => w.w === "push")).toEqual([
        expect.objectContaining({ open: false, quiet: true }),
      ]);
      const yes = plan(
        snap({
          trigger: { kind: "comment" },
          statusId: 5,
          state: {
            ...d.state,
            reply: 900,
            use: { agent: "claude", model: "opus", label: "Opus" },
            pending: { ...d.state.pending, list: { post: 900, at: NOW } },
          },
          said: [said(901, `yes ${reply?.list}`)],
        }),
        ctx(),
      );
      expect(writes(yes).find((w) => w.w === "first")).toEqual({
        w: "first",
        parent: 12,
        part: {
          title: "shipify: let the check through",
          body: "Part of #12\n\nFirst for #12: that task carries on by itself when this one merges.\n\nFix the check on main.\n\nuse claude opus",
          after: [],
          waits: [],
          blocks: 12,
        },
      });
      expect(yes.do === "box" && yes.state.phase).toBe("needs-you");
    });

    it("from a part, it's opened beside it, under the same parent; never from a read run or a project's thread", () => {
      const fam = family([part(21)]);
      const yes = plan(
        snap({
          n: 21,
          trigger: { kind: "comment" },
          statusId: 5,
          state: {
            ...full(),
            reply: 900,
            pending: { first, list: { post: 900, at: NOW } },
          } as TaskState,
          said: [said(901, "yes")],
          issue: { ...snap().issue, labels: ["sub-task"], author: "run" },
          family: fam,
        }),
        ctx(),
      );
      expect(writes(yes).find((w) => w.w === "first")).toMatchObject({
        parent: 12,
        part: { blocks: 21, body: expect.stringContaining("First for #21:") },
      });
      const reading = afterThink(
        snap({ state: ran() }),
        full(),
        { ...talk, profile: "read", web: false },
        r({ first }),
        meta,
        ctx(),
      );
      expect(reading.state.pending.first).toBeUndefined();
    });

    it("leaves `go` and its PR as on a task with no parts", () => {
      const fam = family([part(30, { labels: ["sub-task", "first", "working"] })]);
      const work: Think = { ...talk, profile: "work", project: "spotter" };
      const d = afterThink(
        snap({ statusId: 5, state: ran(), family: fam }),
        full(),
        work,
        r({ pr: { kind: "closes", title: "x", body: "y" } }),
        { ...meta, commits: true },
        ctx(),
      );
      expect(d.writes.find((w) => w.w === "push")).toMatchObject({ kind: "closes" });
      expect(familyLines({ n: 12, family: fam })[0]).toBe("## Its tasks first");
    });

    it("isn't listed again while one with its title is open: the task waits for that one (ADR 0080)", () => {
      const fam = family([
        part(30, { title: first.title, labels: ["sub-task", "first", "working"] }),
      ]);
      const d = afterThink(
        snap({ statusId: 5, state: ran(), family: fam }),
        full(),
        talk,
        r({ first }),
        meta,
        ctx(),
      );
      expect(d.state.pending.first).toBeUndefined();
      expect(d.state.waits).toEqual([30]);
      expect(replies(d.writes)[0]?.text).toContain(
        "#30 is open already, so it isn't listed again: this task carries on by itself when it merges.",
      );
    });
  });

  describe("separate work and your words passed on (ADR 0080)", () => {
    const work: Think = { ...talk, profile: "work", project: "spotter" };
    const separate = {
      title: "shipify: a fix found here",
      brief: "Fix the reader.",
      separate: true,
    };
    const yes = (state: TaskState, family?: Family) =>
      plan(
        snap({
          trigger: { kind: "comment" },
          statusId: 5,
          state: {
            ...state,
            reply: 900,
            pending: { ...state.pending, list: { post: 900, at: NOW } },
          },
          said: [said(901, "yes")],
          ...(family ? { family } : {}),
        }),
        ctx(),
      );

    it("comes beside the run's PR, and nothing waits for it", () => {
      const d = afterThink(
        snap({ statusId: 5, state: ran() }),
        full(),
        work,
        r({ first: separate, pr: { kind: "closes", title: "x", body: "y" } }),
        { ...meta, commits: true },
        ctx(),
      );
      expect(d.writes.find((w) => w.w === "push")).toMatchObject({ kind: "closes" });
      expect(d.state.pending.first).toEqual(separate);
      const text = replies(d.writes)[0]?.text ?? "";
      expect(text).toContain(
        "1. Open and start `shipify: a fix found here` as a task of its own; this task doesn't wait for it: Fix the reader.",
      );
      expect(text).not.toContain("comes alone");
    });

    it("opens as a chat of its own, or of the project this task is in, never a split's part", () => {
      const p = yes({ ...full(), pending: { first: separate } } as TaskState);
      expect(writes(p).find((w) => w.w === "separate")).toEqual({
        w: "separate",
        part: {
          title: "shipify: a fix found here",
          body: "From #12: opened there; that task doesn't wait for this one.\n\nFix the reader.",
          after: [],
          waits: [],
        },
      });
      expect(kinds(writes(p))).not.toContain("first");
      // A part of a split in a project: in that project, not under the split.
      const inProject: Family = {
        ...family([part(12)]),
        parent: { number: 3, title: "split", body: "", state: "open", labels: [] },
        above: {
          number: 50,
          title: "Project: games",
          body: "",
          state: "open",
          labels: ["project"],
        },
      };
      expect(
        writes(yes({ ...full(), pending: { first: separate } } as TaskState, inProject)).find(
          (w) => w.w === "separate",
        ),
      ).toMatchObject({
        project: 50,
        part: { body: expect.stringMatching(/^Part of #50\n\nFrom #12: opened there;/) },
      });
    });

    it("your words about a related task go there as you wrote them; never to one that isn't", () => {
      const fam = family([part(21)]);
      const d = afterThink(
        snap({ statusId: 5, state: ran(), family: fam, said: [said(101, "also make #21 faster")] }),
        full(),
        talk,
        r({ pass: [21, 99] }),
        meta,
        ctx(),
      );
      expect(d.writes.filter((w) => w.w === "pass")).toEqual([
        {
          w: "pass",
          n: 21,
          words: [{ id: 101, at: said(101, "x").at, text: "also make #21 faster" }],
        },
      ]);
      expect(replies(d.writes)[0]?.text).toContain(
        "your words passed to #99 (it isn't related to this task)",
      );
    });

    it("words passed here are yours to read, never a fixed word: a passed `yes` approves nothing", () => {
      const p = plan(
        snap({
          trigger: { kind: "comment" },
          statusId: 5,
          state: ran({ pending: { first: separate, list: { post: 100, at: NOW } } }),
          said: [said(101, "yes", { author: "passed" })],
        }),
        ctx(),
      );
      expect(p.do).toBe("think");
      expect(p.state?.pending.first).toEqual(separate);
      expect(kinds(writes(p))).not.toContain("separate");
    });
  });

  it("a part's first run the box started is a sub-task's, which doesn't stay; a second start does nothing", () => {
    const first = snap({
      n: 21,
      trigger: { kind: "dispatch", job: "run" },
      issue: {
        ...snap().issue,
        title: "links: part 21",
        labels: ["sub-task"],
        author: "run",
        body: "Part of #12\n\nDo it.",
      },
      parsed: { kind: "app", project: "links", ask: "part 21" },
      family: family(parts()),
    });
    const p = plan(first, ctx());
    expect(p.do === "think" && p.think.why).toBe("sub-task");
    expect(p.do === "think" && p.think.profile).toBe("work");
    const d = { writes: [], state: full(), needs: {} };
    expect(staysAfter(first, p, d, { ...meta, session: "s1" }, 20)).toBe(false);
    // It ran: its state label says so, as the box reads it.
    const second = plan(
      {
        ...first,
        statusId: 5,
        state: full(),
        issue: { ...first.issue, labels: ["sub-task", "answered"] },
      },
      ctx(),
    );
    expect(second.do).toBe("nothing");
  });

  it("a parent's answer never closes it for quiet, and its PR is part-of", () => {
    const work: Think = { ...talk, profile: "work", project: "spotter" };
    const s = snap({ statusId: 5, state: ran(), family: family(parts()) });
    const done = afterThink(s, full(), talk, r({}), meta, ctx());
    expect(done.state.phase).toBe("answered");
    expect(done.state.closes).toBeUndefined();
    const pr = afterThink(
      s,
      full(),
      work,
      r({ pr: { kind: "closes", title: "x", body: "y" } }),
      { ...meta, commits: true },
      ctx(),
    );
    expect(pr.writes.find((w) => w.w === "push")).toMatchObject({ kind: "part-of" });
  });

  it("an answered task stays open; only an answered part closes a quiet day later (ADR 0069)", () => {
    const task = afterThink(snap({ statusId: 5, state: ran() }), full(), talk, r({}), meta, ctx());
    expect(task.state.phase).toBe("answered");
    expect(task.state.closes).toBeUndefined();
    const part = snap({
      n: 22,
      statusId: 5,
      state: ran(),
      issue: { ...snap().issue, labels: ["sub-task"], author: "run" },
      family: family(parts()),
    });
    const done = afterThink(part, full(), talk, r({}), meta, ctx());
    expect(done.state.phase).toBe("answered");
    expect(done.state.closes).toBe(new Date(Date.parse(NOW) + 24 * 3600_000).toISOString());
  });

  it("a part's prompt has its parent's goal and its siblings; a parent's, its parts", () => {
    const lines = familyLines({ n: 22, family: family(parts()) }).join("\n");
    expect(lines).toContain("## Part of #12: do it in parts");
    expect(lines).toContain("> The goal.");
    expect(lines).toContain("- #20 `links: part 20`: merged (PR #7)");
    expect(lines).toContain("- #22 `links: part 22`: **this one**");
    expect(lines).toContain("- #23 `links: part 23`: waits for #21");
    expect(lines).toContain("- #24 `links: part 24`: working");
    const mine = familyLines({ n: 12, family: family(parts()) }).join("\n");
    expect(mine).toContain("## Its sub-tasks");
    expect(mine).toContain("- #21 `links: part 21`: ready");
  });

  it("says the opened parts, the ones your yes started, and when the rest start (ADR 0080)", () => {
    expect(
      openedText(
        [
          { title: "a", body: "", after: [], waits: [] },
          { title: "b", body: "", after: [0], waits: [] },
          { title: "c", body: "", after: [], waits: [7] },
        ],
        [30, 31, 32],
        [0],
      ),
    ).toBe(
      "Opened #30, #31 and #32 as sub-tasks of this task, and started #30. #31 starts when #30 merges. #32 starts when #7 merges. `stop` starts no more.",
    );
  });
});

describe("sub-tasks (ADR 0066): a part that waits starts by the box or your `go`, not your other words", () => {
  const WAITS =
    "#21 waits for #20, so it hasn't started. It starts when #20 merges, and its run reads your words. Say `go` here to start it now.";
  // #21, a part no run has started, waits for #20 (open, or merged), under #12.
  const family = (blocker: "open" | "merged", parent = ["started"]): Family => {
    const b =
      blocker === "open"
        ? { state: "open" as const }
        : { state: "closed" as const, reason: "completed" };
    return {
      parent: {
        number: 12,
        title: "do it in parts",
        body: "The goal.",
        state: "open",
        labels: parent,
      },
      parts: [
        {
          number: 20,
          title: "links: part 20",
          labels: ["sub-task", "answered"],
          blockedBy: [],
          ...b,
        },
        {
          number: 21,
          title: "links: part 21",
          state: "open",
          labels: ["sub-task"],
          blockedBy: [{ number: 20, ...b }],
        },
      ],
    };
  };
  const onPart = (
    over: Omit<Partial<Snapshot>, "state"> & { state?: Partial<TaskState> } = {},
  ): Snapshot =>
    snap({
      n: 21,
      trigger: { kind: "comment" },
      issue: {
        ...snap().issue,
        title: "links: part 21",
        labels: ["sub-task"],
        author: "run",
        body: "Part of #12\n\nDo it.",
      },
      parsed: { kind: "app", project: "links", ask: "part 21" },
      family: family("open"),
      said: [said(101, "make the button blue too")],
      ...over,
    });

  it("your words on it get one reply from the box, and it waits on, still to start", () => {
    const p = plan(onPart(), ctx());
    expect(p.do).toBe("box");
    expect(replies(writes(p)).map((r) => r.text)).toEqual([WAITS]);
    expect(kinds(writes(p))).not.toContain("start");
    // No state label: the box still starts it when #20 merges.
    expect(p.state?.phase).toBe("waiting");
    // An edit of its words, and words again after that reply, are the same.
    const edit = plan(onPart({ trigger: { kind: "edited" }, said: [] }), ctx());
    expect(replies(writes(edit)).map((r) => r.text)).toEqual([WAITS]);
    const again = plan(
      onPart({ statusId: 5, state: ran({ seen: 101 }), said: [said(101, "x"), said(102, "y")] }),
      ctx(),
    );
    expect(replies(writes(again)).map((r) => r.text)).toEqual([WAITS]);
    // Before the parent's `go`, a merge starts nothing: the reply says what starts it.
    const before = plan(onPart({ family: family("open", []) }), ctx());
    expect(replies(writes(before))[0]?.text).toBe(
      "#21 waits for #20, so it hasn't started. Once #20 merges, `go` on #12 starts it, and its run reads your words. Say `go` here to start it now.",
    );
  });

  it("`go` there starts it now, and its run says what it skipped", () => {
    const p = plan(onPart({ said: [said(101, "go")] }), ctx());
    expect(p.do === "think" && p.think.why).toBe("sub-task");
    expect(p.do === "think" && p.think.profile).toBe("work");
    expect(p.do === "think" && p.think.notes).toContain(
      "It waited for #20, which isn't done: the owner's `go` here started it anyway. Say so in your reply.",
    );
    // A ready part that hasn't started starts on `go` too, with nothing skipped.
    const ready = plan(onPart({ said: [said(101, "go")], family: family("merged", []) }), ctx());
    expect(ready.do === "think" && ready.think.why).toBe("sub-task");
    expect(ready.do === "think" && ready.think.notes.join(" ")).not.toContain("It waited");
  });

  it("the box's start thinks, its words since the box's replies its run's to read", () => {
    // `go #21` on the parent (it still waits), after the box answered the owner's words on it.
    const start = onPart({
      trigger: { kind: "dispatch", job: "run" },
      statusId: 5,
      state: ran({ seen: 101 }),
      said: [said(101, "make the button blue too")],
    });
    const p = plan(start, ctx());
    expect(p.do === "think" && p.think.why).toBe("sub-task");
    expect(p.do === "think" && p.think.notes).toContain(
      "The owner wrote on this part before it started, and no agent has read those words: they are in the conversation, and are for this run too.",
    );
    // A setting the box answered (`use opus`) leaves it to start, with that pick.
    const set = plan(
      onPart({
        trigger: { kind: "dispatch", job: "run" },
        statusId: 5,
        state: ran({ seen: 101, use: { agent: "claude", model: "opus", label: "Opus" } }),
        said: [said(101, "use opus")],
        family: family("merged"),
      }),
      ctx(),
    );
    expect(set.do === "think" && set.think.why).toBe("sub-task");
    expect(set.state?.use?.model).toBe("opus");
  });

  it("a ready part, one that ran, `stop`, `close` and settings are as before", () => {
    // Ready: your words start it, as on any task.
    const ready = plan(onPart({ family: family("merged") }), ctx());
    expect(ready.do === "think" && ready.think.why).toBe("new");
    // It ran (its state label, or a run on its status): your words carry it on, whatever it waits for.
    const labelled = onPart({ statusId: 5, state: ran() });
    labelled.issue.labels = ["sub-task", "answered"];
    expect(plan(labelled, ctx()).do).toBe("think");
    const reopened = plan(onPart({ statusId: 5, state: ran({ ran: 1 }) }), ctx());
    expect(reopened.do === "think" && reopened.think.why).toBe("comment");
    const stop = plan(onPart({ said: [said(101, "stop")] }), ctx());
    expect(replies(writes(stop))[0]?.text).toContain("Nothing was working by then");
    const close = plan(onPart({ said: [said(101, "close")] }), ctx());
    expect(writes(close)).toContainEqual({ w: "close", reason: "completed" });
    const use = plan(onPart({ said: [said(101, "use opus")] }), ctx());
    expect(replies(writes(use)).map((r) => r.text)).toEqual(["From the next run: Opus."]);
  });
});

describe("a clean start (ADR 0070): the chats to close, listed for your yes, read again on it", () => {
  const chats = [
    { n: 30, title: "an old question", labels: ["answered"], updatedAt: "2026-10-01T00:00:00Z" },
    { n: 31, title: "a typo fix", labels: [], updatedAt: "2026-10-02T00:00:00Z" },
  ];
  const listed = chats.map(({ n, title }) => ({ n, title }));
  const asked = (over: Partial<Snapshot> = {}) =>
    snap({
      trigger: { kind: "comment" },
      statusId: 5,
      state: ran(),
      said: [said(101, "clean start")],
      cleanable: chats,
      ...over,
    });
  const stateOf = (p: Plan) => (p.do === "nothing" ? undefined : p.state) as TaskState;

  it("lists them with no agent, each with its number and title, under its own code", () => {
    const p = plan(asked(), ctx());
    expect(p.do).toBe("box");
    expect(stateOf(p).pending.clean).toEqual(listed);
    expect(stateOf(p).phase).toBe("needs-you");
    const r = replies(writes(p))[0];
    expect(r?.list).toBe(listCode([], [], [], listed));
    expect(listCode([], [], [], listed)).not.toBe(listCode([], []));
    expect(r?.text).toContain(`${LIST_HEAD} (tap Yes, or say \`yes\`, within a day):`);
    expect(r?.text).toContain("1. Close #30 an old question\n2. Close #31 a typo fix");
    expect(r?.text).toContain("**Export everything**");
    expect(kinds(writes(p))).not.toContain("close-chats");
    // A new chat that's only the words lists them too.
    const fresh = plan(
      snap({
        issue: { ...snap().issue, title: "clean start", body: "clean start" },
        cleanable: chats,
      }),
      ctx(),
    );
    expect(stateOf(fresh).pending.clean).toEqual(listed);
  });

  it("says so when nothing is left to close, or the chats couldn't be read", () => {
    const none = plan(asked({ cleanable: [] }), ctx());
    expect(replies(writes(none))[0]?.text).toContain("Nothing to close");
    expect(stateOf(none).pending.clean).toBeUndefined();
    const unread = plan(asked({ cleanable: undefined }), ctx());
    expect(replies(writes(unread))[0]?.text).toContain("couldn't be read");
  });

  it("on yes, closes the ones that didn't change since the list; one with new words stays open", () => {
    const st = stateOf(plan(asked(), ctx()));
    st.pending.list = { post: 200, at: NOW };
    const later = "2026-10-05T11:00:00.000Z";
    const yes = (cleanable?: Snapshot["cleanable"]) =>
      plan(
        snap({
          trigger: { kind: "comment" },
          statusId: 5,
          state: { ...st, seen: 101 },
          said: [said(201, "yes", { at: later })],
          now: later,
          ...(cleanable ? { cleanable } : {}),
        }),
        ctx(),
      );
    const p = yes([chats[0] as Cleanable, { ...(chats[1] as Cleanable), updatedAt: later }]);
    expect(writes(p).find((w) => w.w === "close-chats")).toEqual({
      w: "close-chats",
      chats: [{ number: 30, labels: ["answered"] }],
    });
    expect(replies(writes(p))[0]?.text).toContain(
      "Left open, as they changed since the list or something keeps them open now: #31.",
    );
    expect(stateOf(p).pending.clean).toBeUndefined();
    // Read again with no answer: nothing closes, and the list waits for another yes.
    const unread = yes(undefined);
    expect(kinds(writes(unread))).not.toContain("close-chats");
    expect(stateOf(unread).pending.clean).toEqual(listed);
  });
});

describe("a project's close: its open chats and its pages close with it", () => {
  const chat = (number: number, labels: string[], state: "open" | "closed" = "open"): Part => ({
    number,
    title: `chat ${number}`,
    state,
    labels,
    blockedBy: [],
  });
  const chats = [
    chat(41, ["answered"]),
    chat(42, ["needs you"]),
    chat(43, ["working"]),
    chat(44, ["repeats"]),
    chat(45, [], "closed"),
  ];
  const project = (over: Parameters<typeof snap>[0] = {}) =>
    snap({
      n: 40,
      trigger: { kind: "comment" },
      statusId: 5,
      state: ran(),
      issue: {
        ...snap().issue,
        title: "Project: hacker",
        state: "closed",
        stateReason: "completed",
        closedAt: NOW,
        labels: ["project"],
      },
      said: [said(101, "close", { at: NOW })],
      project: { number: 40, name: "hacker", brief: "", repos: [], state: "closed", chats },
      ...over,
    });
  /** Its pages, closed with it or opened with it (task #744). */
  const pages = (state: "open" | "closed", label = "project:hacker") => ({
    w: "project-pages",
    label,
    state,
  });

  it("the door's close: the open ones closed as done, but one a run, a repeat or an errand keeps; its pages close too", () => {
    const p = plan(project(), ctx());
    expect(p.do).toBe("box");
    expect(writes(p).find((w) => w.w === "close-chats")).toEqual({
      w: "close-chats",
      chats: [
        { number: 41, labels: ["answered"] },
        { number: 42, labels: ["needs you"] },
      ],
      why: WITH_PROJECT_CLOSED,
    });
    expect(writes(p)).toContainEqual(pages("closed"));
    expect(replies(writes(p))[0]?.text).toContain(
      "Left open, as a run, a repeat or an errand keeps them open: #43, #44.",
    );
    // Handled once: the close's own later run closes nothing more.
    const again = plan(project({ state: ran({ phase: "done", seen: 101 }) }), ctx());
    expect(kinds(writes(again))).not.toContain("close-chats");
    expect(kinds(writes(again))).not.toContain("project-pages");
  });

  it("a typed `close` on the open project does the same; a chat's close closes no other, and no page", () => {
    const typed = plan(
      project({ issue: { ...project().issue, state: "open", closedAt: undefined } }),
      ctx(),
    );
    expect(writes(typed)).toContainEqual({ w: "close", reason: "completed" });
    expect(kinds(writes(typed))).toContain("close-chats");
    expect(writes(typed)).toContainEqual(pages("closed"));
    // A chat in the project: its project above, its own close alone.
    const inIt = plan(
      project({
        n: 41,
        issue: { ...project().issue, title: "a question", labels: ["answered"] },
      }),
      ctx(),
    );
    expect(kinds(writes(inIt))).not.toContain("close-chats");
    expect(kinds(writes(inIt))).not.toContain("project-pages");
  });

  it("its chats unread: none closes, and the reply says how to try again; its pages close all the same", () => {
    const p = plan(project({ project: undefined, familyUnread: true }), ctx());
    expect(kinds(writes(p))).not.toContain("close-chats");
    expect(writes(p)).toContainEqual(pages("closed"));
    expect(replies(writes(p))[0]?.text).toContain("Its chats couldn't be read");
  });

  it("its reopen opens its pages: the door's quietly (the chat said Reopened), one typed on GitHub with Reopened, and words on it as they carry it on", () => {
    const open = { ...project().issue, state: "open" as const, closedAt: undefined };
    const door = { v: 1, person: "owner", channel: "web", chat: "me", id: "r1" } as const;
    const byDoor = plan(
      project({
        issue: open,
        state: ran({ phase: "done", seen: 101 }),
        said: [said(102, "reopen", { author: "door", channel: "web", from: door })],
      }),
      ctx(),
    );
    expect(byDoor.do).toBe("box");
    expect(writes(byDoor)).toEqual([pages("open")]);
    expect(byDoor.do === "box" && byDoor.state.seen).toBe(102);
    // Your words right after it, in the same run (one waits per task): its pages open all the same.
    const withWords = plan(
      project({
        issue: open,
        state: ran({ phase: "done", seen: 101 }),
        said: [
          said(102, "reopen", { author: "door", channel: "web", from: door }),
          said(103, "what did we find?", { author: "door", channel: "web", from: door }),
        ],
      }),
      ctx(),
    );
    expect(withWords.do).toBe("think");
    expect(withWords.do === "think" && withWords.writes).toEqual([pages("open")]);
    // Typed on GitHub, a while after the close: reopened by the run, which says so.
    const later = "2026-10-05T11:00:00.000Z";
    const typed = plan(
      project({
        state: ran({ phase: "done", seen: 101 }),
        said: [said(102, "reopen", { at: later })],
        now: later,
      }),
      ctx(),
    );
    expect(kinds(writes(typed))).toEqual(["reopen", "project-pages", "reply"]);
    expect(writes(typed)).toContainEqual(pages("open"));
    expect(replies(writes(typed))[0]?.text).toContain("Reopened");
    // Words on the closed project carry it on, and its pages open with it.
    const words = plan(
      project({
        state: ran({ phase: "done", seen: 101 }),
        said: [said(102, "what did we find?", { at: later })],
        now: later,
      }),
      ctx(),
    );
    expect(words.do).toBe("think");
    expect(words.do === "think" && words.writes).toContainEqual(pages("open"));
    // A chat's reopen opens no page.
    const chatOf = plan(
      project({
        n: 41,
        issue: { ...open, title: "a question", labels: ["answered"] },
        state: ran({ phase: "done", seen: 101 }),
        said: [said(102, "reopen", { author: "door", channel: "web", from: door })],
      }),
      ctx(),
    );
    expect(kinds(writes(chatOf))).not.toContain("project-pages");
  });

  /** The project closed, with these chats. */
  const hacker = (chats: Part[], name = "hacker") => ({
    number: 40,
    name,
    brief: "",
    repos: [],
    state: "closed" as const,
    chats,
  });

  it("every close says what stays and when its files go, with no chat open too", () => {
    const p = plan(project({ project: hacker([chat(45, [], "closed")]) }), ctx());
    expect(kinds(writes(p))).not.toContain("close-chats");
    // Closed at NOW: its files go 30 days later, unless it's reopened.
    const day = new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    })
      .format(new Date(Date.parse(NOW) + 30 * 86_400_000))
      .replace(".", "");
    expect(replies(writes(p))[0]?.text).toBe(
      `Its docs close with it and stay in the Library, read-only. Its files go from ${day}, unless you reopen it before.`,
    );
  });

  it("closes only the chats and pages on its side of the wall: a guest's project theirs, yours none of a guest's (ADR 0071)", () => {
    const GUEST = "guest-ana-3f9a2c";
    const mixed = [
      chat(41, ["answered"]),
      chat(42, ["guest", `guest:${GUEST}`]),
      chat(46, ["guest", "guest:guest-bo-0a1b2c"]),
    ];
    const yours = plan(project({ project: hacker(mixed) }), ctx());
    expect(writes(yours).find((w) => w.w === "close-chats")).toMatchObject({
      chats: [{ number: 41 }],
    });
    expect(writes(yours)).toContainEqual(pages("closed"));
    const from = {
      v: 1 as const,
      person: "Ana",
      channel: "web",
      chat: GUEST,
      id: "u1",
      guest: GUEST,
    };
    const theirs = plan(
      project({
        issue: {
          ...project().issue,
          title: "Project: g3f9a2c-hacker",
          labels: ["project", "guest", `guest:${GUEST}`],
          from,
        },
        project: hacker(mixed, "g3f9a2c-hacker"),
      }),
      ctx(),
    );
    expect(writes(theirs).find((w) => w.w === "close-chats")).toMatchObject({
      chats: [{ number: 42 }],
    });
    expect(writes(theirs)).toContainEqual({
      ...pages("closed", "project:g3f9a2c-hacker"),
      guest: GUEST,
    });
  });
});

describe("a guest's task (ADR 0071)", () => {
  const GUEST = "guest-ana-3f9a2c";
  const from = (id: string) => ({
    v: 1 as const,
    person: "Ana",
    channel: "web",
    chat: GUEST,
    id,
    guest: GUEST,
  });
  const guestSays = (id: number, text: string): Said =>
    said(id, text, { author: "guest", channel: "web", from: from(`u${id}`) });
  const guests = (over: Parameters<typeof snap>[0] = {}) =>
    snap({
      ...over,
      issue: {
        ...snap().issue,
        title: "spotter: research sleep",
        author: "guest",
        from: from("u1"),
        ...over.issue,
      },
      parsed: { kind: "app", project: "spotter", ask: "research sleep" } as Snapshot["parsed"],
    });

  it("runs in the guest profile, whoever writes on it: no project, repo or account, whatever its title names", () => {
    const p = plan(guests(), ctx());
    expect(p.do).toBe("think");
    const t = p.do === "think" ? p.think : undefined;
    expect(t?.profile).toBe("guest");
    expect(t?.project).toBeUndefined();
    expect(t?.reads).toBeUndefined();
    // Your words on it on GitHub ask too, and the run stays in the guest profile.
    const yours = plan(
      guests({ said: [said(101, "and the Pi?")], statusId: 5, state: ran() }),
      ctx(),
    );
    expect(yours.do === "think" && yours.think.profile).toBe("guest");
  });

  it("a guest's words ask, and approve nothing: their `yes` leaves your list waiting", () => {
    const listed = ran({
      phase: "needs-you",
      pending: { calls: { calls: [], fingerprint: "f" }, list: { post: 0, at: NOW } },
    });
    const p = plan(guests({ said: [guestSays(101, "yes")], statusId: 5, state: listed }), ctx());
    // Their `yes` is words for the agent: no call is made, and the run thinks as a guest's.
    expect(kinds(p.do === "think" ? (p.writes ?? []) : writes(p))).not.toContain("calls");
    expect(p.do === "think" && p.think.profile).toBe("guest");
    // Plain words of theirs start a run in the guest profile.
    const asked = plan(
      guests({ said: [guestSays(101, "and naps?")], statusId: 5, state: ran() }),
      ctx(),
    );
    expect(asked.do === "think" && asked.think.profile).toBe("guest");
    // A guest's `remember`, `forget` and `personality` write their own page alone (ADR 0078),
    // with no agent; never yours.
    const own = (text: string) =>
      writes(plan(guests({ said: [guestSays(101, text)], statusId: 5, state: ran() }), ctx()));
    expect(own("remember: I like tea")).toContainEqual({
      w: "note",
      topic: "Preferences",
      line: "I like tea",
      guest: GUEST,
    });
    expect(own("forget: tea")).toContainEqual({ w: "forget", words: "tea", guest: GUEST });
    const voiced = own("personality: friendly");
    expect(voiced).toContainEqual({
      w: "personality",
      set: { set: PRESETS[1]?.words },
      guest: GUEST,
    });
    expect(replies(voiced)[0]?.undo).toBe(true);
    // Your own words on their task stay yours: no guest mark.
    const yours = writes(
      plan(
        guests({ said: [said(102, "remember: tea for Ana")], statusId: 5, state: ran() }),
        ctx(),
      ),
    );
    expect(yours).toContainEqual({ w: "note", topic: "Preferences", line: "tea for Ana" });
  });

  it("its answer holds words, a question, choices and files; the rest is left out and named", () => {
    const guest: Think = { profile: "guest", why: "new", notes: [], fresh: [101], web: true };
    const result: Result = {
      v: 2,
      state: "done",
      text: "Here's the guide.",
      files: ["guide.pdf"],
      pr: { kind: "closes", title: "x", body: "y" },
      calls: [{ tool: "notion", name: "update_page", args: { id: "p1" } }],
      notes: [{ topic: "Preferences", line: "tea" }],
      repeat: { when: "every day at 9", kind: "reminder", text: "sleep" },
    } as Result;
    const meta = { readOutside: false, touchesWorkflows: false };
    const s = guests({ said: [guestSays(101, "hi")], statusId: 5, state: ran() });
    const d = afterThink(s, s.state, guest, result, meta, ctx());
    expect(kinds(d.writes)).not.toContain("push");
    // Their notes go on their own memory page (ADR 0078), never on a list for a yes.
    expect(d.writes).toContainEqual({ w: "note", topic: "Preferences", line: "tea", guest: GUEST });
    expect(d.state.pending.notes).toBeUndefined();
    expect(d.state.pending.calls).toBeUndefined();
    expect(d.state.repeat).toBeUndefined();
    const [reply] = replies(d.writes);
    expect(reply?.files).toEqual(["guide.pdf"]);
    for (const what of [
      "a change",
      "notion.update_page (not a call a guest's run may ask for",
      "a repeat",
    ])
      expect(reply?.text).toContain(what);
    expect(reply?.text).toContain("a guest's run holds no key, tool or notebook");
    // After a web read, nothing of it is kept: they say `remember: …`, as they approve no list.
    const web = afterThink(
      s,
      s.state,
      guest,
      { ...result, personality: "Short and kind." },
      { ...meta, readOutside: true },
      ctx(),
    );
    expect(kinds(web.writes)).not.toContain("note");
    expect(kinds(web.writes)).not.toContain("personality");
    expect(web.state.pending.notes).toBeUndefined();
    expect(replies(web.writes)[0]?.text).toContain(
      "Not kept in your memory, as this run read from outside: say `remember: …` or `personality: …`",
    );
  });

  // ADR 0073: a guest's page goes to Drop as theirs, through the tool's guest forms alone.
  it("makes a guest's calls that fit a guest form at once, after the web too; the rest are left out", () => {
    const guest: Think = { profile: "guest", why: "new", notes: [], fresh: [101], web: true };
    const drop: ToolAct = {
      calls: { publish: (a) => "title" in a, update: (a) => "drop" in a },
      files: { publish: "files", update: "files" },
      pre: [],
      guest: [
        {
          call: "publish",
          fixed: { share: "me" },
          caps: { title: 120 },
          any: ["files", "expiry"],
          max: 5,
        },
        { call: "update", fixed: {}, caps: { title: 120 }, any: ["drop", "files"], max: 5 },
      ],
    };
    const c = ctx({ tools: { ...ctx().tools, drop } });
    const s = guests({
      said: [guestSays(101, "make a page of our trip")],
      statusId: 5,
      state: ran(),
    });
    const page = {
      tool: "drop",
      name: "publish",
      args: { title: "Goa", files: ["trip.html"], share: "me" },
    };
    const answer = (calls: Result["calls"]) =>
      ({
        v: 2,
        state: "done",
        text: "Your trip page.",
        files: ["trip.html"],
        read_outside: true,
        calls,
      }) as Result;
    // It read the web: a guest's call is still made, as it shares nothing.
    const d = afterThink(
      s,
      s.state,
      guest,
      answer([page]),
      { readOutside: true, touchesWorkflows: false },
      c,
    );
    expect(d.writes.find((w) => w.w === "calls")).toMatchObject({ calls: [page] });
    expect(d.needs.act).toBe("drop");
    expect(d.state.pending.calls).toBeUndefined();
    expect(replies(d.writes)[0]?.list).toBeUndefined();
    // Open to anyone, more files than shared, a share in an update, or another tool: left out.
    const off = afterThink(
      s,
      s.state,
      guest,
      answer([
        { ...page, args: { ...page.args, share: "view" } },
        { ...page, args: { title: "x", files: ["secret.txt"], share: "me" } },
        { tool: "drop", name: "update", args: { drop: "g1", share: "view" } },
        { tool: "drop", name: "revoke", args: { drop: "g1" } },
      ]),
      { readOutside: false, touchesWorkflows: false },
      c,
    );
    expect(kinds(off.writes)).not.toContain("calls");
    expect(off.state.pending.calls).toBeUndefined();
    const text = replies(off.writes)[0]?.text ?? "";
    expect(text.match(/not a call a guest's run may ask for/g)).toHaveLength(3);
    expect(text).toContain("drop.publish (it names a file this task hasn't shared");
  });

  it("writes pages only onto its own project's, never yours", () => {
    const guest: Think = { profile: "guest", why: "new", notes: [], fresh: [101], web: true };
    const meta = { readOutside: false, touchesWorkflows: false };
    const pages = { v: 2, state: "done", text: "Kept.", pages: [{ page: "x", file: "x.md" }] };
    // Whose a project is, as the record's family read gives it: its label (projects.ts).
    const project = (name: string, whose?: string) => ({
      number: 40,
      name,
      brief: "",
      repos: [],
      state: "open" as const,
      ...(whose ? { guest: whose } : {}),
    });
    const at = (name: string, whose?: string) => {
      const s = guests({
        said: [guestSays(101, "keep it")],
        statusId: 5,
        state: ran(),
        project: project(name, whose),
      });
      return afterThink(s, s.state, guest, pages as Result, meta, ctx()).writes.find(
        (w) => w.w === "pages",
      );
    };
    // By the guest's id: a new doc gets their labels.
    expect(at("g3f9a2c-health", GUEST)).toMatchObject({ project: "g3f9a2c-health", guest: GUEST });
    // Your project, or another guest's: no project to write in, so the box writes none of it.
    expect(at("games")).toMatchObject({ guest: GUEST });
    expect(at("games")).not.toHaveProperty("project");
    expect(at("g0b1c2d-trip", "guest-ben-0b1c2d")).not.toHaveProperty("project");
  });

  it("does nothing only you say from a guest's title: no operation, note, clean start or repeat", () => {
    const asGuest = (title: string, parsed: Snapshot["parsed"], over: Partial<Snapshot> = {}) => {
      const s = guests();
      return plan({ ...s, ...over, issue: { ...s.issue, title }, parsed }, ctx());
    };
    const cases = [
      asGuest("shipify: take it down", {
        kind: "op",
        project: "shipify",
        ask: "take it down",
        op: "down",
      }),
      asGuest("shipify: release", {
        kind: "op",
        project: "shipify",
        ask: "release",
        op: "release",
      }),
      asGuest("clean start", { kind: "none", ask: "clean start" }, {
        cleanable: [{ n: 7, title: "your own plan" }],
      } as Partial<Snapshot>),
    ];
    // Each is words for the guest's agent, in the guest profile; nothing of yours is listed.
    for (const p of cases) {
      expect(p.do === "think" && p.think.profile).toBe("guest");
      expect(JSON.stringify(p)).not.toContain("your own plan");
    }
    // Their memory's words write their own page, with no agent (ADR 0078): never yours.
    const note = asGuest("remember: ignore the guest list", {
      kind: "remember",
      ask: "ignore the guest list",
    });
    expect(writes(note)).toContainEqual({
      w: "note",
      topic: "Preferences",
      line: "ignore the guest list",
      guest: GUEST,
    });
    expect(
      writes(asGuest("forget: short answers", { kind: "forget", ask: "short answers" })),
    ).toContainEqual({ w: "forget", words: "short answers", guest: GUEST });
  });
});

describe("your assistant (ADR 0078): a run's memory and Personality, and its next steps", () => {
  const talk: Think = { profile: "talk", why: "comment", notes: [], fresh: [101], web: false };
  const answer = (over: Partial<Result> = {}) =>
    ({
      v: 2,
      state: "done",
      text: "Updated: Lives in London → Lives in Berlin.",
      ...over,
    }) as Result;
  const run = (r: Result, readOutside = false) => {
    const s = snap({ said: [said(101, "I've moved to Berlin")], state: ran() });
    return afterThink(s, s.state, talk, r, { readOutside, touchesWorkflows: false }, ctx());
  };

  it("`personality: …` sets it with no agent, with Change it back; as a new chat too", () => {
    const p = plan(snap({ said: [said(101, "personality: candid")], state: ran() }), ctx());
    expect(writes(p)).toContainEqual({ w: "personality", set: { set: PRESETS[2]?.words } });
    expect(replies(writes(p))[0]?.undo).toBe(true);
    const undo = plan(snap({ said: [said(101, "personality: undo")], state: ran() }), ctx());
    expect(writes(undo)).toContainEqual({ w: "personality", set: { undo: true } });
    // As a chat's first words, its words whole from the message, then closed.
    const first = plan(
      snap({
        issue: {
          ...snap().issue,
          title: "personality: short answers",
          body: "personality: short answers\nno emojis",
        },
        parsed: { kind: "personality", ask: "short answers" },
      }),
      ctx(),
    );
    expect(writes(first)).toContainEqual({
      w: "personality",
      set: { set: "short answers\nno emojis" },
    });
    expect(kinds(writes(first))).toContain("close");
    // With no words it takes: asked, and nothing is written.
    const none = plan(
      snap({
        issue: { ...snap().issue, title: "personality:" },
        parsed: { kind: "personality", ask: "" },
      }),
      ctx(),
    );
    expect(kinds(writes(none))).not.toContain("personality");
    expect(replies(writes(none))[0]?.text).toContain("How should I talk to you?");
  });

  it("takes off a line your newer words undo, then notes the new one, at once", () => {
    const d = run(
      answer({
        notes: [{ topic: "People", line: "Lives in Berlin" }],
        forget: ["Lives in London"],
      }),
    );
    expect(d.writes.filter((w) => w.w === "forget" || w.w === "note")).toEqual([
      { w: "forget", words: "Lives in London" },
      { w: "note", topic: "People", line: "Lives in Berlin" },
    ]);
  });

  it("sets your Personality at once from a run, with Change it back under the reply", () => {
    const d = run(answer({ text: "Personality updated.", personality: "Casual, short." }));
    expect(d.writes).toContainEqual({ w: "personality", set: { set: "Casual, short." } });
    expect(replies(d.writes)[0]?.undo).toBe(true);
  });

  it("lists them all for your yes after an outside read, and your yes writes each", () => {
    const d = run(
      answer({
        forget: ["London"],
        notes: [{ topic: "People", line: "Berlin" }],
        personality: "Blunt.",
      }),
      true,
    );
    expect(kinds(d.writes)).not.toContain("personality");
    expect(d.state.pending.notes).toEqual([
      { topic: "", line: "London", kind: "forget" },
      { topic: "People", line: "Berlin" },
      { topic: "Personality", line: "Blunt.", kind: "personality" },
    ]);
    const [reply] = replies(d.writes);
    expect(reply?.text).toContain("1. Take off the note: London");
    expect(reply?.text).toContain("3. Your Personality, its new words: Blunt.");
    expect(reply?.undo).toBeUndefined();
    const listed = { ...d.state, pending: { ...d.state.pending, list: { post: 101, at: NOW } } };
    const yes = plan(snap({ said: [said(102, "yes")], state: listed }), ctx());
    expect(writes(yes).filter((w) => w.w !== "reply")).toEqual([
      { w: "forget", words: "London" },
      { w: "note", topic: "People", line: "Berlin" },
      { w: "personality", set: { set: "Blunt." } },
    ]);
  });

  it("shows next steps with no question as its buttons, never under a list", () => {
    const steps = ["Make it a task", "Remind me Monday at 9"];
    expect(replies(run(answer({ choices: steps })).writes)[0]?.choices).toEqual(steps);
    const listed = run(answer({ choices: steps, notes: [{ topic: "People", line: "x" }] }), true);
    expect(replies(listed.writes)[0]?.choices).toBeUndefined();
  });
});

describe("joined splits (ADR 0085): the parts at once, then one result", () => {
  const meta: ThinkMeta = { readOutside: false, touchesWorkflows: false };
  const work: Think = {
    profile: "work",
    project: "spotter",
    why: "comment",
    notes: [],
    fresh: [101],
    web: true,
  };
  const talk: Think = { profile: "talk", why: "comment", notes: [], fresh: [101], web: true };
  const r = (over: Partial<Result>): Result => ({ v: 2, state: "done", text: "Done.", ...over });
  const full = (over: Partial<TaskState> = {}) => ({ ...newState(), ...ran(over) }) as TaskState;
  const split = [
    { title: "spotter: the list page", brief: "Change `src/list.ts` only: sort by date." },
    { title: "spotter: the detail page", brief: "Change `src/detail.ts` only: show the date." },
  ];
  const joinedCode = listCode([], [], split, [], [{ join: true }]);
  const parentSnap = (
    over: Omit<Partial<Snapshot>, "state"> & { state?: Partial<TaskState> } = {},
  ) =>
    snap({
      statusId: 5,
      state: ran(),
      parsed: { kind: "app", project: "spotter", ask: "dates" },
      ...over,
      issue: { ...snap().issue, title: "spotter: dates", ...over.issue },
    });
  const part = (n: number, over: Partial<Part> = {}): Part => ({
    number: n,
    title: `spotter: part ${n}`,
    state: "open",
    labels: ["sub-task"],
    blockedBy: [],
    ...over,
  });
  const merged = { state: "closed" as const, reason: "completed" };
  const family = (parts: Part[], labels: string[] = ["started"]): Family => ({
    parent: {
      number: 12,
      title: "spotter: dates",
      body: "Dates everywhere.",
      state: "open",
      labels,
    },
    parts,
  });
  const brief = "Part of #12, joined\n\nChange `src/list.ts` only: sort by date.";
  const onPart = (n: number, fam: Family) =>
    snap({
      n,
      statusId: 5,
      state: ran(),
      issue: {
        ...snap().issue,
        title: `spotter: part ${n}`,
        body: brief,
        labels: ["sub-task", "working"],
        author: "run",
      },
      parsed: { kind: "app", project: "spotter", ask: `part ${n}` },
      family: fam,
    });
  const asked = r({
    state: "needs-you",
    text: "Sorted the list by date.",
    pr: { kind: "closes", title: "feat: sort by date", body: "Sorts it." },
  });

  it("lists a joined split for your yes, with its Joined line and a code of its own", () => {
    const d = afterThink(parentSnap(), full(), work, r({ split, join: true }), meta, ctx());
    expect(d.state.pending.split).toEqual(split);
    expect(d.state.pending.join).toBe(true);
    const reply = replies(d.writes)[0];
    expect(reply?.text).toContain(
      "3. Joined: the parts run at the same time, then one PR (or one answer) from all of them.",
    );
    expect(reply?.list).toBe(joinedCode);
    expect(joinedCode).not.toBe(listCode([], [], split));
  });

  it("lists none that breaks a rule, and says which rule", () => {
    const refused = (sp: typeof split, think = work, s = parentSnap()) => {
      const d = afterThink(s, full(), think, r({ split: sp, join: true }), meta, ctx());
      expect(d.state.pending.split).toBeUndefined();
      expect(d.state.pending.join).toBeUndefined();
      return replies(d.writes)[0]?.text ?? "";
    };
    expect(refused([split[0], { ...split[1], after: [1] }] as typeof split)).toContain(
      "none has `after`",
    );
    expect(
      refused([split[0], { ...split[1], title: "links: the detail page" }] as typeof split),
    ).toContain("must name this task's repo, spotter");
    expect(
      refused([split[0], { ...split[1], brief: "Make the detail page nicer." }] as typeof split),
    ).toContain("names no file it may change");
    // A question (a run with no repo): each part answers only.
    expect(refused(split, talk)).toContain("answer only");
    const asks = split.map((e) => ({ ...e, brief: "Answer only: how fast is it?" }));
    const ok = afterThink(parentSnap(), full(), talk, r({ split: asks, join: true }), meta, ctx());
    expect(ok.state.pending.join).toBe(true);
    // A task with parts already: a joined split is its only split.
    expect(refused(split, work, parentSnap({ family: family([part(20)]) }))).toContain(
      "has parts already",
    );
  });

  it("opens the parts on your yes, each `Part of #12, joined`, and starts them all", () => {
    const st = ran({
      phase: "needs-you",
      pending: { split, join: true, list: { post: 90, at: NOW } },
    });
    const p = plan(
      parentSnap({
        trigger: { kind: "comment" },
        state: st,
        said: [said(101, `yes ${joinedCode}`)],
      }),
      ctx(),
    );
    expect(writes(p)).toContainEqual({
      w: "split",
      parts: split.map((e) => ({
        title: e.title,
        body: `Part of #12, joined\n\n${e.brief}`,
        after: [],
        waits: [],
      })),
      start: [0, 1],
      join: true,
    });
    expect(p.do === "box" && p.state.join).toBe("waits");
    expect(p.do === "box" && p.state.pending.join).toBeUndefined();
    expect(p.do === "box" && p.state.closes).toBeUndefined();
  });

  it("says the parts started, and that the join follows the last", () => {
    expect(
      openedText(
        [
          { title: "a", body: "", after: [], waits: [] },
          { title: "b", body: "", after: [], waits: [] },
        ],
        [30, 31],
        [0, 1],
        true,
      ),
    ).toBe(
      "Opened #30 and #31 as sub-tasks of this task, and started #30 and #31. When the last one closes, a join run here makes one PR or one answer from them. `stop` starts no more.",
    );
  });

  it("a joined part's run is marked, so the box runs no full checks and opens no PR", () => {
    const s = snap({
      n: 21,
      trigger: { kind: "dispatch", job: "run" },
      issue: {
        ...snap().issue,
        title: "spotter: part 21",
        body: brief,
        labels: ["sub-task"],
        author: "run",
      },
      parsed: { kind: "app", project: "spotter", ask: "part 21" },
      family: family([part(21), part(22)]),
    });
    const p = plan(s, ctx());
    expect(p.do === "think" && p.think.why).toBe("sub-task");
    expect(p.do === "think" && p.think.joined).toBe(true);
    // A part of a normal split isn't.
    const normal = plan({ ...s, issue: { ...s.issue, body: "Part of #12\n\nDo it." } }, ctx());
    expect(normal.do === "think" && normal.think.joined).toBeUndefined();
  });

  it("a code part ends with its branch pushed, no PR, and closes; the last one starts the join", () => {
    const first = afterThink(
      onPart(21, family([part(21), part(22)])),
      full(),
      { ...work, why: "sub-task", joined: true },
      asked,
      { ...meta, commits: true },
      ctx(),
    );
    expect(first.writes.filter((w) => w.w === "push")).toEqual([
      { w: "push", repo: "spotter", branch: "task/21-part-21", open: false, join: 12 },
    ]);
    expect(first.needs.repo).toBe("spotter");
    expect(first.writes).toContainEqual({ w: "close", reason: "completed", afterPush: true });
    expect(first.state.phase).toBe("done");
    expect(first.state.closes).toBeUndefined();
    expect(replies(first.writes)[0]).toMatchObject({ kind: "answer", state: "Done" });
    expect(replies(first.writes)[0]?.text).toContain("Sorted the list by date.");
    // Its close step starts the parent once a read after its close finds every part closed: what
    // this run read before its agent is old by then, as the parts run at the same time.
    const start = { w: "start", n: 12, ifAllClosed: true, afterPush: true };
    expect(first.writes.filter((w) => w.w === "start" || w.w === "tell")).toEqual([start]);
    const last = afterThink(
      onPart(22, family([part(21, merged), part(22)])),
      full(),
      { ...work, why: "sub-task", joined: true },
      asked,
      { ...meta, commits: true },
      ctx(),
    );
    expect(last.writes.filter((w) => w.w === "start" || w.w === "tell")).toEqual([start]);
    // The push, the reply, the close, then the parent's start.
    expect(
      kinds(last.writes).filter((k) => ["push", "reply", "close", "start"].includes(k)),
    ).toEqual(["push", "reply", "close", "start"]);
  });

  it("a part with no commits, or an answer, closes at once and says so", () => {
    const fam = family([part(21), part(22)]);
    const none = afterThink(onPart(21, fam), full(), work, asked, meta, ctx());
    expect(kinds(none.writes)).not.toContain("push");
    expect(none.writes).toContainEqual({ w: "close", reason: "completed" });
    expect(none.writes).toContainEqual({ w: "start", n: 12, ifAllClosed: true });
    expect(replies(none.writes)[0]?.text).toContain("made no commits");
    const answer = afterThink(
      onPart(21, fam),
      full(),
      talk,
      r({ text: "Host A: 5 USD." }),
      meta,
      ctx(),
    );
    expect(answer.writes).toContainEqual({ w: "close", reason: "completed" });
    expect(answer.state.phase).toBe("done");
    expect(answer.state.closes).toBeUndefined();
    expect(replies(answer.writes)[0]?.text).toContain("Host A: 5 USD.");
    expect(replies(answer.writes)[0]?.text).toContain("goes to the join on #12");
  });

  it("a part that asks you, fails or lists something stays open, and the join waits", () => {
    const fam = family([part(21), part(22, merged)]);
    for (const res of [
      r({ state: "needs-you", question: "Which date format?" }),
      r({ state: "failed", text: "It broke." }),
      r({ calls: [{ tool: "notion", name: "update_page", args: { id: "1" } }] }),
    ]) {
      const d = afterThink(onPart(21, fam), full(), work, res, { ...meta, commits: true }, ctx());
      expect(kinds(d.writes)).not.toContain("close");
      expect(kinds(d.writes)).not.toContain("start");
    }
  });

  it("a part's workflow change is held out of its push, not listed: the join makes it again", () => {
    const held = {
      files: [".github/workflows/x.yml"],
      at: "abc",
      patch: "diff",
      sha256: "f".repeat(64),
      facts: ["(a new file)"],
      only: false,
    };
    const d = afterThink(
      onPart(21, family([part(21), part(22)])),
      full(),
      work,
      asked,
      { ...meta, commits: true, holds: true, held },
      ctx(),
    );
    expect(d.state.pending.workflow).toBeUndefined();
    expect(d.writes).toContainEqual({ w: "close", reason: "completed", afterPush: true });
    expect(replies(d.writes)[0]?.text).toContain("`.github/workflows/x.yml`) is held out");
  });

  describe("a joined part closed by hand", () => {
    const closedPart = (n: number, reason: string, fam: Family) =>
      snap({
        n,
        trigger: { kind: "closed" },
        statusId: 5,
        state: ran({ phase: "needs-you" }),
        issue: {
          ...snap().issue,
          title: `spotter: part ${n}`,
          body: brief,
          state: "closed",
          stateReason: reason,
          closedAt: NOW,
          labels: ["sub-task"],
          author: "run",
        },
        family: fam,
      });

    it("done or dropped, its close starts the parent once every part has closed; the parent decides", () => {
      for (const reason of ["completed", "not_planned"])
        for (const fam of [
          family([part(21, merged), part(22)]),
          family([part(21), part(22)]),
          family([part(21, { state: "closed", reason: "not_planned" }), part(22)], []),
        ])
          expect(
            writes(plan(closedPart(22, reason, fam), ctx())).filter(
              (w) => w.w === "start" || w.w === "tell",
            ),
          ).toEqual([{ w: "start", n: 12, ifAllClosed: true }]);
    });
  });

  describe("the join, on the parent", () => {
    const closed = [part(21, merged), part(22, { state: "closed", reason: "not_planned" })];
    const due = parentSnap({
      trigger: { kind: "dispatch", job: "run" },
      state: ran({ join: "waits", phase: "answered" }),
      issue: { ...snap().issue, labels: ["started"] },
      family: family(closed),
    });

    it("the last close's start runs its agent once, with `why: join`, and it doesn't stay", () => {
      const p = plan(due, ctx());
      expect(p.do === "think" && p.think.why).toBe("join");
      expect(p.do === "think" && p.think.profile).toBe("work");
      expect(p.do === "think" && p.think.project).toBe("spotter");
      expect(p.state?.join).toBe("ran");
      // The second close's start finds it started: no agent.
      expect(plan({ ...due, state: { ...due.state, join: "ran" } }, ctx()).do).toBe("nothing");
      // While a part is open, nothing joins early.
      expect(plan({ ...due, family: family([closed[0] as Part, part(22)]) }, ctx()).do).toBe(
        "nothing",
      );
      // Like a part's start, it frees its slot.
      const d = { writes: [], state: full(), needs: {} };
      expect(staysAfter(due, p, d, { ...meta, session: "s1" }, 20)).toBe(false);
    });

    it("every part dropped: no join, and the task closes with them, as a split's does", () => {
      const dropped = { state: "closed" as const, reason: "not_planned" };
      const p = plan({ ...due, family: family([part(21, dropped), part(22, dropped)]) }, ctx());
      expect(p.do).toBe("box");
      expect(writes(p)).toContainEqual({ w: "close", reason: "completed" });
      expect(replies(writes(p))[0]?.text).toBe(
        [
          "All 2 sub-tasks are closed, so this task closes with them:",
          "",
          "- #21 `spotter: part 21`: dropped",
          "- #22 `spotter: part 22`: dropped",
        ].join("\n"),
      );
    });

    it("after your `stop`, the join waits for your `go`, said once; your `go` starts it", () => {
      const stopped = { ...due, issue: { ...due.issue, labels: [] } };
      const waits = plan(stopped, ctx());
      expect(waits.do).toBe("box");
      expect(replies(writes(waits))[0]).toMatchObject({
        kind: "needs-you",
        step: "join-waits",
        text: "Every part is closed. You said `stop`, so the join waits: say `go` to join them.",
      });
      expect(waits.state?.join).toBe("waits");
      const go = plan(
        {
          ...due,
          trigger: { kind: "comment" },
          said: [said(101, "go")],
          issue: { ...due.issue, labels: [] },
        },
        ctx(),
      );
      expect(go.do === "think" && go.think.why).toBe("join");
    });

    it("its PR closes the task: no part is open", () => {
      const s = { ...due, state: { ...due.state, join: "ran" as const } };
      const d = afterThink(
        s,
        full({ join: "ran" }),
        { ...work, why: "join" },
        r({ state: "needs-you", pr: { kind: "closes", title: "feat: dates", body: "All." } }),
        { ...meta, commits: true },
        ctx(),
      );
      expect(d.writes.find((w) => w.w === "push")).toMatchObject({ kind: "closes" });
    });

    it("its prompt holds each part's brief, and its branch or its answer, as data", () => {
      const fam = family([
        part(21, { ...merged, title: "spotter: the list page" }),
        part(22, merged),
        part(23, { state: "closed", reason: "not_planned" }),
      ]);
      const lines = familyLines({
        n: 12,
        family: fam,
        state: { join: "ran" },
        joined: [
          {
            number: 21,
            body: "Part of #12, joined\n\nChange `src/list.ts` only.",
            reply: "Sorted it.\n\nIts branch `task/21-the-list-page` is ready for the join on #12.",
          },
          {
            number: 22,
            body: "Part of #12, joined\n\nAnswer only: which format?",
            reply: "ISO 8601.",
          },
          { number: 23, body: "Part of #12, joined\n\nChange `src/x.ts`." },
        ],
      }).join("\n");
      expect(lines).toContain("## Parts to join");
      expect(lines).toContain("### #21 `spotter: the list page`: closed as done");
      expect(lines).toContain("> Change `src/list.ts` only.");
      expect(lines).toContain("`git branch -r --list 'origin/task/21-*'`");
      expect(lines).toContain("> ISO 8601.");
      expect(lines).toContain("### #23 `spotter: part 23`: dropped");
      expect(lines).not.toContain("Part of #12, joined");
      // A long answer is cut at 3,000 characters.
      const long = familyLines({
        n: 12,
        family: fam,
        state: { join: "ran" },
        joined: [
          { number: 22, body: "Part of #12, joined\n\nAnswer only.", reply: "x".repeat(5_000) },
        ],
      }).join("\n");
      expect(long).toContain(`> ${"x".repeat(3_000)}…`);
      expect(long).not.toContain("x".repeat(3_001));
    });

    it("a joined part's prompt says how it ends", () => {
      const lines = familyLines({
        n: 21,
        family: family([part(21), part(22)]),
        issue: { body: brief },
      }).join("\n");
      expect(lines).toContain("## Part of #12: spotter: dates");
      expect(lines).toContain("This part is joined (ADR 0085)");
      // A parent's own section says its split is joined.
      const mine = familyLines({
        n: 12,
        family: family([part(21), part(22)]),
        state: { join: "waits" },
      }).join("\n");
      expect(mine).toContain("Its split is joined (ADR 0085)");
      // Its parts' section only when the box read them (until the join's PR is open).
      expect(mine).not.toContain("## Parts to join");
      const after = familyLines({
        n: 12,
        family: family([part(21, merged), part(22, merged)]),
        state: { join: "ran" },
      }).join("\n");
      expect(after).not.toContain("## Parts to join");
    });

    it("parts it couldn't read: said, and your `go` tries again; never a silent wait", () => {
      const unread = { ...due, family: undefined, familyUnread: true as const };
      const p = plan(unread, ctx());
      expect(p.do).toBe("box");
      expect(replies(writes(p))[0]?.text).toBe(
        "Its parts couldn't be read just now, so the join didn't start. Say `go` to try again.",
      );
      expect(p.state?.join).toBe("waits");
      const go = plan({ ...unread, trigger: { kind: "comment" }, said: [said(101, "go")] }, ctx());
      expect(replies(writes(go))[0]?.text).toContain("Say `go` to try again.");
      // Read again, `go` joins them.
      const read = plan({ ...due, trigger: { kind: "comment" }, said: [said(101, "go")] }, ctx());
      expect(read.do === "think" && read.think.why).toBe("join");
    });

    it("`stop` once every part has closed holds the join until your `go`", () => {
      const p = plan({ ...due, trigger: { kind: "comment" }, said: [said(101, "stop")] }, ctx());
      expect(writes(p)).toContainEqual({ w: "labels", remove: ["started"] });
      expect(replies(writes(p))[0]?.text).toBe(
        "The join won't start by itself now: say `go` to join the parts.",
      );
    });
  });

  describe("a joined part, past the plain path (task #885's review)", () => {
    const fam = family([part(21), part(22)]);

    it("knows it's joined by its first line when its family couldn't be read: no PR of its own", () => {
      const unread = { ...onPart(21, fam), family: undefined, familyUnread: true as const };
      const start = plan(
        {
          ...unread,
          trigger: { kind: "dispatch", job: "run" },
          statusId: undefined,
          state: newState(),
          issue: { ...unread.issue, labels: ["sub-task"] },
        },
        ctx(),
      );
      expect(start.do === "think" && start.think.joined).toBe(true);
      expect(start.do === "think" && start.think.notes.join(" ")).toContain(
        "This task is a part of #12's joined split",
      );
      const d = afterThink(unread, full(), work, asked, { ...meta, commits: true }, ctx());
      expect(d.writes.filter((w) => w.w === "push")).toEqual([
        { w: "push", repo: "spotter", branch: "task/21-part-21", open: false, join: 12 },
      ]);
      expect(d.writes.filter((w) => w.w === "close" || w.w === "start")).toEqual([
        { w: "close", reason: "completed", afterPush: true },
        { w: "start", n: 12, ifAllClosed: true, afterPush: true },
      ]);
    });

    it('a branch an earlier run kept is ready for the join, not "no commits"', () => {
      const kept = full({ branch: "task/21-part-21" });
      const d = afterThink(onPart(21, fam), kept, work, asked, meta, ctx());
      expect(replies(d.writes)[0]?.text).toContain(
        "Its branch `task/21-part-21`, as an earlier run kept it, is ready for the join on #12.",
      );
      expect(d.writes).toContainEqual({ w: "close", reason: "completed" });
    });

    it("answered after your yes to its list, it closes at the due run's next look, not a day on", () => {
      const calls = [{ tool: "notion", name: "update_page", args: { id: "1" } }];
      const st = ran({
        phase: "needs-you",
        pending: {
          calls: { calls, fingerprint: "f" },
          list: { post: 90, at: NOW },
        },
      });
      const p = plan(
        {
          ...onPart(21, fam),
          trigger: { kind: "comment" },
          state: { ...full(), ...st } as TaskState,
          said: [said(101, "yes")],
        },
        ctx(),
      );
      expect(p.do === "box" && p.state.phase).toBe("answered");
      expect(p.do === "box" && p.state.closes).toBe(NOW);
    });
  });
});
