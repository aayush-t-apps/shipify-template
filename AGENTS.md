# Shipify: agent guide

This repo is the platform: the `ship` CLI (`cli/`), the edge (`edge/`: the door, the watch and the
status page; `notify/`: notifications, ADR 0082), stacks (each project's pipeline among their
files, ADR 0048), presets, guides, recipes and plans. Core runs the flow and never names a project
tool; stacks own those (ADR 0010).
Projects live in `../projects/<id>`, each its own repo with its own `AGENTS.md`. Start with
`docs/tour.md`, then `docs/design.md`; what's decided is in `docs/adr/`, what's next in
`docs/roadmap.md`, and gotchas in `docs/troubleshooting.md`.

## Commands

- Every action goes through `pnpm ship <command>` (`pnpm ship help`). External writes need
  `--yes`: show the plan of action first.
- A box starts the CLI built as one file (`pnpm build:cli` → `cli/dist/ship.mjs`, git-ignored; ADR
  0051); your PC, CI and the tests run the source through `pnpm ship`, so an edit needs no build. A
  plug-in finds its own files through its contract (`agentFile`), never beside its source.
- Before committing here, run `pnpm verify`, and `pnpm test:golden` if you touched `stacks/`,
  `presets/` or the workflows. That's the check before the PR: CI runs only after the merge
  (ADR 0018).

## What the owner asks → what you do

