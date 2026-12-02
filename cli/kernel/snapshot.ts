// A task, read once (ADR 0031): its issue, its comments with who really wrote each, its status,
// and what decide needs beside them (a deploy's state, the tools' act calls).
// The task step reads the record (ADR 0045) and names the task's account, so plan's tokens are
// minted for it; plan carries on from that read, reading each repo with its own account's key.
// This is the run's only read of the task; decide works from it with no GitHub.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boxCache, forms, rec, runUrl, timeZone, workspace } from "../commands/task/context.ts";
import {
  closingPr,
  deployState,
  errandState,
  GIVE_UP_MS,
  mergedDeploy,
  mergedPr,
  productionUrl,
  releaseState,
  releaseStateAsync,
} from "../commands/task/deploys.ts";
import { cleanable } from "../commands/task/sweep.ts";
import {
  isAgain,
  LIBRARY_LABEL,
  namesPick,
  PROJECT_LABEL,
  pickedLine,
  pickerAsked,
  readFrom,
  readPass,
  readReply,
  RUN_WRITER,
  withoutLine,
  wordOf,
} from "../contracts/index.ts";
import { adapterOf, parseUse, useChoices, useCommand } from "../lib/agents.ts";
import { PLATFORM_ROOT } from "../lib/config.ts";
import type { Form } from "../lib/form-reader.ts";
import { ghRun, platformRepo, repoOfPr } from "../lib/github.ts";
import { accountList, platformAccount, taskAccount, yourAccounts } from "../lib/accounts.ts";
import { planFor } from "../lib/plan.ts";
import { maskSecrets } from "../contracts/index.ts";
import type { RecordComment, RecordIssue } from "../lib/plugins/record.ts";
import { type RepoRef, repoFor, reposKept } from "../lib/projects-on-github.ts";
import { RECIPE_LABEL, recipeFile, recipeOf } from "../lib/recipes.ts";
import { loadRegistry } from "../lib/registry.ts";
import { isStatusIssue } from "../lib/status-issue.ts";
import {
  droppedBy,
  findStatus,
  looksAt,
  nextBranch,
  PLATFORM,
  parseTask,
  parseTitle,
  repeatForm,
  type TaskState,
  type TaskTitle,
  taskForm,
} from "../lib/task.ts";
import { loadTools } from "../lib/tools.ts";
import { defaultAgent, executors, taskChoice } from "./agent.ts";
import { type Context, guestOf, type ToolAct, yourWords } from "./decide.ts";
import { instantAnswer } from "./instant.ts";
import { hash8 } from "./keys.ts";
import { isFirst, replyWords } from "./parts.ts";
import { placed, readsFamily } from "./projects.ts";
import type { Author, Said, Snapshot, Trigger } from "./types.ts";

/** The door App's login on GitHub (`<slug>[bot]`): its comments are your words through a chat. */
export const doorLogin = () => {
  const slug = process.env.SHIPIFY_DOOR_SLUG;
  return slug ? `${slug}[bot]` : undefined;
};

/** Words that start by naming this task (`#12 close`, as a chat carries a task on): the words alone. */
export const withoutTaskRef = (text: string, n: number) =>
  text.replace(new RegExp(`^\\s*#${n}(?!\\d)[\\s:,.-]*`), "");

/** Your login: with none set, nothing runs (fails closed). */
const ownerLogin = () => process.env.SHIPIFY_OWNER || undefined;

const unedited = (c: { created_at?: string; updated_at?: string }) =>
  !c.updated_at || !c.created_at || Date.parse(c.updated_at) - Date.parse(c.created_at) < 2_000;

/** Who wrote a comment or an issue, from the record's author and, for the door, its `from` line. */
function authorOf(
  login: string,
  body: string | null | undefined,
  never: boolean,
): { author: Author; from?: ReturnType<typeof readFrom> } {
  const owner = ownerLogin();
  if (owner && login === owner) return { author: "owner" };
  // Your words a run passed here from a related task (ADR 0080): yours to read, only unedited.
  if (login === RUN_WRITER) return { author: never && readPass(body) ? "passed" : "run" };
  const door = doorLogin();
  if (door && login === door && never) {
    const from = readFrom(body);
    // A guest's words (ADR 0071) are never yours: they approve nothing.
    if (from) return { author: from.guest ? "guest" : "door", from };
  }
  return { author: "other" };
}

