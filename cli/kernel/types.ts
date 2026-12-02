// The core's data (ADR 0031): a snapshot of a task, read once, and the writes a run makes. Plain
// values, so decide is tested as `snapshot → writes` with no GitHub.
import type {
  From,
  Link,
  PersonalityWord,
  Problem,
  ReplyKind,
  ToolCall,
} from "../contracts/index.ts";
import type { FormRead } from "../lib/form-reader.ts";
import type { SessionUsed } from "../lib/plugins/agent.ts";
import type { NewPart, RecordFamily } from "../lib/plugins/record.ts";
import type { RepoRef } from "../lib/projects-on-github.ts";
import type { HeldList, TaskState, TaskTitle } from "../lib/task.ts";
import type { Result } from "./result.ts";

/**
 * Who wrote a comment, as the record proves it (never as its text claims). `guest`: a guest's words
 * through the door (ADR 0071), never yours: they ask on their own task, and approve nothing.
 * `passed`: your words copied here by the box from a related task (ADR 0080), unedited: yours to
 * read, never a fixed word.
 */
export type Author = "owner" | "door" | "guest" | "run" | "passed" | "other";

export interface Said {
  id: number;
  author: Author;
  /** The words, without any hidden first line. */
  text: string;
  at: string;
  /** Changed after it was written (a `yes` must be unedited). */
  edited: boolean;
  /** Where it came from: "github", or the chat the door names in its `from` line. */
  channel: string;
  from?: From;
  /** A run's reply: the files it made, by their refs in the web chat's store (ADR 0071). */
  made?: { name: string; ref: string }[];
  /** The watch's comment that starts a run once more (the door App's again line: task #786, #853):
   * never your words, so it approves nothing. */
  again?: true;
}

/** What started this run. */
export type Trigger =
  | { kind: "opened" | "edited" | "closed" | "reopened" | "comment" }
  | { kind: "dispatch"; job: "run" | "github" };

export interface Snapshot {
  n: number;
  issue: {
    title: string;
    body: string;
    state: "open" | "closed";
    stateReason?: string | null;
    closedAt?: string | null;
    labels: string[];
    /** Opened by you, by the door for you, or someone else. */
    author: Author;
    from?: From;
    isPr: boolean;
  };
  said: Said[];
  state: TaskState;
  /** The task's PRs that its record had open and this run's read found merged or closed. */
  ended?: string[];
  statusId?: number;
  trigger: Trigger;
  now: string;
  run: { id: string; url?: string };
  parsed: TaskTitle;
  form?: FormRead;
  /** The Repeat form's answers, when it's one. */
  repeatForm?: { what: string; when: string; kind: "reminder" | "agent" | "check"; check?: string };
  /** The model the task starts with: its form's Model field, or a first line `use <model>`. */
  firstUse?: string;
  /** The body's hash now: a change counts as new. */
  bodyHash: string;
  /**
   * A clean start's chats (ADR 0070), read when your new words are `clean start` or a `yes` to its
   * list: the open chats the 30-day close would take, whatever their age. None when the read failed.
   */
  cleanable?: { n: number; title: string; labels: string[]; updatedAt?: string }[];
  /** Known projects (the org's repos Shipify manages). */
  projects: string[];
  /** Every repo a task can name (ADR 0044): the projects and your other repos, with their sizes. */
  repos: RepoRef[];
  /**
   * The account the task works on besides Shipify's own (ADR 0045), and whether the repos App
   * reached it (plan's token for it was minted, and its repos read). None: Shipify's own.
   */
  account?: { login: string; reached: boolean; why?: string };
  /**
   * Your accounts (ADR 0045): Shipify's own (`own`), the others you've added (`listed`), and the
   * repos App's name on GitHub (`app`), when it's set up. None off a box.
   */
  accounts?: { own: string; listed: string[]; app?: string };
  /** What GitHub said of each `owner/name` the task's words look at that isn't yours (ADR 0044):
   * a public repo (its name as GitHub has it, and its size), or the status it answered with. Read
   * once by plan, so a word that names no repo (a file's path, `and/or`) is only a word. */
  looked?: Record<string, { repo: string; sizeKB: number } | { status: number }>;
  /**
   * The split task it's in (ADR 0066), read once by plan, only for a part (the `sub-task` label) or
   * a task with parts: its parent (this task, or the one it's a part of) and every part.
   */
  family?: Family;
  /**
   * The project it's in, or is (ADR 0069): an issue labelled `project`, read in the same family
   * read. Its chats only when the read gave them (the project itself, or a chat directly in it).
   */
  project?: Project;
  /** The family read failed: the run is told its project or split is missing from its prompt. */
  familyUnread?: true;
  /**
   * A joined split's parts as its join reads them (ADR 0085): each one's body (its brief) and its
   * newest reply a run wrote (its branch's line, or its answer). Read on the parent only, once
   * every part has closed.
   */
  joined?: Joined[];
  /** The status issue/notebook guards came first; this is a real task. */
  isTask: boolean;
}

