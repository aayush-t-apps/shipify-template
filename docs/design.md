# Shipify: system design

Shipify on one page: the parts, the rules, the keys, a run's steps, and the projects layer
underneath. The decision behind it: [ADR 0031](adr/0031-every-message-on-a-task.md). The same
flows through the code: [tour.md](tour.md). Shipify as a product, for anyone who runs their own:
[product.md](product.md).

**In one line:** every message lives on a task; a run on a box reads the task, lets the agent
think if needed, and applies the changes; the edge carries your words in and the replies out.

## The parts

| Part | Is | Decides | Can change |
|---|---|---|---|
| **You** | the owner | what gets done, and every approval | anything |
| **The record** | GitHub: tasks, comments, the status task, PRs, plans, the notebook | nothing: it keeps | nothing by itself |
| **The queue** | GitHub Actions: runs waiting for a slot | which slot takes a run | nothing |
| **The door** | the edge's way in and out ([door.md](door.md)) | only whether a sender is you | writes your words onto tasks as the door App; copies replies to your chats; answers the chat commands (`/tasks`, `/ping`, `/apps`, `/repos`, `/notebook`, `/recipes`, `/models`, `/help`, the `/use` picker) at once ([door.md](door.md#in-your-messages)); closes or reopens a task on your `close` or `reopen`, with no run (ADR 0040) |
| **The watch** | the edge's check every 5 minutes ([watch.md](watch.md)) | only when to ring | adds a label: `stuck` (Stopped) on a task whose run ended early, or whose words no run answered, both even after it started a run once more; `watch:due` or `watch:alert` on the status task. For a run that ended early (task #853) or words no run answered (task #786), first one comment of the door App's, which starts the task's run once more |
| **A box** | a machine with one slot or more (as many as its memory and cores suggest, ADR 0061), one runner each | nothing | runs what the queue hands it, and keeps nothing between runs; while no box is online, GitHub's machine does (ADR 0083) |
| **The core** | `ship`, inside a run | what the run does next, from the task | replies, labels, notes, repeats, pushes to the task's branch, PRs, the calls you approved. Never a merge |
| **The agent** | Claude Code, pi, OpenCode or Codex ([agents.md](agents.md)), as the slot's own Linux user | nothing: it proposes | only its own clone and `result.json` |
| **Plug-ins** | agents, tools, chat channels (adapters in the edge), stacks, checks, recipes: each behind its kind's contract, held to its conformance test, found through a registry ([plug-ins.md](plug-ins.md)) | nothing | what their contract allows |
| **The Apps** | GitHub Apps: the bot, on Shipify's own account; the repos App, on your other accounts (ADR 0045) | nothing | mint a run's one-hour tokens for their own account's repos. A repo attaches to Shipify by an App's install there |