/** A task as GitHub records it: its issue, its comments, and its status, as the task step reads it. */
export interface TaskRecord {
  issue: RecordIssue;
  comments: RecordComment[];
  state: TaskState;
  statusId?: number;
}

/** The task step's saved read (ADR 0045): the record, once. The status comment counts only when a run
 * wrote it and no one else edited it since. */
export function readRecord(n: number): TaskRecord {
  // One read (ADR 0069): the issue, its comments, and who last edited each (the status comment's).
  const read = rec().task(n);
  const { issue } = read;
  const comments = read.comments.map(({ editor: _, ...c }) => c);
  const found = findStatus(comments);
  if (found.comment) {
    const id = found.comment.id;
    const editor = read.comments.find((c) => c.id === id)?.editor;
    if (editor && editor !== RUN_WRITER) {
      process.stderr.write(
        `  … the status comment was edited by ${editor}: starting from the task\n`,
      );
      return { issue, comments, state: findStatus([]).state };
    }
  }
  return {
    issue,
    comments,
    state: found.state,
    ...(found.comment ? { statusId: found.comment.id } : {}),
  };
}

/** The task step's read, as its file saved it: when it was read (`at`, ADR 0051 B2 — apply reads
 * only the comments from there on), with this run's id to say it's this attempt's. */
export function taskReadOf(
  n: number,
): { run?: string; at?: string; record: TaskRecord } | undefined {
  const file = join(workspace(), ".tasks", String(n), "task.json");
  if (!existsSync(file)) return undefined;
  const saved = JSON.parse(readFileSync(file, "utf8")) as {
    run?: string;
    at?: string;
    record: TaskRecord;
  };
  return saved.record ? saved : undefined;
}

/** A task's body as written (the door's line taken off), and who wrote it. */
function bodyOf(issue: RecordIssue) {
  const body = issue.body ?? "";
  const ia = authorOf(issue.user.login, body, true);
  return { words: ia.from ? withoutLine(body) : body, ia };
}

/** A task's title and words as a fingerprint (its snapshot's `bodyHash`): an edit changes it. */
export const textHash = (issue: RecordIssue) => hash8(`${issue.title}\n${bodyOf(issue).words}`);

/** A record's words: what was said on it, and its body as written. */
function wordsOf(n: number, r: TaskRecord) {
  return { said: saidOf(n, r.comments, r.statusId), ...bodyOf(r.issue) };
}

/**
 * What a task's title and form ask (ADR 0031). A guest's (ADR 0071) are only words for their
 * agent: no operation, repo, note or form of theirs reaches the box, whatever they type.
 */
function parsedOf(title: string, words: string, guest: string | undefined, all: Form[]) {
  if (!guest) return parseTask(title, words, all);
  // But their own memory (ADR 0078): `remember: …`, `forget: …` and `personality: …` write their
  // page alone, which has no topics.
  const own = parseTitle(title);
  return own.kind === "remember" || own.kind === "forget" || own.kind === "personality"
    ? ({ kind: own.kind, ask: own.ask } as TaskTitle)
    : ({ kind: "none", ask: title.trim() } as TaskTitle);
}

/**
 * The account a task works on besides Shipify's own (ADR 0045), from its record alone: what the
 * task step says, so the token minted before plan is for the account plan reads. None: Shipify's
 * own.
 */
export function recordAccount(n: number, r: TaskRecord): string | undefined {
  const { said, words, ia } = wordsOf(n, r);
  const parsed = parsedOf(r.issue.title, words, ia.from?.guest, forms());
  return taskAccount({
    project: r.state.project,
    work: r.state.pending.work?.project,
    // A new project plans in Shipify: Shipify's own account, whatever its words look at.
    titled:
      parsed.kind === "app" || parsed.kind === "op"
        ? parsed.project
        : parsed.kind === "new"
          ? PLATFORM
          : undefined,
    looks: [
      ...new Set(
        yourWords({ issue: { title: r.issue.title, body: words }, said }).flatMap(looksAt),
      ),
    ],
  });
}

/**
 * The repos a task's words name, which plan's kept lists must have (ADR 0081): the title's, and each
 * one its new words look at (the task's text when it's new or edited, and your messages no run has
 * read). Words read before named theirs to an earlier plan, which read the list then. Each goes to
 * its owner's list: Shipify's own account's (a plain name too), or the task's other account's.
 */
