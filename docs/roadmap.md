# Roadmap (add when it's needed, not before)

The core stays small: the flow, the `make` contract and the pipeline (ADR 0010). New capability
comes as a prompt or a skill first, then a repeat or a pre-approved call, then a tool, then an
intent; the core last. What's live: the status task, and each ADR's "As built" ([adr/](adr/README.md)).

## Now: 0.1

**Shipify 0.1 is the current release line** (ADR 0031; the newest version is in `CHANGELOG.md`). Every message lives on a task, a run is one
job (plan, think, apply), and the agent only thinks, as its own Linux user, while the box makes
every change. The door and the watch live in this repo as the edge. Each project carries its own
pipeline (ADR 0048).

## Next, in order

1. **1.0.0:** once 0.1 has run live for a while with every use case checked (U1 to U11, from GitHub
   and from Telegram).
2. **A staging app's release, followed to Live:** "Live" follows a merge into `main`; a release PR
   merged into `production` isn't followed yet (the "On staging" reply links the release).
3. **Left for later in 0.1:**
   - **Token minting off the box:** the run's mint steps hold the bot App's key on the box while
     they run (never in the agent's step). Minting on GitHub's machines and handing the box only
     the narrow tokens closes that.
   - **`ship task <n>` on the PC:** a task's status and its last runs, with links to their logs.
   - **Knowledge, only if it's needed** (ADR 0070's "Not in it"): a search store of Shipify's own
     (Cloudflare Vectorize) only if GitHub's search by meaning proves not enough, or goes; a
     Zotero tool (its free Web API, as a plug-in) if you work from papers.
4. **Chat channels beyond Telegram** (Discord, email), each one channel in `edge/` with its
   conformance test. (Notifications without Telegram are the web chat's own now, through notify:
   ADR 0050, ADR 0082.)
