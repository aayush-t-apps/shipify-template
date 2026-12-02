---
status: accepted (merged #840, its choices as recommended) and built in one PR (task #839); see [As built](#as-built-2026-11-25)
date: 2026-11-25
amends: 0051 (B0's timing lines also inside think's start-up and apply; plan's marks for a think go on as the agent starts, as a stay's do; plan keeps its repo list a day)
---

# 0081: Faster starts: the whole chain timed, and three rules for every link

## The owner's ask (task #839, 2026-11-25)

- "something fundamental to shipify to make it faster can we check and explore if setup we run and
  such for faster execution like agent setup and such in flow runs can it work more efficiently
  and faster any downsides or something"
- With it, a screenshot comparing a persistent self-hosted runner (Claude Code installed and signed
  in once, kept for every job) with an ephemeral one (a fresh VM or container per job).
- Then: "So ultimately worth it or not".
- On the first draft (Shipify's own token script, everything before the agent at once): "I don't
  want to maintain or overhead of unnecessary complexity if its clean achievement we can build the
  setup clean and ground up well simpler".
- On the second draft: "Are we sure of the robust changes it achieves or delivers how are we
  thinking on the problems and solving them generally here not focused but ultimately better
  setup".

## How this ADR thinks about speed

A reply is one chain of links, each after the one before. "Faster" means a shorter chain, so:

1. **Time every link, in every run.** A change counts only when a real run's lines show it, before
   and after. The second draft failed this check once: its biggest part (a CLI that loads only the
   command it runs) was measured again and saves nothing (below).
2. **Apply three rules to every link:**
   - **Before the reply, only what the reply needs.** The rest goes alongside or after it.
   - **Nothing done twice in a run.** Not a token, a read or a list.
   - **Things that don't need each other go together.**
3. **Add nothing to maintain** (the owner's rule): no new file, script, step, setting, secret or
   box setup, and no code that GitHub maintains now (its token action).

The setup's shape stays. Each step of the run job is there for a key boundary or an order: a token
is minted by GitHub's action between the steps that need it, write tokens only after the agent,
and the agent as its own user. A setup built again from nothing comes back to the same steps.

## The chain, measured

Task #837, a short answer on Sonnet, 2026-11-23, on workpi (a Raspberry Pi 4, run 45164412061).
Every number is from that run's job times and log lines.

| Link | Seconds | What's in it |
|---|---|---|
| GitHub | 15.8 | its queue 4, the worker's start 5.7, "Set up job" 5.1 (3 s of it: the token action's definition, loaded for each of the 15 token steps) |
| Shipify's copy | 0.8 | named, not built |
| Task | 1.9 | a CLI start (0.8), the task's read (0.9) |
| Plan's token | 1.4 | GitHub's token action |
| Plan | 4.9 | a CLI start (0.8), the repo list (2.3), the marks: 👀, "Working on it.", `working` (about 1.5) |
| The agent's token | 1.4 | the same as plan's, with `checks: read` |
| The install check | 0.9 | a CLI start (0.8) |
| Think, before the agent | 7.7 | a CLI start (0.8), 2 reads (1.5), Claude Code's start (about 1.5), the rest **not timed** (the run's folder, the look server) |
| The agent thinks | 7.5 | |
| Think, after the agent | 1.6 | a read of your newest words (0.6) |
| Decide | 1.7 | a CLI start (0.8), a read (0.8) |
| Apply, to the door | 6.6 | a CLI start (0.8), 2 writes (2.3), the door told; **not timed** inside |

About 45 s of the 52 s is fixed: GitHub's 16 s and Shipify's 29 s. Over the 52 runs measured
before, the median fixed time of a new chat's reply is about 40 s.

## What was checked again (2026-11-25, `main` at `5a99a9a`)

| Claim | Status | How |
|---|---|---|
| A talk run's second token costs 1.4–1.9 s | **confirmed** | The token steps' times in 2 runs' logs, and the 52 runs' medians (1.5 s) |
| The repo list costs 2.3–2.4 s when it's read again (11 of 18 plans) | **confirmed** | B0's lines (`repositories`, `graphql repository`) in 2 runs, and the 18 plans before |
| Plan's marks cost about 1.5 s | **confirmed** | B0's lines: 3 writes together, 0.9–1.5 s each |
| A CLI that loads only the command it runs: 0.72 s to 0.35 s a start | **wrong** | A build of it, timed on workpi 10 times: 0.79 s against today's 0.80 s. The run steps load nearly all of Shipify's modules anyway. The first draft's 0.29 s most likely came from a build that stopped at an early error (a bundle outside `cli/dist` stops at `package.json`) |
| A start is 0.8 s; Node's compile cache saves 0.1 s of it | **measured** | 10 starts each on workpi; a CPU profile: compiling the 2.3 MB file, then Shipify's modules and packages (zod, undici, the time zone data) |
| Starting the look server first saves about 1 s | **not measured** | Think's start-up has no line inside it: 3.9 s of its 7.7 s is untimed |
| Apply's 6.6 s to the door | **not explained** | Apply tells the door right after the reply (ADR 0057). The log shows the writes, not when each one ran or how long the door's tell took |
| "Set up job" pays about 0.2 s for each `uses:` step, run or skipped | **confirmed** | actions/runner `ActionManager.cs`; the logs: the watch's 4 actions 0.7 s, the run job's 15 token steps 3 s |

## Decision

Four parts, in one PR. Parts 2–4 are confirmed on real runs; part 1 lights the two links that
aren't timed yet.

### 1. Time the two dark links (no change to what runs)

- **Think, before the agent:** one B0 line for its start-up: the run's folder, the reads, the
  clone, `make setup`, the look server and the agent's start, each in seconds.
- **Apply:** when the door was told, from apply's start, and how long the tell took, beside the
  writes B0 already lists.
- **Why first:** these two links are 14 s of Shipify's 29 s, and the only ones whose inside is a
  guess. Their lines tell the next change where to look, with numbers.

### 2. A talk run's agent reads with plan's token: 1.4–1.9 s (rule: nothing twice)

- The agent's own token is minted only when plan names its repos (a work run, a read run, a guest,
  another account). A run whose agent reads every project (a talk run) hands the agent plan's token,
  which has the same reach. Think's environment picks plan's token only when plan's `repos` is
  empty, never as a fallback for a token that failed.