export function namedRepos(o: {
  titled?: string;
  fresh: string[];
  own: string;
  account?: string;
}): { own: string[]; theirs: string[] } {
  const names = [...new Set([...(o.titled ? [o.titled] : []), ...o.fresh.flatMap(looksAt)])];
  const ownerOf = (r: string) => (r.includes("/") ? r.split("/")[0]?.toLowerCase() : undefined);
  const account = o.account?.toLowerCase();
  return {
    own: names.filter((r) => [undefined, o.own.toLowerCase()].includes(ownerOf(r))),
    theirs: account ? names.filter((r) => ownerOf(r) === account) : [],
  };
}

/**
 * The read token for a repo (ADR 0045): the repos App's for one on the task's other account (the
 * token minted for it before plan), else the bot's.
 */
export function readTokenFor(repo: string | undefined, account?: string): string | undefined {
  const owner = repo?.split("/")[0]?.toLowerCase();
  return account && owner === account
    ? process.env.SHIPIFY_ACCOUNT_TOKEN || undefined
    : process.env.SHIPIFY_READ_TOKEN || undefined;
}

/**
 * The task as one read of GitHub. `record`: the task step's read of it, carried on from (a step
 * that has none reads it now). `look`: plan's own, which also looks the task's outside repos up
 * (ADR 0044); the other steps' snapshots don't need them.
 */