/** A split task and its parts, as the record reads them (ADR 0066). */
export type Family = RecordFamily;
export type Part = RecordFamily["parts"][number];
/** A joined part as the join reads it (ADR 0085): its body, and its newest reply's words. */
export interface Joined {
  number: number;
  body: string;
  reply?: string;
}

/** A project you made (ADR 0069): its issue, name, brief, repos and chats. */
export interface Project {
  number: number;
  name: string;
  brief: string;
  repos: string[];
  state: "open" | "closed";
  /** The guest whose project it is, by its label (ADR 0071, the contract's `whose`): none for yours. */
  guest?: string;
  chats?: Part[];
}

/** What the agent may touch (docs/glossary.md): talk (answers, your projects on demand), work (one
 * repo's clone, on the task's branch), read (only the repos it was given, files only: ADR 0044),
 * guest (a guest's task, ADR 0071: no key, nothing of yours, its own project's pages alone). */
export type Profile = "talk" | "work" | "read" | "guest";

/** A repo a run reads (ADR 0044): cloned at depth 1 into its read/ folder before the agent starts. */
export interface Read {
  /** Yours: the project's id or the repo's name. Anyone else's: owner/name. */
  name: string;
  /** Its repo, `owner/name`. */
  repo: string;
  /** In your account (the App's installation): cloned with the run's key. Else anonymously, and
   * the run is in the read profile. */
  mine: boolean;
  /** GitHub's size (KB): the packed history, so the most its clone downloads. */
  sizeKB: number;
}

/** Why a think happens: the agent's prompt says it in a line. */
export type ThinkWhy =
  | "new"
  | "comment"
  | "continue"
  | "start-over"
  | "go"
  | "publish"
  | "work"
  | "scheduled"
  | "edited"
  /** A part's start (ADR 0066): your `go` on its parent or on it, or the part before it merged. */
  | "sub-task"
  /** The tasks first it waited for closed, and one merged (ADR 0080): it carries on by itself. */
  | "carry-on"
  /** Its last run ended before it finished, and the watch started it once more (task #853). */
  | "restart"
  /** Every part of its joined split closed (ADR 0085): this run makes one result from them. */
  | "join";

