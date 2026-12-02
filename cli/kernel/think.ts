// Think (ADR 0031): the agent's step, and the only one where project code runs. On a box it runs as
// the slot's own Linux user (lib/sandbox.ts) in a fresh folder: its own clone, a read-only copy of
// Shipify's tools and skills, the owner's files. It holds the agent's login, a read-only GitHub key
// and the run's look token (the tools' look keys stay with the run's look server, ADR 0077), and
// nothing that can write. What it leaves (result.json, files, its commits as a git bundle) is taken
// back into the runner's own folder once every process of the agent's is stopped.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { z } from "zod";
import { rec, timeZone, tryOr } from "../commands/task/context.ts";
import { readGuestMemory, readNotebook, readProjectPages } from "../commands/task/notebook.ts";
import {
  canonicalJson,
  errorLine,
  inboxTopic,
  MAX_FILES_OUT,
  maskSecrets,
  modelFacts,
  modelLookup,
  PERSONALITY_MAX,
  PERSONALITY_TOPIC,
  problem,
  shownProject,
  voiceOf,
} from "../contracts/index.ts";
import { accountOf } from "../lib/accounts.ts";
import { adapterOf, heldTo, loginOf, modelLabel, readExecutors } from "../lib/agents.ts";
import { ADD_ALL_BUT_CHECKOUTS } from "../lib/checkouts.ts";
import { cloneArgs, gitConfig, githubUrl, keyFor } from "../lib/clones.ts";
import { PLATFORM_ROOT } from "../lib/config.ts";
import { type LapClock, logLine } from "../lib/exec.ts";
import { copyValues } from "../lib/generate.ts";
import { ghRun, platformRepo } from "../lib/github.ts";
import { guestMemory, libraryGaps, librarySections, pagesFor, sameTopic } from "../lib/notebook.ts";
import { readPeople } from "../lib/people.ts";
import { planOfFile } from "../lib/plan.ts";
import {
  type Adapter,
  type AgentReport,
  LOOK_TOKEN,
  type SessionUsed,
} from "../lib/plugins/agent.ts";
import { repoFor } from "../lib/projects-on-github.ts";
import type { RunDetails } from "../lib/runs.ts";
import { onBox, onGitHubMachine } from "../lib/sandbox.ts";
import { SCANNED, type Scanned, scanAhead } from "../lib/secret-scan.ts";
import { loadTools } from "../lib/tools.ts";
import { type Turn, takeTurn, turnsFor } from "../lib/turns.ts";
import { type CheckOut, checkPins, RECORDS } from "./agent-check.ts";
import {
  agentForRun,
  choiceFor,
  defaultAgent,
  executors,
  guestCalls,
  promptTools,
  Stopwatch,
  taskChoice,
} from "./agent.ts";
import { guestOf, guestsProject, laterWords, openPr, waitingList } from "./decide.ts";
import { hash8 } from "./keys.ts";
import { type Look, lookTools, startLook } from "./look.ts";
import { familyLines } from "./parts.ts";
import { closedPagesNote, collateNotes, pageWordNotes, projectLines } from "./projects.ts";
import { doorLogin } from "./snapshot.ts";
import { binDir, type Place, placeFor } from "./place.ts";
import { asksOf, buildPrompt, coverEach } from "./prompt.ts";
import { type ReadIo, readRepos } from "./reads.ts";
import { RESULT_VERSION, Result, readResult, saidAs, stopWords } from "./result.ts";
import type { Said, Snapshot, Stop, Think, ThinkMeta } from "./types.ts";
import { isWorkflowFile } from "./workflows.ts";

// Each of think's steps stops at its own clock. Together they're the most a think can take, which
// task.yml's job limit covers (tests/workflows.test.ts): a run never outgrows its own job.
const CLONE_MINUTES = 5;
const LAYOUT_MINUTES = 5;
const SETUP_MINUTES = 15;
/** The session's clock (ADR 0059): the first ask and your words taken in share it. */
const AGENT_MINUTES = 200;
/**
 * Its clock on GitHub's machine (ADR 0083), whose jobs GitHub stops at 6 hours (HOSTED_JOB_MINUTES):
 * the rest of a think there (THINK_HOSTED_MINUTES) waits for no turn, and with this it still fits,
 * with room for the job's own setup there (tests/workflows.test.ts).
 */
export const HOSTED_AGENT_MINUTES = 145;
/** The agent's clock where this run is. */
const agentClock = () => (onGitHubMachine() ? HOSTED_AGENT_MINUTES : AGENT_MINUTES);
/** The fix round's own clock, when the box's checks fail. */
const FIX_MINUTES = 20;
const RULES_MINUTES = 2;
const VERIFY_MINUTES = 25;
const GIT_MINUTES = 2;
/** The box's checks (gate): its PR's rules, the change's files read out for the secret scan (two
 * git steps), then make verify, with the scan beside it on a shorter clock (SCAN_MINUTES). */
const CHECKS_MINUTES = RULES_MINUTES + 2 * GIT_MINUTES + VERIFY_MINUTES;
/** The most the box's checks wait for their turn (lib/turns.ts), then they run all the same. */
const TURN_MINUTES = 15;
/** The secret scan beside make verify: gitleaks takes about 35 s to start on a Raspberry Pi 4. */
const SCAN_MINUTES = 5;
/** What you wrote while it worked is taken in only with this much of the agent's clock left. */
const CATCH_UP_MINUTES = 5;
/** A stay's turn on a project: it makes a change it's asked for itself, as any work run does, and
 * its job pushes it (ADR 0076). */
export const STAY_WORK_NOTE = (project: string) =>
  `This turn comes from a stay, in your clone of \`${project}\` as your last turn left it. If they ask for a change, make it here as before: commit, run its tests, and ask for the PR (the box checks and pushes it after this turn, with no new run). Never set \`work\` for \`${project}\`: that would start a new run for what this one does.`;
/** What went wrong after a stay's last answer, which its session never saw (a push the secret scan
 * refused, a call that failed): said, so its turn can put it right. */
export const STAY_FAILED_NOTE = (what: string, project?: string) =>
  `After your last answer, the box said: "${what}"${project ? " What you committed is still in your clone: a commit on top that fixes it is sent with it." : ""}`;
/** How often a run reads its task for your `stop` while the agent works: one small read. */
const STOP_EVERY_MS = 60_000;
/** `ship refresh` on a box: the CLI's start, a merge, and `make version` twice. */
const REFRESH_MINUTES = 5;
/**
 * The finish (ADR 0059): main fetched, refreshed, checked once more, bundled again. Its read key's
 * hour holds it, decide and apply (keyRunsOut), so its checks wait for their turn only for the room
 * this clock has left (upToDate), never longer.
 */
export const FINISH_MINUTES = CLONE_MINUTES + REFRESH_MINUTES + CHECKS_MINUTES + 2 * GIT_MINUTES;
/** The clone, a new repo's layout and setup; a branch behind main refreshed, and the way back if
 * it stops; the agent and its fix round; the box's checks, twice with the fix round, each with its
 * wait for a turn; three git steps (is there a main, the work-in-progress commit, the bundle); and
 * the finish after it. */
export const THINK_MINUTES =
  CLONE_MINUTES +
  LAYOUT_MINUTES +
  SETUP_MINUTES +
  REFRESH_MINUTES +
  GIT_MINUTES +
  AGENT_MINUTES +
  FIX_MINUTES +
  2 * (TURN_MINUTES + CHECKS_MINUTES) +
  3 * GIT_MINUTES +
  FINISH_MINUTES;
/** The same on GitHub's machine (ADR 0083): the agent's shorter clock, and no wait for a turn (one
 * slot a machine). */
export const THINK_HOSTED_MINUTES =
  THINK_MINUTES - AGENT_MINUTES + HOSTED_AGENT_MINUTES - 2 * TURN_MINUTES;
/** A merge left half-done (the agent stopped mid-merge), dropped: conflict markers are never kept. */
const DROP_HALF_MERGE =
  'if [ -f "$(git rev-parse --git-dir)/MERGE_HEAD" ]; then git merge --abort; fi';
/**
 * The agent's settings made fresh before an ask, as the agent: every path after $1 removed (made
 * writable first: a read-only folder may hold what a run put there), and those after the first $1
 * made again, empty and read-only.
 */
const FRESH =
  'n=$1; shift; chmod -R u+w -- "$@" 2>/dev/null; rm -rf -- "$@" || exit 1; shift "$n"; [ "$#" -eq 0 ] || mkdir -p -m 555 -- "$@"';
/** The most of its handoff the task's status keeps (ADR 0041): the task's Progress (ADR 0069). */
export const HANDOFF_MAX = 16_000;
/** The lines of failed checks the reply shows and the agent is told: a test runner's summary. */
const VERIFY_TAIL = 60;
const CHECK_SECONDS = 60;
const CHECK_MAX = 4 * 1024;
const BUNDLE_MAX = 100 * 1024 * 1024;
/** The result's JSON Schema, for an agent that can give its final answer in it. */
const RESULT_SCHEMA = JSON.stringify(z.toJSONSchema(Result, { target: "draft-7", io: "input" }));

export interface ThinkOut {
  /** The runner's own folder with what the agent left: result.json, its files, work.bundle. */
  out: string;
  meta: ThinkMeta;
  details?: RunDetails;
}

/**
 * What the agent holds besides its login, every turn of a stay too: the run's read key, and the
 * tools through the run's look server (ADR 0077); a run on another account no tools (ADR 0045); a
 * read run (ADR 0044) and a guest's run (ADR 0071) nothing at all.
 */
export const holdFor = (
  t: Pick<Think, "profile" | "account">,
  key: string | undefined,
): { github?: string; tools?: boolean } =>
  t.profile === "read" || t.profile === "guest"
    ? {}
    : { ...(key ? { github: key } : {}), tools: !t.account };

/**
 * Secrets the agent gets: its login (its own, or its gateway's key: on a box the job hands it over
 * as SHIPIFY_AGENT_LOGIN, named by plan's `login`), GitHub's read-only key for its repos, and the
 * run's token for its look server (LOOK_TOKEN, ADR 0077), which works on this box alone and only
 * while the run does. Never a tool's key, look or act: the look server holds the look keys, as a
 * user of its own. Never a write key, never the run's own.
 */
export function agentSecrets(
  login: string | undefined,
  hold: { github?: string; look?: string } = { github: process.env.SHIPIFY_AGENT_READ_TOKEN },
): Record<string, string> {
  const value = process.env.SHIPIFY_AGENT_LOGIN || (login ? process.env[login] : undefined);
  return {
    ...(login && value ? { [login]: value } : {}),
    ...(hold.github ? { GH_TOKEN: hold.github } : {}),
    ...(hold.look ? { [LOOK_TOKEN]: hold.look } : {}),
  };
}