**The edge** is two Cloudflare Workers. `shipify`, at `shipify.<your workers.dev name>.workers.dev`
(or `shipify.<APPS_DOMAIN>` with your domain): the door, the watch, and the status page and the web
chat under `/admin`, behind Access. It's built from `edge/` and keeps no state: the record is its
memory. And `shipify-notify` (ADR 0082, built from `notify/`), with no address of its own: the
notifications, now or at a set time, for the web chat and for apps with the `notify` option, one
Durable Object per app with its key, devices, alerts and one alarm; only a Worker bound to it
calls it. `ci.yml` deploys notify, then `shipify`, after its checks (both rolled back when
`/health` doesn't show its commit and that notify answers).

## The eleven rules

1. **One record:** GitHub. The door keeps nothing; anything elsewhere is a cache.
2. **Every message lives on a task.** In: a comment (yours, or the door's for you). Out: a reply,
   which the door copies.
3. **Runs reconcile:** read the task, decide, apply. Nothing new does nothing. Every change carries
   a key or a journal line, so a repeat is harmless.
4. **The agent only thinks,** as its own Linux user. It reads and suggests; the box makes every
   change. No agent holds a write key, the record's token, a channel key, or anything the apply
   step runs.
5. **The least each part needs:** two profiles for the agent; write tokens minted after it, for
   exactly one repo; an act key only for a call you approved.
6. **Approvals are yours:** your merge, on GitHub; or your whole, unedited `yes` to a list, from
   GitHub or your chat (ADR 0049). One flow, one rule: every word, task and release works the
   same from any channel; only a PR's merge, and what changes the live app at once (down, up,
   rollback), are GitHub's.
7. **Only you and the guests you add start work:** your comments, and the door's on your behalf;
   a guest's words (ADR 0071) start runs only on their own chats and projects, and only in the
   guest profile, and approve nothing. The watch starts a run once more only for your words no run
   answered (task #786), or for a run that ended early (task #853), once; when that fails too, the
   task is marked Stopped and waits for your `continue` (ADR 0042). A dispatch carries only a task
   number, and starts nothing
   the task's status doesn't already have pending.
8. **The core names nothing at the edges:** tools, channels and stacks plug in with a manifest and
   a conformance test.
9. **Grow by the ladder:** a prompt or a skill first, then a repeat or a pre-approved call, then a
   tool, then a new intent; the core last.
10. **Supervised:** the watch starts a run once more for words no run answered or a run that ended
    early, and marks a task Stopped when that run fails too (your `continue` carries it on),
    resends an undelivered reply, and alerts once. A run starts only for what you asked or set (ADR 0040), or as the next step of a flow you approved: what your Yes opens, and what a merge carries on (ADR 0080).
11. **Trust is yours to give** (ADR 0044, ADR 0045): an App's install gives access, and only your
    list of accounts gives trust. One task works on one account, and its run holds only what that
    account may see; any other repo is only read, with no key and no command.

## The keys

Each key is as narrow as it can be. No key is shared between boxes and the door, and a box holds
no secret between runs. Every key: [setup.md](setup.md#tokens-and-secrets); what each may do, and
which steps hold it: [security.md](security.md#who-holds-which-key).

## A run

`task.yml` has two jobs. Each task is its own group (`task-<n>`), so its runs go one at a time, in
order.

**The `run` job, on a box** (named `task #<n>`):

| Step | Command | As | Holds | Does |
|---|---|---|---|---|
| **task** | `ship run task <n>` | the runner | `GITHUB_TOKEN` | reads the task once (its issue, comments and status) and saves it for plan. Outputs `account`: the other account of yours its repo is on, if any, so plan's token is minted for it (ADR 0045) |
| **plan** | `ship run plan <n>` | the runner | `GITHUB_TOKEN`, a read-only token (the bot's), and the repos App's for the task's other account | carries on from the task's read and decides: fixed words first, then the intent. Each repo is read with its own account's token; the list of your repos is kept on the box a day, and read again at once when your new words name one it hasn't got (ADR 0081). A run with no agent gets its 👀 here; a think gets its marks as it starts. Outputs `do` (nothing, box, think), `profile` (none, talk, work, check), `repos` (what a work run's agent may read), and `account` and `account_repos` (another account's repos it reads) |
| **think** | `ship run think <n>` | the runner, which puts 👀 and `working` on as it starts (ADR 0081); the slot's agent user; the run's look server as `shipify-look` (ADR 0077) | the agent's login, a read-only token (its own for plan's `repos`: a work run's project and Shipify; plan's for a talk run, which reads every project; on another account, that account's repos alone), the run's look token (on Shipify's own account only); the look server holds the tools' look keys | only when needed. It fetches your files, then the agent writes `result.json`; in a work run it commits in its clone and runs `make verify`. A check runs its script instead. Whatever stops the agent, its commits are bundled for apply. Its start-up is timed part by part in one line (ADR 0081) |
| **decide** | `ship run decide <n>` | the runner | `GITHUB_TOKEN`, plan's read-only token, or a fresh one when think ran long (think's `long`), shared with apply | turns the result into writes. Outputs what to mint: `repo`, its `account`, `act`, `workflows`, `files` |
| **mint** | workflow steps | | the bot App's key, or the repos App's | a write token for exactly the one repo decide named, from the App on its account; a token for shipify's files branch; an act key only for approved calls |
| **apply** | `ship run apply <n>` | the runner | the minted tokens | makes the writes, tells the door of each reply as it's written, and saves the status comment last |
| **stay** | `ship run stay <n>` | the runner; the agent as the slot's own user | `GITHUB_TOKEN`, its own read-only token (every project, as a talk run's; the repos App's on another account), the agent's login, the run's look token (each turn's look server holds the look keys); no write key | after every answer to your words, unless it started another run or closed the task (decide's `stay`, ADR 0060). For `SHIPIFY_STAY` quiet minutes (30) it reads the task every 2 s (a read that finds nothing costs nothing) and does with your words what a normal run would (ADR 0063): each turn is plan, think in the same session (a new model or effort too), decide and apply, as a run's are. Only what needs another agent, account or repo, a fresh clone (`start over`, `go`) or an edit goes to a normal run; an answer that needs a token (files, a call, a push) ends the stay, and the job's steps after it mint those keys and apply it (ADR 0062); on a project it makes a change it's asked for itself, and its job pushes it (ADR 0076); it gives way when a box job waits. `staying` is on the task meanwhile, and taken off however it ends (ADR 0057) |

If a step breaks before a reply, `ship run failed <n>` says so on the task. Outputs come from fixed
lists only, never free text.

**How a box starts a step** (ADR 0051, ADR 0057). The job names no `checkout` or `setup-node`,
which the runner would download on every job: it uses the box's own Node, and its first step fetches
Shipify's commit with `git` only when the box has no copy of it (or a push's plans need both ends).
The next makes a read-only copy of Shipify per commit, in the box's shared tools, with the CLI built as one file in it (`pnpm build:cli`,
`scripts/build-cli.mjs`: esbuild, packages inside). Every step above, and the agent's own `ship`
commands, start `node "$SHIPIFY_COPY/cli/dist/ship.mjs"`: 0.66 s a start, against `pnpm ship`'s
2.65 s through tsx. A copy already built is only named. Your PC, CI and the `github` job keep the
source through `pnpm ship`, so an edit needs no build; the tests build the CLI once per test run
(`tests/built.ts`) and start that. Each step writes one line to the
job's summary: its time, and each `gh` call it made with its time (`cli/lib/exec.ts` counts them,
and the ETag reads made with `fetch` as the calls they stand for), so a slow step names its slow
call. Two more lines time what's inside the longest links (ADR 0081): think's start-up, part by part
(`think's start-up: files · folder · clone · setup · reads · look server · settings · agent's
start`, each with its calls), written as the agent says its first line, and apply's tell of each
reply (`the door told of #n's reply 3.1 s into apply, in 0.4 s`). The run reads its task once:
think marks it from the task step's read, decide reads only the comments written since
(`comments(n, since)`), and apply takes those, with the reply keys from the saved read. Writes that
don't depend on each other (👀, labels, the status, telling the door) start together through the
record's `together`; the status comes last. A think's marks go on while it gets ready, and are
done before it ends.

Plan mints its read-only token right before it, since an App's token lasts one hour, and a talk
run's agent reads with it too (it reads every project, as the agent's own would: one mint fewer
before your reply, ADR 0081); a work run's agent gets its own, minted right before think, for plan's
`repos` alone. Decide and apply take plan's while it lasts: think says `long` when the rest of the run (the
finish, when it can run, then 15 minutes for decide and apply) could outlast plan's hour, and only
then is a fresh one minted, so a long think never leaves decide reading with an expired one. A
stay's apply takes the stay's own token the same way. The job's limit is the sum of its clocks
(think's steps, plan's follow of a deploy, setup and apply), so a run never outgrows its own job
(ADR 0035).

