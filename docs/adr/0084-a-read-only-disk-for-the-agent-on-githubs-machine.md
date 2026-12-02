---
status: accepted (merged #871, its choices as recommended) and built in one PR (task #868); see [As built](#as-built-2026-11-29)
date: 2026-11-29
amends: 0083 (on GitHub's machine, the agent and the look server see the disk read-only, in place of the check's walk that closes every file open to every user)
---

# 0084: A read-only disk for the agent on GitHub's machine

## The plan in short

**Your asks (task #868, 2026-11-29):**
- "Can yiu check the last run it ran there find our where time is going or sandbox taking time"
- "Lets make it efficient clean modular optimized and fast so it works reliably"
- "But it wil work differently than other boxes and such how will it work and such overall now"

**The answer:**
- **Where the time goes:** in the last backup run (#870), 65 of the job's 96 seconds went to one
  part of the sandbox check: a walk of the whole disk that closes every file open to every user.
  The agent took 8 seconds. Box setup 25 (reading the disk many folders at once first) cut the walk
  from 97 s to 65 s, and no more: on a new GitHub machine, the first read of each file is slow, and
  reading many at once helps only so much.
- **The change:** on GitHub's machine, the agent and the look server see the machine's disk
  read-only, through a mount namespace of their own. Only the agent's own folder, `/tmp` and
  `/var/tmp` stay writable for them. Then there is nothing to find and close, so the walk goes.
- **Faster:** the check takes a few seconds, not a minute. A backup run would start its agent
  about 20 seconds after the job starts, as a box does (my estimate). A short reply bills 1 minute
  of GitHub's time, not 2.
- **More reliable:** the walk depended on GitHub's image (its size, and every file it leaves open).
  A read-only disk doesn't: nothing on it can change, whatever the image holds. The check proves it
  on each machine, as each agent and the look server's user.
- **Small and in one place:** box setup's sandbox layer writes one short script,
  `/etc/shipify/view`, and its check proves it. The CLI starts the agent and the look server
  through it on GitHub's machine, from one function in `cli/lib/sandbox.ts`. No workflow changes.
- **The same result on a box, kept another way:** on both machines, the agent can write only its
  own folder and `/tmp`, and the same check proves it before an agent starts. A box gets there
  with no view: its disk is its OS's own, already closed to the agent, and its runner has no root
  to make a view. Setup 26 adds only the check's new lines there. Section 5 sets the two side by
  side.
- **Also in the build:** two fixes from the same test. The switch is asked for once, not again
  by the chat a minute later, and each switch is said in one message, not two.
- **The build is one PR,** which your merge of this ADR starts (ADR 0080). Merging accepts the
  decision and the recommendations in "Decisions for you".

## Context

ADR 0083 runs a task on GitHub's own machine while no box is online. GitHub's image leaves much of
its disk open to every user (`chmod -R 777` on `/opt`, `/usr/share`, `/usr/local/bin` and more).
An agent could change a program that the job runs after it, with the job's write keys and `sudo`.
So the sandbox check closes every such file before the agent starts (0083's As built). That walk
reads every file on a cold disk, on every backup run, and is now two thirds of a short run.

## Assumptions, checked

| Assumption | How it was checked |
|---|---|
| The walk is most of a backup run | GitHub's logs. #870 (run 46171753584): the job 96 s; ready 14 s, the layer's users and rules 1.5 s, "Checking the sandbox" 64.6 s, think 8 s, decide and apply 5 s. #867 (run 46149083798, before setup 25): the check 96.8 s. CI's `sandbox` job after setup 25 (run 46154459752): 55.7 s. On workpi, a run's agent starts about 25 s after its job does (run 46221443531) |
| The walk exists only so that no agent, nor the look server, changes what the job runs after it | `box/setup.sh`, the check's `ALONE` block; ADR 0083's As built |
| The CLI starts a process as the agent's or the look server's user in four places, all in `cli/lib/sandbox.ts` | `sudoArgs()` (for `asAgent()` and `asAgentNow()`), `lookArgs()`, `stopLook()` and `killAll()`; no other `sudo -u` in `cli/` |
| The job's user has passwordless `sudo` on GitHub's machine, so the CLI can start the view as root | GitHub's hosted runners reference; ADR 0083 §1 |
| In a mount namespace of its own, a read-only remount of `/` binds only that namespace; a folder bound onto itself before stays writable | `mount_namespaces(7)`, `mount(8)` (`remount,bind,ro` sets the flag on that mount alone). **To check on the machine:** the build's CI job, below |
| A process without `CAP_SYS_ADMIN` can't remount; a user namespace the agent makes keeps the read-only mounts read-only (the kernel locks them); `link()` across mounts fails, so no file of the read-only disk can be linked into `/tmp` | `mount_namespaces(7)` ("Restrictions on mount namespaces"), `user_namespaces(7)`, `link(2)` (`EXDEV`). The check tries the user namespace (below) |
| The walk covers the root disk only (`find / -xdev`), so a read-only `/` covers at least what it did | `box/setup.sh` |
| The agent writes only in its home (the slot's folder, `/srv/shipify-agent-1`: its runs, `HOME`, `TMPDIR`, caches), `/tmp` and `/var/tmp`; the look server in `/tmp` at most | The run folder's layout (`cli/lib/sandbox.ts`); `useradd --home-dir` in `box/setup.sh`; the look server's `HOME` is `/nonexistent`, and it listens on `127.0.0.1` (`cli/kernel/look.ts`). Elsewhere, the walk's `chmod o-w` already refuses its writes today |
| A process of the agent's user outside the view would reach the writable disk through `/proc/<pid>/root` | `proc(5)`: a process of the same user may follow it. So every start goes through the view, the kill too (Decision) |
| Nothing else starts a process as the agent: `sudo` starts no systemd user session; no linger; cron and at keep their jobs on the disk | `/etc/pam.d/sudo` on Ubuntu 24.04 includes `common-session-noninteractive`, which has no `pam_systemd`; no `linger` in `box/` or `cli/`; `/var/spool/cron` is on the root disk |
| `unshare` and `mount` are on the image | util-linux, an essential package of Ubuntu (2.39.3 on this box, Ubuntu 24.04). **To check on the image:** the CI job |
| Ubuntu refuses user namespaces to a plain user by default; GitHub's image may allow them | This box: `kernel.apparmor_restrict_unprivileged_userns=1`, and `unshare -r` is refused. **Not checked** on GitHub's image: the view holds either way (row above), and the check tries it |
| The check's group list misses `disk`, whose members write the raw disk | `box/setup.sh`: `docker`, `adm`, `sudo`, `admin`, `wheel`, `lxd`, `systemd-journal`, the runner's |

## Options

- **A: keep the walk** (today). (+ nothing to change / − 65 s of each backup run, and more as
  GitHub's image grows; it closes only the files it finds)
- **B: a faster walk:** close in parallel, in one pass. (+ a small change / − still a read of the
  whole disk on every run: perhaps 30–50 s, my estimate; it changes the check for a part of the gain)
- **C: a read-only view of the disk for the agent and the look server, made at each start**
  (chosen). (+ milliseconds a start; nothing depends on the image; nothing to close or keep / −
  one more rule: no process of theirs outside the view, which the CLI's one start function keeps)
- **D: one view for the whole job,** a namespace kept in a file and entered with `nsenter`. (+ the
  same wall / − a file to make and keep, and a mount the job makes later isn't seen; no faster than
  C)
- **E: think in one job and apply in another,** on a second new machine. (+ the machine is the
  wall / − a second job start of 20–40 s, two jobs billed, the run's out folder carried between
  them, and `task.yml` reshaped)
- **F: systemd-run with `ProtectSystem=strict`.** (+ the same kernel feature / − the agent becomes a
  systemd unit, so its stdin, output, exit code and kill all go through systemd)
- **G: bubblewrap, or a container.** (− a package to install on each run, or the image's Docker,
  which is root; ADR 0083 refused a container)

## Decision

Chosen **C**: the smallest change that removes the walk, and a stronger wall than the walk.

### 1. The view: `/etc/shipify/view`

- **Written by the sandbox layer** on GitHub's machine (`SHIPIFY_LAYER=sandbox`), from
  `box/setup.sh` itself (it stays one file): root's, `0755`, in `/etc/shipify` (`0755`), before the
  check.
- **`view <user> <command…>`** runs the command as the user, as today's `sudo -n -u <user> --`
  does, but first, as root, in a mount namespace of its own (`unshare --mount --propagation
  private`): it binds the user's home (from `/etc/passwd`; none for `/nonexistent`), `/tmp` and
  `/var/tmp` each onto itself, then remounts `/` read-only (`remount,bind,ro`). The namespace ends
  with the command.
- **What the agent sees:** the root disk read-only; its home, `/tmp`, `/var/tmp` and the other
  mounts (`/dev`, `/dev/shm`, `/proc`, `/run`) as today. Its runs, caches and test browser are in
  its home, so a run works as before.

### 2. Every start as the agent or the look server goes through it, on GitHub's machine

- **One function in `cli/lib/sandbox.ts`** gives `sudo`'s first arguments for a user: `-n -u
  <user> --` on a box, as today; `-n /etc/shipify/view <user>` on GitHub's machine
  (`onGitHubMachine()`). `sudoArgs()`, `lookArgs()`, `stopLook()` and `killAll()` all use it, so the
  kill runs in a view too, and no process of the agent's or the look server's user is ever outside
  one while an agent runs. `killAll()` before a run already proves none is left.
- **Fail closed:** on GitHub's machine, `onBox()` also needs the view there; else no agent starts,
  and the run says why.

### 3. The check proves it, then the walk goes

In "Checking the sandbox", **on every machine**, as each agent and the look server's user (through
the view on GitHub's machine):
- `/opt`, the tool cache (where there is one), `/usr/local/bin` and git's templates can't be
  changed. Today these lines run only on GitHub's machine; on a box they are new, and cost a few
  milliseconds.
- The agent can write its home and `/tmp` (else its run would fail later, with a worse message).
- The group list also refuses `disk`.

**On GitHub's machine, also,** through the view:
- A file and a folder that every user may change, which the check makes on the root disk, can't
  be changed, and nothing can be made in the folder. Then the check removes them.
- A user namespace of its own (`unshare -r -m`, then a `remount,rw`) doesn't make the disk
  writable, whether the image allows such namespaces or not.

These two prove the view itself. A box has no view, so they don't apply there: a file that every
user may change stays so on a box, and a box's disk has none (the probes above catch one in the
places that matter).

Removed: the walk (`find / -xdev … -exec chmod o-w`) and setup 25's read before it. The check
closes nothing now: on GitHub's machine, the disk stays as GitHub made it, open to the machine's
own users, and read-only to the agent and the look server, the only users that run code Shipify
doesn't trust.

### 4. Boxes: setup 26

A box's disk is its OS's own, and its runner has no root `sudo`, so boxes don't use the view. Setup
26 adds only the check's lines "on every machine" (section 3) there: `disk` in the group list, and
the probes as each agent and the look server's user. A box changes nothing else. Each box applies
it by itself (setup 14), as a box's own update, with no registration or sign-in.

### 5. A box and GitHub's machine, side by side

From your side, a run works the same on both: the same words, chats, replies, PRs and agent. The
sandbox makes the same promise on both, and the same check proves it before each agent: **the
agent can write only its own folder and `/tmp`; it and the look server can't change what the job
runs after them, read the runner's files or the job's keys, use `sudo`, or reach a private
address.**

| | On a box (workpi) | On GitHub's machine (backup) |
|---|---|---|
| When it runs | while a box is online (the default) | only while no box is online (ADR 0083) |
| The sandbox set up | once, by box setup; each box updates itself | at each run, by box setup's sandbox layer, on a new machine |
| The disk, for the agent | its OS's own, closed to other users | GitHub leaves it open to every user, so the agent sees it read-only (this ADR) |
| The same check before the agent | yes | yes, plus the view's two probes |
| The agent's start (from its job's start) | about 25 s | about 20 s (my estimate; 81 s today) |
| Stays (ADR 0057), containers (ADR 0064) | yes | no: GitHub bills idle minutes, and its Docker is root |
| Runs at once | one per slot | one per machine, up to 20 machines |
| The agent's clock | 200 minutes | 145 minutes (GitHub stops a job at 6 hours) |
| A project's packages | kept between runs | downloaded each run |
| Cost | $0 | GitHub's minutes, from the plan's included $12 a month |

**Why the disk wall differs:** a read-only view needs root to make. GitHub's machine gives the
runner root, and is deleted after the job. A box gives its runner no root on purpose: only the
box's own update runs as root (`AGENTS.md`). To give every box a view, each would need a new root
rule for a wall its disk doesn't need. So each machine keeps the promise the way it can, and the
check proves the result, not the way.

**Where the two ways live:** one function in `cli/lib/sandbox.ts` (how the agent is started) and
one `if` in box setup's sandbox layer (the view written, and its two probes). Everything else is
one path for both.

## Security

- **Stronger than the walk:** read-only covers every file on the disk, with no list to keep and no
  dependence on what GitHub's image leaves open. The walk closed only what it found.
- **The one new rule:** no process of the agent's or the look server's user runs outside a view
  while an agent runs (the `/proc/<pid>/root` row). The CLI's one start function keeps it, a test
  pins all four starts, and `killAll()` proves none is left before a run. Nothing else starts one
  (no systemd user session, no linger; cron and at would write their jobs on the read-only disk).
- **The walls stay:** its own user, no `sudo`, none of the groups (now `disk` too), no read of the
  runner's folders or the job's environment, `ptrace_scope` 1, the network wall, and the fail-closed
  mark (`/etc/shipify/sandbox-open`) until the check passes.
- **As today:** `/tmp`, `/var/tmp`, `/dev/shm` and `/run/lock` stay writable to everyone. The walk
  never closed them, and nothing the job runs comes from them.

## Speed and cost

| Part of a backup run | Today (#870) | With the view (my estimate) |
|---|---|---|
| "Checking the sandbox" | 65 s | 2–3 s |
| The job's start to the agent | 81 s | about 20 s |
| Your words to a short reply | 100 s | about 40 s |
| GitHub's billed minutes, a short reply | 2 | 1 |

A start through the view adds a few milliseconds (one `unshare` and four mounts). CI's `sandbox`
job after the merge shows the check's real time.

## Also in this build (task #868's fixes, not part of the decision)

1. **The switch asked once:** when the watch asks for the switch (its findings carry `backup: on`),
   that counts for the door's 10-minute memory (`askBackup()` in `edge/src/alerts.ts`). On 28
   November at 23:10:40, your words rang it again 40 s after the watch had turned it on: two extra
   short jobs, and "Got it" said it was turning on.
2. **One message each way:** when the alert starts the switch, it leaves the box's line ("workpi
   is offline…", "workpi is back online.") to the switch's own message, which says the same and
   more. On 28 November your chat got two messages each way, 30 s apart. If the switch can't be
   started, the alert keeps the box's line.

## Edge cases

- **The image lacks `unshare`** (never seen: util-linux is essential): the check fails, no agent
  starts, and the next run gets a new machine.
- **A tool writes outside its home and `/tmp`** (`npm -g`): it fails with "read-only file system",
  as it fails today with "permission denied" after the walk.
- **`/tmp` is a tmpfs on a newer image:** binding it onto itself still works.
- **The image allows a plain user's user namespaces:** the agent can make one, and the disk stays
  read-only in it; the check tries this.
- **A run's time limit:** the kill runs through the view too, and reaches every process of the
  agent (the view shares the machine's process IDs).
- **The view's check fails** (GitHub changed its image): the run stops before its agent and says
  why; the next run gets a new machine. No fallback to the walk.
- **A box:** nothing writes or calls the view there. Its check runs the lines "on every machine"
  (section 3); if a package ever left `/usr/local/bin` open to every user, the check fails, and no
  task's agent starts there until it's closed (setup 14's mark, as for any wall).

## Setup

Nothing to set up. Each backup run sets up its view itself. Each box applies setup 26 by itself.

## Docs and clean-up

The build updates, in the same PR:
- **`docs/security.md`:** "On GitHub's machine": the read-only view in place of the walk, the one
  new rule, and `disk` in the group list; the sandbox's one promise on both machines, and the
  check's lines on every machine.
- **`docs/box-setup.md`:** the sandbox on GitHub's machine, its time, setup 26, one message each
  way, and section 5's table (a box and GitHub's machine, side by side).
- **`docs/watch.md`:** the switch asked once, and one message each way.
- **`docs/troubleshooting.md`:** "read-only file system" on a backup run (write in your home or
  `/tmp`).
- **`box/setup.sh`:** its header's "Setup 26:" line, and `SETUP_VERSION=26`.
- **`docs/adr/README.md`:** this row, and 0083's row "amended by 0084".
- **`CHANGELOG.md`**, and this ADR's As built.
- **Removed:** the walk and setup 25's read before it, their test, and their words in
  `docs/security.md` and `docs/box-setup.md`. ADR 0083 keeps its words.

## Consequences

- **Easier:** a backup run starts about as fast as a run on a box. The wall no longer depends on
  GitHub's image. The check closes nothing, so it has nothing to undo or keep up to date.
- **Harder:** a start on GitHub's machine has one more step, so a run there and a run on a box
  start in two ways (one function). Every new way to run something as the agent must use that
  function, which the test checks.
- **Later, if wanted:** the same view on boxes, as one more wall. That needs a root `sudo` rule on
  each box, so it would be its own decision.

## Confirmation

- `tests/box-setup.test.ts` and shellcheck: the layer writes the view; the check's probes through
  it; the probes "on every machine" outside the `ALONE` block; no walk left; `disk` in the group
  list; setup 26.
- The sandbox's tests: on GitHub's machine, each of the four starts begins `sudo -n
  /etc/shipify/view <user>`; on a box, as today; `onBox()` fails closed without the view.
- **CI's `sandbox` job** on `ubuntu-24.04-arm` (it runs on this build's merge): the view's probes
  pass on GitHub's machine, and its time shows the gain.
- Every backup run checks its own view before its agent.
- The two fixes: the edge's tests (the watch's ask kept, the door's words don't ring again) and
  the alert's tests (one message each way, the box's line kept when the switch can't start).

## Decisions for you

Your merge accepts each recommendation. Say so on this task to change one before you merge.

1. **The look server through the view too:** **recommended: yes.** The walk protected against it
   too, and it costs nothing. Or no: only the agent.
2. **A fallback to the walk if the view's check fails:** **recommended: no.** It fails closed, and
   the next run gets a new machine; a second path would be an old process left behind.

## Build plan (one PR, after your merge)

1. `box/setup.sh`, setup 26: the view written by the sandbox layer; the check's probes on every
   machine, and the view's two on GitHub's machine; the walk and setup 25's read removed; `disk` in
   the group list. Its tests.
2. `cli/lib/sandbox.ts`: one start function for the agent's and the look server's user, used by the
   four starts; `onBox()` needs the view on GitHub's machine. Its tests.
3. The two fixes: `edge/src/alerts.ts` (and the watch's call), `cli/commands/watch.ts` and
   `cli/lib/status-issue.ts`. Their tests.
4. The docs above, the changelog, and this ADR's As built.

## Sources

- GitHub's logs of #870 (run 46171753584), #867 (run 46149083798) and CI on #869's merge (run
  46154459752), read on 2026-11-29.
- [mount_namespaces(7)](https://man7.org/linux/man-pages/man7/mount_namespaces.7.html): private
  propagation, and the locks on mounts in a less privileged namespace
- [user_namespaces(7)](https://man7.org/linux/man-pages/man7/user_namespaces.7.html)
- [mount(8)](https://man7.org/linux/man-pages/man8/mount.8.html): `remount,bind,ro`
- [unshare(1)](https://man7.org/linux/man-pages/man1/unshare.1.html)
- [link(2)](https://man7.org/linux/man-pages/man2/link.2.html): `EXDEV` across mounts
- [proc(5)](https://man7.org/linux/man-pages/man5/proc.5.html): `/proc/<pid>/root`

## As built (2026-11-29)

Built in one PR on task #868, after you merged #871. The Decision as written, its choices as
recommended (the look server through the view; no fallback to the walk). What the build found, and
what differs:

- **The user switched by `setpriv`, not a second `sudo`.** Section 1 says the view runs the command
  "as today's `sudo -n -u <user> --` does". In its namespace it runs `setpriv --reuid <user> --regid
  <its group> --init-groups --reset-env`: the same user, group and groups, and a new environment,
  as sudo gives, with no PAM session or sudoers file read on a read-only disk, and no process left
  waiting (setpriv starts the command in its place). It is util-linux's, as `unshare` is. The CLI
  still starts the view with the job's user's `sudo -n`.
- **The view refuses what it isn't for:** a user other than `shipify-agent-1` to `-9` and
  `shipify-look`, no command, or a caller other than root. Its own `PATH` has no `/usr/local`, which
  GitHub's image leaves open to every user. It binds each writable folder recursively (`--rbind`),
  so a mount below one stays as it was.
- **The probes on every machine** take the machine's tools too (`/opt/shipify/tool`), as section 3
  says ("the tool cache, where there is one"). Each user first runs `true` as a run starts it: a
  start that fails is a failed check, so a view that doesn't start can never pass the read-only
  probes by running nothing. The look server has no home, so only the agents are probed for one.
- **The view's own probes** use a folder the check makes in `/etc/shipify` (0777, with a 0666 file
  in it) and removes. Each user's try starts from an empty file, so one user's write is never
  blamed on the next.
- **A box back forgets the door's ask.** The first fix as written: the watch's `backup: on` counts
  for the door's 10-minute memory (`keepBackupAsked()` in `edge/src/alerts.ts`). Also, its
  `backup: off` forgets it, so when every box goes offline again within those 10 minutes, your
  next words ring the switch at once, not the watch's next look.
- **One message each way:** the alert run now starts the status task's `github` job before it
  writes its reply, and leaves the box's offline or back line to the job's message. The line stays
  in Recent, and in the reply when the job can't be started.
- **What stays to check on GitHub's machine:** the view and its probes couldn't be run from the
  build: the box it ran on gives no root and refuses user namespaces. The view's refusals ran, and
  its script passes shellcheck. CI's `sandbox` job on `ubuntu-24.04-arm` runs the layer and its
  check on this PR's merge, and shows the check's real time; every backup run checks its own view
  before its agent, and starts no agent if the check fails.
