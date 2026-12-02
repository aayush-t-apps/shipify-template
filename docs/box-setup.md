# Setting up a box: a Pi, a laptop, a VPS or this PC

A box is a Linux machine that runs Shipify's jobs: task runs, due runs, clean-ups and alerts. Its
slots are GitHub runners for the shipify repo only, labelled `shipify-box` and `box-<name>`. It
runs what the queue hands it and keeps no secret: each job gets fresh tokens. CI and deploys never
run on a box, so your apps don't depend on one. With every box off, runs wait in the queue.

**One way for every machine** (ADR 0047): `pnpm ship box add` sets up a Pi, a laptop, a spare PC
or a VPS over SSH, or this PC with no target, with the same script. Every box gets the same OS, the
same setup and the same rules; `box add` reads its cores and memory and picks its slots. On each,
the agent runs as a user of its own (the sandbox), and its slots get the label `sandbox` once that
checks out, so every box takes task runs ([The agent's own user](#the-agents-own-user)).

## Anywhere, with one command

On any Ubuntu Server 24.04 LTS machine (a cloud VM, a spare PC, a friend's laptop; a newer LTS works
too, [About the OS](#about-the-os)), as a user who can sudo, with nothing on it yet:

```sh
curl -fsSL https://github.com/<owner>/shipify-template/releases/latest/download/here.sh | bash
```

1. **It looks first, and changes nothing yet:**
   - the OS: Ubuntu 24.04 LTS or newer, x64 or arm64;
   - the user: not root, and sudo works;
   - 4 GB of memory and 10 GB free;
   - GitHub reachable.
2. **It shows a code.** On your phone, open github.com/login/device, enter it, and approve
   "GitHub CLI". Approve only a code you started just now.
3. **It asks your copy:** by default the one private `shipify` repo you manage (yours, or an
   organization's), else `<you>/shipify`. It checks that you manage it, that it's private, and that
   it's a Shipify copy.
4. **It runs your copy's own `box add` on the machine:**
   - the plan first;
   - the box's name (the hostname by default) and its slots;
   - your yes, and sudo once;
   - 10 to 15 minutes.
5. **It always cleans up, even on an error or Ctrl-C:** the login, the clone and the tools it
   fetched go. It prints the link to revoke the approval: needed on a machine that isn't yours.

**Its options,** after `bash -s --` when piped:
- `--manage` makes it a box you keep: it never sleeps, and gets Tailscale, Cockpit and a firewall
  ([below](#what-it-leaves-out-and---manage)).
- `--replace` takes the place of a machine that had the same box name (this one, reinstalled).
- `--fresh` starts over on this machine, in one go: Shipify off it first (as `--remove --purge`),
  then the box set up again, with the same name and slots. Use it when running the command again
  doesn't fix something ([below](#starting-over)).
- `--remove` takes the box away; `--remove --purge` takes Shipify off the machine too
  ([below](#taking-shipify-off-a-machine)).
- `--token` takes a fine-grained token instead of the code: your copy only, Administration and
  Variables write, Contents read, a day long.
- `--lan-ssh <range>`, with `--manage`: SSH from your own network too, for a box with no keyboard
  ([below](#what-it-leaves-out-and---manage)).
- `--copy`, `--name` and `--slots` answer its questions ahead.

**Run it again** for anything: to update the box's setup, to finish one that stopped, or to fix
what `ship doctor` names. It carries on from what's done, and mends what an older setup left
(setup 10: the agents' folders that kept containers from starting; setup 11: the slot folders a
container changed, and the agents' IPv6; setup 12: containers' network on Ubuntu 26.04; setup 13:
`--manage` boxes take connections through Tailscale only; setup 16: the look server's user, which
holds the tools' look keys so no agent does; setup 17: Ubuntu 26.04's sandbox check, the box's own
updates with GitHub's new tokens, and a box that looks after itself; setup 18: Node 26, and pnpm
from npm with corepack's links gone; setup 19: the runner's own cache of actions, for a faster
"Set up job"; setup 20: a box on Ubuntu 26.04 starts with one network, none in its initrd; setup
21: the restart an update asks for waits until no slot runs a task; setup 22: a slot whose runner
stopped hearing from GitHub starts again; setup 23: a memory kill stops one process, never its
slot). Run it
while no task runs: `box add` refuses while a
slot is busy. A new disk or a fresh OS: [A new disk (an SSD), or a fresh OS](#a-new-disk-an-ssd-or-a-fresh-os).

**It never says done when something isn't:** the setup ends with a line that says what's left
("Done, except containers: …"), and `box add` ends with the same, and the fix.

**To read it or pin it first:** each release lists `here.sh`'s SHA-256 in its notes.
```sh
curl -fsSLo here.sh https://github.com/<owner>/shipify-template/releases/download/v<version>/here.sh
sha256sum here.sh   # compare with the release notes
bash here.sh
```

**What it needs:** the template public (otherwise `latest/download` isn't reachable without a
login), and your copy private: a box never serves a public repo. `box add` and `ship doctor`
refuse one. From a PC, `pnpm ship box add` below does the same.

### What it leaves out, and `--manage`

**Without `--manage`,** it sets the machine up as [this PC](#this-pc) is: its power and SSH
settings stay as they are (a laptop still sleeps when its lid closes), and there's no Tailscale,
Cockpit or firewall. That fits a machine you also use for other things.

**With `--manage`,** for a machine you keep as a box (a laptop, a spare PC), it's set up as one
from a PC over SSH is:
```sh
curl -fsSL https://github.com/<owner>/shipify-template/releases/latest/download/here.sh | bash -s -- --manage
```
- **The same:** it never sleeps (the lid does nothing, and sleep is off), and it gets Tailscale,
  Cockpit and the firewall ([Managing it from a browser](#managing-it-from-a-browser)). Sign in to
  Tailscale at the link it prints.
- **SSH:** keys only (no passwords, no root), once your account on it has a key in
  `~/.ssh/authorized_keys`; without one, its SSH settings stay. Either way, the firewall lets SSH
  in only through Tailscale. Cockpit and Tailscale's SSH don't use SSH's passwords, so they stay a
  way in.
- **A box with no keyboard (`--lan-ssh <range>`, setup 17):** add `--lan-ssh 192.168.1.0/24`
  (your home network's range: your router shows it), and the firewall lets SSH in from that range
  too, so a headless Pi stays reachable when Tailscale is down. Only a private IPv4 range. Run the
  setup without it, and the rule goes. The default stays: nothing comes in but through Tailscale.
- **Not on WSL** (Windows runs that machine), nor in Docker.

The whole way for a laptop or a PC, with no other machine: [No PC?](#no-pc-the-machine-sets-itself-up)
below.

## With Docker

Any machine that runs Docker: a Linux server, a NAS, a Raspberry Pi, a VPS, or a Mac or Windows PC
with Docker Desktop. Each release publishes the box as an image, `ghcr.io/<owner>/shipify-box`,
for x64 and arm64. It's built from `setup.sh`, so a container is the same box as a Pi.

```sh
# with compose.yml (from the template):
docker compose run --rm box register   # once: approve the code on your phone, name it
docker compose up -d                   # then: it runs, and starts again after every reboot

# or with docker alone:
docker run -it --rm -v shipify-box:/home/shipify ghcr.io/<owner>/shipify-box register
docker run -d --name shipify-box --restart unless-stopped --stop-timeout 300 \
  -v shipify-box:/home/shipify ghcr.io/<owner>/shipify-box
```

- **`register`** runs `here.sh` in the container, then your copy's own `box add --container`:
  - it registers the slots and checks the sandbox;
  - it fits the slots to the container's memory limit (`--memory`), or takes `--slots`;
  - its swap is the host's: a container gets no zram of its own (ADR 0061), so give the host swap,
    or keep the slots to what `--memory` fits;
  - it keeps no login.
- **The volume** keeps only the runners' registration. Everything else is the image's.
- **A new release:** `docker compose pull && docker compose up -d`. The registration stays.
- **To stop it:** `docker compose down`, or `docker stop -t 300 shipify-box`. Each runner gets 5
  minutes to cancel its job, as on a box.
- **To remove it:** `docker compose run --rm box remove`, then `docker volume rm` its volume.
- **Never `--privileged`, never the Docker socket:** either would give a task the host. So a box
  in Docker gives its agents no containers ([the lab](#containers-the-lab)): a container can't make
  containers without them.
- **On Docker Desktop (Mac, Windows):** it works when Docker's own kernel allows the sandbox. If
  it doesn't, `register` says so and the box takes no tasks.
- **One volume, one container:** a second container on the same volume refuses to start.

## Which box

| | This PC | A machine of your own (a Pi, a laptop, a spare PC) | A VPS |
|---|---|---|---|
| Always on | while the PC and WSL run | yes: a box never sleeps | yes |
| Cost | none | the hardware, once | monthly |
| Set up with | `box add` | `box add <user@host>` over SSH, or `here.sh --manage` on it | `box add <user@host>` over SSH |
| sudo | once, during setup (and `box start`, `stop`) | once, during setup | once, during setup |
| Task runs (the agent) | yes | yes | yes |

**Slots: several tasks at once.** A runner takes one job at a time, so a box runs one runner per
slot. One rule for every box: **a slot per core, no more than its memory fits.** A busy slot needs
about 1.6 GB of memory (its checks, browser tests included, about 1.0 GB for a minute or two; its
agent 0.4; its runner 0.2), so the box keeps 1 GB for the system and fits a slot per 2 GB of the
rest. Past its cores, checks that overlap only slow each other down (on homepi's 4 cores, a fourth
or fifth at once gets no more done per minute, ADR 0061).

| The box | Slots |
|---|---|
| a 4 GB VPS | 1 (memory) |
| a Pi 4 or 5, 8 GB, 4 cores | 3 (memory) |
| a laptop, 32 GB, 4 cores (8 threads) | 8 (threads: `nproc` counts them) |
| 64 GB, 16 cores | 9, the most a box has |

`--slots N` picks another count, 1 to 9, and a box keeps what it has when `box add` runs again.
Past what it suggests, `box add` warns. Your Claude plan's limits are shared: N tasks at once use
them N times as fast, and a slot with no task uses none.
A box with no swap of its own (Ubuntu's Pi image and most VPS images come without) gets **swap in
memory (zram)**: half its memory, compressed, so tasks that overlap and run short slow down
instead of having a test killed. A box that has swap (WSL, a VPS with a swap file) keeps its own.

**How slots share a box.** Nothing is set aside for a slot: Linux shares the box between them, as it
shares a laptop between its apps.
- **The cores:** Linux gives each program short turns on a core and switches many times a second.
  A slot whose agent waits for its model, or whose tests wait on the disk, takes no turns. When
  more programs want turns than there are cores, each runs slower, and nothing breaks; far past
  the cores, a test with a time limit can run out of time (6 at once on homepi's 4).
- **The memory:** a program gets memory when it asks, and gives it back when it ends. An idle slot
  holds about 0.2 GB, so a task alone can use the rest. Memory nothing uses holds the disk's cache,
  given back at once when a program asks.
- **When memory runs short:** with swap, Linux moves what's idle out of the way and things slow
  down; with none, it kills a program, and a test fails. zram is swap kept in memory, compressed
  to about a third, so it's fast and never wears out a USB stick or SD card. A kill takes that one
  program only (setup 23: `OOMPolicy=continue` on each slot, from the drop-in
  `/etc/systemd/system/shipify-box-.service.d/50-oom.conf`). Before, systemd then stopped the
  whole slot, with its runner and its run.
- **Each slot's count:** each slot is a systemd service, and systemd gives each service a group of
  its own (a cgroup) that counts its memory. `box health` reads it: the most each slot has used,
  and any task killed for memory. No slot has a limit of its own: a task alone gets the whole box,
  and a limit comes only if a slot is ever killed for memory (ADR 0061).
- **Measure a box:** `box/load-test.sh`, below.

**One OS for every box: Ubuntu Server 24.04 LTS (64-bit),** on a Pi, a PC or a VPS. A box on 26.04
works too, but on a Pi 4 its start didn't come back reliably, so write 24.04 for a new box
([About the OS](#about-the-os)). `box add` refuses any other OS, Raspberry Pi OS and Debian
included, so every box is set up and tested the same way.

**More boxes share the work:** any free slot on any box takes the next run. A task runs one at a
time, and carries on from any box: its branch and status live on GitHub.

## When no box is online: GitHub's machines

When every box is offline, tasks run on GitHub's own machines until one is back (ADR 0083). You
set up nothing for it, and there is no way in.

- **What happens:** the status task's `github` job sets one repo variable, `SHIPIFY_BACKUP` =
  `github` ([settings.md](settings.md)). New runs then start on `ubuntu-24.04-arm`. The job moves
  the runs that wait for a box there too (a run started by a push, as a merged plan's, waits for a
  box). Your default chats get one message each way: "Every box is offline, so tasks run on GitHub's
  machines until one is back. Moved there: #12, #15." and "workpi is back, so tasks run on your
  boxes again." The watch's own line on the box ("workpi is offline…", "workpi is back online.") is
  left to that message (ADR 0084), and said only when the switch's job can't start. A box back
  while backup runs work: they finish there, and new runs go to the box. A
  run GitHub didn't let it move is said once ("Couldn't move #15 (…) yet: Shipify tries again
  hourly."), and tried again each hour until it moves.
- **How soon:** your words from a chat, with every box offline, ask for it at once: "Got it" says
  "No box is online, so Shipify is turning on GitHub's machines as the backup: it starts there in a
  minute or two.", and the switch comes about a minute later. Otherwise the watch asks: at its next
  look (every 5 minutes) when a task's run already waits, else once every box has been offline 4
  minutes. While you look at the web chat, its list asks too, as soon as it sees a task's run wait
  with every box offline. Each is one ask: words or a list's look within 10 minutes of any ask, the
  watch's included, ring nothing again (ADR 0084). Back: up to about 7 minutes. The web chat shows each step: the door's line
  under your message, then the run's "Switching to GitHub's machine…" and "Starting on GitHub's
  machine", not "Waiting for a box"; Setup's "Needs a look" says Shipify is switching tasks to
  GitHub's machines, then that they take tasks until a box is back.
- **What counts as online:** a slot that GitHub lists online or busy, or that runs a job now (its
  job's record names the slot). GitHub's runner list can say a box's slots are offline for many
  minutes while they take and run jobs; Shipify trusts what a slot does, so a box at work never
  turns the backup on, and the chat and the watch show it online. The runs in progress are read
  only while a box looks offline on the list. An idle box that the list calls offline counts as
  offline until the list catches up.
- **When it doesn't:** a box offline under 4 minutes (a restart) with no words or run waiting;
  every box busy but none offline (the backup isn't overflow: runs wait, as before); a box online
  without its `sandbox` label (it counts as online; `ship doctor` names it); a copy with no box yet.
- **Each run sets itself up:** Node 26 and pnpm from box setup itself (`SHIPIFY_LAYER=node`, as a
  box has them), Shipify's built CLI and the agent's CLI from Actions' cache, and, right before the
  agent, the sandbox layer of box setup with its check ([The agent's own user](#the-agents-own-user)).
  GitHub's image leaves much of its disk open to every user, so there the agent and the look server
  see the disk read-only, through the view (setup 26, ADR 0084): no agent can change what the job
  runs after it, and the check takes a few seconds. Until setup 26, the check closed every such
  file in a walk of the disk, about a minute of each run. No Tailscale, Cockpit or SSH; nothing to
  install, register, sign in to or approve. Nothing connects in: the runner only connects out to
  GitHub, and GitHub deletes the machine after the job.
- **What's off there:** no stay (your next words start a new run, from the branch and the handoff);
  no [lab](#containers-the-lab) (the agent's prompt says so: a test that needs a container is left
  to CI or a box); one slot, and no kept caches (a project's packages download each run); the
  agent's clock is 145 minutes (200 on a box), as GitHub stops a job at 6 hours. Past it, the work is
  kept and `continue` carries it on. A due run skips a box's own duties (its clean-up, its cache of
  actions, its setup update, its health).
- **Speed:** the agent starts about 20 s after its job does, as on a box (an estimate since setup
  26: CI's `sandbox` job and each run's log show the check's real time), plus the moment GitHub
  takes to give a machine; 1–2 minutes more the first run after a new commit or agent version. No
  queue behind a box's slots; installs and checks run faster than on a Pi 4. The agent thinks as
  fast.
- **What it costs (estimates):** arm64 is $0.005 a minute, each job rounded up to a minute. GitHub
  Free includes $12 a month (about 2,400 arm64 minutes), shared with Shipify's CI and your
  projects' pipelines; Settings → Billing and licensing → Usage shows what's left. A reply takes
  2–5 minutes, a change 8–20, a due run 1, the switch 2 each way: a down day of 20 tasks is 150–250
  minutes ($0.75–1.25), a normal day $0. Past the included amount with no payment method, GitHub
  starts no job, so tasks wait for a box, as before. To be sure you never pay, keep no payment
  method on GitHub (a $0 budget may not stop jobs). A public copy: free, with 4 vCPU.
- **What it needs:** the bot's **Variables: Read and write** and the door App's **Variables: Read**,
  both already part of [setup](setup.md). The first switch says so when one is missing
  ([troubleshooting.md](troubleshooting.md#boxes)).

## Once, before the first box

The bot and the agent's login: [setup.md](setup.md), about 10 minutes on the PC. None of it goes on
a box: it lives in shipify's secrets.

## A machine of your own: a Pi, a laptop or a spare PC

**What you need:** a 64-bit machine (x64 or arm64) with 4 GB of memory or more, an SSD (SD cards
and USB sticks wear out) and Ethernet or Wi-Fi. A Pi 4 or 5 also needs the official power supply
and a case with a fan; a laptop works with its lid closed, on an open shelf where air reaches it.
Five steps, about 30 minutes; reinstalling is the same five.

### No PC? The machine sets itself up

A laptop or a spare PC, with only your phone beside it:
1. **Write the OS and start it:** steps 1 and 2 below (on a laptop, keep it plugged in, and on
   Ethernet if you can).
2. **At its keyboard,** signed in as the user you made:
   ```sh
   curl -fsSL https://github.com/<owner>/shipify-template/releases/latest/download/here.sh | bash -s -- --manage --copy <owner>/shipify
   ```
   Approve the code on your phone, check the plan, say `yes`, and give your password once. About
   15 minutes. Last, it prints a Tailscale link: open it on your phone and sign in with the
   account its Tailscale app uses (within 15 minutes).
3. **In Tailscale's admin page:** the machine → **Disable key expiry**. If Cockpit's address
   doesn't open, turn on HTTPS certificates there (DNS), then run the same command again.
4. **Check it:** step 5 below, from your phone: `/ping` in your chat, then a real task.

Anything goes wrong: the same command again. It never needs a PC. A newer setup later needs
nothing from you: the box applies it by itself ([Its own updates](#its-own-updates)). (From another machine you can reach, such as another box over Tailscale, steps
3 to 5 work as from a PC: as your own user there, `gh auth login`, clone your copy, `make setup`;
afterwards `gh auth logout` and delete the clone.)

### 1. Write the OS, on the PC

**A Pi:**
1. In **Raspberry Pi Imager**, pick: Device **Raspberry Pi 4** (or 5); OS **Other general-purpose
   OS → Ubuntu → Ubuntu Server 24.04.x LTS (64-bit)** (check the version: 26.04 sits next to it);
   Storage: the SSD.
2. At OS customisation, **Edit settings**:
   - a hostname: it becomes the box's name (for example `mybox`). Pick it here: cloud-init puts
     Imager's hostname back at every boot, so a rename on the Pi (`hostnamectl`) is undone, until
     the box's setup turns cloud-init off (setup 17);
   - a username and password (setup asks for the password once);
   - your Wi-Fi, unless it's on Ethernet;
   - **Services**: enable SSH (password login is fine: step 3 adds your key).

**A laptop or a PC:** write the [Ubuntu Server 24.04.x LTS](https://ubuntu.com/download/server/thank-you?version=24.04&architecture=amd64&lts=true)
installer to a USB stick (for example with Raspberry Pi Imager's **Use custom**), and start the machine from
it. In the installer:
- **Storage:** the internal SSD, and untick **Set up this disk as an LVM group**, so the system gets
  the whole disk. Leave any second disk (an HDD) out.
- **Profile:** the server's name is the box's name (for example `mybox`); a username and password.
- **SSH:** tick **Install OpenSSH server**.
- **Featured snaps:** none.

### 2. Start it

- **A Pi:** plug the SSD into a blue USB 3 port and power on (about two minutes). If it doesn't
  boot, the bootloader is too old: write **Misc utility images → Bootloader → USB Boot** to an SD
  card, boot from it until the green light blinks steadily, then remove the card. Two things
  found on a Pi 4:
  - **A USB-SATA case that fails with UAS** (the Pi stops at boot, or `dmesg` shows
    `uas_eh_abort_handler` and I/O errors): turn UAS off for that case. Find its ID with `lsusb`
    on any Linux machine (`ID 174c:55aa` is a genuine ASMedia bridge: its vendor ID is `174c`).
    Then, on the SSD's boot partition, open `cmdline.txt` and put
    `usb-storage.quirks=<VID>:<PID>:u ` at the start of its one line (for example
    `usb-storage.quirks=174c:55aa:u `). It stays through kernel updates. (On Ubuntu 26.04 the Pi
    starts from `current/`: edit `current/cmdline.txt` there, not the file beside it.)
  - **A hostname that comes back:** step 1 above.
- **A laptop or a PC:** let the installer finish, remove the stick, and restart. Nothing else on
  the machine needs setting: the setup keeps every box awake, swaps the installer's swap file
  (`/swap.img`, on the disk) for swap in memory (zram), as a Pi has, and takes the initrd's own
  network out (setup 20). If a start comes up with no address before that, restart it once.

### 3. Connect from the PC, once

Find the machine's address in your router (reserve it there), then:

```sh
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519_box -N ""        # once per PC: a key just for boxes
ssh-keygen -R <address>                                     # only when reinstalling
ssh-copy-id -i ~/.ssh/id_ed25519_box.pub <user>@<address>   # asks for the machine's password once
```

Give it a short name in `~/.ssh/config`, then check `ssh mybox true` asks for nothing:

```
Host mybox
  HostName <address>
  User <user>
  IdentityFile ~/.ssh/id_ed25519_box
  IdentitiesOnly yes
```

### 4. Make it a box, from the PC

```sh
pnpm ship box add mybox --manage        # shows what it will do, and its slots
pnpm ship box add mybox --manage --yes  # asks for the machine's password once
```

`--manage` adds Tailscale and Cockpit ([Managing it from a browser](#managing-it-from-a-browser)).
Make a free [Tailscale](https://tailscale.com) account first (sign in with GitHub), and install
its phone app with the same login.

- **What it installs:** git (2.26 or newer: `ship doctor` checks), make, gh, Node 26 and pnpm
  (from npm, at the version Shipify pins: Node 26 has no corepack; setup 18), shellcheck
  0.11.0 (the one Shipify's CI checks with, from its own release and checked against its
  checksum, so a PR this box checked passes CI too: setup 15), fd and sqlite3 (fd comes from
  Ubuntu's universe, on by default: without it the setup goes on and says how to add it), what
  each stack needs; automatic updates, Ubuntu's security and normal ones (restarting from 04:30
  when one needs it, once no slot runs a task: setup 21); no sleep (the lid
  does nothing, and sleep is off: on a Pi or a VPS this changes nothing); the hardware watchdog,
  logs kept to 200 MB, and cloud-init off once the setup passes (setup 17); an initrd with no
  network of its own (setup 20); on a Pi, Bluetooth off, and Wi-Fi too while it's on a cable
  (setup 27); SSH by key only; the
  user `shipify` (no sudo, its home 0700) running one runner per slot as system services (`shipify-box-<name>`, then
  `shipify-box-<name>-<k>`, with `UMask=0077`); the machine's tools in `/opt/shipify`; the sandbox
  ([below](#the-agents-own-user)), the agents' network wall included; containers for the agents,
  the lab ([below](#containers-the-lab)); then the updates waiting now; with `--manage`, last,
  Tailscale, Cockpit and a firewall.
- **Right after a first boot,** Ubuntu's own updates hold apt for a while: the setup waits for them
  (up to 20 minutes) and says so. A run cut off mid-install is finished first when you run it
  again.
- **Then it checks the sandbox.** Only when every wall holds does it add the label `sandbox` to the
  slots, so task runs can go to them. It says `containers: … nothing was left` when the lab works.
  It's done only when every slot has the label and one is online; otherwise it says which.
- **Time:** 10 to 15 minutes. Running it again updates the box in place (not while a task runs).
- **With `--manage`:** sign in to Tailscale at the link it prints, within 15 minutes, and if asked,
  turn on HTTPS certificates in Tailscale's admin page (DNS). The firewall comes right after the
  sign-in, before Cockpit. If this part stops (a missed sign-in, Cockpit not served, Ctrl-C), the
  box takes tasks anyway, but it's never "done": the setup ends with "Done, except --manage" (exit
  4), `box add` says so, and `ship doctor` names the box until a run finishes it. Run the same
  command again; if SSH from your network no longer answers, the firewall came on before it
  stopped: run it over Tailscale (below).
- **Without `--manage`, over SSH:** no firewall. Its SSH (keys only) answers on its network, and on
  the internet for a VPS. The plan says so. Use `--manage` for a box that only Tailscale reaches.
- **Then, over Tailscale only:** with `--manage`, the firewall takes nothing from your home network
  once Tailscale is up (setup 13), so the next connection must come through Tailscale (with
  `--lan-ssh <range>`, SSH from that range still works). Put the
  PC on your tailnet (Tailscale's app), and set the alias's `HostName` to the box's Tailscale name
  (Cockpit's address without `https://`; `box add` prints it). The session that ran the setup
  goes on to the end. Tailscale's SSH may ask you to confirm a connection in a browser (its
  default rule), which `box add` doesn't show: run `ssh <alias> true` once first, or run
  `here.sh --manage` from Cockpit's terminal instead.
- **Reinstalling:** the name looks taken, so add `--replace` (`here.sh` takes it too), and delete
  the old machine in Tailscale ([A new disk, or a fresh OS](#a-new-disk-an-ssd-or-a-fresh-os)).

### 5. Check it

1. `pnpm ship box list` shows it online, with no "no sandbox"; `pnpm ship box health mybox`
   says how it's doing.
2. Open an issue on shipify (or write to the bot): "how's mybox doing?". The reply's run details
   name the box and slot that answered.
3. Then a real one, like `acme-site: bigger margins on cards`.

## A VPS

Any VPS with Ubuntu Server 24.04 LTS, x64 or arm64, is set up the same way (a newer LTS works
too). It costs money every month.

1. **Create it** with Ubuntu 24.04 LTS, your SSH key and a user who can use sudo; a core and 2 GB
   of memory per slot, plus 1 GB (4 GB for 1 slot, 8 GB and 3 cores for 3).
2. **Firewall:** in the provider's firewall, allow only SSH in. The box only connects out. With
   `--manage`, the box's own firewall then takes SSH through Tailscale only: from then on, connect
   as `ssh <user>@<hostname>` from a device on your tailnet; the provider's web console is the way
   in when Tailscale is down.
3. **Make it a box:** `pnpm ship box add <user>@<ip> --manage`, then again with `--yes`. It's
   named after the hostname; `--name <name>` picks another.
4. **Check:** as for a machine of your own, step 5.

To remove it: `pnpm ship box remove <name> --yes`, then delete the VPS.

## This PC

```sh
pnpm ship box add        # the plan
pnpm ship box add --yes  # does it: asks for sudo once
```

- **The same box as a Pi's:** the same script, run here with sudo, so the same user `shipify`, the
  same agent users and sandbox, the same system services, and the same `sandbox` label once its
  check passes. It takes task runs like any box.
- **What stays as it is:** this PC's SSH settings, its power settings and its network. With
  `--manage`, it's a box you keep instead: it never sleeps, gets Tailscale, Cockpit and a
  firewall, and its SSH takes keys only once your account has one
  ([one command](#what-it-leaves-out-and---manage)). Not on WSL.
- **Ubuntu 24.04 LTS or newer,** natively or in WSL. The runner and the agents are their own
  users, who can't read your Linux home.
- **On WSL, Windows is walled off too.** By default WSL lets every Linux user open your Windows
  drives (`/mnt/c` and the rest) and start Windows programs, which run as you in Windows. So the
  sandbox check also makes sure no agent can do either, and until then `box add` stops and prints
  the fix, which is yours to make: put this in `/etc/wsl.conf`,

  ```ini
  [interop]
  enabled=false
  appendWindowsPath=false
  [automount]
  options="metadata,umask=077"
  ```

  (`umask=077` keeps the drives yours alone; `enabled=false` under `[automount]` instead takes them
  out of WSL), then run `wsl --shutdown` in Windows, open Ubuntu again and run `box add` again.
  **The trade-off:** no Windows programs from WSL any more (`explorer.exe`, a link opening in your
  browser by itself: Shipify prints the link instead). If you want them, make a Pi or a spare Linux
  machine the box instead.
- **Turning it off and on:** `pnpm ship box stop` (off until you start it, even after a restart)
  and `pnpm ship box start`, each with sudo.
- **On WSL:** it needs systemd, which `box add` checks first (`[boot] systemd=true` in
  `/etc/wsl.conf`, then `wsl --shutdown`). Windows stops WSL 15 seconds after its last window
  closes. To keep it running, put this in `%UserProfile%\.wslconfig`, then run `wsl --shutdown`
  once:

  ```ini
  [general]
  instanceIdleTimeout=-1
  [wsl2]
  vmIdleTimeout=-1
  ```

  To start it at sign-in too, add a Task Scheduler task "At log on" running
  `wsl.exe -d Ubuntu --exec true`.
- **Not Ubuntu LTS:** `box add` refuses it, as for a Pi or VPS ([About the OS](#about-the-os)).

## The agent's own user

On a Pi or VPS, the runner and the agent are different Linux users, so nothing the agent does
reaches the runner's keys or changes what the runner runs next.

**Three layers** (setup 24, ADR 0083): **base** (packages, Node, the OS's own settings),
**sandbox** (the agents' users, the look server's user, the sudo rule, the network wall, the check)
and **box** (the runners and their services, the lab, its own updates, `--manage`, cloud-init off).
A box runs them all. On [GitHub's machine](#when-no-box-is-online-githubs-machines),
`SHIPIFY_LAYER=node` installs the base layer's Node and pnpm alone, and `SHIPIFY_LAYER=sandbox`
runs the sandbox layer alone: one slot (`shipify-agent-1`), the job's own user as the runner, its
home made 0700 (and GitHub's runner's folder closed too), no sudo rule of ours when GitHub's own
already lets that user start anyone, the wall loaded at once, and no lab. GitHub's image leaves
`/opt`, `/usr/share`, `/usr/local/bin` and more open to every user (`chmod -R 777`), so there the
layer also writes the view, `/etc/shipify/view` (setup 26, ADR 0084): the CLI starts the agent and
the look server through it, in a mount namespace of their own where the disk is read-only, but for
their home, `/tmp` and `/var/tmp`. Nothing on the disk is changed. It fails closed: it writes
`/etc/shipify/sandbox-open` as it starts, and removes it only when the check passes. In a job, the
CLI starts an agent only in a sandbox (a box's slot, or slot 1 on GitHub's machine once its check
passed and its view is there); otherwise the run stops before the agent and says why.

**A box and GitHub's machine, side by side** (ADR 0084). From your side, a run works the same on
both: the same words, chats, replies, PRs and agent. The sandbox makes one promise on both, and the
same check proves it before each agent: the agent can write only its own folder and `/tmp`; it
and the look server can't change what the job runs after them, read the runner's files or the
job's keys, use sudo, or reach a private address.

| | On a box | On GitHub's machine (the backup) |
|---|---|---|
| When it runs | while a box is online (the default) | only while no box is online (ADR 0083) |
| The sandbox set up | once, by box setup; each box updates itself | at each run, by box setup's sandbox layer, on a new machine |
| The disk, for the agent | its OS's own, closed to other users | open to every user (GitHub's image), so the agent and the look server see it read-only, through the view |
| The check before the agent | yes | the same, plus the view's own two probes |
| Stays (ADR 0057), containers (ADR 0064) | yes | no: GitHub bills idle minutes, and its Docker is root |
| Runs at once | one per slot | one per machine |
| The agent's clock | 200 minutes | 145 minutes (GitHub stops a job at 6 hours) |
| A project's packages | kept between runs | downloaded each run |
| Cost | $0 | GitHub's minutes, from the plan's included amount |

A box has no view: making one needs root, and a box's runner has none on purpose (only the box's
own update runs as root). Its disk doesn't need one. The two ways live in one function in
`cli/lib/sandbox.ts` (`sudoAs()`, how the agent is started) and one `if` in the sandbox layer (the
view written, and its two probes); the rest is one path for both.

| | The runner (`shipify`) | Slot k's agent (`shipify-agent-<k>`) |
|---|---|---|
| Its folders | `/home/shipify` (0700): the runners, jobs' folders, logins, caches, its cache of actions (setup 19) | `/srv/shipify-agent-<k>` (2711): its runs; the runner may only pass through to a run's `out/`, and other users can pass through but never list it or enter a folder in it |
| What it writes | for itself alone (`UMask=0077`) | in its run's folder |
| Its keys | the job's tokens, in processes the agent can't read | only what a run hands it on stdin: a read-only token and the run's look token (the look server holds the tools' look keys, below), and its login, which goes on a pipe (fd 3), never in its environment |
| sudo | run commands as its slots' agents and the look server's user; as root, only the box's own update | none |
| Tools | `/opt/shipify`, its own | the same, to read and run, never to change |

- **The sudo rules,** `/etc/sudoers.d/shipify-agents`:

  ```
  Defaults:shipify !use_pty
  shipify ALL=(shipify-agent-1,shipify-agent-2,shipify-look) NOPASSWD: ALL
  shipify ALL=(root) NOPASSWD: /usr/local/sbin/shipify-box-update
  ```

  The second line is the box's own update (setup 14, [below](#its-own-updates)): root's own
  command, which runs nothing the runner hands it but the word to start. The rules go in only once
  `visudo` accepts them, and come out again if sudo's whole configuration then fails the check, so
  sudo always keeps working. Nobody types sudo after `box add`. A box in Docker has the first line
  only: a new image is its update.
- **The agents' users:** system users with no password and no login shell, never in the runner's
  group, refused cron and at.
- **The look server's user, `shipify-look`** (setup 16, ADR 0077): for a run that offers tools,
  the runner starts the run's look server as this user. It holds the tools' look keys for that run
  and nothing else, starts each tool's server, and serves the run's look calls on `127.0.0.1` to a
  request with the run's token, which the agent holds in place of the keys. It ends with the run.
  One user for every slot, as each slot's server holds the same keys: a system user with no home,
  shell or range of IDs, never in the runner's group, refused cron and at, and in the agents'
  network rules (below). A box before setup 16 runs without tools until it applies it, and the
  run says why: the keys never go to the agent instead.
- **The machine's tools,** outside the runner's home so agents can use them and change none:

  | Folder | Holds |
  |---|---|
  | `/opt/shipify/tool` | the runner's tool cache: the watch's Node, and each agent at the version `executors.json` pins (`claude-code/<version>` about 233 MB, `pi/<version>` about 166 MB, `opencode/<version>` about 177 MB), installed the first time a run picks it ([agents.md](agents.md#on-a-box)) |
  | `/opt/shipify/tool/shipify-app/<commit>` | read-only copies of Shipify, one per commit: the CLI built as one file that every step and the agent start, its playbook, skills and checks; no packages (the three newest, and any a run is on; runs that start together on a new commit each build their own, and the first moves it in) |

  What goes in them is installed with `umask 022`, so agents can read it. A task's run and its agent
  both use the system's Node and pnpm (`/usr/local/bin`, from `box add`; ADR 0057). A test browser is each slot's
  agent's own, in its slot's cache, downloaded once per slot (ADR 0041).
- **Each run, a fresh folder,** `/srv/shipify-agent-<k>/run-<id>/`: its own clone of the latest
  code, home and work, gone before the next run ([security.md](security.md#the-agents-sandbox)).
  Only its `out/` has the runner's group (`shipify`): the rest is the agent's alone, its group too,
  so a container can chown a folder there (a database's image does at its start). That group comes
  from the slot folder's setgid, so a run's start refuses, and names the fix, when it's gone: the
  runner couldn't read the run's answer. The slot folder is 2711, not 2710 (setup 11): Podman gives
  the folders above its own the x bits they lack, as the agent, and Linux then drops the setgid.
- **Kept per slot:** `/srv/shipify-agent-<k>/cache` and `data` (the agent's `~/.cache` and
  `~/.local/share`), so tools download once per slot, not once per run: pnpm, the
  project's packages, a test browser, its containers' images (`data/containers`). The weekly
  clean-up trims what hasn't been read in 30 days, and leaves the images to Podman's prune.
  Both are the agent's own, its group too, with no setgid (setup 10): with the slot folder's
  group (`shipify`, which has no ID in the agent's user namespace), Podman's store couldn't mount.
  A run's start that makes one again (it went missing) clears the setgid it takes from the slot
  folder.
- **The check, at setup and every week:** the runner starts each agent without a password, and no
  agent can read the runner's home, its jobs' folder (`_work`), a runner process's environment or
  another slot's runs, nor write to a root container socket, nor, on WSL, open a Windows drive or
  start a Windows program ([This PC](#this-pc)). At setup, also: no agent reaches a private
  network (below), and the runner starts the look server's user, which reads none of the
  runner's folders, a runner process's environment or a slot's runs (setup 16). `box add` adds the `sandbox` label only after it passes. `ship doctor` (so each
  weekly clean-up) checks it again, plus the home's 0700, the jobs' umask 0077, and that
  `shipify-agents-net.service` loaded the network rule (below). A setup whose check fails (setup
  14) leaves `/etc/shipify/sandbox-open`: until a setup passes and takes it away, no task's agent
  starts on the box, and the run says why. The due run and the clean-up still run, and say so.
  Since setup 24 it also proves no agent may use sudo (`sudo -l -U`) and none is in a group that
  gives the machine or the runner's files (docker, adm, sudo, admin, wheel, lxd, systemd-journal,
  the runner's group), nor the raw disk (disk, since setup 26). Since setup 26, as each agent and the
  look server, started as a run starts them: none can change `/opt`, the machine's tools,
  `/usr/local/bin` or git's templates, and each agent can write its own folder and `/tmp`. On
  GitHub's machine it also proves the job's temp folder and workspace, the runner's folder and the
  job process's environment closed, that root reaches 168.63.129.16:80 while no agent nor the look
  server does, and the view itself: a folder and a file open to every user, which it makes on the
  disk, stay unchanged through the view, in a user namespace of the agent's own too; it sets
  `kernel.yama.ptrace_scope` to 1 when it's lower (a box's is yours).
- **Its network: the internet, never a private network** (setup 9). An agent and its containers
  reach what the work needs (GitHub, npm, the agent's API), and no private address: not your home
  network (the router, a camera, a NAS, homepi), not the tailnet, nor a cloud's metadata address
  (`10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `169.254/16`), nor Azure's host address
  `168.63.129.16`, where GitHub's machines run (setup 24; its DNS, port 53, stays open).
  - **No IPv6 address but `::1`** (setup 11): a home network's IPv6 addresses are public (the
    ISP's prefix, which changes), so no list of private ones holds. The internet stays open over
    IPv4.
  - **Refused at once:** a TCP connection gets a reset, so a program says "refused" and goes on to
    IPv4 with no wait; anything else gets an ICMP error.
  - **DNS stays open,** since a resolver on your network may answer it.
  - **Only the agents' own packets:** it's a table of its own in nftables
    (`/etc/shipify/agents-net.nft`), for each agent's user and the IDs of its range, and the look
    server's user (setup 16), loaded at every start by `shipify-agents-net.service`, before the
    network is up. The machine's own
    packets have no user (a ping's reply, IPv6's neighbour discovery) and never go through it:
    setups 9 and 10 rejected those too. Your own rules, ufw's and Tailscale's stay as they are.
  - **Proved at setup:** a listener on the box's own addresses (its private IPv4 one, and an IPv6
    one), which root reaches and no agent does.
  - The rest of the internet stays open, with no list of allowed hosts, by choice (ADR 0077):
    GitHub, npm and DNS must stay open, and each can carry data out. What the box closes instead
    is the keys in an agent's reach: the tools' look keys stay with the look server (above).
- **Nor the box's own SSH and Cockpit** (setup 10): ports 22 and 9090 on `127.0.0.1` and `::1`
  are closed to the agents, in the same table. Each asks for your password, which an agent could
  keep guessing. A port a container publishes on `127.0.0.1` stays the agent's to reach. Another
  service of yours on the box's `127.0.0.1` stays open to them: put it behind a password, or on a
  port the agents can't reach.

## Containers: the lab

Every box gives its agents containers (box setup 8, ADR 0064): a task can run `docker run …` or
`docker compose up` for tests that need a database, to try a repo with its own services, or to test
a theory. Nothing to set: `box add` installs it, the same on a Pi, a laptop, a spare PC or a VPS.

- **Rootless only:** Podman, as each slot's own agent user, in a user namespace the agent owns,
  with a range of 65,536 IDs of its own (`/etc/subuid`, `/etc/subgid`). `docker` is Podman
  (podman-docker), and `docker compose` is podman-compose. No Docker Engine, no root daemon, no
  `docker` group and no socket: setup turns off the root API socket Ubuntu's package starts.
- **Gone with the turn:** a container is a child of the agent's command, so the box's kill at each
  turn's end stops it. Its record, volumes and networks go when the slot's next run starts, which
  empties Podman's state in `/srv/shipify-agent-<k>/runtime` (as a restart would) and prunes them.
- **Images are kept per slot, for a week,** in `/srv/shipify-agent-<k>/data/containers`, so a
  second run is fast. The weekly clean-up removes them, when no other slot is busy. Each slot pulls
  its own copy: a store two agents share would break the wall between slots.
- **Docker's habits:** a short name (`postgres`) is Docker Hub's
  (`/etc/containers/registries.conf.d/50-shipify.conf`). Docker Hub lets an address pull 100 times
  in 6 hours without a login.
- **The agents' settings,** `/etc/containers/shipify-agents.conf`, which the runner names in each
  agent command: there's no systemd user session, so the cgroupfs group manager, and logs and
  events to files (`docker logs` works); a container's network through slirp4netns on every
  Ubuntu (setup 12: 26.04's Podman 5 would take pasta, which isn't installed). Healthchecks don't run, and podman-compose 1.0.6 doesn't
  wait for a healthy service, so an agent waits in its own command. A container stays in its
  slot's group, so its memory counts as the slot's.
- **Ubuntu's normal updates:** Podman's fix for stopping containers is only in `<codename>-updates`.
  A box whose sources lack it (homepi's image did) gets it in
  `/etc/apt/sources.list.d/shipify-updates.sources`. Automatic updates take them too (setup 17).
- **A machine with a Docker of its own** keeps it: setup installs no `docker` command there, and
  removes no package. Agents use `podman`, which takes the same commands.
- **Your own Podman** on the box works as before, as your user, with your own range and settings.
- **The box works without them, but never quietly:** when the packages can't install (no Ubuntu
  universe) or a container doesn't start, the step says why (Podman's own `Error:` line), and the
  setup ends with "Done, except containers" and exit 3. The slots still get their `sandbox` label
  and take tasks; `box add` says what's left and the fix
  ([troubleshooting.md](troubleshooting.md#boxes)). A box in Docker skips it.
- **The check, at setup:** on every slot, the agent's range works and its store opens (`podman
  info`, as its runs do); on slot 1, the whole way, as a run does, in a folder laid out as a run's:
  a container gives the folder it mounts to a user of its own, as a database's image does, and
  runs as it; the box's kill stops it and leaves no process of the agent or its range (a wall: no
  label until it holds), a run start's prune leaves no container, and `podman unshare` removes what
  the container wrote. Each step gives Podman the names the box gives its own Podman commands
  (`HOME` the slot's folder: Podman stops at once without a `HOME` that is there). A pull that fails
  (no network, Docker Hub's limit) is said, and the setup ends as done.
- **And every week:** `ship doctor` (so the weekly clean-up, and "how is this box doing?") opens
  each slot's store as its agent, and names a slot whose containers don't start.

## Adding a box or a slot

```sh
pnpm ship box add <user@host> --manage --yes            # a new box: a slot per core, as memory fits
pnpm ship box add <user@host> --slots 3 --manage --yes  # more (or fewer) slots on a box
```

- **More slots:** each new slot gets its runner and its agent user. Fewer removes the extra ones,
  with their agents' users and runs.
- **When to change the count:** a new box starts with what its cores and memory fit. Pick fewer when
  `box health` says a slot had a task killed for memory, or when your plan's limits run out too
  fast. Pick more on a box with memory and cores to spare: the warning says when it's past them.
- **Measure it:** `box/load-test.sh` runs N copies of an app's `make verify` at once on the box
  (as your own login there, no root) and prints each one's time and memory, the box's lowest free
  memory and any kill (`bash box/load-test.sh <app folder> 1 3 4 5`).
- **More boxes or more slots:** your Claude plan, not the hardware, is usually the limit: N tasks
  at once use its 5-hour limit N times as fast. Start with what `box add` picks; if runs hit the
  limit, the same command with `--slots 4` (or fewer). Add a box when tasks wait in the queue, not
  before.
- **Names:** each box's is its own. `box add` refuses a name another machine has, unless you add
  `--replace`.
- **Moving to another machine,** in one go:
  1. Set the new one up (steps 1 to 5, or [No PC?](#no-pc-the-machine-sets-itself-up)).
  2. On the old one, `sudo systemctl stop shipify-box-<old name> shipify-box-<old name>-2 …`, so
     the next task goes to the new one. Run one, and check its run details name the new box.
  3. [Take Shipify off the old one](#taking-shipify-off-a-machine) (`here.sh --remove --purge` on
     it), or write it a fresh OS. Nothing is lost: a box holds nothing that isn't on GitHub.

## How every box stays running

Each slot is a systemd service running the runner's `bin/runsvc.sh`: a system service run as
`shipify`, the same on every machine. It starts at boot, comes back 10 seconds after anything but
you stops it (`Restart=always`), and a stop asks the runner to cancel its job first
(`KillMode=mixed`). It runs with `UMask=0077`. The runner updates itself. A slot GitHub deleted
(after `box remove`, or 14 days off) registers again when the box is set up again.

Every box you keep (set up over SSH, or with `--manage`) never sleeps: a logind setting makes the
lid do nothing, and the sleep states are masked. An automatic update never restarts a slot (a
needrestart rule for `shipify-box-*`): a slot takes a new library at its next start. This PC without
`--manage` keeps its own power settings; a container's host keeps its own.

It looks after itself too (setup 17), with nothing for you to do:
- **Updates:** Ubuntu's security and normal updates install every day (normal ones carry bug fixes,
  such as Podman's), and gh's, Tailscale's and Cockpit's. An update that needs a restart (a new
  kernel) gets it from 04:30, once no slot runs a task (setup 21): a timer,
  `shipify-restart.timer` (setup 22's name; setup 21 named it `shipify-box-restart`, as a slot is
  named), tries every 10 minutes until 06:50, and a task that outlasts that
  waits for the next night. Before setup 21, Ubuntu's own restart came at 04:30 whatever ran, and
  cut a task off. `box health` says when a restart is waiting.
- **A runner that stops hearing from GitHub (setup 22):** while it waits for a job, a slot's
  runner holds a connection GitHub answers about once a minute. After a power cut, workpi's three
  runners went quiet at once while the Pi, its network and Tailscale were fine: they hung, said
  nothing, and never reconnected, so the box sat offline until a power cycle. Now a check
  (`shipify-slots-check.timer`, every 5 minutes) restarts a slot whose runner has received
  nothing for 10 minutes, when it runs no job and has been up 10 minutes. A slot running a job is
  never touched. Each restart is in its log: `journalctl -u shipify-slots-check`. It's the same on
  every box with systemd (a Pi, a PC, a VM, a VPS, WSL with systemd on), x64 or arm64. A box in
  Docker has no systemd: its container starts again a slot that stops, not one that hangs.
- **A hang:** systemd's watchdog (`/etc/systemd/system.conf.d/50-shipify-box.conf`) keeps the
  hardware's own timer going; when the kernel or systemd stops for 30 seconds, the timer restarts
  the machine, and a restart that hangs is forced after 2 minutes. A Pi has such a timer; most VPSs
  don't, and there it changes nothing. `box health` says whether it's on.
- **Logs:** the journal keeps 200 MB at most (`/etc/systemd/journald.conf.d/50-shipify-box.conf`),
  so logs never fill a small disk.
- **cloud-init off,** once the setup passes (`/etc/cloud/cloud-init.disabled`): it set the machine
  up at its first boot, but at every boot after it, it put back the image's hostname and
  `/etc/hosts`, and could rewrite the network. What it wrote stays (the network's netplan file
  too); it just runs no more.
- **One network at each start (setup 20, Ubuntu 26.04: a Pi, a PC or a VM):** the initrd, which
  dracut makes, ran a network of its own and left
  `/run/systemd/network/zzzz-dracut-default.network` (DHCP on every link) beside netplan's file.
  That is a known clash: a start could come up with no address, and the box stayed offline until
  a power cycle, which the watchdog can't see. One module brings it in: `dyn-netconf`, from
  `cloud-initramfs-dyn-netconf`, which `ubuntu-server` installs. A root on the machine's own disk
  needs no network before it's mounted, so the setup leaves that module out
  (`/etc/dracut.conf.d/50-shipify-box.conf`). A root reached over the network (NFS, iSCSI, or
  `ip=` on the kernel's command line) is left as it is, and would keep its network through its own
  modules anyway. While the initrd the next start takes (`/boot/initrd.img`) still has the module,
  the setup makes it again as a kernel update does (`update-initramfs`). From the next restart:
  a PC or a VM starts from it; a Pi's flash-kernel writes it to `/boot/firmware/new`, and the Pi
  starts twice, once to try it, and keeps it in `current/` only once it starts, else it starts
  from `current/` as before. The setting stays, so each kernel update's initrd is the same, and
  each setup looks at the initrd itself, so one that wasn't made (the setup's output says why) is
  made at the next run. To check after a restart: `ls /run/systemd/network` lists only netplan's
  file, and `ip -4 addr` shows the address.
- **A Pi's radios off while the box doesn't use them (setup 27):** Bluetooth always, as no box
  uses it, and Wi-Fi while no Wi-Fi link is up and no Wi-Fi network is set in netplan's files: a
  box on a cable. Less draws power (about 0.2 W for both, an estimate: less than a dollar a year)
  and nothing reaches the box over the air. The Pi's firmware turns them off from the next restart
  (the one an update asks for, from 04:30, or a power cut), so their drivers don't load: Shipify's
  lines at the end of `/boot/firmware/config.txt`, between its two comments, with
  `dtoverlay=disable-bt` and `dtoverlay=disable-wifi` (a Pi 5 takes the same names). Each setup
  writes them again, so a Wi-Fi network set later turns Wi-Fi back on at the setup's next run,
  from the restart after it ([Using it anywhere](#using-it-anywhere)). config.txt changes only
  when it differs, through a copy renamed over it, so a power cut never leaves half a file. HDMI,
  sound, the camera's port and the LEDs stay as they are: unused, they draw next to nothing, and
  the LEDs show the Pi is on. To check after a restart: `ls /sys/class/bluetooth` lists nothing,
  and on a cable `ip link` shows no `wlan0`. Any other machine changes nothing.

This PC without `--manage` keeps its own watchdog, logs, cloud-init, initrd and radios, as it keeps
its power settings.

## Fast and current

| Piece | Stays current |
|---|---|
| shipify's code | a run fetches its commit only when the box has no copy of it (ADR 0057); the watch's jobs check out their own |
| Node 26 | each setup (`box add`, its own update, or a new image) updates the system's to the newest 26.x, which a task's run and its agent use; the weekly clean-up takes the newest 26.x for the watch's jobs, and keeps the two newest (another major goes). One place names the major and the day its support ends: `cli/lib/node-support.ts`, which the weekly digest reads to warn from 90 days before |
| pnpm, the agents | pinned (`packageManager`; each agent's `install` in `executors.json`); they change only in a PR. The box's pnpm runs the version each project pins. The weekly clean-up removes an agent's other versions |
| packages | one pnpm store per box, pruned weekly |
| actions | the runner's own cache of actions (setup 19): GitHub's archive of each action the box's workflows (`task.yml`, `watch.yml`) pin, in `/home/shipify/action-archives`, which each slot's `.env` names (`ACTIONS_RUNNER_ACTION_ARCHIVE_CACHE`). "Set up job" copies it instead of downloading it in every job: about 3 s less a job on a Pi. What's in it runs with the bot's key, so only the runner writes it, in its own home (0700). The due run fills it with a pin it lacks, and the weekly clean-up removes what no workflow pins any more; an archive goes in only once it unpacks to one folder. One missing, the runner downloads it as before. A slot takes it at its next start (setup 19 restarts the idle ones) |
| the box itself | `box/setup.sh`: a change to what it runs bumps `SETUP_VERSION` (`ship pr` refuses one that doesn't), and each box applies it by itself ([below](#its-own-updates)) |

### Its own updates

From setup 17 on, a box applies main's newer `box/setup.sh` by itself: you never run its setup again
for a new version. A box set up by 16 or older can't: 13 or older has no updater, and 14 to 16's
refuses the installation tokens GitHub gives jobs since 2026-04-27 (`ghs_<app ID>_<a JWT>`, about
520 characters, with `.` and `-`). Set it up once more (when no task runs: its here.sh command
again on the box, or from a PC the `pnpm ship box add` command it was set up with), and from then
on it updates itself. Until then, doctor's "box setup is the repo's" says so, your chat says so
once, and a run that offers tools says so in place of a sudo error (setup 16's look server user,
ADR 0077).

1. **When:** the due run (at least once a day) and the weekly clean-up see that the box's setup is
   older than main's, and no other slot runs a job.
2. **The ask:** the job runs `sudo -n /usr/local/sbin/shipify-box-update`, the one command the
   runner may run as root, with its own read token on stdin.
3. **Root downloads the setup itself:** `box/setup.sh` and `box/update.sh` from your copy's default
   branch on GitHub, into `/var/lib/shipify/update` (root's alone). The token is used for that one
   download, never kept, never on a command line. So a job can say "now", never what runs. Root
   never runs a file the runner or an agent can write.
4. **It applies it:** in a service of its own (`shipify-setup-update`), so the job's end doesn't cut
   it off. The slots with no job stop first, since the sandbox check stops every agent's processes.
   The setup runs with the settings `box add` gave it, kept in `/etc/shipify/box.env` (no keys), as
   a box's own update: no slot registers, no sign-in is waited for, no updates waiting are taken
   (the daily ones do), and the slots' services stay as they are. The slots start again after,
   however it ends. Its log: `/var/log/shipify-box-update.log`.
5. **It tells you:** "homepi updated its own setup, 13 → 14", with each version's note, on the
   status task and in your chat, once.

When it can't:
- **The setup failed:** your chat names why (its ✗ lines), once per version, and the box keeps its
  older setup. It tries again a day later; to do it now, its `here.sh` command.
- **Its sandbox check failed:** no task's agent starts on the box until a setup passes it
  ([above](#the-agents-own-user)).
- **What it can't do alone:** a slot GitHub deleted (14 days off) registers again only with your
  approval, and Tailscale signs in only with you. Your chat says so; its `here.sh` command does it.
- **A box set up by 16 or older** has no update of its own that works ([above](#its-own-updates)):
  doctor and your chat say to run its `here.sh` command once more, and that installs one.
- **A box in Docker** gets none: a new image is its update.

**Time limits:** the agent works up to 200 minutes in one session (ADR 0059), its fix round 20,
`make verify` 25, a check one; the run's job stops after 460 minutes. The box's checks take turns
across its slots, one per 4 cores (task #791): each waits up to 15 minutes for its turn (the
finish only as long as its own clock has room), then runs anyway. The box's check of an
agent's new version (ADR 0079) takes at most 10 minutes of what's left of the session's 200, so
it needs no limit of its own: a session that used them all leaves it to your `continue`. A run cut off anyway is
started once more by the watch, and carries on from where it got to; when that one is cut off
too, the task is marked Stopped, and your `continue` carries it on. A box that restarts or loses
power mid-run loses that run's work since its start: the agent's commits leave the box when the
run ends.

## Commands

| Command | Does |
|---|---|
| `pnpm ship box list` | every box: online, busy, its slots, "no sandbox", its Cockpit link (from anywhere) |
| `pnpm ship box add [<user@host>] --yes` | makes a box: a Pi or VPS over SSH, or this PC with no target; again, it brings a box up to date |
| `pnpm ship box status` | this machine's box (this PC's, or a Pi's when you run it there): each slot's service, GitHub's view and the task it runs |
| `pnpm ship box health [<user@host>]` | disk, memory and swap, temperature, a Pi's throttling or voltage, how a Pi last started (power-on or a restart), the watchdog, a pending restart, updates, services, each slot's memory: here or over SSH |
| `pnpm ship box stop` · `start` · `restart` | this machine's box: off until started, even after a restart; on; both, with sudo. Stop asks first while a task runs |
| `pnpm ship box logs -f` · `peek -f` | this machine's slots' log, live; what the agent is doing now |
| `pnpm ship box remove <name> [--purge] --yes` | unregisters its slots from GitHub, and stops its services when it's this machine's (with sudo); a Pi's, it says what to run there. `--purge`, on the machine itself: Shipify off it too (`box/remove.sh`) |
| `pnpm ship doctor` | on a box: its setup version (and whether it updates itself), a failed sandbox check's mark, the sandbox check, and a Pi's bootloader update, among the rest |

## Looking after it

- **Usually, nothing:**
  - the box restarts itself, also when it hangs (the watchdog), and Ubuntu installs security and
    normal updates (restarting from 04:30 if needed, once no slot runs a task);
  - it applies main's newer setup by itself, and tells you ([Its own updates](#its-own-updates));
  - **the weekly clean-up:** the due run starts it on each box once its last is a week old. It
    removes closed and deleted tasks' folders, the agents' run folders older than 8 hours (as each
    agent, who owns them), runs `ship doctor` (the sandbox check included), checks the door
    answers, and takes the newest Node 26.x. When no other slot is busy, it keeps the box's shared
    tools to each agent's pinned version and the two newest Node 26 versions, prunes the package
    store and npm's cache, and removes each slot's containers' images. Its result goes on the
    status task, naming what it removed; a problem comes as a comment there, which notifies you on
    GitHub;
  - each due run writes the box's health to the status task (disk, memory and swap, temperature,
    a Pi's throttling, or its voltage where the kernel has no throttling file (Ubuntu 26.04's), how
    a Pi last started, the watchdog, a pending restart, updates, services, and the most each slot
    has used since it started); a slot that had a task killed for memory, or a Pi that's
    under-voltage now, comes as a comment there;
  - **a Pi's bootloader:** Ubuntu installs a newer one by itself only below a minimum version, so
    `ship doctor` (and so the weekly clean-up) says when one is out, never blocking. It's never
    applied unattended, since a flash cut short needs a recovery card: when no task runs, in the
    box's terminal (Cockpit's too), `sudo rpi-eeprom-update -a`, then `sudo reboot`;
  - the watch says when a box is offline for 4 minutes or more, and again when it's back.
- **See what the agent is doing,** over SSH or Cockpit's terminal:
  `sudo node /home/shipify/runner/_work/shipify/shipify/box/peek.mjs --follow` (the agents'
  sessions are readable only by them and root). It reads Claude Code's sessions; for pi, the run's
  Actions log shows each step as it goes.
- **Stop, start or restart it:** Cockpit → Services, or `sudo systemctl stop|start|restart
  shipify-box-<name> shipify-box-<name>-2 …`; logs: `journalctl -u 'shipify-box-<name>*' -f`.
- **A task cut off mid-run** (a restart, a power cut): the watch starts it once more by itself,
  and any box carries it on. When that run is cut off too, the watch marks the task Stopped and
  tells you once; reply `continue`.
- **Run its setup again** only when the box says it can't do it alone (a box set up by 16 or
  older, a slot to register again, a sign-in), while no task runs: on the box, its `here.sh`
  command again; from a PC, `pnpm ship box add <user@host> --manage --yes`.
- **Start over,** when running it again doesn't fix something: [Starting over](#starting-over).
- **A new disk (an SSD), or a fresh OS:** [six steps](#a-new-disk-an-ssd-or-a-fresh-os).
- **Remove it:** [Taking Shipify off a machine](#taking-shipify-off-a-machine), or write a fresh
  OS.
- **Lost or stolen:** [security.md](security.md#if-something-leaks-or-a-box-is-lost).

## Starting over

A box is disposable: it keeps no task and no secret, so taking Shipify off it and setting it up
again loses nothing that isn't on GitHub. Tasks that come meanwhile wait in the queue. On the box,
while no task runs on it, one command (setup 10):

```sh
curl -fsSL https://github.com/<owner>/shipify-template/releases/latest/download/here.sh | bash -s -- --fresh --manage --name <name>
```

- **What it does:** both plans first (the purge's, then the setup's), one yes, then Shipify off
  the machine (its slots on GitHub, services, users, folders and rules, as `--remove --purge`),
  then the box set up again, with the same name and as many slots as it had (`--slots` to change
  it).
- **What stays:** the machine's own (automatic updates, SSH, zram, the watchdog, a Pi's radios
  off, Tailscale, Cockpit, the firewall), and anything else of yours on it. The slots' caches and images download again.
- **It refuses** while a slot runs a task, and on a machine that is another box.
- **If it stops,** the same command carries on: a purge that stopped is finished first.
- **Still wrong after it?** Write the OS fresh: [below](#a-new-disk-an-ssd-or-a-fresh-os).

## A new disk (an SSD), or a fresh OS

A box keeps nothing that isn't on GitHub, so a new disk is a fresh OS and the same one command.
About 30 minutes, with only your phone; tasks wait in the queue meanwhile. **The new disk starts
empty:** anything else of yours on the machine (a homelab's files and settings) is yours to copy
across. Keep the old disk as it is: you can read it later.

1. **Before:** wait until no task runs (`/ping`). In Tailscale's admin page, delete the old
   machine, so the new one gets the same name and Cockpit keeps its address.
2. **Write Ubuntu Server 24.04 LTS (64-bit) on the new disk** (a box on 26.04 moves to 24.04
   this way: [About the OS](#about-the-os)):
   - **From a PC:** Raspberry Pi Imager, as in [step 1](#1-write-the-os-on-the-pc), with the same
     hostname as before.
   - **On a Pi, with no PC:** plug the new disk into its other blue USB port, and, over SSH:
     ```sh
     lsblk -d -o NAME,SIZE,MODEL   # the new disk, by its size and model: for example sdb
     curl -fLO https://cdimage.ubuntu.com/releases/24.04/release/ubuntu-24.04.5-preinstalled-server-arm64+raspi.img.xz
     curl -fsSL https://cdimage.ubuntu.com/releases/24.04/release/SHA256SUMS | sha256sum -c --ignore-missing   # says OK
     xzcat ubuntu-24.04.5-preinstalled-server-arm64+raspi.img.xz | sudo dd of=/dev/sdX bs=4M conv=fsync status=progress
     sudo poweroff
     ```
     `sdX` is the new disk's name: `dd` erases the disk you name, so check it twice (never the one
     the Pi runs from). A newer 24.04.x image works the same.
3. **Start from it:** the old disk out, the new one in a blue USB 3 port, power on. Plug the old
   disk in again only once the Pi has started: both carry the same labels, and a Pi can start from
   either. (A Pi that started from an SD card before: [step 2](#2-start-it).)
4. **Sign in** from your phone: `ssh-keygen -R <address>` (the machine's key changed), then
   `ssh <user>@<address>`. With the image from the Pi, the user is `ubuntu` and the password
   `ubuntu`, and it asks for a new one at once; then `sudo hostnamectl set-hostname <name>`
   (cloud-init puts the image's name back at a restart until the next step's setup turns it off;
   `--name` keeps the box's name either way).
5. **The box again, in one command:**
   ```sh
   curl -fsSL https://github.com/<owner>/shipify-template/releases/latest/download/here.sh | bash -s -- --manage --replace --copy <owner>/shipify --name <name>
   ```
   `--replace` takes the old disk's place, with the same name and slots. Approve the code on your
   phone, say `yes`, give the password once, and sign in to Tailscale at the link it prints.
6. **Check it:** Tailscale's admin page → the machine → **Disable key expiry**; then `/ping`, and
   a task that runs a container.

**Which SSD:** a USB 3 SSD, or a SATA SSD in a USB 3 case, on a Pi 4; most work, and a few USB
cases don't ([tested ones](https://www.jeffgeerling.com/blog/2020/fastest-usb-storage-options-raspberry-pi/)).
It's for wear more than speed: a USB stick wears out under an OS that writes all day, and a Pi's
tests wait on its cores, not its disk. A Pi 5 takes an NVMe SSD too, and published benchmarks put
it at 2 to 3 times a Pi 4's speed.

## Taking Shipify off a machine

For a machine that stays in use: a Pi that keeps other work, a laptop you take back. Writing a fresh
OS does the same; nothing is lost either way, since a box holds nothing that isn't on GitHub.

1. **On the machine,** while no task runs on it, one command (setup 9):
   ```sh
   curl -fsSL https://github.com/<owner>/shipify-template/releases/latest/download/here.sh | bash -s -- --remove --purge
   ```
   (or, in a clone of your copy there, `pnpm ship box remove <name> --purge --yes`). GitHub forgets
   its slots, then `box/remove.sh` takes off, with sudo: its services, its users with their ID
   ranges, folders and processes (the containers' images too), the sudo rule, the update rule for
   the slots, the agents' network rules and `/opt/shipify`. Last, it checks nothing of the box is
   left, and says what is. It's safe to run again.
2. **A machine you can't reach any more:** from a PC, `pnpm ship box remove <name> --yes` (the
   box's name, not the SSH alias): GitHub forgets its slots. Write it a fresh OS when you have it
   back.
3. **The tools only Shipify used,** when nothing else on the machine needs them: Node and pnpm,
   gh, and the lab's Podman and its settings. shellcheck, fd and sqlite3 can stay.
   ```sh
   sudo rm -rf /opt/node
   sudo rm -f /usr/local/bin/{node,npm,npx,pnpm,pnpx}
   sudo apt purge -y gh && sudo apt autoremove -y
   sudo rm -f /etc/apt/sources.list.d/github-cli.list /etc/apt/keyrings/githubcli-archive-keyring.gpg
   sudo apt purge -y podman podman-docker podman-compose uidmap slirp4netns catatonit netavark aardvark-dns && sudo apt autoremove -y
   sudo rm -f /etc/containers/shipify-agents.conf /etc/containers/registries.conf.d/50-shipify.conf /etc/containers/nodocker
   ```
4. **What stays, as the machine's own:** automatic updates (with the restart from 04:30, the
   timer `shipify-restart`), Ubuntu's
   normal updates where setup added them (`/etc/apt/sources.list.d/shipify-updates.sources`), SSH
   by key only, zram, the watchdog, the journal's limit, cloud-init off, a Pi's radios off, and
   with `--manage` Tailscale, Cockpit, the firewall and avahi off. A Pi gets its radios back once
   you delete Shipify's lines at the end of `/boot/firmware/config.txt` (from its first comment to
   `# Shipify box setup: end.`), then a restart. A laptop you take
   back sleeps again with `sudo rm /etc/systemd/logind.conf.d/50-shipify-box.conf` and `sudo
   systemctl unmask sleep.target suspend.target hibernate.target hybrid-sleep.target
   suspend-then-hibernate.target`, then a restart. The watchdog, the journal's limit and
   cloud-init go back with `sudo rm /etc/systemd/system.conf.d/50-shipify-box.conf
   /etc/systemd/journald.conf.d/50-shipify-box.conf /etc/cloud/cloud-init.disabled`, then a
   restart.

## Managing it from a browser

With `--manage`, the box runs **Cockpit**: a terminal, its services, live logs, updates, restart,
CPU and disk.

- **Where:** `https://<hostname>.<your-tailnet>.ts.net` (`pnpm ship box list` shows it), from any
  device on your Tailscale. Sign in as your own user, not `shipify`.
- **Who can reach it:** only your devices: Cockpit listens on 127.0.0.1, shared over HTTPS by
  `tailscale serve`. The firewall lets in nothing but Tailscale, IPv4 and IPv6 alike (setup 13:
  no SSH from the home network, and ufw opens no port for Tailscale, which connects from its own
  outgoing traffic or else through its relays; where ufw's IPv6 was off, the setup turns it on).
  With `--lan-ssh <range>` (setup 17), SSH from that range of your home network comes in too, and
  nothing else of it. Going out stays open, as the runners need. Your own ufw rules stay, and the setup lists each
  one that lets something in (a VPS guide's `ufw allow OpenSSH`), with no "only" then: `sudo ufw
  delete <rule>` takes one out. `sudo ufw disable` undoes it all. Avahi (mDNS, `<name>.local`),
  which a Pi's image has, is off too, as ufw lets mDNS in by default, so the home network can't
  find the box by name (`sudo systemctl unmask avahi-daemon.socket avahi-daemon.service`, then a
  restart, undoes it).
- **No IP blocking needed:** fail2ban, CrowdSec or blocklists guard a port that must stay open to
  the internet. A box has none: nothing on the internet or your home network reaches any of its
  ports (with `--lan-ssh`, only your home network's SSH, which takes keys only), so there's
  nothing to block, and nothing more to install.
- **When Tailscale is down:** a keyboard and screen on the box (a VPS: its web console), then
  `sudo ufw disable`, or `sudo tailscale up` to sign in again.
- **A terminal without Cockpit:** Tailscale's admin page → Machines → the box → **SSH to machine**.
- **Keep it on your tailnet:** Tailscale's admin page → Machines → the box → **Disable key expiry**
  (otherwise it drops off after 180 days). Until you do, `box add` says so at its end, and
  `ship doctor` on the box (so the weekly clean-up) names it, with the date.
- **Or tag your boxes, once (optional):** a tagged machine's key never expires, so a new box needs
  no click. All of it is in Tailscale's admin page, nothing on the box:
  1. **Access controls:** add the tag, and an SSH rule for it (Tailscale's default SSH rule
     covers only your own, untagged machines):
     ```json
     "tagOwners": { "tag:shipify-box": ["autogroup:admin"] },
     "ssh": [
       { "action": "check", "src": ["autogroup:admin"], "dst": ["tag:shipify-box"], "users": ["autogroup:nonroot"] }
     ]
     ```
     Merge them into what's there: keep your own rules, and add the `ssh` entry to its list.
  2. **Machines:** the box → ⋯ → **Edit ACL tags** → `tag:shipify-box`. Its key expiry goes off
     by itself, and doctor stops naming it.

  A tagged machine belongs to the tag, not to you: `autogroup:self` rules no longer reach it, so
  check you can still `ssh` to it and open Cockpit before you tag the next one.
- **"Bad Origin" in Cockpit:** run the same command again (`here.sh --manage`, or `box add
  --manage`). It restarts Cockpit only when its settings change, so it works from Cockpit's own
  terminal too.
- **No NetworkManager:** Cockpit comes without what it recommends, so its Networking and Storage
  pages are missing: NetworkManager would take a laptop's Wi-Fi from Ubuntu Server's own settings.
  Its updates page is there.

## Using it anywhere

- **Any network works:** the box only connects out (GitHub, the agent's API, npm), and gets its
  address from the router (DHCP). Nothing on it names your router or an address of your network:
  the firewall lets in Tailscale's interface, not an address, and the agents' wall refuses every
  private range. So a new router, or another place, needs nothing from you on Ethernet: plug it
  in and power it on.
- **Wi-Fi:** the box joins only the networks set on it (in Imager, or later under
  `access-points:` in `/etc/netplan/50-cloud-init.yaml`). Add a new one before you move the box,
  while you can still reach it, with `sudo netplan try`: it goes back by itself unless you confirm,
  so a mistake can't cut you off. A network with a sign-in page (a hotel's, a café's) doesn't
  work: the box can't sign in. A phone's hotspot does. A Pi that was on a cable with no Wi-Fi
  network set has its Wi-Fi off (setup 27): add the network while it's still on the cable, run its
  setup again (the same `box add` or `here.sh` command), then restart it, and only then take the
  cable out.
- **After a move:** it starts as after a power cut. Its slots connect to GitHub again, and a slot
  that hangs starts again within about 15 minutes (setup 22). Tailscale connects again by itself,
  through its relays when a network blocks a direct path, so its name and Cockpit's address stay
  the same. `/ping` shows it's back. Off for more than 14 days, GitHub forgets its slots: run its
  setup again.
- **SSH from anywhere:** with `--manage`, `ssh <user>@<hostname>` over Tailscale, at home too:
  its home address takes no SSH (setup 13), unless `--lan-ssh <range>` (setup 17). An alias like
  `mybox` points at its Tailscale name, never at its home address, which a new router changes.
  `--lan-ssh` keeps the old network's range: on a new network, run the setup again with the new
  range, or without it on a network you share (an office).
- **Your own devices' keys expire too:** the box's key doesn't, once you disable its key expiry
  ([above](#managing-it-from-a-browser)), but a phone's or a laptop's expires after 180 days
  (Tailscale's default), and that device can't reach the box until you sign in again in its
  Tailscale app. Tailscale's admin page → Machines shows each one's expiry.

## About the OS

- **Ubuntu Server LTS only,** on every box: one OS, one setup, tested the same way.
  `box add` checks it first (24.04 or a newer LTS) and refuses any other.
- **24.04 for every new box,** a Pi above all: its standard updates run to May 2029, and to 2034
  with [Ubuntu Pro](https://ubuntu.com/pro), free for five personal machines. It's the Ubuntu the
  box's Docker image is built on and checked with at every release (x64 and arm64), and the one a
  Pi box ran longest: homepi, a Pi 4 on 24.04.5, came back by itself from every restart and every
  power cut. A Pi on 24.04 starts the way Ubuntu's Pi images long have, straight from
  `/boot/firmware`.
- **26.04 works, but not for a new Pi yet:** the setup takes its changes (setup 12 to 20: uutils
  core tools, sudo-rs, Podman 5's network, its kill, its initrd's own network), but on a Pi 4
  (workpi, November 2026) its new start, which tries each new kernel from `/boot/firmware/new`
  before keeping it in `current/`, didn't come back reliably: a start with no address, and starts
  that needed a power cycle. GitHub's own 26.04 machines are new too
  ([actions/runner-images](https://github.com/actions/runner-images/issues?q=is%3Aissue+is%3Aopen+26.04)).
  A box on 26.04 needs nothing now; to move it, write 24.04 fresh.
- **The same checks as CI:** CI runs on GitHub's `ubuntu-latest` (26.04), a box on 24.04: what a
  check runs is the same on both, pinned rather than taken from the OS: Node 26 (nodejs.org's,
  as `actions/setup-node` gives CI), pnpm and each project's packages from its lockfile,
  shellcheck 0.11.0 (setup 15), and Playwright's browsers, which it downloads for each version.
  So a PR a box checked passes CI too.
- **Not Raspberry Pi OS:** `make verify` starts Cloudflare's local runtime, which needs a
  kernel with 48-bit addresses; Raspberry Pi OS's has 39
  ([workerd #5013](https://github.com/cloudflare/workerd/issues/5013)), and Docker can't change
  that (a container uses the host's kernel). `ship doctor` checks it too.
- **To move a box to a newer LTS: write it fresh,** as for [a new disk](#a-new-disk-an-ssd-or-a-fresh-os)
  (a box holds nothing that isn't on GitHub), not `do-release-upgrade` in place: that takes hours
  on a Pi, can stop half done, and keeps what the old release left. A fresh disk leaves the old
  one as it was, to go back to. If you upgrade in place anyway, run the box's setup again after
  it (`ship doctor` says so too): Podman's network changed with 26.04. Going back to 24.04 is the
  same: write it fresh.

## When something's off

"Run it again" below means the box's own setup command: on the box, its `here.sh` command; from a
PC, `pnpm ship box add <user@host> --manage --yes`. Either works, while no task runs.

| You see | Do |
|---|---|
| a task gets no 👀 for minutes | no box is online: `/ping` in your chat (or `pnpm ship box list`), then turn one on. GitHub's queue starts the task when one is back |
| tasks wait with a box online | no online slot has the `sandbox` label (`box list` says "no sandbox"): run its setup again, while no task runs |
| the setup says none of its slots is online | `sudo systemctl status shipify-box-<name>` on it says why; then run it again |
| the setup waits at "Waiting for cache lock" | Ubuntu's own updates, after a first boot: it waits up to 20 minutes, then goes on. Stopped anyway (Ctrl-C, a lost session)? Run it again: it finishes the cut-off install first |
| `here.sh` stops at "Could not get lock … (unattended-upgr)" and "couldn't install libatomic1" | a `here.sh` from before 0.1.28, on a first boot: Ubuntu's own updates hold apt's lock. The newest one waits for them. With the older one: `sudo apt-get -o DPkg::Lock::Timeout=1200 install -y libatomic1`, then the same command again |
| the sandbox check says the agents can reach your network | their rules didn't load: `sudo systemctl status shipify-agents-net` says why; then run it again |
| `ship doctor` (or the clean-up) says the sandbox isn't right | it names the wall that's open. Run `box add` again: it sets the sandbox up and checks it |
| the sandbox check says an agent's commands can read its memory, or its login isn't on a pipe | both are Ubuntu's own settings, which `box add` leaves as they are: put `kernel.yama.ptrace_scope = 1` in `/etc/sysctl.d/10-ptrace.conf` and run `sudo sysctl --system`; `/bin/sh` must be dash (`ls -l /bin/sh`). Then `box add` again |
| `box add` stops at "Checking the sandbox" | the line above names the wall. The box stays online, but no task's agent starts on it until a setup passes (setup 14). Run it again; if it fails the same way, look at `/etc/sudoers.d/shipify-agents` and `ls -ld /home/shipify /srv/shipify-agent-*`. On WSL, "the agents can reach Windows": make the fix it prints in `/etc/wsl.conf` first ([This PC](#this-pc)) |
| `box add` says the machine runs another OS | write Ubuntu Server 24.04 LTS (64-bit) on it, then run it again |
| `box add` can't connect | it says why and prints the fix: `ssh-keygen -R <address>` after a reinstall, `ssh-copy-id` for a missing key; for a key with a passphrase, `eval "$(ssh-agent)" && ssh-add` first. A `--manage` box answers only over Tailscale (setup 13): the PC on your tailnet, and its alias's `HostName` the box's Tailscale name |
| doctor (or the clean-up) says the box's Tailscale key expires | Tailscale's admin page → Machines → the box → **Disable key expiry**, or [tag your boxes](#managing-it-from-a-browser). Already expired: a keyboard on it, then `sudo tailscale up` |
| `box add` on Ubuntu 26.04 stops at "Checking the sandbox": "a process outlived the box's kill" | a setup before 17: 26.04's `kill` read `kill -KILL -1` as no process (`failed to parse argument`), so it killed nothing. Setup 17 gives it `--`: the newest release's `here.sh`, then it passes. The line now ends with kill's own exit and words |
| doctor says "Pi bootloader is current" ✗: an update is out | when no task runs, in the box's terminal: `sudo rpi-eeprom-update -a`, then `sudo reboot` ([Looking after it](#looking-after-it)) |
| a Pi on Ubuntu 26.04 has no address after a start, or doesn't come back from a restart | power off and on once; for good, write Ubuntu Server 24.04 LTS fresh ([About the OS](#about-the-os)) |
| a Pi's USB SSD sometimes isn't found (at boot, or plugged into another computer) | the USB-SATA adapter or its cable, not the OS: try it on a PC a few times. When the adapter itself doesn't show up (`lsusb` on Linux, System Information → USB on a Mac), or comes up at USB 2 speed (480 Mbps), replace it; one that shows up every time but whose disk fails to read points at the SSD |
| a Pi's hostname comes back after a restart | cloud-init puts Imager's back until the setup turns it off (setup 17): rename in Imager, or run the setup ([step 1](#1-write-the-os-on-the-pc)) |
| a Pi stops at boot from a USB-SATA SSD, or `dmesg` shows `uas_eh_abort_handler` | the case fails with UAS: `usb-storage.quirks=<VID>:<PID>:u` at the start of `cmdline.txt` on the boot partition (`current/cmdline.txt` on 26.04) ([step 2](#2-start-it)) |
| `box health` says "under-voltage now" | the Pi's power supply gives too little: the official one, and no USB disk that draws more than the Pi can give (a powered hub, or a case with its own supply) |
| can't reach a `--manage` box at all (Tailscale down, or signed out) | a keyboard and screen on it (a VPS: its web console), then `sudo tailscale up`, or `sudo ufw disable` until it's back |
| this PC's box goes offline when you close WSL | the `.wslconfig` idle timeouts ([This PC](#this-pc)) |
| `ship doctor` says the kernel is 39-bit | write Ubuntu Server 24.04 LTS instead |
| offline after a power cut | wait a minute; then Cockpit, or `ssh` in and `sudo systemctl status shipify-box-<name>` |
| offline on GitHub while the machine is up (Cockpit or `ssh` answers) | its runners stopped hearing from GitHub: setup 22's check starts each slot again within 15 minutes (`journalctl -u shipify-slots-check` says so). Before setup 22, or sooner: `sudo systemctl restart 'shipify-box-*'` |
| a box's clean-up waits in the queue | its slots lack the `box-<name>` label: run `box add` again |
| a box vanished from `box list` | GitHub removes a runner that's been off 14 days: run its setup again, which registers its slots again |
| your chat says a box "couldn't update its own setup" | the reason is in that message (the setup's ✗ lines), the whole setup in the due run's log and in `/var/log/shipify-box-update.log` on the box. It tries again a day later; a fix on main reaches it then. To do it now, run it again |
| a run stops at its start: "On this box, box setup N's sandbox check failed …" | a setup on that box (its own update, or yours) found a wall open, so no agent runs there. Run it again: it names the wall; a setup that passes lets tasks run again. Then `continue` on the task |
| doctor says "version 16; the repo's is 17" and nothing changes, or your chat says a box "can't update its own setup … refuses GitHub's new token format" | a box set up by 16 or older has no update of its own that works: run it again once, and it applies every newer setup by itself after that |