export async function snapshot(
  n: number,
  trigger: Trigger,
  opts: { look?: boolean; record?: TaskRecord } = {},
): Promise<{ s: Snapshot; ctx: Context }> {
  const r = opts.record ?? readRecord(n);
  const { issue, state, statusId } = r;
  const owner = ownerLogin();
  const statusIssue = isStatusIssue(issue);
  const labels = issue.labels.map((l) => l.name);
  const account = recordAccount(n, r);
  const { said, words, ia } = wordsOf(n, r);
  const all = forms();
  const guest = ia.from?.guest;
  const parsed = parsedOf(issue.title, words, guest, all);
  // The repos your words name: a list kept on the box must have them, else it's read again.
  const named = parsed.kind === "app" || parsed.kind === "op" ? parsed.project : undefined;
  const needs = namedRepos({
    ...(named ? { titled: named } : {}),
    fresh: [
      ...(state.bodyHash === textHash(issue) ? [] : [issue.title, words]),
      ...said
        .filter((c) => (c.author === "owner" || c.author === "door") && c.id > state.seen)
        .map((c) => c.text),
    ],
    own: platformAccount(),
    ...(account ? { account } : {}),
  });
  // A box keeps its repo lists in the runner's own cache for the next runs' plans; elsewhere none.
  const keep = boxCache();
  const accountToken = account ? process.env.SHIPIFY_ACCOUNT_TOKEN || undefined : undefined;

  // Its reads of GitHub, all at once (ADR 0051 B3): each PR the task still thinks open, your
  // repos, and its other account's. Each PR with its own account's key.
  const prsRead = Promise.all(
    (state.prs ?? [])
      .filter((url) => state.prInfo?.[url]?.state === "open")
      .map(async (url) => ({
        url,
        now: (await releaseStateAsync(url, readTokenFor(repoOfPr(url), account))).state,
      })),
  );
  // The projects and repos a task can name and its agent can read: this machine's registry (a PC:
  // its projects), else GitHub's (a box keeps none: your projects and your other repos).
  const reposRead = (async (): Promise<RepoRef[]> => {
    try {
      const local = loadRegistry().projects.map((p) => p.id);
      if (local.length)
        return local.map((id) => ({
          name: id,
          repo: repoFor(id),
          sizeKB: 0,
          project: true,
          branch: "main",
        }));
    } catch {}
    try {
      return await reposKept(process.env.SHIPIFY_READ_TOKEN || undefined, {
        ...(keep ? { keep } : {}),
        needs: needs.own,
      });
    } catch {
      return [];
    }
  })();
  const theirsRead =
    account && accountToken
      ? reposKept(accountToken, {
          account,
          ...(keep ? { keep } : {}),
          needs: needs.theirs,
        }).then(
          (v) => ({ v }),
          (e: unknown) => ({ e }),
        )
      : undefined;

  // A merge or a close is seen (`go`, `preview`, `start over` and repeats act on what's true).
  let merged = false;
  const ended: string[] = [];
  for (const { url, now } of await prsRead) {
    const info = state.prInfo?.[url];
    if (!info) continue;
    if (now === "merged" || now === "closed") {
      info.state = now;
      ended.push(url);
    }
    merged ||= now === "merged";
  }
  // A merge ends its branch: the task's next work starts a new one from the default branch, so its
  // PR holds only the new commits (a repo may keep merged branches, and a squash leaves them off).
  const open = (state.prs ?? []).some((u) => state.prInfo?.[u]?.state === "open");
  if (merged && state.branch && !open) state.branch = nextBranch(state.branch);

  const read = guest ? undefined : taskForm(words, all);
  const rf = repeatForm(read);
  const repos = await reposRead;
  // The task's other account (ADR 0045): its repos, by owner/name, when the repos App reached it,
  // and only on the account you added (its pinned id); else why not, in GitHub's words.
  let reached = false;
  let why: string | undefined = account && !accountToken ? "no-token" : undefined;
  const got = theirsRead && (await theirsRead);
  if (account && got)
    try {
      if ("e" in got) throw got.e;
      const theirs = got.v;
      const pinned = accountList().find((a) => a.login === account)?.id;
      const other = theirs.find((r) => pinned && r.ownerId && r.ownerId !== pinned);
      if (other)
        why = `\`${account}\` is another account now (GitHub's id for it changed): check it's still yours, then add it again (pnpm ship bot repos ${account} --remove --yes, then pnpm ship bot repos ${account} --yes)`;
      else {
        repos.push(...theirs);
        reached = true;
      }
    } catch (e) {
      why = maskSecrets(
        String((e as Error).message ?? e)
          .trim()
          .split("\n")
          .pop() ?? "",
      ).slice(0, 200);
    }
  const projects = repos.filter((r) => r.project).map((r) => r.name);

  const s: Snapshot = {
    n,
    issue: {
      title: issue.title,
      body: words,
      state: issue.state,
      stateReason: issue.state_reason,
      closedAt: issue.closed_at,
      labels,
      author: ia.author,
      ...(ia.from ? { from: ia.from } : {}),
      isPr: Boolean(issue.pull_request),
    },
    said,
    state,
    ...(ended.length ? { ended } : {}),
    ...(statusId ? { statusId } : {}),
    trigger,
    now: new Date().toISOString(),
    run: {
      id: process.env.GITHUB_RUN_ID ?? `local-${Date.now()}`,
      ...(runUrl() ? { url: runUrl() } : {}),
    },
    parsed,
    ...(read ? { form: read } : {}),
    ...(rf ? { repeatForm: rf } : {}),
    ...(firstUseOf(read, words) ? { firstUse: firstUseOf(read, words) } : {}),
    bodyHash: textHash(issue),
    projects,
    repos,
    ...(account ? { account: { login: account, reached, ...(why ? { why } : {}) } } : {}),
    accounts: {
      own: platformAccount(),
      listed: yourAccounts(),
      ...(process.env.SHIPIFY_REPOS_SLUG ? { app: process.env.SHIPIFY_REPOS_SLUG } : {}),
    },
    // Pages and saving start no agent (ADR 0069): a Library page as a notebook page, and a
    // project's opening or edit (words in its thread still do).
    isTask:
      Boolean(owner) &&
      !statusIssue &&
      !labels.includes("notebook") &&
      !labels.includes(LIBRARY_LABEL) &&
      !(labels.includes(PROJECT_LABEL) && (trigger.kind === "opened" || trigger.kind === "edited")),
  };
  const looked = opts.look ? lookedUp(s, process.env.SHIPIFY_READ_TOKEN || undefined) : undefined;
  if (looked) s.looked = looked;
  // A split task's family (ADR 0066) and its project (ADR 0069): one read by plan, only for a part,
  // a task with parts, a project, or a chat in one; and a task that waits for its tasks first
  // (ADR 0080), whose family says when they've closed.
  if (
    opts.look &&
    (readsFamily(labels, words, issue.sub_issues_summary?.total ?? 0) ||
      Boolean(s.state.waits?.length))
  )
    try {
      const me = {
        number: n,
        title: issue.title,
        body: words,
        state: issue.state === "closed" ? ("closed" as const) : ("open" as const),
        labels,
      };
      Object.assign(s, placed(me, rec().family(n)));
    } catch (e) {
      process.stderr.write(`  … its sub-tasks couldn't be read: ${(e as Error).message}\n`);
      s.familyUnread = true;
    }
  // A joined split's parts, once every one has closed (ADR 0085): their briefs and last replies,
  // for the join's prompt, in one read more; until the join's PR is open, so a run that carries
  // it on (`continue`) has them too, and none after. Failing, the prompt says what it couldn't read.
  const split = s.family?.parent.number === n ? s.family.parts.filter((p) => !isFirst(p)) : [];
  const prOpen = (state.prs ?? []).some((u) => (state.prInfo?.[u]?.state ?? "open") === "open");
  if (
    opts.look &&
    state.join &&
    !prOpen &&
    split.length &&
    split.every((p) => p.state === "closed")
  )
    try {
      s.joined = rec()
        .joinRead(n)
        .map((p) => {
          const reply = p.comments.findLast((c) => c.author === RUN_WRITER && readReply(c.body));
          return {
            number: p.number,
            body: p.body,
            ...(reply ? { reply: replyWords(reply.body) } : {}),
          };
        });
    } catch (e) {
      process.stderr.write(`  … the parts to join couldn't be read: ${(e as Error).message}\n`);
      s.joined = [];
    }
  // A clean start (ADR 0070): its chats, read only when your new words ask for one (a new chat's
  // too), or say yes to its list. The read failing leaves none: nothing is listed or closed.
  const asks = [
    ...said.filter((c) => c.id > state.seen && c.author !== "run" && c.author !== "other"),
    ...(statusId ? [] : [{ text: issue.title }]),
  ].map((c) => wordOf(c.text));
  // Never for a guest's task: the list is your chats.
  if (
    opts.look &&
    !guest &&
    asks.some((w) => w === "clean start" || (w === "yes" && state.pending.clean))
  )
    try {
      s.cleanable = cleanable(rec(), n, s.now);
    } catch (e) {
      process.stderr.write(
        `  … the chats for a clean start couldn't be read: ${(e as Error).message}\n`,
      );
    }
  return { s, ctx: context(s) };
}