export interface Think {
  profile: Profile;
  /** The project, or another repo of yours, a work run changes. */
  project?: string;
  /** A work run's repo isn't a project (ADR 0044): it keeps its own rules (its docs, commands and
   * CI), so the box runs no project checks on it and adds nothing of Shipify's. */
  ownRules?: true;
  /** The repos this run reads, named by `look at` in the task's words (ADR 0044). */
  reads?: Read[];
  /**
   * The account it works on besides Shipify's own (ADR 0045): it holds that repo's key and
   * Shipify's rules, and none of the tools' keys, the owner's other repos, or the notebook but that
   * repo's own page (ADR 0047).
   */
  account?: string;
  /** A repo's default branch, when it isn't `main` (ADR 0045): its clone, its PR's base. */
  base?: string;
  /**
   * Why the name the task asks a change on was refused (ADR 0045: an account you haven't added, a
   * repo the repos App doesn't reach, a repo on another account): on the task's first run, plan
   * says it itself, with the fix, and no agent runs.
   */
  refused?: string;
  why: ThinkWhy;
  /** Lines for the agent: what the box worked out before it (unknown project, refresh conflicts). */
  notes: string[];
  /** The comments this run answers. */
  fresh: number[];
  /** A repeat's due time, a deploy's sha: part of the reply's key. */
  occasion?: string;
  web: boolean;
  /** A repeat's check: its script runs (as the agent's user, no keys) instead of the agent. */
  check?: string;
  /** After the check, the agent too, when its output changed from this (a recipe with a check, a
   * repeat that thinks on a change): what the check said goes in its notes. */
  thenAsk?: { was?: string };
  /** A recipe's run: its body, as merged on main, is what the agent is asked. */
  recipe?: { name: string; body: string };
  /**
   * A joined part's run (ADR 0085): its `pr` pushes its branch for the join, with no PR, so the
   * box runs no full checks on it and doesn't bring it up to date with main.
   */
  joined?: true;
}

/** Why the agent stopped before its answer: its clock, your plan's limit, a crash, an answer that
 * didn't read, or your `stop` (that comment). A crash or no answer carries what the agent ended on,
 * when it said (its model's last error, in its words), and the model that said it. */
export type Stop =
  | { why: "clock"; minutes: number }
  | { why: "plan"; window: string; resets?: string }
  | { why: "crash"; code: number; error?: AgentError }
  | { why: "no-answer"; error?: AgentError }
  /** `button`: Stop the run from the web chat (ADR 0069), answered on the status, not in a reply. */
  | { why: "asked"; comment: number; button?: true };

/** An agent's last error: the model ("Sonnet", "glm-5.3-flash at openrouter.ai") and its words. */
export interface AgentError {
  by: string;
  said: string;
}

/** What the box saw of a think (meta.json), beside the agent's own result. */
export interface ThinkMeta {
  /** It read content from outside the run: `elsewhere`, or a tool's look calls (`looked`). */
  readOutside: boolean;
  /** The tools whose look calls it made (["notion"]): a form whose `after` names them all counts. */
  looked?: string[];
  /**
   * It read anything else from outside: the web or a command that fetches, a check, a read
   * profile's repos (ADR 0049). No form counts after it.
   */
  elsewhere?: true;
  touchesWorkflows: boolean;
  /** Its commits touch a workflow or an action (ADR 0075): decide reads the change apply holds. */
  holds?: true;
  /** That change, as decide read it from the commits (the box's, never the agent's). */
  held?: Held;
  /** When the box read the pages it gave this turn (ADR 0070): a page changed after it isn't
   * written over. */
  pagesAt?: string;
  checkOutput?: string;
  checkHash?: string;
  /** The agent stopped before its answer. */
  stopped?: Stop;
  /** Your comments written while it worked that it took in before it answered: this run's too. */
  caughtUp?: number[];
  /** Its commits are in work.bundle. */
  commits?: boolean;
  /** Its repo has no main yet: those commits would be a new project's first push. */
  firstPush?: boolean;
  /** The plan those commits add or change (plans/<id>.plan.md): its id. */
  plan?: string;
  /** Its handoff for the next run (out/handoff.md, ADR 0041), however the run ended. */
  handoff?: string;
  /**
   * Why its PR opens as a draft, said first (task #791): main moved while it worked, and the finish
   * couldn't bring the branch up to date and checked, so it opens as the agent left it.
   */
  draft?: string;
  /** The agent's session, for a stay's next turn to carry on in (ADR 0057). */
  session?: string;
  /** A stay's turn (ADR 0057): a change it commits goes to its job's own push (ADR 0076). */
  stayed?: true;
  /** What that session had counted, for an agent that counts from its start: the next turn's base. */
  used?: SessionUsed;
}

/**
 * A run's workflow change, held (ADR 0075 §5.2): apply pushes the rest of its work without it, and
 * your yes pushes this patch. Read by the box from the run's commits, never said by the agent.
 */