The secret scan runs on the box's side while `make verify` runs: the agent's user reads the
change's files out of its clone (`git diff --raw`, `git cat-file`), and the runner scans them with
gitleaks, which takes about 35 s to start on a Raspberry Pi 4. Its answer (`scanned.json`, beside
the bundle) holds each file's sha256. Apply, and decide for a held workflow change, take it only
for those same bytes; for any other file or byte, gitleaks runs there as before.

**The `github` job, on GitHub's machines,** runs `ship run github <n>` with the bot's full token and
no agent, after the task step. It does only what the task's status has pending, once: **prepare**
(a merged plan's repo and keys), **operate** (release, down, up, rollback), or closing the PRs of a
task closed as not planned or started over. On another of your accounts, it closes them with the
repos App's token there. On the status task, the weekly clean-up starts it to clear what closed
tasks left: their open PRs and `task/…` branches, 7 days after each closed (task #779). A push of
merged plans runs `ship task plans`, which starts each plan's task.

**The profiles,** what the agent may touch:
- **talk:** the web, the tools' look calls, and a project's or repo's code, cloned read-only by the
  agent itself only when a question needs it.
- **work:** one project's or repo's clone on its own branch, where it commits. A repo that isn't a
  project keeps its own rules: no project checks on the box, its own CI on the PR (ADR 0044), and
  its PR against its own default branch (ADR 0045).
- **read:** only the repos the task reads, files only (no command, no web, no key): a task that
  reads a repo outside your account (ADR 0044).

**Clones, by use (ADR 0044):** a read is depth 1, into the run's `read/` folder, before the agent;
a change keeps its whole history; apply's is history without file contents, with only the files
its checks read checked out. One module (`cli/lib/clones.ts`) makes every clone, the key in git's
environment, never on a command line.

**What the agent can't do:** push, open a PR, call an act tool, or read the runner's folders,
`/proc` or another slot's runs. It asks for a PR, calls, notes or a repeat in `result.json`. Apply
fetches its git bundle into apply's own clone (hooks and fsmonitor off), scans for secrets, and
pushes only to the task's branch (`task/<n>-…`), or to a new project's empty repo. A change to
workflow files must match what the stack renders, exactly, or be one you approved: any other is
held out of the push (ADR 0075), or, on another account, refuses it whole. Every PR reads the
same way: the repo's own template or Shipify's sections, then the core's footer (the task, and
what made it), its commits in the App's name (ADR 0045).

## Inside the code

These words are for the code and this page, not the everyday docs.

| Word | Means | Where |
|---|---|---|
| **snapshot** | a task, read once: the issue, its comments with who really wrote each, the status comment, and what decide needs (a deploy's state, the tools' act calls) | `cli/kernel/snapshot.ts` |
| **decide** | plain code, `snapshot → writes`, with no GitHub. `plan()` before think, `afterThink()` with the agent's result | `cli/kernel/decide.ts` |
| **writes** | the changes a run makes, as data | `cli/kernel/types.ts` |
| **apply** | the one place that makes them, in order, each safe to repeat | `cli/kernel/apply.ts` |
| **journal** | a line in the status comment saved before each outside change (a tool call, a push, a dispatch). One started and not finished is reported, never redone | `cli/kernel/apply.ts` |
| **cursor** | the newest comment a run has read; what came after is still to answer | the status comment |
| **place** | where a think runs: the slot's sandbox on a box, or a plain folder off a box (this PC, tests); made fresh once per job, and reopened as it is for a stay's turns | `cli/kernel/place.ts`, `cli/lib/sandbox.ts` |
| **stay** | the loop a run that stays runs, its rules (`staysAfter`, `takes`, `needsMint`) and its reads (`news`, `task`, `waiting`: the mailbox it reads, the task today) | `cli/kernel/stay.ts` |

**The writes,** and what keeps each safe to repeat:

| Write | Kept safe by |
|---|---|
| **reply** (kind, text, links, files) | its key in the hidden `reply` line: the task, the cursor, the body's hash, the step, the occasion |
| **labels**, **close**, **reopen**, **react** | they're idempotent |
| **push** (and its PR: closes, part-of or publish) | a journal line, and the PR body's hidden key |
| **note** | the line itself: no duplicate lines |
| **calls** | a journal line before each call |
| **dispatch** | a journal line; the job it starts runs only what's pending |
| **coming-up** | the status task's "Coming up": one line per repeat, replaced |
| **status** | always last |

**The status comment** is a task's state: the intent, project, model, cursor, the body's hash (an
edit counts as new), what's pending, the journal and the runs table. It counts only when a run
wrote it and no one else edited it. Labels are derived from it, never read.

**The shapes** every boundary speaks live in `cli/contracts/`, shared with the edge: `Incoming`
(what you send), `Reply`, `FileRef`, `ToolCall` and `ToolResult`, and `Problem` (one catalogue of
errors and their fixes, `problems.ts`). Logs are one JSON line per event, masked.

## Projects

The projects layer sits under the core, unchanged by it. **The core runs the flow; stacks own the
tools.** `cli/` and the pipeline never name a language, package manager or host, and
`tests/core.test.ts` fails if they do (ADR 0010).

**The contract,** every project, any stack:

| Part | What |
|---|---|
| `shipify.json` | id, kind, **version** (the source of truth), stack, staging, URLs, health path, secret names ([configuration.md](configuration.md)) |
| docs | `AGENTS.md`, `docs/spec.md`, `docs/changes/`, `CHANGELOG.md`, `README.md` |
| `make` targets | `setup check test build verify`, and `deploy` for apps. A missing optional one means "not supported" |
| health (apps) | `GET <url><health>` returns JSON whose `commit` is the deployed SHA |

**Stacks:** `ts-worker` (an app with a UI or an API) and `ts-static` (a site), on Cloudflare
Workers' free plan; `ts-package` (a library, released as git tags); `custom-app` and
`custom-package` (anything else). A stack is a folder: `stack.json`, `files/` (rendered once into
the project), and `migrations/`. When a plan doesn't say, planning picks the free default, and
anything you ask for wins (ADR 0011).

**The pipeline:** each project carries its own, `.github/workflows/ship.yml`, the same file in every
project, owned by its stack (ADR 0048). It calls no other repo and hands no secret out:

```
before the PR → the same checks wherever it's made: `ship pr --check` (change docs, version,
          changelog), then make verify; on the box as the agent's user, with one round
          for the agent to fix them, one check at a time per 4 cores; in a terminal,
          `ship pr` runs both. Main moved meanwhile: refreshed, then make verify again
          only when main changed the branch's files, else make check; failed: a draft PR
PR    → nothing on GitHub, unless it asks for a preview
main  → every commit, docs too (each gets its mark): one check (secret scan, setup, audit,
          verify), then:
          no staging: deploy → /health (rollback on failure) → tag
          staging:    deploy staging → e2e → `ship release` → merge → deploy production → tag
          package:    tag vX.Y.Z and a GitHub Release
docs-only PR → nothing
manual → deploy (main again), rollback, pause, resume (down and up run these)
```

It reads the project's kind and settings from `shipify.json` when it runs, so one file covers every
kind, staging or not. A project keeps building and deploying with no Shipify around.

**How changes reach projects:**

| What changed | Reaches projects | Your part |
|---|---|---|
| the CLI, guides, playbooks | the next plan, change or build | none |
| a stack, its pipeline included | `ship upgrade <id>` (or `<app>: upgrade`): the stack's owned files replaced; the project's own never touched | merge each upgrade PR, one canary project first |
| something a project must do by hand | `stacks/<stack>/migrations/<version>.md`, which the upgrade shows | do it in that upgrade's PR |

Project-owned files are never replaced. Every platform change passes `pnpm verify` and the golden
tests (every stack, preset and staging choice).

**The lifecycle:** create (plan PR → build → publish), change (a PR; a big change gets its doc PR
first), ship (your merge), operate (status, release, rollback, down, up). Step by step:
[process.md](process.md).

## Conventions

- Plain names: repo `<id>`, Worker `<id>` (`<id>-staging`).
- One approval per change, right before production (ADR 0003). The agent never merges it.
- Plans and change docs use EARS criteria and tasks linked to them (guides/).