/**
 * What GitHub says of each `owner/name` the task's words look at that isn't yours (ADR 0044): one
 * call each, with plan's read key (any App reads a public repo). So a word that's a file's path
 * (`look at src/App.tsx`) is only a word, and anyone else's repo is read under its own name, its
 * size known before its clone. None when the words look at nothing of the kind.
 */
export function lookedUp(
  s: Pick<Snapshot, "issue" | "said" | "repos"> & Partial<Pick<Snapshot, "parsed">>,
  token?: string,
): Snapshot["looked"] {
  const out: NonNullable<Snapshot["looked"]> = {};
  // Your accounts' repos are never looked up as someone else's (ADR 0045): the repos App reads them.
  const listed = yourAccounts();
  // A title's owner/name too (ADR 0045): a repo GitHub has, on an account you haven't added, is
  // told how to add; one it hasn't (`CI/CD: …`) is only words.
  const titled =
    s.parsed &&
    (s.parsed.kind === "app" || s.parsed.kind === "op") &&
    s.parsed.project?.includes("/")
      ? [s.parsed.project]
      : [];
  for (const ref of new Set([...yourWords(s).flatMap(looksAt), ...titled])) {
    const lower = ref.toLowerCase();
    if (
      !ref.includes("/") ||
      out[lower] ||
      s.repos.some((r) => r.repo.toLowerCase() === lower) ||
      listed.includes(lower.split("/")[0] ?? "")
    )
      continue;
    const r = ghRun(["api", `repos/${ref}`, "--jq", "[.full_name, .size, .private] | @tsv"], {
      token,
      timeoutMs: 30_000,
    });
    if (r.code) {
      out[lower] = { status: Number(/HTTP (\d{3})/.exec(r.stderr)?.[1] ?? 0) };
      continue;
    }
    const [repo, size, hidden] = r.stdout.trim().split("\t");
    // Private, yet not among your repos: another account's (or one of yours archived), unread.
    out[lower] = hidden === "true" || !repo ? { status: 404 } : { repo, sizeKB: Number(size) || 0 };
  }
  return Object.keys(out).length ? out : undefined;
}