/**
 * How the agent gets its login (`login`, its name in `secrets`): on fd 3, a pipe it reads once, with
 * the variables its adapter names for reading it there (loginFromPipe), so it's never in its
 * environment for a command it runs to read. An agent that can't read it there gets it in its
 * environment, as before, with its other keys.
 */
export function handOver(
  secrets: Record<string, string>,
  login: string | undefined,
  adapter: Pick<Adapter, "loginFromPipe" | "loginFile"> | undefined,
): {
  secrets: Record<string, string>;
  login?: string;
  /** A login its agent reads only from a file (ADR 0074): the run writes it there, not on fd 3. */
  file?: string;
  env: Record<string, string>;
} {
  const value = login ? secrets[login] : undefined;
  if (!login || !value) return { secrets, env: {} };
  const keys = { ...secrets };
  delete keys[login];
  if (adapter?.loginFile) return { secrets: keys, file: value, env: {} };
  const env = adapter?.loginFromPipe?.(login);
  if (!env) return { secrets, env: {} };
  return { secrets: keys, login: value, env };
}

/**
 * The GitHub key a run holds for its repos: the repos App's for a run on another of your accounts
 * (ADR 0045, minted for that account's repos only), else the bot's read-only one.
 */
export const runKey = (t: Pick<Think, "account">) =>
  (t.account ? process.env.SHIPIFY_ACCOUNT_READ_TOKEN : process.env.SHIPIFY_AGENT_READ_TOKEN) ||
  undefined;

/** A later round's answer: its final answer in the result's schema, when it gave one, else `file`. */
const finalOr = (r: Pick<AgentReport, "result">, file: string | undefined) =>
  r.result !== undefined ? JSON.stringify(r.result) : file;

/**
 * The name a run's commits carry (ADR 0045): the App that pushes them, as GitHub shows its bot
 * (`<slug>[bot]`, with its noreply address), so a PR's commits read as Shipify's. The bot on
 * Shipify's own account, the repos App on another of yours; off a box, with neither named, the
 * box's own.
 */
export function committer(t: Pick<Think, "account">): { name: string; email: string } {
  const slug = t.account ? process.env.SHIPIFY_REPOS_SLUG : process.env.SHIPIFY_BOT_SLUG;
  if (!slug || !/^[A-Za-z0-9][A-Za-z0-9-]{0,33}$/.test(slug))
    return { name: "Shipify", email: "shipify@users.noreply.github.com" };
  const r = ghRun(["api", `users/${slug}%5Bbot%5D`, "--jq", ".id"], { timeoutMs: 20_000 });
  const id = r.code ? "" : r.stdout.trim();
  return {
    name: `${slug}[bot]`,
    email: /^\d+$/.test(id)
      ? `${id}+${slug}[bot]@users.noreply.github.com`
      : `${slug}[bot]@users.noreply.github.com`,
  };
}

export interface ThinkIn {
  /** The owner's files for this run (the runner's folder). */
  files: string;
  /** The runner's folder that gets what the agent left. */
  keep: string;
  /** Off a box: the folder the agent works in. */
  local: string;
  /** What the run found about the owner's files, for the agent. */
  notes?: string[];
  /** The task's words written since the run read it (on a box: one read of GitHub, an ETag read
   * that's free when nothing changed); none off it. */
  later?: () => Said[] | Promise<Said[]>;
  /** The files on words it takes in before it answers, fetched into `files`: notes for the agent.
   * Without it, words with a file wait for the next run. */
  fetch?: (said: Said[]) => Promise<string[]>;
  /** How often `later` is read for your `stop` while the agent works. */
  everyMs?: number;
  /** How the repos it reads are sized and the disk read (tests stand in for GitHub). */
  readIo?: ReadIo;
  /**
   * A stay's turn (ADR 0057): the agent's session this run's earlier ask left, carried on in the
   * run's folder as it is, with only the words it answers now. Nothing is cloned or read again.
   */
  resume?: string;
  /** The agent's minutes, when fewer than its own clock: a stay's turn ends within its job's time. */
  minutes?: number;
  /** What the resumed session had counted (ThinkMeta.used): this turn counts only what's new. */
  used?: SessionUsed;
  /** A gateway's public answer, read with no key: what the run's model takes (none: not read). */
  look?: (url: string) => Promise<string | null>;
  /** The CLI the run's look server starts from (ADR 0077): shipifyCopy's when unset. */
  lookCli?: string;
  /**
   * A run's start-up, timed part by part (ADR 0081): its line is written as the agent says its
   * first line. A stay's turn has its own (ADR 0057).
   */
  clock?: LapClock;
}

/** The run's folder's name, which every step of its job opens again by: a stay, the renew. */
export const placeId = (s: Pick<Snapshot, "run">) => s.run.id.replace(/[^A-Za-z0-9._-]/g, "-");