export interface Held {
  files: string[];
  /** Where the task's branch left its base: what each held file goes back to, the patch's start. */
  at: string;
  patch: string;
  sha256: string;
  /** Each file's facts (§5.3), in the order of `files`. */
  facts: string[];
  /** It's all the run's commits change: nothing else is pushed before your yes. */
  only: boolean;
  /** Why it isn't listed (§5.4, a key, a patch too big for one yes): it stays held, said. */
  why?: string;
  /** What looks like a key is in it: the scan refuses the whole push, as any key's. */
  key?: true;
  /** `main` changed one of its files since the branch's copy: the patch carries main's lines too. */
  mainNewer?: true;
}

/** One change a run makes, as data; apply makes it, each safe to repeat. */
export type Write =
  | {
      w: "reply";
      kind: ReplyKind;
      state: string;
      text: string;
      question?: string;
      /** Short answers to the question, as buttons where a chat can. */
      choices?: string[];
      /** The list it asks your yes for: its code, or `github` (ReplyLine's `list`, ADR 0049). */
      list?: string;
      /** An answer in a project's chat (ReplyLine's `keep`, ADR 0070): **Keep on page** under it. */
      keep?: true;
      /** A Personality change (ReplyLine's `undo`, ADR 0078): **Change it back** under it. */
      undo?: true;
      links?: Link[];
      files?: string[];
      problem?: Problem;
      step: string;
      occasion?: string;
      /** From a run that read outside content (ADR 0044): its images are made inert before it's
       * posted, as GitHub's image proxy would fetch them, and a URL can carry data. */
      outside?: true;
    }
  | { w: "labels"; add?: string[]; remove?: string[] }
  /**
   * `forget: …`, or a run's `forget` (ADR 0078): the one note holding these words, taken off its
   * page by the box. A guest's (`guest`, by their id) comes off their memory page alone.
   */
  | { w: "forget"; words: string; guest?: string }
  /**
   * `afterPush`: only once this run's push went through (ADR 0085: a joined part closes with its
   * branch on GitHub, else it stays open and says why).
   */
  | { w: "close"; reason?: "completed" | "not_planned"; afterPush?: true }
  | { w: "reopen" }
  | { w: "note"; topic: string; line: string; guest?: string }
  /**
   * `personality: …`, or a run's `personality` (ADR 0078): the Personality page's new words (a
   * preset's by its name), the Default (`default`: the page closes) or its last words (`undo`). A
   * guest's is the Personality on their memory page.
   */
  | { w: "personality"; set: PersonalityWord; guest?: string }
  /**
   * Library pages rewritten from the run's files (ADR 0069): its project's, or, when it read
   * nothing from outside, the Library's own (a Journal); never an always page or another project's.
   */
  | {
      w: "pages";
      pages: { page: string; file: string }[];
      project?: string;
      outside: boolean;
      /** When the run's turn read the pages (ADR 0070): one changed since is left as it is. */
      since?: string;
      /** The task they came from, for the project's Log. */
      chat?: number;
      /**
       * A guest's run (ADR 0071), by the guest's id: only its own project's pages, and a new one
       * gets their mark.
       */
      guest?: string;
    }
  | { w: "calls"; calls: ToolCall[]; fingerprint: string }
  /**
   * Chats closed as done, as the 30-day close does: a clean start's after your yes (ADR 0070), or a
   * project's as you close it. `why` is their status line: a clean start's when none is given.
   */
  | { w: "close-chats"; chats: { number: number; labels: string[] }[]; why?: string }
  /**
   * A project's pages (its `project:<name>` label) closed or opened with it (task #744): closed as
   * it closes, open as it opens again, so none waits to be closed by hand. A guest's project's
   * (`guest`, their id) takes only their pages; yours, none of a guest's.
   */
  | { w: "project-pages"; label: string; state: "open" | "closed"; guest?: string }
  | {
      w: "push";
      repo: string;
      branch: string;
      kind: "closes" | "part-of" | "publish";
      title: string;
      body: string;
      /**
       * A big change's doc (ADR 0080): its PR closes the task, and its merge starts the build. The
       * PR is recorded as a doc (`change`) all the same.
       */
      doc?: true;
      preview?: boolean;
      /**
       * A draft (task #791): true when the finish couldn't bring it up to date with main; false
       * marks a PR Shipify made a draft ready again, once a run's work is up to date and checked.
       * None (a stay's turn, which brings nothing up to date) leaves it as it is.
       */
      draft?: boolean;
      /** A repo's default branch, when it isn't `main` (ADR 0045): the PR's base. */
      base?: string;
      open?: undefined;
    }
  /**
   * Kept work: a failed or stopped run's commits wait on the task's branch, and no PR opens.
   * `quiet`: a question's (ADR 0041), whose reply it never changes; a push that fails is logged.
   * `join`: a joined part's branch (ADR 0085), for the join on that task.
   */
  | {
      w: "push";
      repo: string;
      branch: string;
      open: false;
      kind?: undefined;
      quiet?: true;
      join?: number;
      base?: string;
    }
  | { w: "preview"; repo: string; pr: string }
  /** The workflow change you approved (ADR 0075 §5.5): its patch pushed to the task's branch, once. */
  | { w: "workflow"; change: HeldList; code: string }
  /** A task first (ADR 0075 §6), on your yes: opened as a sub-task this task waits for, and started. */
  | { w: "first"; part: NewPart; parent: number }
  /**
   * Separate work (ADR 0080), on your yes: opened as a chat of the project this task is in
   * (`project`), or of its own, and started; nothing waits for it.
   */
  | { w: "separate"; part: NewPart; project?: number }
  | { w: "dispatch"; job: "run" | "github" }
  /**
   * A split's parts opened as sub-issues of the task, on your `yes` (ADR 0066), and the ready ones,
   * by their place in `parts`, started (ADR 0080). `join`: a joined split's (ADR 0085).
   */
  | { w: "split"; parts: NewPart[]; start: number[]; join?: true }
  /**
   * A run of one of the task's family: a part your `go` or a merge starts (ADR 0066), a task that
   * carries on (ADR 0080), or a join (ADR 0085). `unstay`: its `staying` off first, so its stay
   * leaves at once. `afterPush`: only once this run's push went through.
   */
  | {
      w: "start";
      n: number;
      unstay?: true;
      afterPush?: true;
      /**
       * A joined split's parent (ADR 0085): started only when a read then finds every part of its
       * split closed, so the last of parts that close at once starts it.
       */
      ifAllClosed?: true;
    }
  /** Your words copied onto a related task, and its run started (ADR 0080). */
  | { w: "pass"; n: number; words: { id: number; at: string; text: string }[] }
  /**
   * A reply on the parent of the task this run is on (ADR 0066): a part dropped, or every part
   * closed, which closes it (`close`) and takes `started` off.
   */
  | {
      w: "tell";
      n: number;
      /** That task's title, when it isn't the parent (a task first's, ADR 0075). */
      title?: string;
      kind: ReplyKind;
      state: string;
      text: string;
      step: string;
      close?: true;
      /** Only once this run's push went through (a joined part's, ADR 0085). */
      afterPush?: true;
    }
  | { w: "coming-up" }
  | { w: "react"; comment: number; content: "eyes" | "+1" };

/** What plan decided: nothing, the box alone, a think first, or the github job's work. */
export type Plan =
  | { do: "nothing"; why: string; state?: TaskState }
  | { do: "box"; writes: Write[]; state: TaskState; why: string }
  /** `writes`: what the box makes anyway (a note, a command's answer), applied before the agent's. */
  | { do: "think"; think: Think; state: TaskState; why: string; writes?: Write[] }
  | {
      do: "github";
      job: "operate" | "prepare" | "close-prs" | "sign-in";
      state: TaskState;
      why: string;
    };

/** What a think's result became: the writes, and what the run needs minted for them. */
export interface Decided {
  writes: Write[];
  state: TaskState;
  needs: { repo?: string; act?: string; workflows?: boolean };
}

export type { Result };