/** A task's comments as what was said, each with who really wrote it; its status comment left out. */
export function saidOf(n: number, comments: RecordComment[], statusId?: number): Said[] {
  return comments
    .filter((c) => c.id !== statusId)
    .map((c) => {
      const never = unedited(c);
      const a = authorOf(c.user.login, c.body, never);
      // A run's reply names the files it made (ADR 0071): the next run in the chat gets them.
      const made = a.author === "run" ? readReply(c.body)?.files : undefined;
      // The watch's start once more (task #786, #853): the door App's, never your words.
      const again = a.author === "other" && c.user.login === doorLogin() && isAgain(c.body);
      return {
        id: c.id,
        author: a.author,
        text: withoutTaskRef(withoutLine(c.body), n),
        at: c.created_at,
        edited: !never,
        channel: a.from ? a.from.channel : "github",
        ...(a.from ? { from: a.from } : {}),
        ...(made?.length ? { made: made.map((f) => ({ name: f.name, ref: f.ref })) } : {}),
        ...(again ? { again: true as const } : {}),
      };
    });
}

/** The words a task starts with for its model: its form's Model field (Auto is none), else a line of
 * its text that is a `use` command. */
function firstUseOf(read: ReturnType<typeof taskForm>, body: string): string | undefined {
  if (read) {
    // As a `use` line says it, with or without the word `use`; empty or Auto is Auto.
    const model = typeof read.answers.model === "string" ? read.answers.model : "";
    const words = model
      .trim()
      .replace(/^use\s+/i, "")
      .toLowerCase();
    return words && words !== "auto" ? words : undefined;
  }
  // The line the door chose, chosen the same way (a word for the agent never hides the pick).
  const choice = taskChoice(findStatus([]).state);
  return pickedLine(body, executors(), choice, defaultAgent());
}

/** The agents that sign in with a code (ADR 0074): a login their adapter signs in to, by id. */
export const signsIn = (all = executors()): Record<string, string> =>
  Object.fromEntries(
    Object.entries(all)
      .filter(([, e]) => e.login && adapterOf(e)?.signIn)
      .map(([id, e]) => [id, e.name ?? id]),
  );

/**
 * What decide needs beside the snapshot with no read of GitHub: the tools, `use`, the plans and the
 * recipe in this checkout, your time zone and the links. All that decide's step needs after the
 * agent (`afterThink`).
 */
export function localContext(s: Snapshot): Context {
  const repo = platformRepo();
  const ctx: Context = {
    tools: toolActs(),
    use: (text, current) => {
      const words = useCommand(text);
      const all = executors();
      const now = current ?? taskChoice(s.state);
      // `/use` alone: the task's pick and what a `use` takes (a chat's buttons, as words).
      if (pickerAsked(text))
        return {
          reply: `This task uses ${current?.label ?? "Auto"}. A \`use\` takes ${useChoices(all, now.agent)}.`,
          asked: true,
        };
      if (words === undefined) return undefined;
      const next = parseUse(words, all, now, defaultAgent());
      // A guest's chats never use an agent whose login is a file its commands can read (ADR 0074):
      // it would think with your own sign-in.
      if (next && guestOf(s) && all[next.agent]?.login?.file)
        return {
          reply: `${all[next.agent]?.name ?? next.agent} isn't for this chat: it thinks with the owner's own sign-in. The choice stays ${current?.label ?? "Auto"}.`,
        };
      return next
        ? { use: next, reply: `From the next run: ${next.label}.` }
        : {
            reply: `“use ${words}” names no pick I can use, so the choice stays ${current?.label ?? "Auto"}. A \`use\` takes ${useChoices(all, now.agent)}.`,
            ...(namesPick(words, all) ? { tried: true } : {}),
          };
    },
    planMerged: (id) => existsSync(join(PLATFORM_ROOT, "plans", `${id}.plan.md`)),
    taskPlan: () => planFor(`${repo}#${s.n}`),
    timeZone: timeZone(),
    taskUrl: `https://github.com/${repo}/issues/${s.n}`,
    instant: (name, rest) => instantAnswer(name, Date.parse(s.now), rest),
    signsIn: signsIn(),
  };
  // A recipe's task: its file as merged on main, in this run's checkout (ADR 0032).
  const recipe = s.issue.labels.includes(RECIPE_LABEL.name) ? recipeOf(s.issue.title) : undefined;
  if (recipe) ctx.recipe = { name: recipe, read: recipeFile(PLATFORM_ROOT, recipe) };
  return ctx;
}

/** What decide needs beside the snapshot, read once: the local part, and what GitHub says of the
 * task's merge, release, errand and deploy. */