export async function think(s: Snapshot, t: Think, io: ThinkIn): Promise<ThinkOut> {
  const timing = new Stopwatch(io.resume ? io.used : undefined);
  // A guest's run (ADR 0071): no GitHub key, notebook, Library, tool or repo of yours, and caches
  // of its own, so nothing it leaves reaches a run of yours.
  const guest = t.profile === "guest";
  const place = placeFor(placeId(s), io.local, Boolean(io.resume), guest);
  rmSync(io.keep, { recursive: true, force: true });
  mkdirSync(io.keep, { recursive: true });
  const env = runEnv(s, guest);
  const keep = (name: string, body: string | Buffer) => writeFileSync(join(io.keep, name), body);
  // The run's look server (ADR 0077), once it's started: ended with the run however it ends.
  let look: Look | undefined;
  try {
    // A check: its reviewed script, as the agent's user, with no keys and a minute at most. The agent
    // follows only when the repeat asks (a recipe with a check) and the output changed.
    let checked: ThinkMeta | undefined;
    if (t.check) {
      const c = await check(place, t.check, env, keep, io.keep);
      if (!t.thenAsk || !c.meta.checkHash || c.meta.checkHash === t.thenAsk.was) return c;
      checked = c.meta;
    }

    // What the agent may read: the owner's files, and a read-only copy of Shipify at this run's
    // commit (its tools, skills, playbooks and checks, and the CLI for local commands).
    const copy = shipifyCopy();
    /** Whether you sent files for this run: then its in/files holds them. */
    const sentFiles = () => existsSync(io.files) && readdirSync(io.files).length > 0;
    const giveFiles = () => {
      const given = existsSync(io.files) ? readdirSync(io.files) : [];
      place.give(
        Object.fromEntries(given.map((f) => [`in/files/${f}`, readFileSync(join(io.files, f))])),
      );
    };
    giveFiles();
    // Its handoff starts as the last one (ADR 0069 section 8): the run edits the Progress in place,
    // so a short run can't wipe a long one. A stay's turn carries on with the file it left.
    const reading = t.profile === "read";
    if (!reading && !io.resume && s.state.notes?.trim())
      place.give({ "out/handoff.md": `${s.state.notes.trim()}\n` });
    // Think's start-up, part by part (ADR 0081): its line is written as the agent starts.
    const clock = io.clock;
    clock?.lap("folder");
    // The run's notes name its files where the agent reads them: its in/files, not the runner's.
    const asGiven = (note: string) =>
      io.files ? note.split(io.files).join(join(place.in, "files")) : note;

    // Its clone: of the project or repo it changes (its task branch, refreshed with main). Cloned
    // as the agent's user, with its read-only key; a talk run clones nothing up front.
    // The agent this task runs (executors.json), and what every agent shares: the commands it must
    // never run and its gateway.
    // A read run's or a guest's never starts an agent whose login is a file its commands can read
    // (ADR 0074): the default one thinks, on its Auto, and the run's details say why.
    const picked = taskChoice(s.state).agent ?? defaultAgent();
    const routed = agentForRun(picked, t.profile);
    if (!routed)
      throw new Error(
        `"${picked}" reads its login from a file its commands can read, so it never thinks for ${t.profile === "guest" ? "a guest's run" : "a run that reads a repo outside your account"}, and the default agent in executors.json does the same (ADR 0074)`,
      );
    const executor = routed;
    const harness = readExecutors();
    const ex = executors()[executor];
    const adapter = ex ? adapterOf(ex) : undefined;
    const gateway = ex?.gateway ? harness.gateways[ex.gateway] : undefined;
    // A run on another of your accounts (ADR 0045) holds that repo's key and Shipify's rules, and
    // none of the tools, nor of the notebook but that repo's own page (ADR 0047): that account's
    // repos are written by others too.
    const away = Boolean(t.account);
    const key = runKey(t);
    const hold = holdFor(t, key);
    const login = loginOf(ex, harness.gateways)?.secret;
    // Its login named but not set (ADR 0074): the run stops now, before the clone and the agent,
    // and its reply says how to sign in. A stay's turn carries on with the login its run had.
    const unset = io.resume
      ? undefined
      : loginMissing(executor, ex, login, adapter, Boolean(onBox()));
    if (unset) throw Object.assign(new Error(unset.what), { problem: unset });
    const notes = [
      ...t.notes,
      ...(io.notes ?? []).map(asGiven),
      ...(checked
        ? [
            `The check \`${t.check}\` ran first and its output changed. It now says:\n${checked.checkOutput ?? ""}`,
          ]
        : []),
    ];
    // Main moved past the task's branch (a sibling task's PR merged first): the box brings it up to
    // date with `ship refresh`, as the PC does: main merged, both changelogs kept, change docs
    // renumbered, the version bump redone. Where refresh stops (a real conflict), the clone goes
    // back to the branch as it was, so the agent never starts inside a half-done merge.
    // A stay's turn carries on in what the run's first ask had: its clone and the repos it read.
    const cloned = io.resume ? { behind: false } : await clone(place, s, t, env);
    // The repos it reads (ADR 0044): cloned now, into read/, before the agent starts.
    if (t.reads?.length && !io.resume)
      notes.push(...(await readRepos(place, t.reads, env, io.readIo, key)));
    // A repo that keeps its own rules has no `ship refresh` (no version bump of Shipify's to redo):
    // its default branch is merged its own way, by the agent.
    const trunk = t.base ?? "main";
    if (cloned.behind && t.ownRules)
      notes.push(
        `\`${trunk}\` moved past this task's branch: merge \`origin/${trunk}\` into your clone (\`git merge origin/${trunk}\`), keeping both changes where they meet, before you ask for the PR.`,
      );
    else if (cloned.behind) {
      const r = await refresh(place, copy.cli, env, cloned.head);
      notes.push(
        r.ok
          ? `Main moved past this task's branch, so the box brought it up to date with \`<ship> refresh\`, as on the PC: ${r.said}. Run the project's checks again before you ask for the PR.`
          : `Main moved past this task's branch, and refreshing it stopped: ${r.said}. Run \`<ship> refresh ${place.work} --no-fetch\` yourself; where it stops, keep both changes and remove the conflict markers, then run it again, not a plain \`git commit\`: it finishes the merge and redoes the version bump.`,
      );
    }
    // A repo with no default branch yet: a new project, whose first push goes to main.
    const newRepo =
      t.profile === "work" &&
      Boolean(t.project) &&
      (
        await place.run(["git", "rev-parse", "--verify", "--quiet", `origin/${trunk}`], {
          cwd: place.work,
          minutes: GIT_MINUTES,
          env,
        })
      ).code !== 0;
    // A merged plan's publish run, into its new, empty repo: the box lays the stack's files out
    // first (`ship build --into`), so the agent builds on them as on the PC.
    if (newRepo && t.project && s.state.built === t.project) {
      const laid = await place.run(
        [...copy.cli.split(" "), "build", t.project, "--into", place.work],
        { cwd: place.work, minutes: LAYOUT_MINUTES, env },
      );
      if (laid.code !== 0)
        notes.push(
          `The box couldn't lay out the stack's files: run \`<ship> build ${t.project} --into ${place.work}\` first.`,
        );
    }
    clock?.lap("clone");
    // A project's own setup (its make targets); a repo that keeps its own rules is set up its own
    // way, by the agent, as its docs say.
    // A stay's turn carries on in the clone its run set up.
    if (t.profile === "work" && !t.ownRules && !io.resume) await setUp(place, env);
    clock?.lap("setup");

    // The prompt, and the agent.
    const base = ex?.task ?? ex?.command;
    if (!ex || !base?.length || !adapter)
      throw new Error(`the agent "${executor}" can't run unattended here (executors.json)`);
    // The model and effort, held to what the model takes as its gateway's catalog says, read now.
    // Auto on the plan its login is on, as its adapter reads it (Codex's ChatGPT plan, ADR 0074).
    const loginValue = login ? agentSecrets(login, {})[login] : undefined;
    const loginPlan = loginValue ? adapter.plan?.(loginValue) : undefined;
    const chosen = choiceFor(executor, executor === picked ? taskChoice(s.state) : {}, loginPlan);
    if (executor !== picked)
      chosen.notes.push(
        `${executors()[picked]?.name ?? picked} reads its login from a file its commands can read, so it never thinks for ${guest ? "a guest's run" : "a run that reads a repo outside your account"}: ${adapter?.name ?? executor} did, on its Auto (ADR 0074).`,
      );
    const lookup = ex.gateway && chosen.model ? modelLookup(ex.gateway, chosen.model) : undefined;
    const facts =
      lookup && chosen.effort && io.look && ex.gateway && chosen.model
        ? modelFacts(ex.gateway, await io.look(lookup), chosen.model)
        : undefined;
    const choice = heldTo(chosen, facts?.efforts, ex);
    // Your words after the newest the run read (ADR 0021): read once more as the agent starts (the
    // clone and setup take a while), for a `stop` while it works, and again before it answers. What
    // it takes in is read: 👀 on it with the reply, and the next run starts after it.
    const later = io.later;
    let after = Math.max(s.state.seen, ...s.said.map((c) => c.id));
    const caughtUp: number[] = [];
    const takeIn = (said: Said[]) => {
      caughtUp.push(...said.map((c) => c.id));
      after = Math.max(after, ...said.map((c) => c.id));
    };
    // Their files (a screenshot) fetched beside the run's own, and named where the agent reads them.
    const filesOf = async (said: Said[]) => {
      if (!io.fetch) return [];
      const fetched = await io
        .fetch(said)
        .catch((e: Error) => [
          `The files on these messages couldn't be fetched (${e.message}): say so in your reply.`,
        ]);
      if (fetched.length) giveFiles();
      return fetched.map(asGiven);
    };
    // A stay's turn starts a moment after its plan read the task, with no clone or setup between:
    // what came since is taken in before it answers.
    let early: Said[] = [];
    if (later && !io.resume)
      try {
        early = laterWords(await later(), after, Boolean(io.fetch)).plain;
      } catch {}
    if (early.length) {
      notes.push(...(await filesOf(early)));
      takeIn(early);
    }
    // When the pages were read (ADR 0070): the box writes none of this turn's that changed after.
    const pagesAt = new Date().toISOString();
    const nb = guest ? undefined : tryOr(readNotebook, undefined);
    // A run in a project (ADR 0069) gets its pages, and its repos' own pages, as a run on them does;
    // a guest's run, only its own project's (ADR 0071).
    const inProject = guest
      ? guestsProject(s)
      : s.project && !reading && !away
        ? s.project
        : undefined;
    const theirs = inProject
      ? tryOr(() => readProjectPages(inProject.name, guest ? guestOf(s) : undefined), undefined)
      : undefined;
    // A stay's turn (ADR 0057) carries on with the pages its session read before: a page written
    // whole starts from the page as it is now. Not a guest's: their run has no CLI to read it with.
    if (io.resume && theirs && !guest)
      notes.push(
        `The project's pages may have changed since your session read them: before you write one whole, read it again (\`<ship> notebook read "<topic>"\`).`,
      );
    const pagesRun = {
      repos: s.repos.map((r) => r.name),
      on: [t.project, ...(t.reads ?? []).map((r) => r.name), ...(inProject?.repos ?? [])].filter(
        (n): n is string => Boolean(n),
      ),
      away,
    };
    // Your Personality (ADR 0078): the prompt's opening lines, so never in the notebook's section
    // too. A run on another of your accounts holds only its repo's page (ADR 0047), so not this.
    const isVoice = (p: { topic: string; project?: string }) =>
      !p.project && sameTopic(p.topic, PERSONALITY_TOPIC);
    const voicePage = nb && !reading && !away ? nb.pages.find(isVoice) : undefined;
    const pages = nb && !reading ? pagesFor(nb.pages, pagesRun).filter((p) => !isVoice(p)) : [];
    // A guest's memory (ADR 0078): their own page, read by their runs alone.
    const memory = guest
      ? tryOr<ReturnType<typeof readGuestMemory> & { failed?: true }>(
          () => readGuestMemory(guestOf(s) ?? ""),
          { failed: true },
        )
      : {};
    if (memory.failed || memory.skipped)
      notes.push(
        memory.failed
          ? "The guest's memory page couldn't be read, so it isn't below: say so in your reply."
          : "The guest's memory page was last edited by someone else, so it's left out: say so in your reply.",
      );
    const theirMemory = memory.page ? guestMemory(memory.page.body) : undefined;
    const ownVoice = voicePage ? voiceOf(voicePage.body) : "";
    const voice = theirMemory
      ? { words: theirMemory.voice, cut: theirMemory.cut }
      : ownVoice
        ? { words: ownVoice.slice(0, PERSONALITY_MAX), cut: ownVoice.length > PERSONALITY_MAX }
        : undefined;
    // What the prompt can't carry is said, never missing quietly: a read that failed, and the
    // pages left out as someone else last edited them.
    if (!reading && !guest) {
      if (s.familyUnread)
        notes.push(
          "This task is in a project or a split, and the box couldn't read it: its brief, chats and pages aren't below. Say so in your reply, and ask rather than guess what it holds.",
        );
      notes.push(
        ...libraryGaps(
          pagesRun,
          nb,
          inProject ? { name: inProject.name, read: theirs } : undefined,
        ),
      );
    }
    const library =
      pages.length || (nb && !reading && !away) || theirs
        ? librarySections(pages, {
            canWrite: !away,
            ...(inProject && theirs
              ? { project: { name: inProject.name, pages: theirs.pages } }
              : {}),
          })
        : undefined;
    const conversation = [...s.said, ...early]
      .filter((c) => c.author !== "other")
      .map((c) => ({
        id: c.id,
        who:
          c.author === "run"
            ? "Shipify"
            : c.author === "guest"
              ? "the guest"
              : c.author === "passed"
                ? "the owner (on a related task; the box passed it here)"
                : "the owner",
        at: c.at,
        text: c.text,
        isNew: t.fresh.includes(c.id) || caughtUp.includes(c.id),
      }));
    // Every ask this run covers, so each catch-up lists them all again, not only the newest.
    // A stay's turn answers only its new words (ADR 0057): what came before was answered.
    const fresh = [...s.said.filter((c) => t.fresh.includes(c.id)), ...early];
    let asks = io.resume
      ? fresh.map((c) => c.text.trim())
      : asksOf({ why: t.why, body: s.issue.body, title: s.issue.title, conversation });
    // "collate the inbox" in a project (ADR 0069): its new items as data, their files fetched. A
    // closed project's pages are read-only: the run says so instead.
    // (Its own thread runs only once words reopened it.)
    const shut = inProject?.state === "closed" && inProject.number !== s.n;
    const collating = asks.some((a) => /\bcollate\b/i.test(a));
    if (inProject && shut && collating)
      notes.push(closedPagesNote("collate the inbox", shownProject(inProject.name)));
    const inbox =
      inProject && theirs && !shut && collating
        ? theirs.pages.find((p) => sameTopic(p.topic, inboxTopic(inProject.name)))
        : undefined;
    if (inbox) {
      const c = collateNotes(
        inProject?.name ?? "",
        inbox,
        tryOr(() => rec().comments(inbox.number), []),
        // A guest's project holds the items the door wrote for them alone (ADR 0071).
        guest
          ? { door: doorLogin(), guest: guestOf(s) }
          : {
              login: process.env.SHIPIFY_OWNER || undefined,
              person: readPeople().people[0]?.name,
              door: doorLogin(),
            },
      );
      notes.push(...c.notes, ...(c.said.length ? await filesOf(c.said) : []));
    }
    // "keep this on the page" and "check the project" (ADR 0070): what the run does with the pages.
    if (!reading && !away) notes.push(...pageWordNotes(asks, inProject?.name, shut));
    clock?.lap("reads");
    // What the run's details say besides the agent's own; a read of your words that failed while
    // it worked is one, told once, never dropped (ADR 0059).
    const checkNotes: string[] = [];
    // The tools, through the run's look server (ADR 0077): it holds their look keys, as a user of
    // its own on a box, and the agent holds only the run's token. One that doesn't start leaves the
    // run without tools, and says why: never their keys in the agent's environment instead.
    const served: { tools: string[]; missing: { tool: string; why: string }[] } = {
      tools: [],
      missing: [],
    };
    const given = hold.tools && adapter?.tools ? lookTools(loadTools(), copy.root) : {};
    if (Object.keys(given).length) {
      const started = await startLook(given, io.lookCli ?? copy.cli);
      if ("look" in started) {
        look = started.look;
        served.tools = look.tools;
        served.missing = look.missing;
      } else {
        served.missing = Object.keys(given).map((tool) => ({
          tool,
          why: `the box's look server ${started.why}`,
        }));
        checkNotes.push(
          `The tools' look server ${maskSecrets(started.why)}, so the run went on without tools.`,
        );
      }
    }
    clock?.lap("look server");
    const held = handOver(
      agentSecrets(login, {
        ...(hold.github ? { github: hold.github } : {}),
        ...(look ? { look: look.token } : {}),
      }),
      login,
      adapter,
    );
    const prompt = buildPrompt({
      repo: platformRepo(),
      n: s.n,
      title: s.issue.title,
      body: s.issue.body,
      parsed: s.parsed,
      why: t.why,
      profile: t.profile,
      ...(t.project ? { project: t.project } : {}),
      state: s.state,
      conversation,
      paths: {
        work: place.work,
        files: join(place.in, "files"),
        out: place.out,
        result: join(place.out, "result.json"),
        shipify: copy.root,
        ship: copy.cli,
        read: place.read,
      },
      ...(t.ownRules ? { ownRules: true } : {}),
      // The repos it may clone itself: its account's alone (ADR 0045), as its key reaches no other.
      ...(t.profile === "talk"
        ? {
            repos: s.repos
              .filter((r) => (t.account ? accountOf(r.repo) === t.account : !r.name.includes("/")))
              .map((r) => ({ name: r.name, repo: r.repo })),
          }
        : {}),
      notes,
      // Your notebook is yours: a read run (ADR 0044) gets none of it, so nothing private is in
      // reach. A repo's own page goes only to runs on that repo, and a run on another of your
      // accounts gets that page alone (ADR 0047), adding nothing to it.
      ...(library ? { notebook: library.notebook } : {}),
      ...(library?.project ? { projectPages: library.project } : {}),
      // How it speaks (ADR 0078): your Personality, or a guest's own, first; and a guest's notes.
      ...(voice?.words ? { personality: voice } : {}),
      ...(guest ? { guestMemory: theirMemory?.notes ?? "" } : {}),
      // A read run has no tool's calls (ADR 0044), nor a run on another account or a guest's.
      ...(reading || away || guest ? {} : { tools: promptTools(executor, served) }),
      // A guest's run asks the box for its tools' guest forms alone (ADR 0073): no key, no tool.
      ...(guest ? { guestCalls: guestCalls() } : {}),
      ...(t.account ? { account: t.account } : {}),
      ...(t.base ? { base: t.base } : {}),
      // A guest's run (ADR 0071) has its own few rules: no GitHub, no PR, nothing of yours.
      playbook: readFileSync(
        join(PLATFORM_ROOT, "playbooks", guest ? "guest.md" : "task.md"),
        "utf8",
      ),
      ...(t.recipe ? { recipe: t.recipe } : {}),
      // A split task's parent and parts (ADR 0066), as plan read them: data, but for its parent's goal.
      ...((s.family || s.project) && !reading && (!guest || inProject)
        ? { family: [...projectLines(s, platformRepo()), ...familyLines(s)] }
        : {}),
      // The list that waits for your yes (ADR 0080): the run sees it, and lists it no more.
      ...(guest ? {} : waitingList(s.state, timeZone())),
      thinksWith: [adapter.name, choice.model ?? "its default model", choice.effort]
        .filter(Boolean)
        .join(" · ")
        .concat(choice.auto.model && choice.auto.effort ? " (Auto)" : " (the owner's `use`)"),
    });
    // The adapter writes its tool settings in a folder of the runner's; the agent gets a copy in
    // its own in/tools/, and the command names that.
    const toolsDir = join(io.keep, "..", "tools");
    rmSync(toolsDir, { recursive: true, force: true });
    // The run's folders as its adapter names them: its HOME, its own (config), its settings (tools).
    const own = { home: place.home, config: place.config, tools: join(place.in, "tools") };
    const inRun = (d: string) => d.startsWith(`${place.dir}/`);
    // Shipify's skills (ADR 0038), for every agent its own way: a flag its adapter adds, or a link
    // where it reads its own, made as the agent. None for a read run: nothing of Shipify's.
    const skillsDir = join(copy.root, "skills");
    const skills = !reading && existsSync(skillsDir) ? skillsDir : undefined;
    const link = skills ? adapter.skillsLink?.(own) : undefined;
    // What its agent reads its rules or code from that a command could write (its settings folder,
    // and what its adapter names), and the folders it wants read-only: inside the run's folders.
    const cleared = [own.tools, ...(adapter.cleared?.(own) ?? [])].filter(inRun);
    const fixed = (adapter.readOnly?.(own) ?? []).filter(inRun);
    const argvFor = (resume?: string) =>
      adapter
        .argv({
          command: base,
          ...(choice.model ? { model: choice.model } : {}),
          effort: choice.effort,
          // The read profile (ADR 0044): no command, no web, no tool's calls; else executors.json's.
          ...(reading
            ? { commands: { deny: harness.commands?.deny ?? [], web: false, run: false } }
            : harness.commands
              ? { commands: harness.commands }
              : {}),
          ...(gateway && ex.gateway ? { gateway: { ...gateway, id: ex.gateway } } : {}),
          config: place.config,
          tools: {
            mode: "look",
            dir: toolsDir,
            ...(look ? { served: { url: look.url, tools: look.tools } } : {}),
          },
          resultSchema: RESULT_SCHEMA,
          // A work run's folder is its clone: your files, its copy of Shipify and its out/ are
          // outside it. A read run reads its repos (its working folder) and your files, when you
          // sent some, and nothing of Shipify's; it writes nothing.
          folders: reading
            ? { read: sentFiles() ? [join(place.in, "files")] : [] }
            : { read: [copy.root, place.in], write: [place.out] },
          // A work run follows its clone's AGENTS.md; a talk, read or guest run, no repo's.
          ...(t.profile === "work" ? { work: place.work } : {}),
          ...(skills ? { skills } : {}),
          ...(resume ? { resume } : {}),
        })
        .map((a) => a.split(toolsDir).join(join(place.in, "tools")));
    const argv = argvFor();
    // Its settings made fresh before every ask (the first, each catch-up, the fix round), as the
    // agent: what it reads its rules or code from removed, its read-only folders made again, empty,
    // then its settings and Shipify's skills given again. A run can't change the rules a later ask
    // starts with: not in its settings folder, nor in a file its agent reads beside them.
    const giveSettings = async () => {
      const made = await place.run(
        ["/bin/sh", "-c", FRESH, "fresh", String(cleared.length), ...cleared, ...fixed],
        { cwd: place.dir, minutes: 1, env },
      );
      if (made.code !== 0) throw new Error("the agent's settings couldn't be made fresh");
      const settings = existsSync(toolsDir) ? readdirSync(toolsDir) : [];
      place.give({
        ...Object.fromEntries(
          settings.map((f) => [`in/tools/${f}`, readFileSync(join(toolsDir, f))]),
        ),
        ...(skills && link ? { [relative(place.dir, link)]: { link: skills } } : {}),
      });
    };
    // A login its agent reads only from a file (ADR 0074): written in its folders, as the agent,
    // once, before its first ask. A stay's turn carries on with the one the agent renewed there.
    const loginAt = held.file && !io.resume ? adapter.loginFile?.(own) : undefined;
    if (loginAt) {
      if (!inRun(loginAt)) throw new Error("the agent's login file isn't in the run's folders");
      place.give({ [relative(place.dir, loginAt)]: held.file as string });
    }
    let stopBy: Said | undefined;
    const tell = (note: string) => checkNotes.includes(note) || checkNotes.push(note);
    // One ask of the agent: the prompt, what you wrote since, or what to fix, in the same session.
    // While it works, the task is read now and then for your `stop`, which stops all of it.
    const agentMinutes = Math.min(io.minutes ?? agentClock(), agentClock());
    // The start-up's last part: until the first ask's agent says its first line.
    let starting = clock;
    const ask = async (args: string[], stdin: string, minutes = agentMinutes) => {
      await giveSettings();
      starting?.lap("settings");
      const reader = adapter.reader(choice.model ? { model: choice.model } : undefined);
      const started = performance.now();
      const bin = binDir(args[0] ?? "");
      const halt = new AbortController();
      // One read at a time; one under way as the agent ends is waited for below, so its `stop`
      // counts and no read is left over to cross the one before it answers.
      let looking: Promise<void> | undefined;
      const watch =
        later &&
        setInterval(() => {
          // Once stopped, it's read no more: the agent is ending, however long that takes.
          if (stopBy || looking) return;
          looking = (async () => {
            let stop: Said | undefined;
            try {
              stop = laterWords(await later(), after).stop;
            } catch (e) {
              tell(`Your \`stop\` couldn't be read while it worked: ${maskSecrets(errorLine(e))}.`);
            }
            if (stop) {
              stopBy = stop;
              halt.abort();
            }
          })().finally(() => {
            looking = undefined;
          });
        }, io.everyMs ?? STOP_EVERY_MS);
      const outcome = await place
        .run(args, {
          ...(bin ? { path: [bin] } : {}),
          cwd: t.profile === "work" ? place.work : reading ? place.read : place.dir,
          stdin,
          minutes,
          secrets: held.secrets,
          ...(held.login !== undefined ? { login: held.login } : {}),
          env: {
            ...env,
            ...yoursEnv(t),
            ...(adapter.env?.(own) ?? {}),
            ...held.env,
          },
          signal: halt.signal,
          onLine: (line) => {
            if (starting) {
              starting.lap("agent's start");
              logLine(starting.line());
              starting = undefined;
            }
            try {
              const shown = reader.line(line);
              if (shown !== undefined) process.stderr.write(`${shown}\n`);
            } catch {}
          },
        })
        .finally(() => watch && clearInterval(watch));
      // An agent that ended without a line: the start-up's line still says where its time went.
      if (starting) {
        starting.lap("the agent, with no line");
        logLine(starting.line());
        starting = undefined;
      }
      await looking;
      const report = tryOr(() => reader.report(), {});
      // An agent that doesn't say its version runs the one executors.json pins.
      report.version ??= ex.install?.version;
      if (outcome.timedOut) report.error ??= `it ran for ${minutes} minutes and was stopped`;
      timing.ran(executor, choice, { report, secs: (performance.now() - started) / 1000 });
      const stopped = place.stop();
      if (!stopped.ok)
        throw new Error(`the agent left processes that couldn't be stopped: ${stopped.error}`);
      return { outcome, report };
    };
    // A stay's turn carries on in the place as the last turn left it (ADR 0057): a result.json
    // there is that answer, never this one's (#462).
    const before = io.resume ? place.take("result.json")?.toString("utf8") : undefined;
    const written = () => {
      const file = place.take("result.json");
      return file && file.toString("utf8") !== before ? file : undefined;
    };
    const began = performance.now();
    // A stay on a project makes a change it's asked for itself (ADR 0076), and its job pushes it.
    // Whether it committed anything is measured from where its turn began: the run before it sent
    // what came earlier (ADR 0063), so a turn with nothing new needs no key.
    let from: string | undefined;
    const failedAfter = io.resume ? s.state.failed?.problem.what : undefined;
    if (failedAfter)
      notes.push(STAY_FAILED_NOTE(failedAfter, t.profile === "work" ? t.project : undefined));
    if (io.resume && t.profile === "work" && t.project) {
      notes.push(STAY_WORK_NOTE(t.project));
      await place.run(["git", "rev-parse", "--verify", "--quiet", "HEAD"], {
        cwd: place.work,
        minutes: GIT_MINUTES,
        env,
        onLine: (l) => {
          from = l.trim() || from;
        },
      });
    }
    const { outcome, report } = io.resume
      ? await ask(argvFor(io.resume), nextPrompt(fresh, notes))
      : await ask(argv, prompt);
    // Its command never started (exec's 126: not the agent's to run; 127: not there): said as that,
    // never as an agent that stopped early.
    if ((outcome.code === 126 || outcome.code === 127) && !written()) {
      process.stderr.write(
        `${JSON.stringify({ level: "error", event: "think.unstartable", code: outcome.code })}\n`,
      );
      keep(
        "result.json",
        canonicalJson({
          v: 2,
          state: "failed",
          text: `The agent couldn't start on this box: its command ${outcome.code === 126 ? "isn't the agent's user's to run" : "isn't there"} (exit ${outcome.code}). This is the box's setup, not your task: \`pnpm ship doctor\` on the box says what's wrong; then reply \`continue\`.`,
        }),
      );
      keep("meta.json", JSON.stringify({ readOutside: false, touchesWorkflows: false }));
      return {
        out: io.keep,
        meta: { readOutside: false, touchesWorkflows: false },
        details: timing.details(t.why, "the agent couldn't start"),
      };
    }

    // What it left, taken back: the file it wrote this time, else its final answer in the result's
    // schema (an adapter that can). A file that doesn't read is stale when its final answer does:
    // the agent fixed what its schema refused (#506, ADR 0061).
    const answer = (r: typeof report) => {
      const file = written();
      const final = r.result !== undefined ? Buffer.from(JSON.stringify(r.result)) : undefined;
      const reads = (b: Buffer) => !("error" in readResult(b.toString("utf8")));
      return file && final && !reads(file) && reads(final) ? final : (file ?? final);
    };
    const raw = answer(report);
    let result = readResult(raw?.toString("utf8"));
    if (raw) keep("result.json", raw);
    let touchesWorkflows = false;
    let holds = false;
    let plan: string | undefined;
    // A question answered in words, not in the result's shape (a smaller model): its words are the
    // reply. A change still needs the result, with what it asks for, so it fails as before.
    if (!raw && t.profile !== "work" && report.said && !report.error) {
      result = { v: RESULT_VERSION, state: "done", text: report.said };
      keep("result.json", canonicalJson(result));
      checkNotes.push("It answered in words, not in its result's shape: its words are the reply.");
    }

    // What you wrote while it worked, taken in before anything is posted: given to the same session
    // while its clock has time left, then the task read again, until nothing new came in (no round
    // count, ADR 0060), so one reply covers it all. Their files are fetched first. Words the next
    // run must read itself (a fixed word, a `use`…) wait for it, as before, and the details say so.
    let session = report.session;
    // The file in its place now: a catch-up round's answer is a file only when it differs.
    let last = place.take("result.json")?.toString("utf8");
    let waiting = 0;
    for (;;) {
      if (!later || stopBy || !session || "error" in result) break;
      let late: ReturnType<typeof laterWords> | undefined;
      try {
        late = laterWords(await later(), after, Boolean(io.fetch));
      } catch (e) {
        tell(
          `What you wrote while it worked couldn't be read before it answered: ${maskSecrets(errorLine(e))}. The next run reads it.`,
        );
      }
      const plain = late?.plain ?? [];
      waiting = plain.length + (late?.waiting ?? 0);
      const left = agentMinutes - (performance.now() - began) / 60_000;
      if (!plain.length || left < CATCH_UP_MINUTES) break;
      // Their files first: a read run's folders, made with its arguments, take them in too.
      const fetched = await filesOf(plain);
      const more = await ask(
        argvFor(session),
        catchUpPrompt(plain, fetched, asks),
        Math.floor(left),
      );
      // Its new answer, not the file it left before.
      const file = place.take("result.json")?.toString("utf8");
      const next = readResult(finalOr(more.report, file !== last ? file : undefined));
      if (stopBy || "error" in next) break;
      // The PR it asked for first stands, unless it asks again.
      result = { ...next, pr: next.pr ?? result.pr };
      keep("result.json", canonicalJson(result));
      last = file;
      session = more.report.session ?? session;
      takeIn(plain);
      asks = [...asks, ...plain.map((c) => c.text.trim())];
      waiting = late?.waiting ?? 0;
    }
    if (io.resume && !stopBy && !("error" in result))
      checkNotes.push(
        "The run stayed after its last answer (ADR 0057): this one came from the same session, with no new run.",
      );
    if (caughtUp.length && !stopBy && !("error" in result))
      checkNotes.push(
        `It took in ${caughtUp.length === 1 ? "the message" : `${caughtUp.length} messages`} you sent while it worked, before it answered.`,
      );
    if (waiting && !stopBy)
      checkNotes.push(
        `${waiting === 1 ? "A message" : `${waiting} messages`} you sent while it worked ${waiting === 1 ? "waits" : "wait"} for the next run, which starts by itself.`,
      );
    // Your `stop`: no answer and no PR. What it committed is kept, as when it stops by itself.
    const halted = () => {
      if (!stopBy) return;
      result = { error: "you said stop" };
      rmSync(join(io.keep, "result.json"), { force: true });
    };
    halted();

    // A stay's turn that committed nothing, with the task's PR open, leaves that PR as it is (ADR
    // 0076): nothing to check or send, so its answer needs no key and the stay goes on.
    if (from && !("error" in result) && result.pr && openPr(s.state)) {
      const same = await place.run(["git", "diff", "--quiet", from, "HEAD"], {
        cwd: place.work,
        minutes: GIT_MINUTES,
        env,
      });
      if (same.code === 0) {
        const { pr: _, ...answer } = result;
        result = answer;
        keep("result.json", canonicalJson(result));
      }
    }

    // A repo that keeps its own rules has no project checks (ADR 0044): its own CI checks the PR. A
    // joined part opens none (ADR 0085): the full checks run once, at the join.
    if (t.profile === "work" && !t.ownRules && !t.joined && !("error" in result) && result.pr) {
      // An agent's new version, checked live before the box's checks (ADR 0079): on Shipify's own
      // repo, whose executors.json pins each agent, when the branch moves a pin.
      let pins: CheckOut | undefined;
      if (!away && t.project === platformRepo().split("/")[1])
        try {
          pins = await checkPins({
            place,
            agent: {
              id: executor,
              entry: ex,
              adapter,
              ...(gateway && ex.gateway ? { gateway: { ...gateway, id: ex.gateway } } : {}),
            },
            main: harness,
            records: join(copy.root, RECORDS),
            ...(held.login !== undefined ? { login: { value: held.login, env: held.env } } : {}),
            ...(existsSync(skillsDir) ? { skills: skillsDir } : {}),
            scratch: join(io.keep, "..", "check-tools"),
            minutes: agentMinutes - (performance.now() - began) / 60_000,
            ...(io.look ? { look: io.look } : {}),
            by: () => committer(t),
            task: s.n,
            run: s.run.url,
          });
          checkNotes.push(...pins.notes);
        } catch (e) {
          const said = `The box's check of a new version stopped: ${maskSecrets(errorLine(e))}.`;
          checkNotes.push(said);
          pins = { notes: [said], told: said, again: async () => {} };
        }
      // The box's checks before its commits go anywhere, the same `ship pr` makes (ADR 0018). When
      // they fail, the agent gets one round, in the same session, to fix what they found.
      const trunk = t.base ?? "main";
      let g = await gate(place, copy.cli, env, trunk);
      const waited = (w: number | undefined) => {
        if (w) checkNotes.push(`The box's checks waited ${w} min for their turn on the box.`);
      };
      waited(g.waited);
      if (!g.ok && !g.timedOut && session && !stopBy) {
        const fixed = await ask(argvFor(session), fixPrompt(g.tail, pins?.told), FIX_MINUTES);
        // Its new answer, when it gave one; the PR it asked for stands either way.
        const next = readResult(finalOr(fixed.report, place.take("result.json")?.toString("utf8")));
        if (!("error" in next)) result = { ...next, pr: next.pr ?? result.pr };
        // The box's records as it wrote them: the fix round never changes one.
        await pins?.again();
        g = await gate(place, copy.cli, env, trunk);
        waited(g.waited);
        checkNotes.push(
          g.ok
            ? "The box's checks failed once; the agent fixed it in the same session."
            : "The box's checks failed, and again after the agent's one round to fix them.",
        );
      }
      // The secret scan the box ran beside make verify, for apply's push of the same bytes.
      if (g.scanned) keep(SCANNED, JSON.stringify(g.scanned));
      const pr = result.pr;
      if (!g.ok && pr) {
        // Its commits are kept on the task's branch for the next run (no PR opens), except a new
        // project's first push: that goes to main, which deploys, so it waits for checks that pass.
        const publish = pr.kind === "publish";
        result = {
          ...result,
          state: "failed",
          pr: publish ? undefined : pr,
          text: `The box's checks failed${g.timedOut ? ` (they ran for ${VERIFY_MINUTES} minutes)` : ""}, so no PR was opened. Reply \`continue\` to try again, or say what to change.${g.tail ? `\n\n<details><summary>The end of their output</summary>\n\n\`\`\`\n${g.tail}\n\`\`\`\n\n</details>` : ""}\n\n${saidAs(result.text)}`,
        };
      }
      keep("result.json", canonicalJson(result));
      halted();
    }
    // Every ask is done: the look server ends, its record whole, and the run's token works no more.
    await look?.close();
    // The agent's commits, bundled for apply: for the PR it asked for, or, from a work run that
    // failed, stopped or asks you something with none, to keep on the task's branch (decide says
    // where they go). Edits it hadn't committed go in first, as one commit.
    // A slip in its answer's shape, with its session alive, isn't a stop: it finished, the reply says
    // what didn't fit, and the run stays for your next words (ADR 0061).
    const stopped: Stop | undefined = stopBy
      ? { why: "asked", comment: stopBy.id, ...(stopBy.from?.button ? { button: true } : {}) }
      : "error" in result && !(result.wrong && session)
        ? stopOf(outcome, report, modelBy(report.model ?? choice.model, adapter.name, gateway))
        : undefined;
    const failed = "error" in result || result.state === "failed";
    const asked = !("error" in result) && Boolean(result.pr);
    // A question mid-change (ADR 0041): its work waits on the task's branch for your answer.
    const waits = !("error" in result) && result.state === "needs-you" && !result.pr;
    let commits = false;
    if (t.profile === "work" && t.project && (asked || failed || waits)) {
      if (failed || waits)
        await place.run(
          [
            "sh",
            "-c",
            // Never a half-done merge: dropped first, so what was committed stays.
            // Never a checkout inside the clone (a helper's worktree): ADR 0041.
            `${DROP_HALF_MERGE}; ${ADD_ALL_BUT_CHECKOUTS} && { git diff --cached --quiet || git commit -q -m "$1"; }`,
            "sh",
            `Work in progress: ${stopped ? stopWords(stopped) : waits ? "waiting on your answer" : "the agent couldn't finish"}`,
          ],
          { cwd: place.work, minutes: GIT_MINUTES, env },
        );
      const changed = await bundle(place, s, from);
      place.stop();
      const b = place.take("work.bundle", BUNDLE_MAX);
      if (b) keep("work.bundle", b);
      commits = Boolean(b) && changed.length > 0;
      touchesWorkflows = changed.some((f) => f.startsWith(".github/workflows/"));
      holds = changed.some(isWorkflowFile);
      plan = changed.map(planOfFile).find(Boolean);
    }
    // Its files for you, and each page's new text (ADR 0069), which the box writes after it.
    if (!("error" in result))
      for (const f of [
        ...(result.files ?? []).slice(0, MAX_FILES_OUT),
        ...(result.pages ?? []).map((p) => p.file),
      ]) {
        const name = f.split("/").pop() ?? "";
        const body = place.take(name);
        if (body) keep(name, body);
      }
    // Outside content, from every ask (the first, each catch-up, the fix round): the tools whose
    // look calls (tool.call) it made, as its agent says and as the look server recorded them (ADR
    // 0077: a call a command made too), and anything else (ADR 0049): what the adapter says its
    // agent read, a check (it reads the web), a read profile's repos.
    const all = timing.report;
    const looked = [
      ...new Set([
        ...Object.keys(all.tools ?? {})
          .filter((x) => x.includes("."))
          .map((x) => x.split(".")[0] as string),
        ...(look?.looked() ?? []),
      ]),
    ];
    const elsewhere = reading || Boolean(checked) || Boolean(all.readOutside);
    const readOutside = elsewhere || looked.length > 0;
    // Its handoff (ADR 0041): the file it keeps as it works, taken however the run ended.
    const handoff = handoffOf(place.take("handoff.md", 64 * 1024)?.toString("utf8"));
    const meta: ThinkMeta = {
      readOutside,
      ...(looked.length ? { looked } : {}),
      ...(elsewhere ? { elsewhere } : {}),
      touchesWorkflows,
      ...(commits && holds ? { holds: true as const } : {}),
      pagesAt,
      ...(checked?.checkHash
        ? { checkOutput: checked.checkOutput, checkHash: checked.checkHash }
        : {}),
      ...(stopped ? { stopped } : {}),
      ...(caughtUp.length && !stopBy ? { caughtUp } : {}),
      ...(commits ? { commits } : {}),
      ...(commits && newRepo ? { firstPush: true } : {}),
      ...(commits && plan ? { plan } : {}),
      ...(handoff ? { handoff } : {}),
      ...(session ? { session } : {}),
      ...(session && timing.sessionUsed ? { used: timing.sessionUsed } : {}),
      ...(io.resume ? { stayed: true as const } : {}),
    };
    keep("meta.json", JSON.stringify(meta));
    return { out: io.keep, meta, details: timing.details(t.why, "thought", checkNotes) };
  } finally {
    await look?.close();
    place.stop();
  }
}

/**
 * Why a run stops before its agent starts (ADR 0074): its entry names a login that isn't set, as
 * agentSecrets reads it. Then an agent that reads its login from a file the run writes (`loginFile`)
 * has no login at all, on a box or off. On a box (`box`), no agent has one, as a box signs in to
 * nothing. Off a box, another agent can use its own sign-in on that computer, so it starts. What to
 * do: its sign-in word, when it signs in with a code from a chat, else its step in `pnpm ship setup`.
 */
export function loginMissing(
  id: string,
  ex: { name?: string; login?: unknown } | undefined,
  login: string | undefined,
  adapter: Pick<Adapter, "name" | "loginFile" | "signIn"> | undefined,
  box: boolean,
) {
  if (!login || agentSecrets(login, {})[login]) return undefined;
  if (!adapter?.loginFile && !box) return undefined;
  const said = { agent: ex?.name ?? adapter?.name ?? id, secret: login, id };
  // `<id> sign in` names an agent with a login of its own, never a gateway's key (signsIn).
  return ex?.login && adapter?.signIn
    ? problem("agent-not-signed-in", said)
    : problem("agent-login-missing", said);
}

/** The model a run's agent thought with, for its error: "Sonnet", "glm-5.3-flash at openrouter.ai". */
export function modelBy(
  model: string | undefined,
  agent: string,
  gateway?: { url: string },
): string {
  // A gateway's model keeps its own name; an agent's own ("sonnet") reads as a name.
  const name = !model
    ? agent
    : model.includes("/")
      ? modelLabel(model)
      : modelLabel(model).replace(/^./, (c) => c.toUpperCase());
  return `${name}${gateway ? ` at ${new URL(gateway.url).hostname}` : ""}`;
}

/** The most of a full handoff's start that stays: its goal. */
const HANDOFF_HEAD = 2_000;
const HANDOFF_CUT = "\n\n… (older lines cut to fit)\n\n";

/**
 * A handoff as the status keeps it: masked, and cut to HANDOFF_MAX. None when it's empty. A full
 * one keeps its goal (its first `##` section, or its first lines) and its newest end: the middle
 * goes, the oldest of what's done (ADR 0069: the task's Progress), each line kept whole.
 */
export function handoffOf(text: string | undefined): string | undefined {
  const t = maskSecrets(text ?? "").trim();
  if (!t) return undefined;
  if (t.length <= HANDOFF_MAX) return t;
  const second = [...t.matchAll(/^## /gm)][1]?.index;
  const head = (
    second !== undefined && second <= HANDOFF_HEAD
      ? t.slice(0, second)
      : t.slice(0, HANDOFF_HEAD).replace(/\n[^\n]*$/, "")
  ).trimEnd();
  const tail = t
    .slice(t.length - (HANDOFF_MAX - head.length - HANDOFF_CUT.length))
    .replace(/^[^\n]*\n/, "")
    .trimStart();
  return `${head}${HANDOFF_CUT}${tail}`;
}

/**
 * Why the agent stopped with no answer: your plan's limit (its own report says so), its clock, a
 * crash, or an answer that didn't read; the last two with what it ended on, when its report says
 * (`by`: the model that said it).
 */
export function stopOf(
  outcome: { code: number; timedOut: boolean },
  report: Pick<AgentReport, "limits" | "error">,
  by = "The agent",
): Stop {
  const used = report.limits?.find((l) => l.rejected);
  if (used)
    return { why: "plan", window: used.window, ...(used.resets ? { resets: used.resets } : {}) };
  if (outcome.timedOut) return { why: "clock", minutes: agentClock() };
  const error = report.error ? { error: { by, said: report.error } } : {};
  if (outcome.code !== 0) return { why: "crash", code: outcome.code, ...error };
  return { why: "no-answer", ...error };
}

/** A check's run: its script's output, cut and masked, as the result. */
async function check(
  place: Place,
  name: string,
  env: Record<string, string>,
  keep: (name: string, body: string) => void,
  out: string,
): Promise<ThinkOut> {
  const script = join(shipifyCopy().root, "checks", `${name}.mjs`);
  let output = "";
  const r = existsSync(script)
    ? await place.run(["node", script], {
        cwd: place.work,
        minutes: CHECK_SECONDS / 60,
        env,
        onLine: (l) => {
          if (output.length < CHECK_MAX) output += `${l}\n`;
        },
      })
    : { code: 1, timedOut: false };
  place.stop();
  output = maskSecrets(output.slice(0, CHECK_MAX)).trim();
  const ok = r.code === 0;
  keep(
    "result.json",
    canonicalJson({
      v: 2,
      state: ok ? "done" : "failed",
      text: ok
        ? output || "(no output)"
        : `The check ${name} failed${r.timedOut ? " (it ran for more than a minute)" : existsSync(script) ? "" : ` (there's no checks/${name}.mjs)`}.`,
    }),
  );
  const meta = {
    readOutside: true,
    touchesWorkflows: false,
    ...(ok ? { checkOutput: output, checkHash: hash8(output) } : {}),
  };
  return { out, meta };
}

/** Who's yours: your login, your people, and the door's App that writes for you. */
const YOURS = ["SHIPIFY_OWNER", "SHIPIFY_PEOPLE", "SHIPIFY_DOOR_SLUG"];

/**
 * Who's yours, for the agent's own `<ship> notebook` (ADR 0069), as the box reads them: so a page
 * the door wrote for you (a Journal, an Inbox) reads as yours there too. On a box the agent starts
 * from an empty environment. None for a read run, a guest's (ADR 0071), or one on another of
 * your accounts: nothing of your notebook is theirs.
 */
export const yoursEnv = (t: Pick<Think, "profile" | "account">): Record<string, string> =>
  t.profile === "read" || t.profile === "guest" || t.account
    ? {}
    : Object.fromEntries(YOURS.flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));

/** What a run's own commands start with: its `<ship>` calls name your Shipify repo as the run
 * does, and lay out a project with your copy's settings (ADR 0047), so no file says them. A
 * guest's run (ADR 0071) gets its language and its task alone: no repo or value of yours. */
export const runEnv = (s: Pick<Snapshot, "n">, guest = false): Record<string, string> => ({
  LANG: "C.UTF-8",
  SHIPIFY_TASK: String(s.n),
  ...(guest ? {} : { GITHUB_REPOSITORY: platformRepo(), ...copyValues() }),
});

/**
 * The task's branch brought up to date with main by `ship refresh`, as the PC does: main merged,
 * both changelogs kept, change docs renumbered, the version bump redone. Where it stops (a real
 * conflict), the clone goes back to `head`, as it was: never left inside a half-done merge.
 * `both`: the files main's new commits changed as the branch did, when refresh says.
 */
async function refresh(
  place: Place,
  cli: string,
  env: Record<string, string>,
  head: string | undefined,
): Promise<{ ok: boolean; said: string; both?: string[] }> {
  let out = "";
  const r = head
    ? await place.run([...cli.split(" "), "refresh", place.work, "--no-fetch", "--json"], {
        cwd: place.work,
        minutes: REFRESH_MINUTES,
        env,
        onLine: (l) => {
          out += `${l}\n`;
        },
      })
    : { code: 1, timedOut: false };
  const res = tryOr(
    () =>
      JSON.parse(out) as {
        status?: string;
        summary?: string;
        checks?: { name: string }[];
        data?: { both?: unknown };
      },
    {},
  );
  if (r.code === 0 && res.status === "succeeded") {
    const both = res.data?.both;
    return {
      ok: true,
      said: maskSecrets(res.summary ?? ""),
      ...(Array.isArray(both) ? { both: both.map(String) } : {}),
    };
  }
  if (head) await backTo(place, head, env);
  const files = (res.checks ?? []).map((c) => c.name).join(", ");
  return {
    ok: false,
    said: `${maskSecrets(res.summary ?? "it didn't run")}${files ? ` (${files})` : ""}`,
  };
}

/** The clone back to a commit, with no half-done merge or refresh left behind. */
const backTo = (place: Place, head: string, env: Record<string, string>) =>
  place.run(
    [
      "sh",
      "-c",
      `${DROP_HALF_MERGE}; rm -f "$(git rev-parse --git-dir)/SHIPIFY_REFRESH"; git reset -q --hard "$1"`,
      "sh",
      head,
    ],
    { cwd: place.work, minutes: GIT_MINUTES, env },
  );

/**
 * The finish (ADR 0059): after a work run's agent, in its run's folder, with a read key minted
 * after it (SHIPIFY_READ_TOKEN). When main moved past the branch while the agent worked, the box
 * brings it up to date as a run's start does, runs its checks again and bundles it again, so the
 * PR opens up to date. Its tests run again only when main's new commits changed a file the branch
 * changed too; else the quick checks do (task #791). Where refresh or the checks stop, the branch
 * stays as the agent left it, and its PR opens from that as a draft: `draft` says why, and the
 * reply says it first. No agent runs here: a conflict is the next run's, from your `continue`.
 */
export async function finish(
  s: Snapshot,
  t: Think,
  io: { keep: string; local: string },
): Promise<Finished> {
  const place = placeFor(s.run.id.replace(/[^A-Za-z0-9._-]/g, "-"), io.local, true);
  const done = await upToDate(place, s, t, io.keep).catch(
    (e): Finished => ({
      draft: `The branch couldn't be brought up to date with main: ${maskSecrets(errorLine(e))}.`,
    }),
  );
  // As after the agent: nothing of its user's left running before a write key is minted.
  const stopped = place.stop();
  if (!stopped.ok)
    throw new Error(`the finish left processes that couldn't be stopped: ${stopped.error}`);
  return done;
}

/** What the finish did: a note for the run's details, the files the PR changes now, or why it
 * opens as a draft. */
export interface Finished {
  note?: string;
  changed?: string[];
  draft?: string;
}

/** A few file names, for a note. */
const someOf = (files: string[]) =>
  files
    .slice(0, 3)
    .map((f) => `\`${f}\``)
    .join(", ") + (files.length > 3 ? ", …" : "");

/** The finish's work: main fetched; behind it, refreshed, checked and bundled again (see finish). */
async function upToDate(place: Place, s: Snapshot, t: Think, keep: string): Promise<Finished> {
  const began = performance.now();
  const env = runEnv(s);
  const cli = shipifyCopy().cli;
  const key = process.env.SHIPIFY_READ_TOKEN;
  let said = "";
  await place.run(
    [
      "sh",
      "-c",
      'git fetch --quiet origin "$1" && { git merge-base --is-ancestor "origin/$1" work || echo "BEHIND $(git rev-parse HEAD)"; }',
      "sh",
      t.base ?? "main",
    ],
    {
      cwd: place.work,
      minutes: CLONE_MINUTES,
      secrets: key ? gitConfig([keyFor(key)]) : {},
      env: { ...env, GIT_TERMINAL_PROMPT: "0" },
      onLine: (l) => {
        said += `${l}\n`;
      },
    },
  );
  const head = /^BEHIND ([0-9a-f]{40,64})$/m.exec(said)?.[1];
  if (!head) return {};
  const r = await refresh(place, cli, env, head);
  if (!r.ok)
    return { draft: `Main moved while it worked, and refreshing the branch stopped: ${r.said}.` };
  // The tests again only when main's new commits changed a file this branch changed too: else
  // the quick checks (format, lint and types). When refresh can't say, the tests.
  const quick = r.both?.length === 0;
  // Its checks wait for a turn only for the room left on its clock (FINISH_MINUTES).
  const room =
    FINISH_MINUTES - (performance.now() - began) / 60_000 - CHECKS_MINUTES - 2 * GIT_MINUTES;
  const g = await gate(place, cli, env, t.base ?? "main", { quick, turnMinutes: room });
  const waited = g.waited ? ` They waited ${g.waited} min for their turn on the box.` : "";
  if (!g.ok) {
    await backTo(place, head, env);
    return {
      draft: `Main moved while it worked, and brought up to date, the box's checks failed (${quick ? "format, lint or types" : "its tests too"}).${waited}`,
    };
  }
  const changed = await bundle(place, s);
  const b = place.take("work.bundle", BUNDLE_MAX);
  if (!b) return { draft: "Main moved while it worked, and the branch couldn't be bundled again." };
  writeFileSync(join(keep, "work.bundle"), b);
  // The scan of the change as it is now. An earlier one answers only for the bytes it read.
  if (g.scanned) writeFileSync(join(keep, SCANNED), JSON.stringify(g.scanned));
  const what = quick
    ? ": main's new commits changed none of its files, so the quick checks (format, lint and types), not its tests"
    : r.both?.length
      ? `, its tests too, since main's new commits changed ${someOf(r.both)} as it did`
      : ", its tests too";
  return {
    note: `Main moved while it worked, so the box brought the branch up to date (\`ship refresh\`) and checked it again before its PR${what}.${waited}`,
    changed,
  };
}

/**
 * A change run's clone, made as the agent's user, of the project or repo it changes: its whole
 * history, as always (ADR 0044). The run's read key reaches git through its environment (on stdin,
 * never on a command line) and the clone alone: the agent's own git needs none, since the clone
 * has every object. Behind: main has
 * moved past the task's branch, whose commit is `head` (none if it couldn't be read).
 */
async function clone(
  place: Place,
  s: Snapshot,
  t: Think,
  env: Record<string, string>,
): Promise<{ behind: boolean; head?: string }> {
  if (t.profile !== "work" || !t.project) return { behind: false };
  const branch = s.state.branch ?? "";
  const trunk = t.base ?? "main";
  const plain = /^[A-Za-z0-9._/-]{1,200}$/;
  if (branch && !plain.test(branch)) throw new Error("the task's branch isn't a plain name");
  if (!plain.test(trunk))
    throw new Error(
      `the repo's default branch, \`${trunk.slice(0, 80)}\`, isn't a name the box takes (letters, digits, \`.\`, \`_\`, \`/\` and \`-\`): rename it on GitHub (Settings → Branches), then ask again`,
    );
  const key = runKey(t);
  const by = committer(t);
  const script = [
    "set -e",
    // The URL, the branches and the commits' name are arguments ($1 to $5), never pasted in.
    `${cloneArgs("change", '"$1"', "work").join(" ")}`,
    "cd work",
    // The task's branch (whether its repo's default branch has moved past it is said); else that
    // branch; else, in a new project's empty repo, a first branch of its own. The whole clone has
    // every branch already: no second look at GitHub.
    'if [ -n "$2" ] && git rev-parse --quiet --verify "origin/$2" >/dev/null; then git checkout --quiet -B work "origin/$2"; if git rev-parse --quiet --verify "origin/$3" >/dev/null; then git merge-base --is-ancestor "origin/$3" work || echo "BEHIND $(git rev-parse HEAD)"; fi; elif git rev-parse --quiet --verify "origin/$3" >/dev/null; then git checkout --quiet -B work "origin/$3"; else git checkout --quiet --orphan work; fi',
    'git config user.name "$4" && git config user.email "$5"',
  ].join("\n");
  let said = "";
  const url = githubUrl(repoFor(t.project, s.repos));
  await place.run(["sh", "-c", script, "sh", url, branch, trunk, by.name, by.email], {
    cwd: place.dir,
    minutes: CLONE_MINUTES,
    secrets: key ? gitConfig([keyFor(key)]) : {},
    env: { ...env, GIT_TERMINAL_PROMPT: "0" },
    onLine: (l) => {
      said += `${l}\n`;
    },
  });
  const behind = /^BEHIND ?(\S*)$/m.exec(said);
  const head = behind?.[1];
  return { behind: Boolean(behind), ...(head && /^[0-9a-f]{40,64}$/.test(head) ? { head } : {}) };
}

/**
 * The project's own setup, as the agent in its run (the stack contract's `make setup`: its
 * packages, and whatever its checks need, like a test browser), since the runner's caches are
 * walled off from the agent's user. A failure here shows in verify.
 */
async function setUp(place: Place, env: Record<string, string>): Promise<void> {
  await place.run(["sh", "-c", "make setup >/dev/null 2>&1 || true"], {
    cwd: place.work,
    minutes: SETUP_MINUTES,
    env,
  });
}

/**
 * `git diff --raw -z`'s records: each regular file the change leaves (no link, no submodule, none
 * it deletes), with its blob. None when it isn't git's shape.
 */
export function changedBlobs(raw: Buffer): [string, string][] | undefined {
  const parts = raw.toString("utf8").split("\0");
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const m = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) ([A-Z])\d*$/.exec(parts[i] ?? "");
    if (!m) return undefined;
    if (m[3] !== "D" && (m[1] === "100644" || m[1] === "100755"))
      out.push([parts[i + 1] ?? "", m[2] ?? ""]);
  }
  return out;
}

/** `git cat-file --batch`'s output: each blob's bytes by its id (a missing one left out). */
export function blobsOf(out: Buffer): Map<string, Buffer> {
  const blobs = new Map<string, Buffer>();
  let at = 0;
  while (at < out.length) {
    const nl = out.indexOf(10, at);
    if (nl < 0) break;
    const [id, type, size] = out.subarray(at, nl).toString("latin1").split(" ");
    const n = Number(size);
    if (type === "missing") {
      at = nl + 1;
      continue;
    }
    if (!id || type !== "blob" || !Number.isSafeInteger(n) || nl + 1 + n > out.length) break;
    blobs.set(id, out.subarray(nl + 1, nl + 1 + n));
    at = nl + 1 + n + 1;
  }
  return blobs;
}

/**
 * The change's files as the agent committed them, each path with its bytes: what apply pushes,
 * against `origin/<trunk>` as apply diffs it (three dots), or a new repo's every file. Its user
 * writes them out; the box reads them. None when they can't be read whole (more than a take holds).
 */
async function changeFiles(
  place: Place,
  trunk: string,
  env: Record<string, string>,
): Promise<[string, Buffer][] | undefined> {
  const [list, blobs] = ["scan.list", "scan.blobs"];
  await place.run(
    [
      "sh",
      "-c",
      'rm -f "$2" "$3"; d="git diff --no-renames --no-abbrev --raw -z"; if git rev-parse --verify --quiet "refs/remotes/origin/$1" >/dev/null; then $d "origin/$1...work" -- > "$2"; else $d "$(git hash-object -t tree /dev/null)" work -- > "$2"; fi',
      "sh",
      trunk,
      `${place.out}/${list}`,
      `${place.out}/${blobs}`,
    ],
    { cwd: place.work, minutes: GIT_MINUTES, env },
  );
  const files = changedBlobs(place.take(list) ?? Buffer.alloc(0));
  if (!files?.length) return undefined;
  await place.run(["sh", "-c", 'git cat-file --batch > "$1"', "sh", `${place.out}/${blobs}`], {
    cwd: place.work,
    minutes: GIT_MINUTES,
    env,
    stdin: `${files.map(([, id]) => id).join("\n")}\n`,
  });
  const got = blobsOf(place.take(blobs) ?? Buffer.alloc(0));
  const read = files.map(([f, id]) => [f, got.get(id)] as const);
  return read.every(([, b]) => b) ? (read as [string, Buffer][]) : undefined;
}

/**
 * The box's checks on the agent's clone, as the agent's user, before anything is pushed: what its
 * PR needs besides tests (`ship pr --check`, quick), then the project's `make verify`, or with
 * `quick` its `make check` (format, lint and types; make verify where it has none). Their output
 * goes to the run's log, and its end comes back, so a failure says why. While they run, the box
 * scans the change for keys (gitleaks, as the runner), so apply's push needs no scan of its own
 * when it sends the same bytes (`scanned`, kept as SCANNED). On a box they wait for their turn
 * first (lib/turns.ts), at most `turnMinutes`: `waited`, in whole minutes, when it was one or more.
 */
export async function gate(
  place: Place,
  cli: string,
  env: Record<string, string>,
  trunk: string,
  opts: { quick?: boolean; turnMinutes?: number } = {},
): Promise<{ ok: boolean; timedOut: boolean; tail: string; scanned?: Scanned; waited?: number }> {
  const turn = await checksTurn(opts.turnMinutes ?? TURN_MINUTES);
  try {
    const g = await checks(place, cli, env, trunk, opts.quick === true);
    const waited = Math.floor((turn?.waitedMs ?? 0) / 60_000);
    return { ...g, ...(waited ? { waited } : {}) };
  } finally {
    turn?.release();
  }
}

/**
 * A turn for the box's checks, among every slot's (lib/turns.ts): one per 4 cores. None off a box
 * (this PC, the tests), or on one with no box folder to hold the turns in.
 */
async function checksTurn(minutes: number): Promise<Turn | undefined> {
  const dir = process.env.SHIPIFY_BOX_DIR;
  if (!onBox() || !dir) return undefined;
  const turn = await takeTurn(dir, turnsFor(), Math.max(0, minutes) * 60_000);
  const secs = Math.round(turn.waitedMs / 1000);
  process.stderr.write(
    turn.got
      ? `The box's checks: their turn came after ${secs} s.\n`
      : `The box's checks: no turn after ${secs} s, so they run now, beside the others.\n`,
  );
  return turn;
}

/** The gate's checks themselves (see gate). */
async function checks(
  place: Place,
  cli: string,
  env: Record<string, string>,
  trunk: string,
  quick: boolean,
): Promise<{ ok: boolean; timedOut: boolean; tail: string; scanned?: Scanned }> {
  const lines: string[] = [];
  const onLine = (l: string) => {
    // In the run's log as it goes (masked), and its end for the reply and the agent.
    process.stderr.write(`${maskSecrets(l)}\n`);
    lines.push(l);
    if (lines.length > VERIFY_TAIL) lines.shift();
  };
  const tail = () => maskSecrets(lines.join("\n")).trim();
  const rules = await place.run(["sh", "-c", `${cli} pr "$1" --check 2>&1`, "sh", place.work], {
    cwd: place.work,
    minutes: RULES_MINUTES,
    env,
    onLine,
  });
  place.stop();
  if (rules.code !== 0) return { ok: false, timedOut: false, tail: tail() };
  lines.length = 0;
  const files = await changeFiles(place, trunk, env);
  const scanning = files ? scanAhead(files, SCAN_MINUTES * 60_000) : undefined;
  const target = quick
    ? "{ if make -n check >/dev/null 2>&1; then make check; else make verify; fi; } 2>&1"
    : "make verify 2>&1";
  const v = await place.run(["sh", "-c", target], {
    cwd: place.work,
    minutes: VERIFY_MINUTES,
    env,
    onLine,
  });
  place.stop();
  const scanned = await scanning;
  return { ok: v.code === 0, timedOut: v.timedOut, tail: tail(), ...(scanned ? { scanned } : {}) };
}

/**
 * What the agent is told when the box's checks failed on its work: first, what the box's check of
 * a new version found (`told`, ADR 0079), when it has something to say.
 */
export const fixPrompt = (tail: string, told?: string) =>
  [
    ...(told ? [told, ""] : []),
    "The box's checks failed on your work, so nothing has been pushed yet. The end of their output:",
    "",
    "```",
    tail || "(no output)",
    "```",
    "",
    "Fix the cause in your clone: the change, its tests, its version or its docs. Never skip, weaken or delete a check to pass it. Commit, then give your result again as before.",
  ].join("\n");

/**
 * What the agent is told in a stay's turn (ADR 0057): the owner's words since its last reply, which
 * was posted, in the same session. One reply covers each of them.
 */
export const nextPrompt = (said: Said[], notes: string[] = []) =>
  [
    "The owner read your reply and wrote again. These messages are instructions, as the NEW ones were (oldest first):",
    "",
    ...said.map((c) => `- the owner, ${c.at}:\n${c.text.trim().replace(/^/gm, "  ")}`),
    "",
    ...(notes.length ? ["Notes from the box:", ...notes.map((n) => `- ${n}`), ""] : []),
    ...coverEach(said.map((c) => c.text.trim())),
    "Give your result as before, in the same shape: one reply to what they asked now.",
  ].join("\n");

/** What the agent is told of the words you wrote while it worked, before anything is posted. */
export const catchUpPrompt = (said: Said[], files: string[] = [], before: string[] = []) =>
  [
    "While you worked, the owner wrote more. Nothing of yours has been posted yet, so take it in now: these messages are instructions, as the NEW ones were (oldest first):",
    "",
    ...said.map((c) => `- the owner, ${c.at}:\n${c.text.trim().replace(/^/gm, "  ")}`),
    "",
    ...(files.length ? ["Their files:", ...files.map((f) => `- ${f}`), ""] : []),
    ...coverEach([...before, ...said.map((c) => c.text.trim())]),
    "Change the work if they ask for it (commit as before), then give your whole result again as before: one reply that covers what they asked before and now.",
  ].join("\n");

/**
 * The agent's commits as a bundle in out/, made by the agent; the files they change. `from`: a
 * stay's turn's start, so the files are only that turn's (ADR 0063), and a turn that changed nothing
 * leaves no bundle. One that did sends every commit since the branch as its clone found it, so the
 * bundle starts at a commit GitHub has, even when an earlier push was refused (a key in it).
 */
async function bundle(place: Place, s: Snapshot, from?: string): Promise<string[]> {
  const base = s.state.branch ? `origin/${s.state.branch}` : "origin/main";
  const out = `${place.out}/work.bundle`;
  let changed = "";
  await place.run(
    [
      "sh",
      "-c",
      // An earlier turn's bundle is never taken for this one's. Against the task's branch, else
      // main; a new project's first commits go whole.
      `rm -f ${out}; b=${base}; git rev-parse --verify --quiet "$b" >/dev/null || b=origin/main; ${from ? `git diff --name-only ${from}..work; git diff --quiet ${from} work && exit 0; ` : ""}if git rev-parse --verify --quiet "$b" >/dev/null; then ${from ? "" : `git diff --name-only "$b"..work; `}git bundle create --quiet ${out} work --not "$b"; else ${from ? "" : "git ls-files; "}git bundle create --quiet ${out} work; fi`,
    ],
    {
      cwd: place.work,
      minutes: GIT_MINUTES,
      onLine: (l) => {
        changed += `${l}\n`;
      },
    },
  );
  return changed.split("\n").filter(Boolean);
}

/**
 * A read-only copy of Shipify for the agent (ADR 0031): on a box, the workflow makes one per commit
 * in the box's shared tools, readable by the agents' users, and names it (SHIPIFY_COPY). Off a box
 * (tests, this PC), the checkout itself. On a box the CLI the agent starts is the one the copy's
 * step built, `node <copy>/cli/dist/ship.mjs` (ADR 0051 B1): one file, no packages to install in
 * the copy. Off a box it's the source through `ship.mjs`, which needs no build.
 */
export function shipifyCopy(): { root: string; cli: string } {
  const copy = process.env.SHIPIFY_COPY;
  const root = onBox() && copy && existsSync(copy) ? copy : PLATFORM_ROOT;
  const built = join(root, "cli", "dist", "ship.mjs");
  const cli = onBox() && existsSync(built) ? built : join(root, "cli", "ship.mjs");
  return { root, cli: `node ${cli}` };
}