5. **The rest of ADR 0038** (its builds made pi, then OpenCode, agents through one setup), each
   built when you ask for it:
   - **Notion as your outward side:** `share` and `share thread` put a reply or a conversation on a
     Notion page others can read; a recipe's `share: replace` keeps one current.
   - **A read token right before the agent:** a `ready` step for the clone and `make setup`, so the
     agent's own GitHub reads get their whole hour (`stop` already works to the end: ADR 0059).
   - **Channels in step:** `pause` for repeats (the
     web chat's Pause ends one today), Operate from a chat as a pre-filled form, a run's progress
     in the web chat.
   - **Each agent's numbers side by side:** tokens, cost and time per agent from the runs' details.
6. **After ADR 0044 (any GitHub repo, built):**
   - **Partial clones for change runs on very large repos,** once a run's key can outlive its hour.
   - **pi's grep and find in a read run:** they need `rg` and `fd`, and a box has only `fd`
     (from setup 7).
7. **After ADR 0045 (any account, built),** in the order of [the road](product.md#the-road):
   - **Verified commits:** apply makes the run's commit through GitHub's API, so it's signed, for
     repos whose `main` requires signed commits.
   - **Not wanted:** following a PR's checks in the background, on any account, or reopening a
     merged task by itself (ADR 0046, the owner, 2026-10-09: nothing starts by itself). Asked why a
     PR's checks failed, or to fix them, a run does it, in the same PR, or a new one once merged.
   - **Contributing to anyone's public repo:** a fork in your account, then a PR upstream.
   - **Your notebook on another account,** an opt-in per account (`tools.only` is the seam).
   - **A task across two accounts,** and **Shipify's own account on the repos App,** leaving the
     bot only the projects extension's powers.
   - **The projects' pipeline's secret scan:** each project's `ship.yml` takes Shipify's gitleaks
     config too (a stack change: each project's upgrade).
   - **Open source, a team on one Shipify, a hosted Shipify:** your decisions, weighed in
     [product.md](product.md#if-you-go-further-open-source-a-team-or-hosted).

## The web chat, in layers (ADR 0036)

**Done:** the web chat at `<the edge>/admin/chat/`
([channels.md](channels.md#the-web-chat)), with diagrams drawn, pictures full size and earlier
messages loaded in place; a run reads a task's newest 5 chat files, not its first 5; and
notifications with the page closed, with Android's share menu (ADR 0050, once layer 5 here:
[channels.md](channels.md#notifications)). Next, each a layer of its own, through the same three
ways (words through the door, a PR you merge, your PC or GitHub):

1. **Agents, models and tools after any merge:** `ci.yml` redeploys the edge for `edge/`,
   `cli/contracts/` and `intents.json`, so a change to `executors.json` or `tools.json` alone (a new
   model, a gateway) shows in the chat after the next edge deploy. Adding them to the trigger is a
   workflow change.
2. **Settings forms that make a PR with no agent:** turn a recipe on or off, change the default
   model, add a pre-approved call or a known MCP server's entry. A new form, and a no-agent step in
   the box that makes the one edit. Its own ADR.
3. **Checks over time:** each check's values on Repeats, and templates for **New check…**.
4. **Tools and MCP servers from a form:** it ends in the PR (layer 2), then shows
   `pnpm ship add <tool> --yes` for the keys, never typed into the page.

## For new setups

Found walking [getting-started.md](getting-started.md) from nothing. Each is small.

1. **Doctor covers the whole setup:** the org's settings, `SHIPIFY_OWNER`, and the bot installed on
   every repo with its Variables permission.
2. **The playground as part of setup,** so `playground: …` works on day one without a build.
3. **Test ports from the slot:** the stacks' test port comes from the checkout's path (8800–9799),
   so 3 slots clash about 0.3% of the time (it fails safe). A port per slot, through a stack change
   and `ship upgrade`, makes it never.

## Boxes that say how they wear (from a box audit, 2026-10-06)

1. **Sizes in the weekly clean-up's summary:** the runner's work folder, its pnpm store, the shared
   tools and each slot's caches, so growth shows on the status task week by week.
2. **The drive's writes as a health fact:** read from `/sys/block/<dev>/stat`. A USB thumb drive
   takes about 12 GB of writes a day here; [box-setup.md](box-setup.md) already asks for an SSD.

## After the lab (ADR 0064, containers on every box)

Each only if you ask, and each its own design:
1. **A `lab` repo** for experiments that keep running for days (one Compose folder each), run by
   you on the box; today nothing an agent starts outlives its turn.
2. **A shared, read-only image store,** filled by the runner, if each slot's own copy fills the disk.
3. **A registry login or a mirror,** if Docker Hub's limit (100 pulls in 6 hours per address) is
   reached.
4. **A stronger wall for a run:** gVisor as Podman's runtime, or a VM per run (where KVM is).
5. **docker-compose v2 over Podman's socket,** if real compose files need more than podman-compose.
6. **A tool that reaches homelab** (its status, a photo), read-only, over Tailscale. Its calls run
   outside the agent's user: since setup 9 no agent reaches the tailnet.

## From the #662 audit (2026-11-05)

What the audit of projects, the R2 clean-up and guests found that PR #671 left for later, each
small, and each only after your go (one check for whose an issue is, one table of what a guest
may do, old run files of what never closes, and a removal never lost: done in task #784):
1. **A guest's removal** closes only their first 100 open items, and never tries again: page
   through them all. (Their files with no chat go with the clean-up's 60-day rule.)
2. **The `shipify-files` backup** is never pruned (git history can't shrink): a doctor check that
   warns at 1 GB.
3. **A guest's `/help`** shows yours, and **Download the thread** writes the repo's GitHub link.
4. **A test-speed pass.** Done in part (2026-11-05): no test starts the real gitleaks but its own
   (34 s a start on a Pi), and the tests start the CLI built once per run (0.7 s a start on a Pi,
   not tsx's 2.2 s). Left: the flow tests' real processes (git, the stand-in `gh` at 0.15 s a
   call) and telegram's setup steps through tsx (2 s each). Share fixtures and repos between
   tests, with no coverage lost.
5. **The page's first load** is a few bytes under its 43 KB budget: every change to `app.js`
   needs room made. Move a part of it (the list's projects, or the thread's header menu) into a
   lazy module, or agree a new budget.

## Faster and cheaper runs

1. **The record over one connection (measured, not planned):** a `gh` call costs 0.66–0.69 s on
   a Pi idle, 0.9–1.8 s in a run (a process and a TLS handshake); a call on a kept-open connection,
   0.05–0.09 s. A stay's turn would gain about 10 s of its 30–50 s (the agent's thinking is the
   rest), and it needs a second way of talking to GitHub that copies `gh`'s, on boxes only: not
   worth it for now (the owner, 2026-10-16; the plan and numbers are in the closed PR #469).
2. **One browser in the stacks' `make setup`:** `playwright install --only-shell`, since tests run
   headless: about 190 MB less on a box's first setup of a project.

From the web chat to a reply (ADR 0081, one short answer timed link by link on workpi,
2026-11-23): GitHub 16 s (its queue 4, the worker's start 5.7, "Set up job" 5.1), Shipify 29 s, the
agent 7.5 s; over 52 runs, a new chat's fixed time was about 40 s, a staying run's 4–11 s. Done in
task #673: a reply shows within 5 s of landing (the edge keeps a read 4 s, not 8), a stay's marks go
on as its agent starts, and a box checks the labels once a day. Done since (task #785): the secret
scan runs beside `make verify`, and decide and apply take plan's read token unless think ran long;
(task #803) the runner's own cache of actions (box setup 19), so "Set up job" downloads no action a
box's workflows pin. It still loads each `uses:` step's definition, run or skipped: about 0.2 s
each, 3 s for the run job's 15 token steps (measured; a script of Shipify's own in their place was
narrowed out, ADR 0081). Done in ADR 0081 (about 3–5 s off a new chat's reply): a talk run's agent
reads with plan's token, plan keeps its repo list a day, a think's marks go on as it starts, and two
timing lines inside think's start-up and apply's tell. What's left:

3. **A reply's push before its files:** the box tells the door of a reply in one upload with its
   files (up to 50 MB), and the door rings your phone only after it read them all. Telling first,
   then sending the files, rings it at once.
4. **A first answer in seconds needs the direct layer (Later, 8):** of a new chat's fixed time,
   about 16 s is GitHub's (its queue, a runner taking the job and starting it, "Set up job"). A job
   for each message can't go under that, and a staying run's 4–11 s is the floor of this design.
5. **What think's start-up and apply's tell hold:** their new lines (ADR 0081) show where those
   14 s go. A change for them, if the lines show one worth it, is a task of its own: the look server
   started sooner, Node's compile cache (0.1 s a start), the tell before the status.

## Kept current and safe (task #673, 2026-11-05)

What's automatic: Ubuntu's security updates on a box, and its normal ones since box setup 17
(daily, a restart from 04:30 when one needs it, once no slot runs a task: setup 21), the runner's own updates, Dependabot's security alerts and its quarterly PRs, and since #673
the weekly digest's line on the agents behind their newest, with any advisory against a pin first,
and since ADR 0079 the task that moves one (`shipify: update claude to <version>`), which a box
checks live. What's left:

1. **Shipify's own audit each week:** `pnpm audit` runs in `ci.yml` only on a merge. A schedule
   in a small workflow of its own (only you can add one) finds a new advisory within the week.
2. **The box's own Node:** a box takes the newest 26.x only when its setup runs (a new setup
   version, `box add` again, or a new image). A doctor check that compares it with nodejs.org's
   newest 26.x names the fix. Node 26's support ends 2029-04-30 (`cli/lib/node-support.ts`, the
   one place for the major and each LTS's end): the weekly digest warns from 90 days before, and
   the move to 28 is a planned PR before then.
3. **Ubuntu 26.04 in CI:** `box/Dockerfile` built from `ubuntu:26.04` as well (an `ARG`, and a job
   in `ci.yml`, which only you can change), so each release proves the install half on both LTSs.

## Later

1. **Sign-in and offline on the default stacks:** Cloudflare Access and a PWA, as stack options the
   way storage is (ADR 0022).
2. **More stacks, from real projects:** a `custom-app` or `custom-package` project first (Go,
   Python, another host), then a stack when it repeats.
3. **Several services in one repo,** each with its own version and deploy.
4. **Packages in a registry** (npm, GitHub Packages, PyPI), when a private consumer needs it.
5. **Iterating on a project's PR** by commenting there.
6. **Other people on your Shipify,** and **running your own from one command**: each its own ADR.
7. **A second record** (Forgejo) and **box kinds** (capability labels).
8. **The direct layer** (ADR 0057, "Left for later"): chats whose words live off GitHub, in a hub on
   the edge, as a second mailbox for the same loop a stay runs; its own ADR when a need shows.
9. **Small, for when each is next touched:** two of Claude Code's names live outside its adapter
   (its plan's limit windows in `cli/lib/runs.ts`, and `box/peek.mjs` reading its session files).
10. **More from notify** (ADR 0082), each a change of its own: Telegram and mail as notify's ways
    out (one part each in `notify/src/out/`, one more kind of device; no call changes); Shipify's
    repeats rung on the minute by notify's alarm, not the watch's 5-minute tick; and alerts to all
    of a person's phones from an app, which needs a sign-in and a design of its own.
11. **With Shipify 0.2.0:** take out `ci.yml`'s one-time step that takes the edge's old
    `WEB_PUSH_KEY` and device lists off (ADR 0082), once every copy has deployed it.

## Not planned

A Shipify server or database, plug-ins loaded from outside this repo, automatic production
changes, the edge writing settings itself (variables, secrets, files).