- Plan's token gets `checks: read`, so it is the agent's token in full. Every broad read token in
  the job (plan's, decide and apply's when think ran long, the stay's) has the same permissions.
- One call fewer before the reply, and one revoke fewer after it. Task #785 took the same step for
  decide and apply.

### 3. Plan's repo list kept a day: 2.3 s on 6 plans in 10 (rule: nothing twice)

- `KEEP_MS` goes from 10 minutes to a day.
- Plan reads the list again, at once, when your words name a repo it hasn't got: the title's repo
  (as now), and each repo you ask to look at (new). A repo made today is found when you name it.
- A project made by Shipify (a merged plan's repo) is found as now (`built` on the task).

### 4. The marks go on as the agent starts: about 1.5 s (rule: only what the reply needs)

- For a run that thinks, plan saves its plan and ends; think's step puts the marks on as it starts,
  while it gets ready, and waits for them before it ends. That is the stay's way (`marked` in
  `run.ts`, since task #673), so a run and a stay's turn start their think the same way. A run that
  doesn't think is marked by plan, as now.

**Expected, from measured numbers only:** about 5 s off a new chat's reply when it's the first
after a quiet spell, about 3 s otherwise. Parts 2 and 3 also take 1–3 GitHub calls out of the
chain: fewer calls that can fail. Part 1's lines then show what think's start-up and apply hold.

## Narrowed out

- **A CLI that loads only the command it runs:** measured, no gain (above).
- **Node's compile cache:** 0.1 s a start, about 0.6 s a run, measured. It needs a cache folder
  for each user (the runner's, each slot's agent) and a line in the job's environment. Small
  enough to leave for now; part 1's lines show whether it's among the larger links.
- **The look server started first:** not measured. Part 1's line for think's start-up says whether
  it's worth a move.
- **Shipify's own token script (about 3 s of "Set up job", 1 s a mint):** Shipify would own the code
  that holds the Apps' keys, in place of GitHub's action. Not worth maintaining (the owner,
  2026-11-25).
- **Everything before the agent at once:** async versions of the notebook's and the pages' reads,
  and log lines that interleave. Not before part 1's line shows those reads are large.
- **One token step for each pair that never runs together:** 0.4 s, for longer expressions.
- **Task and plan in one step:** about 1 s (a CLI start and a step), but plan's token for another
  account needs the task's account first (ADR 0051).
- **A clone with less history for a change:** 1.7 s faster on Shipify, less on a project. `ship
  refresh` needs the merge base, and the agent reads the history.
- **Claude Code's non-essential traffic off:** 0.2 s of its start, and its flags could change how it
  behaves.
- **The record over one connection:** the owner's call (2026-10-16, roadmap "Faster and cheaper
  runs" 1).
- **A package cache shared by every slot:** each slot's caches are its own (`docs/security.md`,
  "Kept per slot"), so one slot's agent can't change what another runs.
- **The agent started before `make setup` ends:** it would run tests on a half-installed project.
- **The box's checks after a change (about 6 min, 1–13):** each project's own: Sift's e2e takes 5
  minutes on the Pi. A stack change, measured by itself, is a task of its own.
- **No job for a chat's words (the direct layer, roadmap "Later" 8):** the only way under GitHub's
  16 s. The run's keys stay on GitHub (the owner, 2026-11-19), and a stay already answers in its
  thinking time plus 4–11 s.
- **An ephemeral runner (a fresh VM or container per job):** a box keeps what is safe to keep (the
  runner, the agent's install per version, each slot's caches) and makes fresh what matters (each
  run's folder, its own Linux user, every process stopped at its end). Fresh per job, each run
  would install its agent again (21 s measured) and fetch its packages again (30–230 s on a change).
- **The agent signed in once and kept on the box (`~/.claude`):** its login comes in through a
  pipe, in memory, at no measurable cost. Kept on the disk, one run could read or change what the
  next one uses, and a box would hold a sign-in.

## Edge cases

- **A work run whose own token fails:** its step fails and think doesn't run, as now. Think never
  takes plan's token in its place: it takes plan's only when plan's `repos` is empty.
- **A repo made today that your words don't name:** a talk run's list of your repos can miss it for
  up to a day. The agent can still read it: its token covers every repo the App is installed on.
- **A repo archived or removed today:** the kept list can still name it for up to a day. A push to
  it fails as it does now, and the reply says so.
- **Think fails before its marks are done:** it waits for the marks, then fails; `failed` says so on
  the task, as a stay's turn does.
- **👀 and "Working on it."** show as think starts, 1–3 s later than now; the reply comes sooner.
- **A timing line that can't be written:** it's skipped, as B0's are (`logStep`); the run goes on.

## Setup

Nothing to set up: no new setting, secret, permission or box setup. The workflow change (part 2:
one `if`, one token choice, `checks: read` on the broad read tokens) is listed for your Yes before
it's pushed, as every workflow change is (ADR 0075).

## Docs and clean-up

- `docs/design.md`: the run's table (plan's token for a talk run's agent; where plan's marks go on).
- `docs/security.md`: who holds which read token.
- `docs/roadmap.md` ("Faster and cheaper runs"): this done; the chain above in place of the old
  "37–56 s" line; the line that says "Set up job" downloads no action corrected to what was
  measured.
- `cli/kernel/run.ts`, `cli/kernel/think.ts`, `cli/kernel/apply.ts` and
  `cli/lib/projects-on-github.ts`: their comments (`KEEP_MS`: a day, not 10 minutes).
- `.github/workflows/task.yml`: its header and the `agent_token` step's comment.
- `CHANGELOG.md`.
- Removed: plan's own marks for a run that thinks.

## Consequences

- A new chat's reply comes about 3–5 s sooner, on numbers measured on real runs.
- Every run's log says where its time goes, think's start-up and apply's tell included. The next
  change starts from those lines, not from a guess.
- Nothing new to maintain: the same steps, the same token action, the same Apps and keys.
- A talk run's list of repos can be a day old for a repo your words don't name.

## Confirmation

- `tests/workflows.test.ts`: the agent's own token only when plan names its repos; think takes
  plan's token only when they're empty; the broad read tokens' permissions are the same.
- The flow test's call budget (ADR 0051): plan's calls with a list kept a day; a named repo the
  list hasn't got reads it again.
- A test of the think step: the marks go on, and think waits for them before it ends or fails.
- Tests of the two new timing lines: their parts, in seconds, with nothing secret in them.
- On the box: the first runs after the merge, against the chain above.

## How it's built

1. Your merge of this ADR starts its build (ADR 0080): one PR with parts 1–4, their tests and the
   docs above.
2. The workflow lines are held for your Yes, then pushed to the PR's branch (ADR 0075).
3. After the merge, the first runs' lines show the new chain, think's start-up and apply's tell
   included. A change for those links, if they show one worth it, is a task of its own.

## As built (2026-11-25)

Built in one PR on task #839, after you merged #840 ("Merged"). Parts 1–4 as section "Decision"
says. What differs, or wasn't said there:

- **The lines.** Think's start-up is one line, written as the agent says its first line (or as it
  ends, when it says none): `think's start-up: files · folder · clone · setup · reads · look server ·
  settings · agent's start`, each part in seconds with the `gh` calls that ended in it. The marks'
  writes run alongside, so they show in the part they ended in. Apply writes one line per reply it
  tells the door of: `the door told of #12's reply 3.1 s into apply, in 0.4 s` (or `not told`).
  Both go where B0's lines go (the job's log and its summary), through one helper in
  `cli/lib/exec.ts` that the stay's turn line uses too.
- **Marks GitHub refuses are a warning,** in a run's think and in a stay's turn alike (one helper,
  `whileMarked`): the agent's answer counts more than its 👀, and apply saves the status after it.
  Before, a stay's turn failed on them.
- **"Repos you ask to look at" are those in new words:** the task's text when it's new or edited,
  and your messages no run has read. Words read before named theirs to an earlier plan, which read
  the list then. Each name goes to its owner's list: Shipify's own account's (a plain name too), or
  the task's other account's, so another person's `owner/name` never makes yours read again.
- **Every read token of the job has the same permissions:** plan's, its other account's, decide
  and apply's when think ran long, and the stay's and its apply's all read a PR's checks now, as
  the agents' did. Both Apps had `checks: read` already: no Action needed.
- **A new agent version's first run on a box:** its install (about 20 s, once per version) is
  before think, so its 👀 waits for it too.