| Ask | Do |
|---|---|
| a new project | `playbooks/plan-app.md` → plan PR → **stop until it's merged** |
| "build <id>" | `pnpm ship build <id>` → `playbooks/build-app.md` → `make verify` → `pnpm ship publish ../projects/<id>` (show it, then `--yes`) |
| a feature or design change | by its lane (`playbooks/task.md`): a feature is one PR with its change doc (`ship change new` → `change check`); a big change gets its doc PR first (`change submit --yes`) → **stop until it's merged** |
| implement an approved change, or a fix | in `../projects/<id>` or a worktree (its `AGENTS.md`, `docs/spec.md`): update the spec, `pnpm ship version <p> [bump]` (not for staging apps, nor `"releases": false`), `pnpm ship pr <p> --yes` (it runs `make verify` and the version check). The merge deploys |
| "release <id>" | `pnpm ship release <id> --yes`, then give the owner the PR link |
| "release Shipify", or a new Shipify version | `docs/releases.md` · on GitHub, a task `shipify: release` (from a chat, the reply links there) · or `pnpm ship template` (show it, then `--yes`; `--bump minor\|major`) · each other copy: `update.yml` opens "Shipify 0.x.y", `pnpm ship update` |
| "upgrade <id>" | `pnpm ship upgrade <id>` → `--yes` → migration notes → `make verify` → ship as a change |
| status | `pnpm ship status <id>` · `list` |
| take an app down, or bring it back | `pnpm ship down <id>` / `pnpm ship up <id>` (show it, then `--yes`) |
| staging off or on for an app | `pnpm ship staging <id> off\|on` (show it, then `--yes`) → `make verify` → `ship version` (off) → `pnpm ship pr <p> --yes` |
| CI failing | `playbooks/fix-ci.md` |
| several things at once | `playbooks/parallel-work.md` |
| a task (an issue in shipify, run on a box) | `playbooks/task.md`: unattended; you only think. Commit in your clone, ask for the rest in `result.json`, never push or merge, stop at every approval |
| a box, the bot, or tasks not running | `docs/box-setup.md` (the agents' containers: "Containers: the lab", ADR 0064) · `pnpm ship box add [<user@host>]` (no target: this PC; show it, then `--yes`) · any machine: `box/here.sh` (`curl -fsSL …/releases/latest/download/here.sh \| bash`, ADR 0055) · Docker: `compose.yml`, `box/Dockerfile`, `box/container.sh` (ADR 0056) · `pnpm ship box list` · `pnpm ship box status` · `pnpm ship doctor` · `pnpm ship bot` · no box online: GitHub's machines take tasks (ADR 0083, `docs/box-setup.md`) |
| which repos Shipify works on, or a repo on another account (a company's org, your user): the repos App | `/repos` · `docs/tasks.md` ("Which repos") · `docs/setup.md` ("Another account: the repos App") · `pnpm ship bot repos` · `pnpm ship bot repos <account>` (show it, then `--yes`; `--remove`) · ADR 0045 |
| setup, tokens, secrets | `pnpm ship setup` (each step checked, the next one named) · one step, add-ons too: `pnpm ship setup <step> [--new]` (`--new` asks its key again: `setup agent --new` renews the agent's login) · `docs/setup.md` (never print or ask for a value) · every setting: `docs/settings.md`, made from one list (`cli/lib/settings.ts`; a new one goes on the core's, the edge's or its plug-in's file, then `pnpm vitest run tests/settings.test.ts -u`) |
| a tool (Notion, …), or adding one | `docs/tools.md` · `pnpm ship tools list\|check` · `pnpm ship add <name>` (show it, then `--yes`; `--new` for a new key) · `pnpm ship remove <name>` · a call with no `yes`: a `pre` form in `tools.json`, its target fixed · a routine that writes: its recipe and its form in one PR (`skills/notion`, ADR 0049) |
| a plug-in (a tool, a channel, a stack, an agent, a check, a recipe) | `docs/plug-ins.md` · `plugins/README.md` · `pnpm ship plugins` · `pnpm ship selftest` · each kind's conformance test, and `tests/architecture.test.ts` (a plug-in imports only its contract) |
| an agent: its model, effort, run details, or adding one | `docs/agents.md` · `executors.json` · `cli/lib/agents/` |
| the watch, the status task, a box offline, an app failing | `docs/watch.md` · `edge/` · `.github/workflows/watch.yml` · `cli/commands/watch.ts` |
| notifications now or at a set time (notify), for Shipify or an app | `notify/` (its own Worker, `shipify-notify`: no public address, imports nothing of Shipify's) · `notify/src/api.ts` (its calls, the two ways in: `Notify` for the edge, `Page` for an app's pages) · `tests/notify/` · an app's `notify` option: `stacks/_cloudflare/notify.md` · CI deploys it before the edge (`.github/workflows/ci.yml`) · ADR 0082 |
| task, repeat, recipe or check: which one, or writing one | the table in `README.md` ("Task, repeat, recipe or check?") · `docs/tasks.md` · a check: `checks/<name>.mjs`, from `checks/example.mjs`, in a PR (`checks/README.md`) · a recipe: `recipes/<name>.md`, from `recipes/examples/`, in a PR (`docs/recipes.md`) |
| the status page | `docs/door.md` ("The status page") · `pnpm ship door page` (show it, then `--yes`) · `edge/src/page.ts` |
| Telegram, the web chat, or another channel | `docs/channels.md` · `pnpm ship add telegram` / `pnpm ship add webchat` (show it, then `--yes`) · `pnpm ship selftest chat` · the web chat's code: `edge/src/web/`, `edge/public/admin/chat/` (its service worker `sw.js`; its parts loaded when needed, `workspace.js` and `setup.js`, ADR 0065, and `desk.js` (on the first screen), `project.js`, `export.js`, `repeat.js`, `library.js`, `find.js`, `draw.js`, `attach.js` and their styles, ADR 0069; its files in R2: `edge/src/store.ts`; its diagram frame: `edge/public/draw/`), `edge/src/channels/web.ts`, its notifications through notify (`notify/`, ADR 0082) · every word, task and release works the same from a chat; only merges stay on GitHub, and taking an app down, bringing it back or a rollback (`AT_ONCE`) run from a chat only after your Yes (ADR 0049) · a new chat: an adapter in `edge/src/channels/` (`plugins/_template/channel/`) |
| what anyone can ask | `intents.json` (six intents, chat commands, fixed words) · `cli/kernel/words.ts` · `docs/tasks.md` |
| the notebook | `docs/notebook.md` · `pnpm ship notebook` (on a box) · `remember: …` and `forget: …` (no agent, from any channel), or notes in a run's `result.json` · a repo's own notes: `remember <repo>: …`, read only by runs on that repo · `/notebook` · a way of working is a skill PR, not a note |
| a project you make, its pages, Inbox and Journal (the Library) | `docs/knowledge.md` (the loop) · `project: <name>`, `add <name>: …`, `jot: …` (the door saves them, no agent: `edge/src/capture.ts`) · a run's `pages` and the Log (`cli/commands/task/notebook.ts`) · Keep on page and "check the project" (`cli/kernel/projects.ts`) · a project's next step and Find by meaning (`edge/src/web/reads.ts`) · `clean start` (`cli/kernel/decide.ts`, `cli/commands/task/sweep.ts`) · `skills/knowledge` · ADR 0069, ADR 0070 |
| guests: someone you let use the web chat, in a space of their own | `docs/channels.md` ("Guests": the one-time Access setup, Setup → Guests) · the guests' door: `edge/src/guests.ts`, `edge/src/web/routes.ts` · their runs: the `guest` profile (`docs/tasks.md`, `docs/security.md`) · the marks, whose each issue is (`whose`) and what a guest may do (`GUEST_RULES`: each route's rule, the commands, the words): `cli/contracts/guests.ts` · ADR 0071 |
| the door, or a chat with no answer | `docs/door.md` · `pnpm ship door check` · `pnpm ship door setup` (show it, then `--yes`; `--new` for a new key) |
| main moved under a branch | `pnpm ship refresh <p>` (merges main, redoes the version bump) |

## Skills

`skills/` holds how to do the work well, for any agent: a task's agent lists them itself, and on
this PC they're also in `.claude/skills` (`skills/README.md`). Read the ones that fit before you
start:

| Skill | When |
|---|---|
| `frontend-design` | any screen or UI change, and a one-file page (ADR 0072) |
| `test-driven-development` | any behaviour change or fix |
| `systematic-debugging` | a failing test, CI run or bug |
| `verification-before-completion` | before saying something is done |
| `codebase-design` | shaping modules, plans and change docs |
| `api-and-interface-design` | an API, a package's exports, data shapes |
| `security-and-hardening` | input, auth, secrets, anything exposed |
| `notion` | a task that reads or changes the owner's Notion (`tools/notion`) |
| `drop` | a task that shares files as a link, makes a page, or changes the owner's drops (`tools/drop`) |
| `pdf` | a run that makes a PDF: HTML printed by headless Chromium (`skills/pdf/pdf.mjs`) |
| `knowledge` | a run in a project, a reply kept on its pages, a check of them, a collate of its Inbox, the Journal organized, a project's pages written (`docs/knowledge.md`) |
| `plug-ins` | adding or changing any plug-in, through its contract and conformance test |
| `new-project` | a `new: …` task: its plan's PR, then its build |
| `own-rules-repo` | a change to a repo that isn't a Shipify project, or one on another account |
| `repeats` | a task that repeats, a check back once, or an errand |
| `recipes` | turning on or making a recipe, a routine that runs by itself |
| `writing-skills` | adding a skill, putting a lesson into one, or changing one (`scenarios.md`) |

## Changing Shipify itself

The owner's rules, for every change here:
- **Keep the core small and simple.** It runs the flow and names no stack, agent, tool or channel:
  those plug in through their contracts (`cli/lib/plugins/`, `docs/plug-ins.md`), each held to its
  conformance test. Add the smallest change that does the job; don't rebuild what works.
- **Free only.** No paid service, no domain to buy. Keys live with their boundary: GitHub's
  secrets, each box's runner registration, and the edge's Worker secrets on Cloudflare.
- **No upgrades on the side.** Versions (each agent's install in `executors.json`, Node 26, pnpm,
  a box's shellcheck, actions) change only in a PR that says so. The OS's own updates (Ubuntu's
  security and normal ones, box setup 17), the runner's own updates and Node 26.x fixes are the
  exceptions.
- **Nothing to sign in to on a box,** and no sudo after `box add`: you never run its setup again.
  The runner's sudo rules, made by `box add`, start the agent's own user (ADR 0031), the look
  server's user, which holds the tools' look keys so the agent never does (`shipify-look`, ADR
  0077), and, as root,
  only the box's own update (setup 14): it applies main's newer `box/setup.sh`, which root downloads
  from GitHub itself, so a job says "now", never what runs. Root never runs a file the runner or an
  agent can write.
- **Everything shows on GitHub:** a run's details on its reply, the watch on the status task, each
  PR linked to its task.
- **Two planes, and a box knows nothing** (ADR 0019, ADR 0031): GitHub keeps the record and the
  queue; the edge's door writes your words onto tasks and copies replies out; the watch only reads
  and rings labels; a box runs what the queue hands it, or GitHub's machine while no box is online
  (ADR 0083); the agent only thinks, as its own user. A new duty for the watch is one more line in
  its check, never a new part.
- **A big change is planned first:** an ADR in a PR the owner merges, then the build.
- **Start from a fresh `main`.** Pull it (`git pull --ff-only`) before a new branch, worktree or
  task; a branch catches up with `pnpm ship refresh <p>`.
- **Docs and setup are part of done.** Every design (ADR, plan, change doc) lists the docs, skills,
  guides and playbooks it touches or makes obsolete; its build updates or removes them in the same
  PR, and a build in steps ends with a full docs pass. Every new setup is tested end to end and
  guided for a less technical person: one command, one step at a time, a check that names the fix.

Add a `CHANGELOG.md` entry under Unreleased. A stack change also bumps `stacks/<id>/stack.json`,
and one that needs action in projects gets `stacks/<id>/migrations/<version>.md` (ADR 0005). A
change to what `box/setup.sh` runs bumps its `SETUP_VERSION`, with a "Setup N:" line in its header,
so each box applies it by itself, and says so in your chat with that line. It must work as a box's
own update (`SHIPIFY_REFRESH=1`): no registration, no sign-in, the slots' services as they are. A
change to the Apps' permissions (`cli/commands/bot.ts`)
gets an "**Action needed once:**" line in the changelog: an App made before gets a new permission
only when its owner accepts it on GitHub. `ship pr` refuses a PR that lacks either one.
Releases are batched, and published to the template (`docs/releases.md`). Each project carries its
own pipeline, its stack's `ship.yml`: a change to it reaches a project by `ship upgrade`, as a PR.

## Never

- Build before the plan PR is merged, or edit an approved plan or change doc in place.
- Push to a project's `main` or `production` yourself: every change is a PR the owner merges
  (ADR 0012). Only `ship release` commits a staging app's version bump to `main`.
- Merge a PR that deploys production; that's the owner's approval. Force-push or delete anything.
- Read, print or ask for token values, or write secrets to any file.
- Create repos, set secrets or publish without the owner's go-ahead: in this conversation, or for
  a task, a merged plan (`playbooks/task.md`).