export function context(s: Snapshot): Context {
  const ctx = localContext(s);
  const token = process.env.SHIPIFY_READ_TOKEN || undefined;
  // Closed by its merge: the deploy to follow, or "Merged". Not a close the task made itself (done).
  // Read by whichever run comes first after it (ADR 0040: the close's own run may be replaced).
  const closed =
    s.issue.state === "closed" &&
    !droppedBy(s.issue.stateReason) &&
    !s.state.deploy &&
    s.state.phase !== "done" &&
    s.state.phase !== "dropped";
  const found = (st: TaskState) => {
    const merged = mergedDeploy(st, token);
    if (merged) ctx.merged = merged;
    else {
      const pr = mergedPr(st, (url) => readTokenFor(repoOfPr(url), s.account?.login));
      if (pr) ctx.mergedPr = pr;
    }
    return Boolean(ctx.merged || ctx.mergedPr);
  };
  if (closed && !found(s.state)) {
    // A PR opened outside a run closed it: GitHub's record names it, and its repo is the project.
    const pr = closingPr(s.n, token);
    if (pr && !s.state.prs.includes(pr)) {
      const repo = repoOfPr(pr)?.toLowerCase();
      const project = s.repos.find((r) => r.repo.toLowerCase() === repo)?.name;
      // Its own project, whatever the task named: the PR is what landed.
      found({ ...s.state, prs: [pr], ...(project ? { project } : {}) });
    }
  }
  const rel = s.state.pending.release;
  if (rel) {
    const r = releaseState(rel.pr, token);
    const url =
      r.state === "merged" && s.state.project ? productionUrl(s.state.project, token) : undefined;
    ctx.release = { ...r, ...(url ? { url } : {}) };
  }
  // An errand whose look has come (ADR 0054): its PR or branch read now, so its run tells what's
  // true now, whatever the due run saw.
  const on = s.state.repeat?.on;
  if (on && Date.parse(s.state.repeat?.next ?? "") <= Date.parse(s.now))
    ctx.errand = errandState(on, token);
  const d = s.state.deploy;
  if (d) {
    const r = deployState(d, token);
    const late = Date.now() - Date.parse(d.since) > GIVE_UP_MS;
    ctx.deploy =
      r.state === "up"
        ? {
            state: "live",
            ...(d.url ? { url: d.url } : {}),
            ...(d.staging ? { staging: true } : {}),
          }
        : r.state === "failed" || (r.state === "held" && r.run !== d.held)
          ? { state: r.state, ...(r.run ? { run: r.run } : {}) }
          : late || r.state === "unreadable"
            ? { state: "gone" }
            : { state: "waiting" };
  }
  return ctx;
}

/** Each tool's act calls, pre-approved forms and guest forms (tools.json), as decide checks them. */
export function toolActs(): Record<string, ToolAct> {
  const out: Record<string, ToolAct> = {};
  for (const [name, t] of Object.entries(loadTools())) {
    const act = (t as { act?: string[] }).act ?? [];
    const schemas =
      (
        t as {
          args?: Record<
            string,
            {
              required?: string[];
              properties?: Record<string, unknown>;
              warn?: Record<string, string>;
              files?: string;
            }
          >;
        }
      ).args ?? {};
    const pre = (t as { pre?: ToolAct["pre"] }).pre ?? [];
    const guest = (t as { guest?: ToolAct["guest"] }).guest;
    const warn = Object.fromEntries(
      Object.entries(schemas).flatMap(([c, sc]) => (sc.warn ? [[c, sc.warn]] : [])),
    );
    const files = Object.fromEntries(
      Object.entries(schemas).flatMap(([c, sc]) => (sc.files ? [[c, sc.files]] : [])),
    );
    out[name] = {
      ...(Object.keys(warn).length ? { warn } : {}),
      ...(Object.keys(files).length ? { files } : {}),
      calls: Object.fromEntries(
        act.map((c) => [
          c,
          (args: Record<string, unknown>) => {
            const sc = schemas[c];
            if (!sc) return true;
            if ((sc.required ?? []).some((k) => !(k in args))) return false;
            return !sc.properties || Object.keys(args).every((k) => k in (sc.properties ?? {}));
          },
        ]),
      ),
      pre,
      ...(guest?.length ? { guest } : {}),
    };
  }
  return out;
}
