---
status: accepted (merged #865, its choices as recommended) and built in one PR (task #864); see [As built](#as-built-2026-11-28)
date: 2026-11-28
amends: 0019 (the queue hands a run job and a due run to a box, or to GitHub's machine while no box is online), 0031 (the sandbox is a layer of box setup, which GitHub's machine runs alone; in a job, an agent runs only in a sandbox whose check passed, never as the runner's user), 0051 (on GitHub's machines, the built CLI and the agent's CLI come from Actions' cache), 0057 and 0060 (no stay on GitHub's machines), 0064 (no lab on GitHub's machines)
---

# 0083: GitHub's own machines as the backup when no box is online

## The plan in short

**Your asks (task #862, then this task, #864, 2026-11-28):**
- "only as on demand backup option on days or instances when workpi or self running is down so i
  can start it can switch and work from there simply as needed scale up and down and such simply"
- "so if its off and going down isnt github machines better for runner?", "same way it will work?"
- "no unnecessary prs or updates can we check if we can run backup setup on github ci for now
  efficient clean as needed only for backup and such"
- "Can we make it efficient only necessary lightweight runs modular setup so they run fast and
  optimized clean proper layer"
- "Does it come with preloaded tools and such vm secure managed clean setup we dont need to do much
  only what applies cleanly and such simple annd proper overall", "Does it still run on ubuntu and
  such simply?"
- Your Yes on the list that opened this task: "task runs and due runs go to GitHub's machines
  (private repo, ubuntu-24.04-arm) only while no box is online. Light and layered: the watch's
  no-box finding has the status task's github job flip one variable and move waiting runs; runs-on
  reads it, one job a run. box/setup.sh's sandbox becomes a layer (agent user, wall plus Azure's
  168.63.129.16, look user, check) a GitHub machine runs alone; the CLI and agent CLI from Actions
  cache. One slot, no stays or lab. Cover cost, speed, docs."

**The answer:**
- **Nothing changes while a box is online.** Runs go to your boxes, as today. The backup costs $0
  on a normal day, and no job runs to check for it.
- **When every box is offline, GitHub's machines take the runs.** The watch finds it, and the
  status task's `github` job sets one variable, `SHIPIFY_BACKUP=github`, and moves the runs that
  wait for a box: about 10 minutes after the last box goes offline. From then on, each task run
  and each due run is one job on a new `ubuntu-24.04-arm` machine. When a box is back, the same
  job deletes the variable, and runs go to the boxes again. You start, stop and switch nothing.
- **Each run sets itself up, with no manual step.** No Tailscale, no Cockpit, no SSH: nothing to
  install, register, sign in to or approve. Nothing ever connects in to that machine (its runner
  only connects out to GitHub), so it needs no way in.
- **The same walls, set up in one place.** `box/setup.sh` gets layers. A box runs all of them, as
  today. A GitHub machine runs only the sandbox layer: the agent's own user, the network wall (now
  also closed to Azure's host address, 168.63.129.16), the look server's user, and the check. If
  the check fails, the agent doesn't start. In a job, an agent never runs as the runner's user, on
  any machine.
- **Light:** one job a run, so GitHub bills each run's minutes once. Only a run that thinks sets up
  the sandbox and the agent. The CLI and the agent's CLI come from Actions' cache, made once per
  version. One slot a machine, and no stays, no containers (the lab) and no kept caches there.
- **Cost:** GitHub's arm64 machines cost $0.005 a minute, and your plan includes $12 of minutes a
  month (2,400 arm64 minutes, shared with CI). A down day of 20 tasks uses about 150–250 minutes
  (my estimate). Past the included amount, with no payment method, GitHub starts no job, and tasks
  wait for a box, as they do today.
- **Speed:** each run starts about 30–60 seconds slower (1–2 minutes after a new version), and
  needs no queue behind a box's slots. Checks run faster than on a Pi 4. The agent's thinking
  takes the same time.
- **The build is one PR,** which your merge of this ADR starts (ADR 0080). Merging accepts
  section 3 and the recommendations in "Decisions for you".

## Context

Today, task runs and due runs need a box. `task.yml`'s run job asks for `[self-hosted,
shipify-box, sandbox]`, and `watch.yml`'s due run for `[self-hosted, shipify-box]`. When every box
is offline (a power cut, a Pi that hangs, a move), your words stay on their tasks, but no run
starts. GitHub cancels a job that waits 24 hours. Nothing is lost, only delayed, but on that day
Shipify can't answer you.

GitHub's own machines already run CI, deploys, `task.yml`'s `github` job and the watch's alert
when no box is online. Task #862 compared a cloud VM started by hand (about $2.50 a month while it
is stopped, and an AWS account to keep) with GitHub's machines ($0 while unused, nothing to start
or keep). You chose GitHub's machines, with the smallest change that keeps the walls.

## 1. What was checked (main at dc2ffdf4, 2026-11-28)

| Assumption | How it was checked |
|---|---|
| Only run jobs and due runs need a box | `task.yml` (the run job's `runs-on`), `watch.yml` (due and cleanup on a box; `watch:alert-github` on `ubuntu-latest`); `ci.yml` and the `github` job are on GitHub's machines |
| GitHub cancels a job that waits 24 hours for a runner | GitHub's limits: "A job can be in the queue for 24 hours before it is automatically cancelled" |
| Off a box, the CLI runs the agent as the job's own user | `onBox()` in `cli/lib/sandbox.ts`: it returns no slot when the runner isn't self-hosted, and the core then runs the agent as the current user |
| On GitHub's Linux machines, the runner's user has passwordless `sudo` | GitHub's hosted runners reference. So without a layer, an agent there would be root and could read the job's keys |
| Private repos get arm64 machines: `ubuntu-24.04-arm`, 2 vCPU, 8 GB, 14 GB SSD, counted toward the plan's included usage | GitHub's changelog of 2026-01-29 and its hosted runners reference. Public repos get 4 vCPU, free |
| arm64 costs $0.005 a minute (x64 $0.006); each job is rounded up to a whole minute | GitHub's runner pricing reference |
| Included: $12 a month on GitHub Free and Free for organizations, $18 on Pro and Team; with no payment method, usage is blocked once it's spent | GitHub's Actions billing page |
| A job on GitHub's machine runs 6 hours at most (a box's: 5 days); 20 jobs at once on Free; 10 GB of cache a repo | GitHub's limits |
| `runs-on` may read `vars` | GitHub's contexts reference: `jobs.<job_id>.runs-on` takes `github`, `needs`, `strategy`, `matrix`, `vars` and `inputs`. `watch.yml` already picks its machine with an expression |
| The image: Ubuntu 24.04.5 on arm64; Node 26.13.1 in its tool cache (22 is the default on its PATH); Docker 28 and Podman 4.9.3; shellcheck 0.9.0; `nft` not listed | runner-images, Ubuntu 24.04 arm64, image 20261122. **To check** (the build's CI job, below): whether `nft` is there. If not, the layer installs `nftables`, as `box/setup.sh` does today |
| GitHub's machines run on Azure, where 168.63.129.16 is the host's own address: the VM agent's wireserver (ports 80 and 32526), DNS (53) and health probes, not filtered by network security groups | Microsoft's page on 168.63.129.16. The wall (`agents_net` in `box/setup.sh`) refuses private and link-local addresses (169.254.169.254 too), but not this one, as it's a public address |
| The bot has Variables: Read and write, and the status task's `github` job already writes a variable with it | `docs/setup.md` (the bot, step 1); `docs/watch.md` and `cli/commands/task/leftovers.ts` (a gone box's console link, `SHIPIFY_CONSOLES`, task #803): "Only the bot's key writes a variable" |
| The alert already starts the status task's `github` job | `startLeftovers()` in `leftovers.ts`, called by `ship watch alert` for a gone box with a console link |
| The watch reads every variable of shipify each tick at no extra call, and finds a box offline only when every slot is, 4 minutes on | `settings()` in `edge/src/settings.ts` (one listing, kept a minute); `boxChanges()` and `BOX_CONFIRM_MS` in `edge/src/watch.ts`; it rings `watch:alert-github` when no box is online (`edge/src/alerts.ts`) |
| A run reads all your unread words, so a run cancelled before it started, then started again, loses nothing | ADR 0040; `docs/tasks.md` |
| A run's clocks need up to 440 of the job's 460 minutes: think 395, plan's follow of a deploy 30, the rest 15 | `THINK_MINUTES` in `cli/kernel/think.ts` (the agent 200, its fix round 20, two turns for the box's checks 2 × 15, the checks, the finish), `GIVE_UP_MS` in `cli/kernel/decide.ts`, `tests/workflows.test.ts`. That doesn't fit GitHub's 6 hours |
| A box's runner writes its files with `UMask=0077`, so no agent can read them | `box/setup.sh`, setup 5. On GitHub's machine the runner is GitHub's, with its own umask (**to check**: likely 0022), so the CLI sets its own (section 3.4) |
| Shipify already builds on `ubuntu-24.04-arm` | `ci.yml`, the box image's arm64 build |

## 2. Options

**How a run gets to GitHub's machine:**
- **A: one variable, set by the status task's `github` job when the watch finds no box online**
  (chosen). (+ every event (your comment, a dispatch, a push) reads it as its run starts; no extra
  job a run; the watch only reads and rings, and the job that holds the bot's key writes / − a run
  queued for a box before the switch must be moved: the job does it)
- **B: a small job before each run that picks the machine.** (+ always current / − a billed minute
  and about 20 seconds before every reply, on normal days too, and a key to list runners in every
  run)
- **C: always GitHub's machines, no boxes.** (− every run billed and slower to start, no stays or
  lab; your boxes are free)
- **D: a dispatch input only (the watch starts waiting tasks with "on GitHub").** (− your new words
  start runs through their own events, which would still wait for a box)
- **E: a cloud VM you start by hand** (task #862, PR #863). (+ faster, all walls, the lab / − about
  $2.50 a month stopped, an AWS account, you start and stop it, GitHub drops its runners after 14
  days off)

**The sandbox there:**
- **A: the sandbox as a layer of `box/setup.sh`, which GitHub's machine runs alone** (chosen). (+
  one definition of the walls for every machine, and the same check / − `setup.sh` takes its
  runner's user as a value, not the name `shipify`)
- **B: a script or action of its own for GitHub's machines.** (− a second copy of the walls, which
  would drift)
- **C: the agent in a container.** (− other walls than a box's; a second sandbox model to keep)
- **D: no sandbox there.** (− the agent would be root, with the job's keys in reach. Rejected
  outright)

**The tools there:** **A: Actions' cache, an entry per commit (the CLI) and per pin (the agent)**
(chosen; + seconds on a hit / − 10 GB a repo, so old entries go first). **B: install them every
run** (− 30–60 seconds more a run, and npm in every run's path). **C: an image of our own** (−
GitHub offers custom images only on larger runners, which it always bills).

**The machine:** **arm64, `ubuntu-24.04-arm`** (chosen: arm64 like your Pis, so the same binaries;
and the cheaper one) over x64 `ubuntu-24.04`. The label names the version, never `latest`, so
Ubuntu moves only in a PR, as on your boxes.

## 3. Decision

Chosen **A** in each: one variable, the sandbox as a layer of box setup, Actions' cache, arm64.

### 3.1 One switch: `SHIPIFY_BACKUP`

- **Its value:** `github` while no box is online; no variable otherwise. Shipify alone sets it:
  `settings.md` says so, and a hand edit is put right at the job's next start (3.2).
- **`task.yml`'s run job:**
  `runs-on: ${{ vars.SHIPIFY_BACKUP == 'github' && 'ubuntu-24.04-arm' || fromJSON('["self-hosted","shipify-box","sandbox"]') }}`.
  A run reads it when GitHub starts it, so every event goes the same way: your comment, the door's
  comment for your chat words, a dispatch and a push.
- **`watch.yml`'s due run** reads it the same way. Cleanup stays on its box, and the alert keeps
  its own rule (a box when one is online, else `ubuntu-latest`).
- **Nothing else reads it.** CI, deploys and the `github` job are on GitHub's machines already.

### 3.2 How it turns on and off

1. **The watch finds it** (`edge/src/watch.ts`, the guard: one more line in its check). It already
   finds a box offline once every slot is, 4 minutes on, and a box back. It already reads the
   variables each tick. So it adds one finding, `backup`, when the two disagree: every box offline
   and no `SHIPIFY_BACKUP`, or a box online and `SHIPIFY_BACKUP=github`. It rings the alert as
   today: `watch:alert-github` when no box is online, else `watch:alert` on the box.
2. **The alert says it and starts the status task's `github` job** (`ship watch alert`), as it
   does for a gone box's console link. When the watch couldn't read the variables that tick, a
   box's offline or back finding starts the job too: the job decides.
3. **The `github` job switches** (on GitHub's machine, with the bot's key, as for
   `SHIPIFY_CONSOLES`). It never trusts the finding's words: it reads the runners itself (the read
   the console links already make). No runner of a box online: it sets `SHIPIFY_BACKUP=github`.
   One online: it deletes the variable. Then it does its other duties, as when the alert starts it
   for a console link (each is safe to repeat).
4. **It moves the runs that wait for a box** (only when it turns the backup on). One read of
   `task.yml`'s queued runs, and one of each one's jobs: each run whose run job waits for a box's
   labels is cancelled, and its task is started again by a dispatch, as the due run starts a due
   task. It reads all your unread words (ADR 0040), so nothing is lost or answered twice. A
   waiting due run is cancelled and started again the same way. A run that waits its turn behind
   its task's run (ADR 0040's one waiting run) is moved too, unless the build finds that GitHub
   reads `runs-on` only when such a run starts (**to check**). Runs queued for GitHub's machines,
   when it turns the backup off, start in seconds: nothing to move.
5. **Said once, each way** (the alert, in your default chats): "Every box is offline, so tasks run
   on GitHub's machines until one is back. Moved there: #12, #15." Then: "workpi is back, so tasks
   run on your boxes again."
6. **When the switch can't be written** (the bot without Variables write, or GitHub refused it):
   the status task's Recent and the alert say it once, with the fix. The watch finds the
   disagreement again and asks again at most once an hour, so a failure costs at most 2 job
   minutes an hour until it's fixed. Meanwhile, tasks wait for a box, as today.

**Time:** about 10 minutes from the last box offline to runs on GitHub's machines (a tick of up to
5, the 4-minute confirmation, and two short jobs). Back: up to about 7 minutes.

### 3.3 A run on GitHub's machine: one job, only what it needs

The same job and steps as on a box. A few steps run only on GitHub's machine
(`runner.environment == 'github-hosted'`); on a box they're skipped, so a box's runs don't change.

| Step | On a box | On GitHub's machine |
|---|---|---|
| Node 26 and pnpm (first) | the box's own | Node 26 from the image's tool cache, linked where the agents look (`/usr/local/bin`), and pnpm at Shipify's pin |
| Shipify at this commit | fetched only when the box has no copy | always fetched (depth 1; about 2 s) |
| Shipify's CLI, built | once per commit, in the box's shared tools | from Actions' cache by the commit; on a miss, built as on a box, then saved at once |
| task, plan | as today | as today |
| The sandbox layer | (set up once by box setup) | `sudo box/setup.sh`'s sandbox layer, then its check: **only when plan says think** |
| The agent's CLI | installed once per version, kept | from Actions' cache by the agent and its pin; on a miss, installed as on a box, then saved at once |
| think, finish, decide, apply | as today | as today; the agent's clock fits GitHub's 6 hours (3.6) |
| stay | after an answer | never (3.6) |

- **It sets itself up, every time, with nobody there:** the steps above are all there is. No
  Tailscale, no Cockpit, no SSH and no firewall to open or close: nothing ever connects in to the
  machine, as its runner only connects out to GitHub, so it needs no way in. Nothing to register
  (GitHub gives the job its machine), sign in to (the agent's login comes with the run, as on a
  box) or approve (no phone code, no 14-day rule).
- **Only what the run needs:** a run with no agent (your `close`, `no`, a list's `yes`) skips the
  layer and the agent's CLI. A talk run clones nothing, as today. A test browser is downloaded only
  by a run that needs one.
- **Cache entries are saved before the agent starts,** right after each is made, never at the
  job's end. Only runs on `main` write them, and the agent never holds the cache's token.

### 3.4 The sandbox layer (box setup 24)

`box/setup.sh` stays one file (a box's own update downloads only it), in three layers:

| Layer | What | A box | GitHub's machine |
|---|---|---|---|
| base | packages, shellcheck, fd, sqlite3, Node 26, pnpm, what stacks need, updates, watchdog, zram | yes | no: GitHub's image, plus Node and pnpm (3.3) and shellcheck at Shipify's pin |
| sandbox | the agents' users, the look server's user, the sudo rule, the network wall, the check | yes, a user per slot | yes, slot 1 only |
| box | the runners, the slots' services, the lab, its own updates, `--manage` (Tailscale, Cockpit, firewall), cloud-init off | yes | no: GitHub deletes the machine after the job |

- **`SHIPIFY_LAYER=sandbox`** runs the sandbox layer alone. The runner's user and group are values
  (`shipify` on a box; the job's user on GitHub's machine), and so is the slot count (1). A
  machine that already lets the runner use `sudo` for anyone gets no rule of ours.
- **The wall** is the same table, with one more address: `168.63.129.16`, after DNS (port 53 stays
  open, as on a box). It's loaded at once; on a box its unit loads it at each start, as today.
- **The runner's files are closed to the agent:** the layer makes the runner's home `0700`, and
  the CLI sets its own umask to `077` in a job (a box's services already have `UMask=0077`, so
  there it changes nothing). What the CLI gives the agent, it gives on purpose, as today.
- **The check** is today's, on that machine, plus two lines: no agent reads the job's temp folder,
  its workspace or the runner's own folder (found from its running process); and root reaches
  `168.63.129.16:80` while no agent does. Today's check needs `ptrace_scope` 1 or more: on
  GitHub's machine, a machine of this run alone, the layer sets it when it's lower. The lab's
  check is skipped: no lab.
- **Fail closed:** `onBox()` changes. In an Actions job, an agent runs only in a sandbox: a box's
  slot, or slot 1 on GitHub's machine once its layer's check passed. Off a box with no sandbox, the
  run stops before the agent and says why. Only your PC, outside Actions, runs an agent as you.
- **Boxes take setup 24 by themselves** (setup 14): the layers change nothing on a box but the
  wall's one address, which no home network uses.

### 3.5 Due runs on GitHub's machine

A due run does what it does on a box, but for the box's own duties: no runner's cache of actions
to fill, no setup update to apply and no box health to write. It starts no clean-up for a box that
is offline (as today).

### 3.6 What's off there

- **No stay** (ADR 0057): GitHub bills every idle minute. Decide gives no stay on GitHub's machine;
  your next words start a new run, which picks up from the branch and the handoff.
- **No lab** (ADR 0064): the image's Docker would make the agent root, and rootless Podman needs
  the lab's setup and check on every run. The agent's prompt says so on that run: "This run is on
  GitHub's machine (no box was online): no containers". A test that needs one is left to CI or a
  box, and the reply says so.
- **One slot, no kept caches:** each run gets its own machine, so runs don't wait for each other.
  A project's packages download in each run (GitHub's network is fast).
- **The clock:** GitHub stops a job at 6 hours. On GitHub's machine, the job's limit is 360 minutes
  for the CLI's clocks (`JOB_MINUTES`), the checks wait for no turn (one slot), and the agent gets
  what's left: about 145 minutes, against 200 on a box. Past it, its work is kept, as on a box, and
  `continue` carries it on.

### 3.7 What you see

- The two alerts (3.2), once each way.
- **Run details** name the machine: "GitHub's machine (backup)" in place of "workpi (slot 2)".
- **The status page and `/ping`** add one line while it's on: "Backup on: GitHub's machines take
  tasks until a box is back."

### 3.8 What stays as it is

The words, the chats, the replies and the PRs. The keys: each one minted as today, write keys only
after the agent, the agent's login on fd 3. The look server. The finish and its checks. ADR
0045's other accounts, guests (ADR 0071), Codex's renewed login (ADR 0074) and an agent's version
check (ADR 0079): the same steps on either machine.

## 4. Security

- **The one new risk is the runner's root.** On GitHub's machine the runner can use `sudo` for
  anything. The layer and the fail-closed rule keep the agent off it: its own user, with no `sudo`,
  in no `docker`, `adm` or `systemd-journal` group, which the check proves (no write to a root
  container socket).
- **Less kept than on a box:** GitHub deletes the machine after the job. No registration is on its
  disk, so there is nothing to steal for later.
- **No way in:** nothing connects in to the machine. Its runner only connects out to GitHub, and
  Shipify opens no port, SSH, Tailscale or Cockpit there, so there's nothing to guard from outside.
- **The host's address:** an agent reaches neither the metadata address (169.254.169.254, refused
  already) nor Azure's wireserver (168.63.129.16, refused from setup 24). Its DNS works as on a box.
- **Actions' cache is code that runs with the job's keys.** Only runs on `main` write an entry,
  the runner writes it before the agent starts, and the agent never holds the cache's token (it's
  in the runner's environment, which the agent can't read).
- **GitHub sees the run.** It already holds the code, the keys and the logs, as for CI and the
  `github` job. Nothing new leaves your account.
- `docs/security.md` gets a section on GitHub's machine, with this list.

## 5. Cost

| | Minutes (my estimate) | At $0.005 a minute |
|---|---|---|
| A reply (a talk run) | 2–5 | 1–3 cents |
| A change (a work run with its checks) | 8–20 | 4–10 cents |
| A due run | 1 | half a cent |
| The switch (the alert and the `github` job, each way) | 2 | 1 cent |
| A down day: 20 tasks and a few due runs | 150–250 | $0.75–1.25 |
| A normal day | 0 | $0 |

- **Included:** $12 a month on GitHub Free (2,400 arm64 minutes if nothing else used it), shared
  with Shipify's CI and your projects' pipelines. Settings → Billing and licensing → Usage shows
  what's left.
- **Past it:** with no payment method, GitHub starts no job on its machines, so tasks wait for a
  box, as today. With one, your Actions budget is the most GitHub may charge, so $0 means you pay
  nothing. **Not sure:** GitHub's billing page doesn't say plainly that a $0 budget stops the
  jobs; the build checks it before the docs say so.
- **A public copy:** free, with 4 vCPU.
- **Cache:** free, within the 10 GB a repo.

## 6. Speed

| Part | Seconds (my estimate) |
|---|---|
| GitHub's queue and "Set up job" | 10–30, as for CI |
| Shipify at this commit, Node and pnpm | 5–10 |
| The CLI from the cache (a miss: 30–60) | about 5 |
| The sandbox layer and its check (`nft` installed first, if the image lacks it: 15–25 more) | 10–20 |
| The agent's CLI from the cache (a miss: 20–40) | 5–10 |

- **In all:** about 30–60 seconds more a run, or 1–2 minutes for the first run after a new commit
  or agent version. A run with no agent adds only the first three rows.
- **Then faster:** GitHub's arm64 cores are several times as fast as a Pi 4's, so installs, builds
  and checks end sooner. The agent's thinking, most of a task, takes the same time.
- **No queue behind a box's slots:** each run has its own machine (20 at once on Free).

## Edge cases

- **No box was ever set up** (a new copy): no backup; the watch says "no box yet", as today.
- **A box online but without its `sandbox` label** (its check failed): it counts as online, so no
  backup; tasks wait for it as today, and `ship doctor` names it.
- **Every box busy, none offline:** runs wait for a free slot, as today. The backup isn't overflow.
- **A box offline for a restart** (under 4 minutes): no switch. For a longer update: it switches
  on and back off, a few runs go to GitHub's machine, and nothing is lost.
- **A box back while backup runs work:** they finish on GitHub's machine; new runs go to the box.
- **A run that was working when its box died:** the watch starts it once more (task #853), now on
  GitHub's machine.
- **A run started by a push** (merged plans), queued before the switch: a dispatch can't carry a
  push, so it isn't moved; it waits for a box, as today. Rare: a plan merged on a down day.
- **The switch can't be written:** said once, with the fix; asked again at most once an hour (3.2).
- **The watch can't read the variables** (the door App without Variables: read): the switch still
  follows each box offline and back finding, without the hourly retry.
- **You set the variable by hand:** the `github` job puts it right at its next start, from the
  runners.
- **Two switches close together:** the job reads the runners itself at each start, so the last
  one acts on the facts of its time.
- **The sandbox check fails on GitHub's machine** (GitHub changed its image): the run stops before
  the agent and says why on the task. The next run tries a new machine.
- **GitHub's included usage spent, no payment method:** no job starts there; tasks wait for a box,
  as today. The alert can't run either, as today.
- **GitHub's arm64 machines slow to start:** runs wait in GitHub's queue, as they'd wait for a box.
- **A long run** (a new app's build): the agent stops at about 145 minutes there; its work is
  kept, and `continue` carries it on.
- **A run that needs containers:** no lab there; the agent leaves that test to CI or a box, and
  says so.
- **The cache is full or an entry is gone:** a miss builds or installs it again: slower, still
  right.

## Setup

Nothing to set up, on the day or before it: each run on GitHub's machine sets itself up, with no
Tailscale, no Cockpit and no manual step, and nothing to install, register, sign in to or approve.
Two things are already part of setup, and the first switch says so if one is missing:
- the bot's **Variables: Read and write** (`docs/setup.md`, the bot), which publishing a new
  project needs too;
- the door App's **Variables: Read** (`ship door setup`), for the hourly retry.

To be sure you never pay: keep no payment method on GitHub, or set its Actions budget to $0
(section 5 says what's still to check about the budget).

## Docs and clean-up

The build updates, in the same PR:
- **`docs/box-setup.md`:** a section "When no box is online: GitHub's machines" (what happens, what
  it costs, what's off there, and that it needs nothing from you: no Tailscale, Cockpit, sign-in
  or approval, and no way in), and the layers in "The agent's own user". If PR #863 has merged,
  its "A backup box you start only when you need it" becomes two lines: GitHub's machines are the
  backup; a cloud VM is a box like any other, for speed.
- **`docs/watch.md`:** the `backup` finding in the guard, the due run's machine, and the switch in
  the `github` job's list.
- **`docs/tasks.md`:** where a run happens, no stay on GitHub's machine, and the run details' name.
- **`docs/security.md`:** "The agent's sandbox" on GitHub's machine (section 4), and the fail-closed
  rule.
- **`docs/settings.md`** (from `cli/lib/settings.ts`): `SHIPIFY_BACKUP`, set by the `github` job,
  read by `task.yml`, `watch.yml` and the watch.
- **`docs/agents.md`:** the agent's CLI from Actions' cache on GitHub's machines.
- **`docs/door.md`:** the status page's backup line.
- **`docs/troubleshooting.md`:** "Tasks wait while every box is offline": the backup's alerts, and
  its two fixes (the bot's Variables, minutes spent).
- **`docs/tour.md`, `docs/design.md`, `README.md`, `AGENTS.md`:** a box runs what the queue hands
  it, or GitHub's machine while no box is online.
- **`docs/glossary.md`:** "backup" (GitHub's machines while no box is online), and "sandbox" set up
  by box setup on a box, or by its sandbox layer on GitHub's machine.
- **`playbooks/task.md`:** the Containers rule says "on a box"; the prompt's line says the rest.
- **`box/setup.sh`:** its header's "Setup 24:" line, and `SETUP_VERSION=24`.
- **`CHANGELOG.md`**, and this ADR's row and status in `docs/adr/README.md`.
- Nothing is removed: no old path is left behind, as a box runs the same steps.

## Consequences

- **Easier:** a down day needs nothing from you, and Shipify still answers. A normal day costs
  nothing. The walls are one layer, checked on two kinds of machine, and an agent in a job can no
  longer run outside a sandbox by mistake.
- **Harder:** `task.yml` has a few steps for GitHub's machine alone. The layer must keep working on
  an image GitHub updates every week: each run checks it, and CI checks each change of ours. Runs
  there start slower, and have no stays or containers. The included minutes are shared with CI.
- **Later, if wanted:** the lab there (rootless Podman is on the image), a cache of a project's
  packages, or GitHub's machines for a copy with no box at all. Each would be its own decision.

## Confirmation

- `tests/workflows.test.ts`: the run job's and the due run's `runs-on` read `SHIPIFY_BACKUP`; the
  steps for GitHub's machine skip on a box; cache entries are saved before think; the clocks fit
  360 minutes there.
- `onBox()`'s tests: an Actions job off a box with no checked sandbox stops; it never runs the agent
  as the runner's user.
- The watch's tests: the `backup` finding each way, and once an hour at most while it lasts.
- The `github` job's tests: the switch from the runners, and the runs it moves.
- Box setup's tests and shellcheck: the layers, the new address in the wall, the check's lines.
- **CI on `ubuntu-24.04-arm`:** a job that runs the sandbox layer and its check, with no key and no
  agent, when a merge changes `box/setup.sh` or the backup's steps (about a minute each time).
- Every backup run checks its own walls before its agent.

## Decisions for you

Your merge accepts each recommendation. Say so on this task to change one before you merge.

1. **PR #863's backup VM section:** **recommended: the build cuts it to two lines** (GitHub's
   machines are the backup; a cloud VM is a box like any other, for speed). Or keep it whole as a
   faster option.
2. **A live test run on GitHub's machine after the build:** **recommended: no.** CI runs the layer
   and its check on GitHub's arm64 machine after the merge, and each backup run checks itself. Or
   yes: one short test task on GitHub's machine, about 3 minutes of the included time, with a
   dispatch input kept for it.

## Build plan (one PR, after your merge)

1. `box/setup.sh` in layers, setup 24: the runner's user and group and the slot count as values,
   `SHIPIFY_LAYER=sandbox`, 168.63.129.16 in the wall, the check's two new lines. Its tests.
2. `cli/lib/sandbox.ts`: `onBox()` fails closed in a job; slot 1 on GitHub's machine; the CLI's
   umask in a job. Its tests.
3. `task.yml` and `watch.yml`: `runs-on` from the switch; the steps for GitHub's machine; the
   caches; no stay there; the clocks (`JOB_MINUTES` 360 there). `tests/workflows.test.ts`.
4. The watch's `backup` finding; the alert starts the `github` job; the switch and the move in the
   status task's `github` job. Their tests.
5. The run details' name, the prompt's line, the status page's line.
6. CI's sandbox job on `ubuntu-24.04-arm`.
7. The docs above, the changelog, and this ADR's "As built".

## Sources

- [arm64 standard runners in private repositories (GitHub, 2026-01-29)](https://github.blog/changelog/2026-01-29-arm64-standard-runners-are-now-available-in-private-repositories)
- [GitHub-hosted runners: specs, labels, passwordless sudo](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
- [GitHub Actions limits: 6 hours a job, 24 hours in the queue, 20 jobs at once, 10 GB of cache](https://docs.github.com/en/actions/reference/limits)
- [GitHub's runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)
- [GitHub Actions billing: included usage, blocked when spent](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
- [Contexts: what `runs-on` may read](https://docs.github.com/actions/reference/context-and-expression-syntax-for-github-actions)
- [Ubuntu 24.04 arm64 image: what's installed (image 20261122)](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2404-Arm64-Readme.md)
- [Azure's IP address 168.63.129.16](https://learn.microsoft.com/en-us/azure/virtual-network/what-is-ip-address-168-63-129-16)

Prices and limits are a snapshot of 2026-11-28.

## As built (2026-11-28)

Built in one PR on task #864, after you merged #865 ("Merged"). Section 3 as "Decision" says. What
the build found, what differs, and what wasn't said there:

- **What stays to check on GitHub's machine itself.** No machine of GitHub's could be tried from
  the build. Each open point is covered so that either answer works: when the image has no `nft`,
  the layer installs `nftables` (reading apt's lists first when the install needs them); GitHub's
  runner's own folder is found from its running process (`Runner.Worker`) and closed when it's
  outside the runner's home; a copy restored from Actions' cache (Shipify's, and the agent's CLI
  in `lib/agent-install.ts`) is made readable for the agent (`chmod -R a+rX`), whatever umask the
  restore had; and a task's run that waits its turn is
  cancelled with the one moved, so it doesn't matter when GitHub reads its `runs-on`. CI's
  `sandbox` job runs the layer and its check there on this PR's merge, and every backup run checks
  itself. GitHub's billing page still doesn't say that a $0 budget stops the jobs: the docs say to
  keep no payment method to be sure.
- **GitHub's image is open to every user, and the layer closes it.** Section 3.4 didn't know it:
  GitHub's image scripts run `chmod -R 777` on `/opt`, `/usr/share`, `/usr/local/bin`,
  `/usr/local/lib/node_modules`, `/usr/lib/jvm` and more (`configure-system.sh`,
  `install-nodejs.sh` and others in `actions/runner-images`). So, with the walls of 3.4 alone, an
  agent could rename Shipify's copy in the tool cache, or put a `git` in `/usr/local/bin`, and the
  job would run its code after it, with the write keys and `sudo`. On GitHub's machine the layer's
  check now closes every file and folder on the machine's disk that every user may change (`chmod
  o-w`), but sticky folders and `/tmp` and `/var/tmp`, and proves as each agent and the look
  server's user that none can change `/opt`, the tool cache, `/usr/local/bin` or git's templates.
  A box's disk is its OS's own, so a box doesn't run this part. It costs one walk of the disk, a
  few seconds (an estimate), on a run that thinks.
- **The sandbox layer runs last before the agent,** after the agent's CLI and its cache entry, as
  it closes the folders those steps write. Its cache entries are still saved before the agent.
- **Box setup 24.** `ALONE` (`SHIPIFY_LAYER=sandbox`) in `box/setup.sh`: the base layer and the box
  layer are each one `if [ -z "$ALONE" ]` block, and the sandbox layer is between them.
  `SHIPIFY_LAYER=node` installs the base layer's Node and pnpm alone (`node_and_pnpm`, the same
  function a box runs), then stops. The
  runner's user, group and home are values (`RUNNER_USER`, `RUNNER_GROUP`, `RUNNER_USER_HOME`:
  `shipify` on a box; the user that ran `sudo` there). The layer alone writes
  `/etc/shipify/sandbox-open` as it starts and removes it only when its check passes, so a layer
  cut off half way fails closed too, not only a failed check. The job names its temp folder and
  workspace (`SHIPIFY_WALLS`), as `sudo` drops the job's environment. On every box, the check has
  two more lines: no agent may use `sudo` (read as root with `sudo -l -U`, so no failed try is
  logged), and no agent is in a group that gives the machine or the runner's files (`docker`,
  `adm`, `sudo`, `admin`, `wheel`, `lxd`, `systemd-journal`, the runner's own).
- **The switch** is `cli/lib/backup.ts` and `switchBackup` in `cli/commands/task/leftovers.ts`.
  Every `github` job on the status task runs it first, the weekly one too, so a hand edit is put
  right at the next one. Its one read of the runners is shared with the consoles' clean-up, which
  read them only when a console link was kept: so the weekly job now reads them always (one call).
  `alertReply` and `toYourChats` moved to `cli/commands/task/alert.ts`, so the job says the switch
  as the alert says its findings.
- **Not built: the alert's fallback for a watch that can't read the variables** (3.2, step 2). The
  watch reads every variable in its first read of each tick, and a tick whose read fails stops
  there, before the guard. So the door App's Variables: Read is the watch's need already, and the
  edge case "The watch can't read the variables" can't happen with a working watch.
- **The clocks.** `THINK_MINUTES` is 395 on a box. On GitHub's machine, with the agent's 145 and no
  turn to wait for (2 × 15), `THINK_HOSTED_MINUTES` is 310: with plan's follow of a deploy (30) and
  the job's 15, 355 of GitHub's 360 (`HOSTED_JOB_MINUTES`). The 5 left cover that machine's own
  setup (about 2 minutes). The job's `timeout-minutes` stays 460: GitHub stops a job on its machine
  at 360 whatever it says.
- **The umask (077) is set on GitHub's machine only,** not in every job: on a box, doctor checks the
  slot service's `UMask` by the process's own, and a CLI that set its own would hide a service
  without it.
- **Node and pnpm there** come from box setup itself (`SHIPIFY_LAYER=node`), not the image's tool
  cache (3.3 said so): nodejs.org's newest 26.x, checked against its checksum, in `/opt/node`, and
  pnpm at Shipify's pin, linked into `/usr/local/bin` for every step and the agent, as on a box. One
  way to install them everywhere, and the job runs no Node from the image's open tool cache. It
  costs a download of about 30 MB a run (an estimate).
- **A run it couldn't move** (GitHub refused its cancel or its start, or the read of the runs) is
  said in your chats once, with the rest of the switch's message, and leaves a mark in the record
  (`BACKUP_RETRY`). While it's there, the watch asks for the status task's github job again, at
  most hourly, and every github job on the status task, while the switch is on, moves what still
  waits for a box. A move that takes says "Moved to GitHub's machines: #15." and takes the mark off.
- **The agent's cache entry** is plan's new output `agent_cache`: its install's path in the tool
  cache, `<dir>/<version>` (`lib/agent-install.ts`), which is the entry's path and key. So an entry
  is per agent and pin, and an update of one agent leaves the others' entries.
- **A due run there** skips its own machine's clean-up, the runner's cache of actions, the setup
  update and the box health; the record says its last due run was on "GitHub's machine (backup)".
- **Decision 1:** PR #863 was closed unmerged, so there was no backup VM section to cut.
- **What you see:** "Every box is offline, so tasks run on GitHub's machines until one is back.
  Moved there: #12, #15." and "workpi is back, so tasks run on your boxes again." (a Recent line
  each time); a switch GitHub refused, once, with the fix (the bot's Variables: Read and write);
  "Backup on: GitHub's machines take tasks until a box is back." on the status page, `/ping` and
  the pinned status.
- **Docs:** as "Docs and clean-up" lists, and `docs/settings.md`'s `SHIPIFY_BACKUP` row (from
  `cli/contracts/settings.ts`).
- **The first real switch (task #868, the same day).** You turned workpi off to try it. It worked,
  but slowly and silently: about 9 minutes from your words on #867 to its run on GitHub's machine
  (the tick, the 4-minute confirmation, the alert and the github job), with "Waiting for a box" in
  the web chat throughout, and an alert that said runs wait up to 24 hours. Its run then spent 97 s
  in the sandbox check, nearly all of it the walk of a cold disk (CI's `sandbox` job: 118 s). So:
  the door rings the switch itself when your words find every box offline (its runners read
  already, a `backup: on` finding by the watch's bell, once in 10 minutes, never after a refusal:
  `backup:refused` is now a contract); the watch skips its confirmation when a task's run waits;
  the web chat's list and Setup carry `backup`, and say where a run starts; the offline alert says
  who takes the tasks; and box setup 25 reads the disk's folders many at once before the walk (a
  read only: the walk is unchanged). Section 3.2's "Time" is now about a minute after words from a
  chat. The door ringing is new for the edge's door: one bell, the watch's own, which the alert run
  and the github job already trust only as far as they check it.
- **The web chat, all the way (task #868, your next words).** "No ui updates no indication": the
  web chat dropped the door's text once your words were on a task (it shows "Sent · #867"), so the
  new line never showed there, and its run said "Waiting for a box" until the variable was on and
  the edge's settings (kept a minute) saw it. So the send's answer carries the door's line as
  `note`, shown under your message for a minute; the list and Setup carry `backup: "asked"` while
  the switch is on its way (the door's memory of its ring, no read of GitHub's), and the run says
  "Switching to GitHub's machine…", then "Starting on GitHub's machine"; the open thread is drawn
  again when that changes. And the list's route asks for the switch itself (`askBackup`) when it
  sees a task's run wait with every box offline: it reads the runners and the runs already, and
  the web chat reads it every 10 seconds while your words wait, so words written before GitHub saw
  the box go don't wait for the watch's tick. A switch not asked for is tried again a minute on, not
  at each look. Only your list asks, never a guest's.
