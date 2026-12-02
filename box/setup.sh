#!/usr/bin/env bash
# Shipify box setup (docs/box-setup.md): makes an Ubuntu LTS machine (24.04 on, which `box add`
# checks first) a box that runs tasks.
# `pnpm ship box add <user@host>` copies this here and runs it with sudo. Safe to run again.
#   $1  a file with RUNNER_URL, RUNNER_NAME, RUNNER_LABELS, RUNNER_SLOTS and RUNNER_TOKENS (one
#       registration token per slot), deleted once read
#   $2  the stacks' doctor checks, one per line: name<TAB>check<TAB>fix (fixes run as root)
#   $3  the slots' systemd unit, rendered by `ship box add` (the same definition as every box's),
#       with @SLOT_NAME@ and @SLOT_DIR@ for each slot's
#   $4  box/update.sh, the box's own setup update (setup 14)
# What it installs: git, make, gh, Node 26 and pnpm (through npm), shellcheck, fd and sqlite3, the
# updates waiting now and automatic updates (Ubuntu's security and normal ones, gh's and Tailscale's
# too, restarting from 04:30 when one needs it, once no slot runs a task), no sleep, a hardware
# watchdog, logs kept small, an initrd with no network of its own, what each stack needs, the user
# "shipify" (no sudo)
# and the box's slots as that user's services (ADR 0020): one GitHub runner each, all labelled
# shipify-box and box-<name>, each running what the queue hands it, one task at a time (ADR 0019).
# The sandbox (setup 5, ADR 0031): each slot's agent runs as a user of its own, shipify-agent-<k>,
# which can't read the runner's home (0700), what its services write (UMask=0077), or another
# slot's runs (/srv/shipify-agent-<k>); one sudo rule lets the runner run commands as them, and
# as no one else.
# The lab (setup 8, ADR 0064): containers for each slot's agent, rootless Podman as its own user,
# with a range of IDs of its own, `docker` and `docker compose`; no Docker Engine, no root daemon,
# no docker group and no socket.
# Setup 9: the agents (and their containers) reach the internet, never a private network (your
# home network, the tailnet); it waits out Ubuntu's own updates after a first boot, finishes an
# install a cut-off run left, and registers again a slot GitHub deleted; the updates waiting now
# come once the slots are registered, and --manage once the sandbox checks out.
# Setup 10: each slot's kept folders (cache, data) are its agent's own group, with no setgid, so its
# containers start (and what setup 8 and 9 left there is mended); each slot's container store is
# checked; no agent reaches this machine's SSH or Cockpit on 127.0.0.1. When containers don't work,
# the setup ends with exit 3 and says why: the box works and gets its label, and box add says so.
# Setup 11: each slot's folder is 2711, so a container never takes its setgid away; the agents'
# network rules leave the machine's own packets alone (a ping's reply, IPv6's neighbour discovery),
# and let the agents reach no IPv6 address but ::1 (a home network's IPv6 addresses are public).
# A check at the end proves it; `ship box add` then labels the slots `sandbox`, for run jobs.
# Setup 12: Ubuntu 26.04 LTS as well as 24.04: the agents' containers reach the network the same
# way on both (slirp4netns), where 26.04's Podman 5 would take pasta, which isn't installed. A
# stack's tool that doesn't install is said, and the setup goes on without it.
# Setup 13: with --manage, nothing comes in but through Tailscale: the SSH from the machine's own
# network and Tailscale's open port that older setups let in are taken out, and avahi (mDNS) is off.
# The firewall comes right after Tailscale's sign-in, before Cockpit; the setup is recorded as done
# only once --manage finishes, else it ends with exit 4, and ship doctor names the box.
# Setup 14: a box applies main's newer setup by itself. It keeps its settings (no keys) in
# /etc/shipify/box.env and installs box/update.sh as /usr/local/sbin/shipify-box-update, which one
# more sudo line lets the runner start as root: root downloads main's setup itself and runs it with
# SHIPIFY_REFRESH=1 (the slots' services and registrations as they are, no updates waiting, no
# sign-in waited for). Root runs the runner's dependencies' installer from its own copy, never the
# runner's folder. A sandbox check that fails leaves /etc/shipify/sandbox-open: no task's agent
# starts until a setup passes it.
# Setup 15: shellcheck 0.11.0, the one Shipify's CI checks with, so a PR that passes this box's
# checks passes CI too (Ubuntu 24.04's is 0.9.0). Its own release, checked against its checksum, in
# /usr/local/bin; Ubuntu's package, which setup 7 to 14 installed, stays in /usr/bin, unused.
# Setup 16 (ADR 0077): the look server's user, shipify-look, a system user with no home, shell or
# ID range, never in the runner's group, which the runner's sudo rule names beside the agents: a
# run's look server holds the tools' look keys as that user, so no agent holds them. The agents'
# network rules cover it too, and the check at the end proves the runner starts it and it can't
# read the runner's folders.
# Setup 17: boxes on Ubuntu 26.04 pass the sandbox check, and every box updates itself again and
# looks after itself. The kill of every process takes `--` before -1 (26.04's kill read `-KILL -1`
# as no process, so it killed nothing). The box's own update takes GitHub's stateless tokens
# (ghs_<app ID>_<a JWT>, since 2026-04-27), which setup 14 to 16 refused: such a box needs its
# here.sh once. Automatic updates take Ubuntu's normal updates too; systemd's hardware watchdog
# restarts a machine that hangs for 30 seconds; the journal keeps 200 MB at most; cloud-init is
# off once the setup passes, so it no longer puts back the hostname, /etc/hosts or the network at
# each boot. With --manage, --lan-ssh <range> keeps SSH open to your own network (a box with no
# keyboard); without it, nothing comes in but through Tailscale, as before.
# Setup 18: Node 26, the LTS (supported to 2029-04-30), in place of Node 22. Node 26 has no
# corepack: pnpm comes from npm, at the version Shipify pins, and runs the version each project pins
# by itself, as corepack did. Corepack's links in /usr/local/bin and the runner's corepack cache
# are removed.
# Setup 19: the runner's own cache of actions, so "Set up job" copies each action the box's
# workflows pin instead of downloading it again in every job (about 3 s of its 6 s on a Pi). A
# folder only the runner writes, /home/shipify/action-archives, named in each slot's .env
# (ACTIONS_RUNNER_ACTION_ARCHIVE_CACHE); the due run fills it and the weekly clean-up removes what
# no workflow pins any more. A slot takes it at its next start.
# Setup 20: a box on Ubuntu 26.04 (a Pi, a PC or a VM) starts with one network, netplan's. Its
# initrd (dracut) ran a network of its own, which left a DHCP setting for every link beside
# netplan's, and a start could come up with no address. Where the root is on the machine's own
# disk, /etc/dracut.conf.d leaves out the one module that brought it in, and the initrd is made
# again, which the next restart takes (a Pi tries it first, and keeps the one before if it fails).
# Setup 21: the restart an update asks for (a new kernel) waits for the slots: from 04:30, every 10
# minutes until 06:50, once no slot runs a task (a timer, shipify-box-restart), in place of
# unattended-upgrades' restart at 04:30, which cut a task off whatever ran. Ubuntu 24.04 LTS is the
# OS a new box gets: on a Pi 4, 26.04's start didn't come back reliably (docs/box-setup.md).
# Setup 22: a slot whose runner stopped hearing from GitHub starts again: every 5 minutes, one that
# has received nothing for 10 minutes, with no job running, restarts (shipify-slots-check). After a
# power cut, workpi's runners hung silently with the Pi and its network fine, until a power cycle.
# The restart's units are shipify-restart, never shipify-box-*, a slot's name everywhere: setup
# 21's shipify-box-restart showed in box health as a slot not running, and stopped box remove.
# Setup 23: a memory kill stops one process, never its slot: OOMPolicy=continue on each slot (a
# drop-in for shipify-box-*, taken with no slot restarted), so the kernel's OOM killer no longer
# takes a slot's runner and its run down with the process it picks.
# Setup 24 (ADR 0083): the setup is in three layers: base (packages, Node, the OS's own settings),
# sandbox (the agents' users, the look server's user, the sudo rule, the network wall and the
# check) and box (the runners and their services, the lab, its own updates, --manage). A box runs
# them all, as before. On GitHub's machine, for one backup run while no box is online,
# SHIPIFY_LAYER=node installs the base layer's Node and pnpm alone, and SHIPIFY_LAYER=sandbox runs
# the sandbox layer alone: one slot, the job's own user as the runner. There it also closes what
# GitHub's image leaves open to every user (/opt, /usr/share, /usr/local/bin…), so no agent changes
# what the job runs after it, and proves it. The agents' network wall also refuses Azure's host
# address, 168.63.129.16 (its DNS stays open), and the check also proves that no agent uses sudo or
# is in a group that gives the machine (docker, adm…).
# Setup 25: on GitHub's machine only, the sandbox check reads the disk's folders many at once before
# its walk of the disk, which took about a minute and a half of each backup run (task #868). A box
# runs nothing new.
# Setup 26 (ADR 0084): on GitHub's machine, the agents and the look server see the disk read-only,
# but for their home, /tmp and /var/tmp, through the view (/etc/shipify/view), which the sandbox
# layer writes and the CLI starts them through. The walk that closed every file open to every user,
# and setup 25's read before it, are gone: about a minute of each backup run. On every machine, the
# check also proves that no agent nor the look server can change /opt, the tools, /usr/local/bin or
# git's templates, that each agent can write its own folder and /tmp, and that none is in the disk
# group. A box changes nothing else.
# Setup 27: a Pi's radios off while the box doesn't use them: its Bluetooth always (no box uses it),
# and its Wi-Fi while no Wi-Fi link is up and no Wi-Fi network is set (a box on a cable). The Pi's
# firmware turns them off from the next restart (disable-bt and disable-wifi, in Shipify's lines at
# the end of /boot/firmware/config.txt), so less draws power and nothing reaches the box over the
# air. Any other machine changes nothing.
# Running it again updates Node to the newest 26.x, and adds or removes slots to match
# RUNNER_SLOTS.
# SSH takes keys only, never passwords, once the account running this has a key; with
# SHIPIFY_HERE=1 (`box add` with no target: the PC you run it from) SSH and its power settings stay
# as they are, unless SHIPIFY_MANAGE=1. With SHIPIFY_MANAGE=1 in the settings file
# (`box add --manage`, over SSH or on the machine itself): it never sleeps, Tailscale, Cockpit
# reachable only through it, and a firewall that lets in only Tailscale (and SSH from the range in
# SHIPIFY_LAN_SSH, `--lan-ssh <range>`).
# In Docker (ADR 0056): SHIPIFY_IMAGE=1 builds the image (box/Dockerfile): the installs alone, with
# no settings file, then stops. SHIPIFY_CONTAINER=1 (`box add --container`, at `register`) skips
# the installs the image has, SSH, the OS's updates (a new image is the update) and the services
# (box/container.sh runs the slots), and does the rest: the users, the sudo rule, the runners and
# the sandbox check.
set -euo pipefail

# What this script gives a box. Bump it when a change here should reach boxes already set up:
# `ship doctor` (and so the weekly clean-up, on the status issue) names a box set up by an older
# one, and running `ship box add` again brings it up to date (ADR 0017).
SETUP_VERSION=27

[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
export NPM_CONFIG_UPDATE_NOTIFIER=false
IMAGE=${SHIPIFY_IMAGE:-}
ENV_FILE=${1:-}
PREP=${2:-}
UNIT_FILE=${3:-}
UPDATE_FILE=${4:-}
# The layers (setup 24, ADR 0083). On GitHub's machine (task.yml's backup run, and CI's check of
# it), one part alone: LAYER=node, the base layer's Node and pnpm, for the job and its agent; or
# ALONE, the sandbox layer alone. That machine is the job's alone, and GitHub deletes it after the
# job: it takes no settings file, has one slot, and its runner is the user that ran sudo.
LAYER=${SHIPIFY_LAYER:-}
ALONE=""
case "$LAYER" in
  "" | node) ;;
  sandbox) ALONE=1 ;;
  *) echo "SHIPIFY_LAYER is node or sandbox, or not set for every layer, not ${LAYER}."; exit 1 ;;
esac
# Left while the sandbox isn't proved (setup 14): no task's agent starts until a setup passes the
# check (lib/sandbox.ts). The sandbox layer alone writes it as it starts, so a layer cut off half
# way leaves it too.
SANDBOX_OPEN=/etc/shipify/sandbox-open
if [ -z "$IMAGE$LAYER" ]; then
  [ -n "$ENV_FILE" ] || { echo "Usage: setup.sh <settings> [<prep>] [<unit>] (pnpm ship box add runs it)."; exit 1; }
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  rm -f "$ENV_FILE"
fi
CONTAINER=${SHIPIFY_CONTAINER:-}
# Setup 14: run by the box's own update (box/update.sh), with the settings it kept. You set it up
# with sudo, as SUDO_USER: an update keeps SSH's keys and words as yours.
REFRESH=${SHIPIFY_REFRESH:-}
[ -z "$REFRESH" ] || SUDO_USER=${SHIPIFY_ADMIN:-}
command -v apt-get >/dev/null || { echo "This needs Debian or Ubuntu (apt)."; exit 1; }
case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64) ARCH=arm64 ;;
  *) echo "A box needs a 64-bit OS (x86_64 or aarch64), not $(uname -m)."; exit 1 ;;
esac
say() { printf '\n== %s\n' "$*"; }
# put_file <file> <path>: the file in place, when it differs from what's there. Says whether it did.
put_file() {
  cmp -s "$1" "$2" && return 1
  install -D -m 644 "$1" "$2"
}
# This run's own temporary folder, only root's, gone when it ends: nothing goes to a shared /tmp
# name that another user (an agent's) could have made first.
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export DEBIAN_FRONTEND=noninteractive
# Right after a first boot, Ubuntu's own daily updates hold apt's lock for minutes. Every apt here
# waits for them (up to 20 minutes) instead of failing, and so does each apt in what this runs (a
# stack's fix, the runner's dependencies, Tailscale's installer): apt reads the file APT_CONFIG
# names, then its own. Every download the same way: tried again, and stopped when it stalls (curl
# reads CURL_HOME's .curlrc).
printf 'DPkg::Lock::Timeout "1200";\n' > "$WORK/apt.conf"
export APT_CONFIG="$WORK/apt.conf"
printf '%s\n' "retry = 3" "retry-delay = 5" "connect-timeout = 30" "speed-limit = 1000" "speed-time = 60" > "$WORK/.curlrc"
export CURL_HOME="$WORK"
apt_get() { apt-get "$@"; }
# apt_update: apt's lists. apt-get update doesn't wait for their lock by itself: tried again while
# another apt holds it, for up to 10 minutes.
apt_update() {
  local i
  for i in $(seq 1 20); do
    apt_get update -q && return 0
    [ "$i" = 20 ] || { echo "  apt's lists didn't update (another apt may hold them): again in 30 seconds"; sleep 30; }
  done
  return 1
}

# Shipify's Node major (cli/lib/node-support.ts, which tests/node.test.ts holds this to):
# nodejs.org's newest release of it, checked against its checksum. Node has no corepack from 25 on:
# pnpm comes from npm, at the version Shipify's package.json pins, and runs the version each
# project pins by itself. A new version of either is a PR that says so.
NODE=26
PNPM=12.6.0
node_and_pnpm() {
  local base file want b
  say "Node $NODE (the newest $NODE.x) and pnpm $PNPM"
  base=https://nodejs.org/dist/latest-v$NODE.x
  file=$(curl -fsSL "$base/SHASUMS256.txt" | grep -oE "node-v$NODE\.[0-9.]+-linux-${ARCH}\.tar\.xz" | head -n 1)
  want=${file#node-}
  want=${want%%-linux-*}
  if [ "$(node --version 2>/dev/null || true)" != "$want" ]; then
    curl -fsSL -o "$WORK/$file" "$base/$file"
    (cd "$WORK" && curl -fsSL "$base/SHASUMS256.txt" | grep " $file\$" | sha256sum -c -)
    rm -rf /opt/node && mkdir -p /opt/node
    tar -xJf "$WORK/$file" -C /opt/node --strip-components 1
    rm -f "$WORK/$file"
    for b in node npm npx; do ln -sf "/opt/node/bin/$b" "/usr/local/bin/$b"; done
  fi
  # From root's own folder, its download cache in it: npm runs pnpm's install script (which puts its
  # binary in place) as root.
  if [ "$(/opt/node/bin/pnpm --version 2>/dev/null || true)" != "$PNPM" ]; then
    (cd "$WORK" && npm install -g --silent --no-audit --no-fund --cache "$WORK/npm" --prefix /opt/node "pnpm@$PNPM")
  fi
  for b in pnpm pnpx; do ln -sf "/opt/node/bin/$b" "/usr/local/bin/$b"; done
}
# On GitHub's machine (setup 24), the base layer's Node and pnpm alone: the job's steps and its
# agent run them from /usr/local/bin, as on a box, in place of the image's own.
if [ "$LAYER" = node ]; then
  node_and_pnpm
  echo "  $(node --version), pnpm $(pnpm --version)"
  exit 0
fi

# ---------------------------------------------------------------- the base layer (a box's alone)
# GitHub's machine has its own image: Node and pnpm come from LAYER=node (above), and the rest of
# this layer is the OS's own settings, which a machine that lives for one job doesn't need.
if [ -z "$ALONE" ]; then
if [ -z "$CONTAINER" ]; then
say "System packages"
# A run cut off mid-install (Ctrl-C, a lost session) leaves dpkg half done, and apt refuses until
# that's finished: finished first, so running this again always works.
if [ -n "$(dpkg --audit 2>/dev/null)" ]; then
  echo "  finishing what a run cut off left half installed (dpkg --configure -a)"
  dpkg --configure -a || true
fi
# libatomic1: Node 26 needs it (setup 18), and a minimal Ubuntu has none.
apt_update
apt_get install -y -q git make curl ca-certificates tar xz-utils libatomic1 build-essential jq unattended-upgrades tmux sudo procps
# The image's init: it runs the slots and passes docker stop on to them (box/container.sh).
[ -z "$IMAGE" ] || apt_get install -y -q tini
if ! command -v gh >/dev/null; then
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
  chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list
  apt_update
  apt_get install -y -q gh
fi

# Tools an agent reaches for (setup 7). fd comes from Ubuntu's universe, which a trimmed install may
# leave off: the box works without these tools, so they never fail the setup.
say "shellcheck, fd and sqlite3"
if apt_get install -y -q fd-find sqlite3; then
  # Ubuntu names fd's program fdfind: `fd` for every user too, unless the machine has one.
  if [ -x /usr/bin/fdfind ] && ! command -v fd >/dev/null; then ln -sf /usr/bin/fdfind /usr/local/bin/fd; fi
  echo "  fd and sqlite3: done"
else
  echo "  skipped: fd and sqlite3 didn't install (fd needs Ubuntu's universe: sudo add-apt-repository universe, then box add again)"
fi
# The shellcheck Shipify's CI checks with (Ubuntu 26.04's, on GitHub's machines), not this Ubuntu's,
# so a PR this box checked passes CI too (setup 15). Its own release, checked against its checksum;
# a new version is a PR that says so.
SHELLCHECK=0.11.0
file="shellcheck-v$SHELLCHECK.linux.$(uname -m).tar.xz"
case "$ARCH" in
  x64) sum=8c3be12b05d5c177a04c29e3c78ce89ac86f1595681cab149b65b97c4e227198 ;;
  arm64) sum=12b331c1d2db6b9eb13cfca64306b1b157a86eb69db83023e261eaa7e7c14588 ;;
esac
if [ "$(/usr/local/bin/shellcheck --version 2>/dev/null | sed -n 's/^version: //p')" = "$SHELLCHECK" ] || {
  curl -fsSL -o "$WORK/$file" "https://github.com/koalaman/shellcheck/releases/download/v$SHELLCHECK/$file" \
    && echo "$sum  $WORK/$file" | sha256sum -c --quiet - \
    && tar -xJf "$WORK/$file" -C "$WORK" "shellcheck-v$SHELLCHECK/shellcheck" \
    && install -m 0755 "$WORK/shellcheck-v$SHELLCHECK/shellcheck" /usr/local/bin/shellcheck
}; then
  echo "  shellcheck $SHELLCHECK: done"
else
  echo "  skipped: shellcheck $SHELLCHECK didn't install (above); the setup's next run tries again"
fi
rm -rf "$WORK/shellcheck-v$SHELLCHECK"
rm -f "$WORK/$file"

node_and_pnpm
# What setup 17 and before left: corepack's links (yarn's too) and the runner's corepack cache.
rm -f /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
rm -rf /home/shipify/.cache/node/corepack
echo "  $(node --version), pnpm $(pnpm --version)"
fi

if [ -z "$IMAGE$CONTAINER" ]; then
say "Automatic updates"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
# Ubuntu's security updates (its own setting), and its normal ones (setup 17: bug fixes, as
# Podman's), which nobody would install by hand on a box. gh and Tailscale come from their own apt
# sources, which Ubuntu's updates leave out, and Cockpit (--manage) from Ubuntu's backports: only
# what's installed from there takes its updates. Kernel fixes need a restart: the box's own, below,
# not unattended-upgrades', which restarts at its time whatever runs.
cat > /etc/apt/apt.conf.d/52shipify-updates <<'CONF'
Unattended-Upgrade::Allowed-Origins { "${distro_id}:${distro_codename}-updates"; };
Unattended-Upgrade::Origins-Pattern { "origin=gh"; "origin=Tailscale"; "origin=Ubuntu,archive=${distro_codename}-backports"; };
Unattended-Upgrade::Automatic-Reboot "false";
CONF
# The restart an update asks for (setup 21): from 04:30, once no slot runs a task, never in the
# middle of one. A timer tries every 10 minutes until 06:50; a task that outlasts that, the next
# night. It runs nothing the runner or an agent can write, and takes no setting from them. It stays
# with the machine's own updates when Shipify goes (box/remove.sh), and then restarts as Ubuntu's
# would: with no runner's user, nothing runs a task.
RESTART_SH=/usr/local/sbin/shipify-box-restart
cat > "$WORK/restart.sh" <<'SH'
#!/bin/sh
# Written by Shipify box setup (docs/box-setup.md): the restart an update asks for, once no slot runs a task.
[ -e /var/run/reboot-required ] || exit 0
if id shipify >/dev/null 2>&1 && pgrep -u shipify -f 'bin/Runner\.Worker' >/dev/null; then
  echo "An update needs a restart, and a slot runs a task: the next try is in 10 minutes."
  exit 0
fi
echo "Restarting for an update ($(tr '\n' ' ' 2>/dev/null </var/run/reboot-required.pkgs))."
exec systemctl reboot
SH
cmp -s "$WORK/restart.sh" "$RESTART_SH" || install -m 0755 "$WORK/restart.sh" "$RESTART_SH"
if [ -d /run/systemd/system ]; then
  # Setup 22: its units are shipify-restart, never shipify-box-*, which is a slot's name everywhere
  # (box health, box remove, the box's own update). Setup 21's go.
  if [ -e /etc/systemd/system/shipify-box-restart.timer ]; then
    systemctl disable --now -q shipify-box-restart.timer 2>/dev/null || true
    rm -f /etc/systemd/system/shipify-box-restart.timer /etc/systemd/system/shipify-box-restart.service
    systemctl daemon-reload
  fi
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): the restart an update asks for." \
    "[Unit]" "Description=Shipify box: the restart an update asks for, once no slot runs a task" \
    "[Service]" "Type=oneshot" "ExecStart=$RESTART_SH" > "$WORK/restart.service"
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): tries from 04:30, every 10 minutes until 06:50." \
    "[Unit]" "Description=Shipify box: the restart an update asks for, from 04:30" \
    "[Timer]" "OnCalendar=*-*-* 04:30/10:00" "OnCalendar=*-*-* 05,06:00/10:00" "[Install]" "WantedBy=timers.target" > "$WORK/restart.timer"
  changed=""
  put_file "$WORK/restart.service" /etc/systemd/system/shipify-restart.service && changed=1
  put_file "$WORK/restart.timer" /etc/systemd/system/shipify-restart.timer && changed=1
  [ -z "$changed" ] || systemctl daemon-reload
  systemctl enable -q --now shipify-restart.timer
fi
echo "  on: security and normal updates every day; a restart one asks for from 04:30, once no slot runs a task (the updates waiting now come once the slots are registered)"

# After an update, needrestart restarts the services whose libraries changed (Ubuntu's apt hook,
# in its automatic mode). Never a slot's: that would stop its task. A slot takes a new library at
# its next start (box add again, or the restart a kernel update brings, from 04:30).
say "Updates leave the slots running"
install -d -m 755 /etc/needrestart/conf.d
printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): an update never restarts a slot mid-task." \
  '$nrconf{override_rc}{qr(^shipify-box-)} = 0;' > /etc/needrestart/conf.d/50-shipify-box.conf
echo "  done: needrestart leaves shipify-box-* as they are"

# A box never sleeps: the same on every machine, so a laptop with its lid closed is a box like a Pi
# or a VPS, where nothing changes. The lid does nothing, and the sleep states are masked, so no
# lid, key or idle timer stops a task. logind takes the setting on a reload, which keeps every
# session. This PC keeps its own, as it keeps its SSH, unless it's set up with --manage: then it's
# a box you keep, the same as one set up over SSH.
say "Never sleeps"
LOGIND_DROPIN=/etc/systemd/logind.conf.d/50-shipify-box.conf
if [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; then
  echo "  skipped: this is the PC you set it up from (no --manage), so its power settings stay as they are"
elif [ ! -d /run/systemd/system ]; then
  echo "  skipped: systemd isn't running here"
else
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): a box never sleeps." \
    "[Login]" "HandleLidSwitch=ignore" "HandleLidSwitchExternalPower=ignore" "HandleLidSwitchDocked=ignore" > "$WORK/logind.conf"
  if ! cmp -s "$WORK/logind.conf" "$LOGIND_DROPIN"; then
    install -D -m 644 "$WORK/logind.conf" "$LOGIND_DROPIN"
    systemctl reload systemd-logind 2>/dev/null || echo "  logind takes the lid setting at the next restart"
  fi
  if systemctl mask -q sleep.target suspend.target hibernate.target hybrid-sleep.target suspend-then-hibernate.target; then
    echo "  done: the lid does nothing, and sleep is off"
  else
    echo "  the lid does nothing, but sleep isn't off (systemctl mask failed, above); the box works as before"
  fi
fi

# A box that hangs restarts by itself, and its logs stay small (setup 17). systemd's watchdog: when
# the kernel or systemd stops for 30 seconds, the hardware's own timer restarts the machine (a Pi
# has one; a machine without one, as most VPSs, is as before), and a restart that hangs is forced
# after 2 minutes. The journal keeps 200 MB at most, so logs never fill a small disk. systemd takes
# both without a restart. This PC keeps its own, as it keeps its power settings.
say "Restarts when it hangs, and keeps its logs small"
WATCHDOG_DROPIN=/etc/systemd/system.conf.d/50-shipify-box.conf
JOURNALD_DROPIN=/etc/systemd/journald.conf.d/50-shipify-box.conf
if [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; then
  echo "  skipped: this is the PC you set it up from (no --manage), so its watchdog and logs stay as they are"
elif [ ! -d /run/systemd/system ]; then
  echo "  skipped: systemd isn't running here"
else
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): a box that hangs restarts by itself." \
    "[Manager]" "RuntimeWatchdogSec=30s" "RebootWatchdogSec=2min" > "$WORK/watchdog.conf"
  if put_file "$WORK/watchdog.conf" "$WATCHDOG_DROPIN"; then systemctl daemon-reload; fi
  if [ "$(cat /sys/class/watchdog/watchdog0/state 2>/dev/null)" = active ]; then
    echo "  watchdog: on, the hardware restarts this machine when it hangs for 30 seconds"
  elif [ -e /dev/watchdog0 ]; then
    echo "  watchdog: set, on from the next restart"
  else
    echo "  watchdog: set, but this machine has no hardware watchdog, so a hang still waits for you"
  fi
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): logs never fill a small disk." \
    "[Journal]" "SystemMaxUse=200M" > "$WORK/journald.conf"
  if put_file "$WORK/journald.conf" "$JOURNALD_DROPIN"; then systemctl restart systemd-journald || true; fi
  echo "  logs: 200 MB at most"
fi

# One network at each start, netplan's (setup 20): a Pi, a PC or a VM on Ubuntu 26.04. Its initrd,
# which dracut makes, started systemd-networkd itself and left
# /run/systemd/network/zzzz-dracut-default.network (DHCP on every link) beside netplan's file: a
# known clash, and a start could come up with no address, which no watchdog sees. One module brings
# it in: dyn-netconf (cloud-initramfs-dyn-netconf, which ubuntu-server installs), whose dracut
# module has no check, so it's always in, and needs systemd-networkd. A root on the machine's own
# disk needs no network before it's mounted, so dracut leaves that module out; a root that does
# (iSCSI, NFS) keeps its network through its own modules. The setting stays, so every kernel
# update's initrd is the same. The initrd the next start takes (/boot/initrd.img) is made again
# while it still has the module, as a kernel update makes it: update-initramfs (on a Pi, its
# flash-kernel writes it to /boot/firmware/new, which the next restart tries, the Pi starting
# twice, and keeps only once it starts, else it starts from current/ as before). So each run looks
# at the initrd itself: one that wasn't made (a full disk, a cut-off run) is made at the next run.
# This PC keeps its own, as it keeps its watchdog.
# local_root: the root is on the machine's own disk (an SD card, an SSD, a VM's disk): a block
# device, and no network root, nor a network for the initrd, on the kernel's command line.
local_root() {
  case "$(findmnt -no SOURCE / 2>/dev/null)" in /dev/*) ;; *) return 1 ;; esac
  ! grep -qE '(^| )((ip|netroot|nfsroot)=|rd\.neednet=1|rd\.(iscsi|nvmf)\.)' /proc/cmdline
}
DRACUT_DROPIN=/etc/dracut.conf.d/50-shipify-box.conf
say "One network at each start: none in the initrd"
if [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; then
  echo "  skipped: this is the PC you set it up from (no --manage), so its start stays as it is"
elif ! command -v dracut >/dev/null || [ ! -e /boot/initrd.img ]; then
  echo "  skipped: dracut doesn't make this machine's initrd (Ubuntu 26.04's does), so it has no such network"
elif ! local_root; then
  echo "  skipped: this machine's root is reached over the network, so its initrd keeps its network"
else
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): no network in the initrd, as the root is on this machine's own disk." \
    'omit_dracutmodules+=" dyn-netconf "' > "$WORK/dracut.conf"
  put_file "$WORK/dracut.conf" "$DRACUT_DROPIN" || true
  # Its list of dracut's modules, read whole (a pipe into grep -q could cut lsinitrd off).
  mods=$(lsinitrd --mod /boot/initrd.img 2>/dev/null || true)
  made=1
  if grep -qx dyn-netconf <<<"$mods"; then
    echo "  making its initrd again, with no network (a minute or two)"
    update-initramfs -u >"$WORK/initrd.log" 2>&1 || made=""
  fi
  if [ -z "$made" ]; then
    tail -n 20 "$WORK/initrd.log"
    echo "  skipped: its initrd wasn't made again (above); the setting stays, so the next kernel update makes it so, and the setup's next run tries again"
  elif [ -e /run/systemd/network/zzzz-dracut-default.network ]; then
    echo "  set: from the next restart (a Pi starts twice: it tries the new initrd, and keeps the one before if that fails)"
  else
    echo "  on: its initrd has no network of its own, so the network comes up once, as netplan says"
  fi
fi
fi

# Swap in memory, compressed (ADR 0061): when tasks overlap and memory runs short, they slow down
# instead of being killed. Only where there's no swap of its own (WSL and a VPS with a swap file
# keep theirs), never a swap file on the disk, and never a reason for the setup to fail.
if [ -z "$IMAGE$CONTAINER" ]; then
say "Swap in memory (zram)"
ZRAM_CONF=/etc/systemd/zram-generator.conf
ZRAM_SYSCTL=/etc/sysctl.d/90-shipify-zram.conf
other=$(swapon --show=NAME --noheadings 2>/dev/null | grep -v '^/dev/zram' || true)
# Ubuntu's installer puts a swap file on the disk (a laptop's, a PC's): a box you keep gets swap in
# memory instead, as a Pi does, once the file is off (a fresh install holds next to nothing in it).
# This PC without --manage keeps its own, as it keeps its power settings.
if [ "$other" = /swap.img ] && ! { [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; } &&
  swapoff /swap.img 2>/dev/null; then
  sed -i '\|^/swap\.img[[:space:]]|d' /etc/fstab
  rm -f /swap.img
  echo "  the installer's swap file on the disk (/swap.img) is off and gone"
  other=""
fi
if [ -n "$other" ]; then
  echo "  skipped: this box has swap of its own ($(echo "$other" | tr '\n' ' ' | sed 's/ $//'))"
elif [ ! -d /run/systemd/system ]; then
  echo "  skipped: systemd isn't running here"
elif ! modinfo zram >/dev/null 2>&1; then
  echo "  skipped: this kernel has no zram; tasks that overlap may be killed when memory runs short (fewer slots, or swap, fixes it)"
elif ! apt_get install -y -q systemd-zram-generator >/dev/null 2>&1; then
  echo "  skipped: systemd-zram-generator didn't install (the box works as before)"
else
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md, ADR 0061): swap in memory, compressed." \
    "[zram0]" "zram-size = min(ram / 2, 8192)" "compression-algorithm = zstd" > "$WORK/zram.conf"
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md, ADR 0061): settings for swap in memory." \
    "vm.swappiness = 180" "vm.page-cluster = 0" > "$ZRAM_SYSCTL"
  sysctl -q -p "$ZRAM_SYSCTL" || true
  if ! cmp -s "$WORK/zram.conf" "$ZRAM_CONF"; then
    install -m 644 "$WORK/zram.conf" "$ZRAM_CONF"
    systemctl daemon-reload
    systemctl restart systemd-zram-setup@zram0.service || true
  fi
  systemctl start systemd-zram-setup@zram0.service || true
  if swapon --show=NAME --noheadings 2>/dev/null | grep -q '^/dev/zram0'; then
    echo "  on: $(swapon --show=SIZE --noheadings /dev/zram0 | tr -d ' ') of swap in memory (zstd)"
  else
    echo "  not on yet: it starts at the next restart"
  fi
fi
fi

# A Pi's radios off while the box doesn't use them (setup 27): its Bluetooth always, as no box uses
# it, and its Wi-Fi while no Wi-Fi link is up and no Wi-Fi network is set in netplan's files (where
# Ubuntu keeps NetworkManager's too): a box on a cable. Less draws power (about 0.2 W for both, an
# estimate) and nothing reaches the box over the air. The Pi's firmware turns them off from the next
# restart, so their drivers don't load: config.txt's disable-bt and disable-wifi, which it maps to a
# Pi 5's own. Shipify's lines go last, between its two comments, and each run writes them again: a
# Wi-Fi network set later turns Wi-Fi back on at the setup's next run, from the restart after it.
# config.txt is changed only when it differs, through a copy renamed over it, so a power cut never
# leaves half a file the Pi can't start from. Never a reason for the setup to fail. This PC keeps
# its own, as it keeps its watchdog.
# wifi_used: a Wi-Fi link is up, or a Wi-Fi network is set (netplan's files).
wifi_used() {
  local w
  for w in /sys/class/net/*/wireless; do
    [ "$(cat "${w%/wireless}/operstate" 2>/dev/null)" != up ] || return 0
  done
  grep -qsE '^[[:space:]]*wifis:' /etc/netplan/*.yaml /run/netplan/*.yaml /lib/netplan/*.yaml
}
if [ -z "$IMAGE$CONTAINER" ]; then
say "A Pi's radios: off while the box doesn't use them"
PI_CONFIG=/boot/firmware/config.txt
PI_FROM="# Written by Shipify box setup (docs/box-setup.md, setup 27): the radios this box doesn't use, off."
PI_TO="# Shipify box setup: end."
model=$(tr -d '\0' 2>/dev/null </proc/device-tree/model || true)
if [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; then
  echo "  skipped: this is the PC you set it up from (no --manage), so its radios stay as they are"
elif [ "${model#Raspberry Pi}" = "$model" ] || [ ! -f "$PI_CONFIG" ]; then
  echo "  skipped: only a Raspberry Pi's"
else
  if compgen -G "/sys/class/bluetooth/hci*" >/dev/null; then bt="off from the next restart"; else bt=off; fi
  if wifi_used; then
    off=disable-bt
    if compgen -G "/sys/class/net/*/wireless" >/dev/null; then
      wifi="on, as this box uses it"
    else
      wifi="on from the next restart, as a Wi-Fi network is set"
    fi
  else
    off="disable-bt disable-wifi"
    if compgen -G "/sys/class/net/*/wireless" >/dev/null; then wifi="off from the next restart"; else wifi=off; fi
    wifi="$wifi, as this box is on a cable with no Wi-Fi network set"
  fi
  awk -v from="$PI_FROM" -v to="$PI_TO" '$0 == from { skip = 1 } !skip { print } $0 == to { skip = 0 }' \
    "$PI_CONFIG" >"$WORK/config.txt"
  { echo "$PI_FROM"; echo "[all]"; for o in $off; do echo "dtoverlay=$o"; done; echo "$PI_TO"; } >>"$WORK/config.txt"
  if cmp -s "$WORK/config.txt" "$PI_CONFIG" || {
    cp "$WORK/config.txt" "$PI_CONFIG.shipify" && sync -f "$PI_CONFIG.shipify" &&
      mv "$PI_CONFIG.shipify" "$PI_CONFIG" && sync -f "$PI_CONFIG"
  }; then
    echo "  Bluetooth: $bt"
    echo "  Wi-Fi: $wifi"
  else
    rm -f "$PI_CONFIG.shipify"
    echo "  skipped: $PI_CONFIG wasn't written (above); the box works as before, and the setup's next run tries again"
  fi
fi
fi

if [ -z "$CONTAINER" ]; then
say "What the stacks need"
if [ -n "$PREP" ] && [ -f "$PREP" ]; then
  while IFS=$'\t' read -r name check fix; do
    [ -n "$name" ] || continue
    if bash -c "$check" >/dev/null 2>&1; then
      echo "  ok: $name"
    elif [ -n "$fix" ]; then
      echo "  installing: $name"
      # A stack's tool that doesn't install (a new Ubuntu its installer doesn't know yet) is said,
      # and the box is set up without it: only that stack's local tests need it.
      bash -c "$fix" || echo "  skipped: $name didn't install (above); the box works without it, and \`pnpm ship doctor\` says it again with its fix"
    else
      echo "  missing, and no fix known: $name"
    fi
  done < "$PREP"
  rm -f "$PREP"
fi
fi

# SSH by key only: no passwords, no root. Only when the account running this (`box add` connects
# with a key) has one, so nobody is locked out, and checked before it's used; if the check fails,
# the change goes and SSH stays as it was. On the machine itself, only with --manage (a box you
# keep): Cockpit and Tailscale's SSH don't use sshd's passwords, so they stay a way in.
say "SSH: keys only"
SSHD_DROPIN=/etc/ssh/sshd_config.d/10-shipify.conf
SSHD=$(command -v sshd || echo /usr/sbin/sshd)
keys="/home/${SUDO_USER:-}/.ssh/authorized_keys"
if [ -n "$IMAGE$CONTAINER" ]; then
  echo "  skipped: a container has no SSH of its own"
elif [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; then
  echo "  skipped: this is the PC you set it up from, so its SSH stays as it is"
elif [ -z "${SUDO_USER:-}" ] || [ ! -s "$keys" ]; then
  echo "  skipped: no SSH key for ${SUDO_USER:-this account} yet (ship box add sets one up first)"
elif [ -d /etc/ssh/sshd_config.d ] && [ -x "$SSHD" ]; then
  printf '# Written by Shipify box setup (docs/box-setup.md).\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' > "$SSHD_DROPIN"
  # Files here are read in order and the first value wins: 10- comes before cloud-init's 50-.
  if "$SSHD" -t 2>/dev/null; then
    systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
    echo "  done: SSH takes keys only"
  else
    rm -f "$SSHD_DROPIN"
    echo "  skipped: sshd didn't accept the change, so SSH is as it was"
  fi
fi
fi # the base layer

# ---------------------------------------------------------------- the sandbox layer (every machine)
# The runner's user (setup 24: a value): shipify on a box, made here; on GitHub's machine, the
# job's own user (GitHub's), which ran this with sudo. Its group is the one the runner reads each
# run's out/ folder through.
if [ -n "$ALONE" ]; then
  RUNNER_USER=${SUDO_USER:-}
  case "$RUNNER_USER" in "" | root) echo "The sandbox layer alone runs with sudo from the job's own user."; exit 1 ;; esac
  say "The job's user, $RUNNER_USER: its home its own"
  # Fail closed: from now until the check passes, no agent starts here.
  install -d -m 0755 /etc/shipify
  echo "the sandbox layer hasn't passed its check" > "$SANDBOX_OPEN"
  chmod 644 "$SANDBOX_OPEN"
else
  RUNNER_USER=shipify
  say "The user that runs tasks (no sudo)"
  id shipify >/dev/null 2>&1 || useradd --create-home --shell /bin/bash shipify
fi
RUNNER_GROUP=$(id -gn "$RUNNER_USER")
RUNNER_USER_HOME=$(getent passwd "$RUNNER_USER" | cut -d: -f6)
case "$RUNNER_USER_HOME" in /?*) ;; *) echo "$RUNNER_USER has no home of its own (${RUNNER_USER_HOME:-none})."; exit 1 ;; esac
# Setup 5: the runner's home is its own. Its runners, their jobs' folders (_work), its logins and
# caches are there, and no other user, an agent's included, can read them. On GitHub's machine
# (setup 24), the job's workspace and temp folder are in it too.
chmod 0700 "$RUNNER_USER_HOME"
# GitHub's runner keeps its own folder (its settings, its logs) wherever GitHub put it: found from
# its running process, and closed to others too when it's the job's user's and outside the home.
RUNNER_DIR=""
if [ -n "$ALONE" ]; then
  worker=$(pgrep -f 'bin/Runner\.Worker' | head -n 1 || true)
  [ -z "$worker" ] || RUNNER_DIR=$(dirname "$(dirname "$(readlink -f "/proc/$worker/exe")")")
  case "$RUNNER_DIR" in
    "" | / | "$RUNNER_USER_HOME" | "$RUNNER_USER_HOME"/*) ;;
    *) [ "$(stat -c %U "$RUNNER_DIR")" != "$RUNNER_USER" ] || chmod go-rwx "$RUNNER_DIR" ;;
  esac
  echo "  $RUNNER_USER_HOME: only $RUNNER_USER's${RUNNER_DIR:+ (its runner: $RUNNER_DIR)}"
fi
RUNNER_HOME=/home/shipify/runner
# Slots (ADR 0020): slot 1 is the runner named after the box, in RUNNER_HOME; slot k is
# <name>-<k>, in RUNNER_HOME/slot-<k>. GitHub's machine has one.
[ -z "$ALONE" ] || RUNNER_SLOTS=1
RUNNER_SLOTS=${RUNNER_SLOTS:-1}
case "$RUNNER_SLOTS" in [1-9]) ;; *) echo "RUNNER_SLOTS must be 1 to 9, not $RUNNER_SLOTS."; exit 1 ;; esac
slot_home() { if [ "$1" = 1 ]; then echo "$RUNNER_HOME"; else echo "$RUNNER_HOME/slot-$1"; fi; }
# shellcheck disable=SC2153 # RUNNER_NAME and the rest come from the settings file
slot_name() { if [ "$1" = 1 ]; then echo "$RUNNER_NAME"; else echo "$RUNNER_NAME-$1"; fi; }

# The machine's tools, outside the runner's home so an agent can use them, and change none: the
# runners' tool cache (Node, the agent's CLI). The runner's own, read by everyone; what goes in it
# is installed with umask 022 (task.yml), since the runner's services write everything else with
# UMask=0077. A test browser is each slot's agent's own, in its cache (ADR 0041).
TOOL_DIR=/opt/shipify/tool
# A box's alone: on GitHub's machine its own tool cache, which the job's steps fill (task.yml).
if [ -z "$ALONE" ]; then
say "The machine's tools: $TOOL_DIR"
install -d -m 0755 /opt/shipify
install -d -o shipify -g shipify -m 0755 "$TOOL_DIR"
chown shipify:shipify "$TOOL_DIR"
chmod 0755 "$TOOL_DIR"

# The runner's own cache of actions (setup 19): GitHub's archive of each action the box's workflows
# pin, which "Set up job" copies instead of downloading it in every job (cli/lib/action-cache.ts
# fills it). What's in it runs with the bot's key, so it's the runner's alone, in its own home
# (0700): no agent reaches it. Empty, the runner downloads as before.
ACTION_CACHE=/home/shipify/action-archives
say "The runner's cache of actions: $ACTION_CACHE"
install -d -o shipify -g shipify -m 0700 "$ACTION_CACHE"
chown shipify:shipify "$ACTION_CACHE"
chmod 0700 "$ACTION_CACHE"
fi

# The agents' own users (setup 5, ADR 0031): slot k's agent runs as shipify-agent-<k>, a system
# user with no password and no login shell. Its runs go in /srv/shipify-agent-<k>, its own, with
# the runner's group and setgid (2711): the runner can pass through to a run's out/ folder, which it
# reads; other users can pass through but never list it, and each folder in it is closed to them.
# Not 2710 (setup 11): Podman gives the folders above its own the x bits they lack, as the agent,
# who isn't in the group, so Linux took the setgid away, and the slot's next out/ wasn't the
# runner's. No cron or at jobs: nothing an agent starts outlives its run.
# A new one gets a range of IDs of its own from shadow (setup 8): its containers' users.
AGENT_ROOT=/srv
agent_user() { echo "shipify-agent-$1"; }
# agent_dirs <user> <slot folder>: the slot's kept folders (cache, data: cli/lib/sandbox.ts's KEPT)
# the agent's own, its group too, with no setgid (setup 10). Made in the slot folder, they took its
# group, shipify, by its setgid, and so did each folder in them: in the agent's user namespace that
# group has no ID, and rootless Podman's store (data/containers) couldn't mount, so no container
# started (setup 8 and 9). What they left is mended in place, the caches and images kept: only what
# has the runner's group changes (a container's own files have IDs of the agent's range).
agent_dirs() {
  local u=$1 d
  for d in "$2/cache" "$2/data"; do
    install -d -o "$u" -g "$u" -m 0700 "$d"
    find "$d" -xdev -group "$RUNNER_GROUP" -type d -exec chmod g-s {} +
    find "$d" -xdev -group "$RUNNER_GROUP" -exec chgrp -h "$u" {} +
    chown "$u:$u" "$d"
    # 00700, not 700: a number with no leading 0 keeps a folder's setgid.
    chmod 00700 "$d"
  done
}
say "The agents' users: one per slot, each walled off from the runner and the other slots"
install -d -m 0755 "$AGENT_ROOT"
for k in $(seq 1 "$RUNNER_SLOTS"); do
  u=$(agent_user "$k")
  id "$u" >/dev/null 2>&1 ||
    useradd --system --user-group --no-create-home --add-subids-for-system --home-dir "$AGENT_ROOT/$u" --shell /usr/sbin/nologin "$u"
  # Never in the runner's group: out/ folders are the runner's to read, through that group.
  gpasswd -d "$u" "$RUNNER_GROUP" >/dev/null 2>&1 || true
  install -d -o "$u" -g "$RUNNER_GROUP" -m 2711 "$AGENT_ROOT/$u"
  chown "$u:$RUNNER_GROUP" "$AGENT_ROOT/$u"
  chmod 2711 "$AGENT_ROOT/$u"
  agent_dirs "$u" "$AGENT_ROOT/$u"
  for deny in /etc/cron.deny /etc/at.deny; do
    grep -qx "$u" "$deny" 2>/dev/null || echo "$u" >> "$deny"
  done
  echo "  $u: $AGENT_ROOT/$u"
done
# Agents above RUNNER_SLOTS go with their slots: their processes, user and runs.
for dir in "$AGENT_ROOT"/shipify-agent-*; do
  [ -d "$dir" ] || continue
  k=${dir##*/shipify-agent-}
  case "$k" in '' | *[!0-9]*) continue ;; esac
  [ "$k" -gt "$RUNNER_SLOTS" ] || continue
  u=$(agent_user "$k")
  echo "  $u goes, with its slot"
  # As the agent first: that reaches its containers too, which run as IDs of its range. `--` before
  # -1 (setup 17): Ubuntu 26.04's kill reads `-KILL -1` as no process, and killed nothing.
  sudo -u "$u" kill -KILL -- -1 2>/dev/null || true
  pkill -KILL -u "$u" 2>/dev/null || true
  # Its ID ranges first (every one it has), then the user.
  usermod --del-subuids 0-4294967294 --del-subgids 0-4294967294 "$u" 2>/dev/null || true
  userdel "$u" 2>/dev/null || true
  rm -rf "$dir"
  for deny in /etc/cron.deny /etc/at.deny; do
    [ ! -f "$deny" ] || sed -i "/^$u\$/d" "$deny"
  done
done
# The look server's user (setup 16, ADR 0077): each run that offers tools starts its look server
# as this user, which holds the tools' look keys for the run and nothing else, so no agent holds
# them. One for every slot, as each slot's server holds the same keys. A system user with no home,
# no shell and no range of IDs; never in the runner's group, and no cron or at jobs.
LOOK_USER=shipify-look
say "The look server's user: it holds the tools' look keys, so no agent does"
id "$LOOK_USER" >/dev/null 2>&1 ||
  useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$LOOK_USER"
gpasswd -d "$LOOK_USER" "$RUNNER_GROUP" >/dev/null 2>&1 || true
for deny in /etc/cron.deny /etc/at.deny; do
  grep -qx "$LOOK_USER" "$deny" 2>/dev/null || echo "$LOOK_USER" >> "$deny"
done
echo "  $LOOK_USER: no home, no shell"

# The lab (setup 8, ADR 0064): containers for each slot's agent. Rootless Podman as the agent's own
# user, in a user namespace it owns, with a range of 65,536 IDs of its own; a `docker` command and
# `docker compose`. No Docker Engine, no root daemon, no docker group and no socket: a container is
# a child of the agent's command, so the box's kill at each turn's end stops it. Never a reason for
# the setup to fail: without it the box works as before, and box add again tries again.
CONTAINERS_CONF=/etc/containers/shipify-agents.conf
# next_ids <files…>: the first ID past every range in them, and at least Ubuntu's SUB_UID_MIN.
next_ids() { awk -F: 'BEGIN { n = 100000 } $2 + $3 > n { n = $2 + $3 } END { print n }' "$@"; }
# ubuntu_suite <suite>: "<address> <part>" for each of Ubuntu's own sources for it (apt's view, so
# either sources format), never another source that names the same suite.
ubuntu_suite() {
  apt-cache policy 2>/dev/null | awk -v want="$1" '
    $2 ~ /:\/\// && index($3, want "/") == 1 { uri = $2; part = substr($3, length(want) + 2); next }
    / release / && /o=Ubuntu,/ && index($0, ",a=" want ",") && uri != "" && !seen[uri " " part]++ { print uri, part }
    { uri = "" }'
}
lab() {
  set -e
  say "Containers for the agents (rootless Podman, with docker and docker compose)"
  local codename uri parts pkgs first u k
  # Ubuntu's normal updates, where the box's sources leave them out (a Pi's image can): Podman's
  # fix for stopping containers is only there (LP #2040483). Automatic updates take them too
  # (setup 17).
  codename=$(. /etc/os-release && echo "${VERSION_CODENAME:-}")
  if [ -n "$codename" ] && [ -z "$(ubuntu_suite "$codename-updates")" ]; then
    uri=$(ubuntu_suite "$codename" | awk 'NR == 1 { print $1 }')
    parts=$(ubuntu_suite "$codename" | awk -v u="$uri" '$1 == u { print $2 }' | paste -sd' ' -)
    if [ -n "$uri" ]; then
      {
        echo "# Written by Shipify box setup (docs/box-setup.md, ADR 0064): Ubuntu's normal updates, which this box's sources left out."
        printf 'Types: deb\nURIs: %s\nSuites: %s-updates\nComponents: %s\n' "$uri" "$codename" "$parts"
        [ ! -f /usr/share/keyrings/ubuntu-archive-keyring.gpg ] || echo "Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg"
      } > /etc/apt/sources.list.d/shipify-updates.sources
      apt_update
      echo "  added Ubuntu's normal updates ($codename-updates), which Podman's fixes come from"
    fi
  fi
  # The exact list, nothing it recommends (podman-docker's is the old docker-compose), and never a
  # package removed. The docker command only where the machine has no docker of its own.
  pkgs="podman podman-compose uidmap slirp4netns catatonit netavark aardvark-dns"
  if dpkg -s podman-docker >/dev/null 2>&1 || ! command -v docker >/dev/null; then pkgs="$pkgs podman-docker"; else
    echo "  this machine has a docker of its own, so it stays: agents use podman, which takes the same commands"
  fi
  # shellcheck disable=SC2086 # the list, word by word
  apt_get install -y -q --no-install-recommends --no-remove $pkgs
  # Each agent's range: one from shadow when it was made (above), else the next free one, so no
  # range overlaps another, nor any user's or group's own ID.
  touch /etc/subuid /etc/subgid
  for k in $(seq 1 "$RUNNER_SLOTS"); do
    u=$(agent_user "$k")
    first=$(next_ids /etc/subuid /etc/subgid)
    grep -q "^$u:" /etc/subuid || usermod --add-subuids "$first-$((first + 65535))" "$u"
    grep -q "^$u:" /etc/subgid || usermod --add-subgids "$first-$((first + 65535))" "$u"
  done
  # Settings for the agents' users alone, which the runner names in each of their commands
  # (CONTAINERS_CONF_OVERRIDE): your own Podman keeps its defaults.
  install -d -m 755 /etc/containers/registries.conf.d
  # Setup 12: a container's network through slirp4netns, on every Ubuntu, as 24.04's Podman does by
  # itself. 26.04's Podman 5 takes pasta (the passt package), which isn't in the list above: there,
  # no container with a network started.
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md, ADR 0064): Podman's settings for the agents' users alone." \
    "# They have no systemd user session: the cgroupfs group manager, and logs and events to files (docker logs works)." \
    "# Their network through slirp4netns, on every Ubuntu LTS (26.04's Podman would take pasta, not installed)." \
    "[containers]" 'log_driver = "k8s-file"' "" "[engine]" 'cgroup_manager = "cgroupfs"' 'events_logger = "file"' \
    'compose_providers = ["podman-compose"]' "compose_warning_logs = false" "" \
    "[network]" 'default_rootless_network_cmd = "slirp4netns"' > "$CONTAINERS_CONF"
  chmod 644 "$CONTAINERS_CONF"
  # Docker's habits, for everyone here: a short name (postgres) is Docker Hub's, and no notice.
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md, ADR 0064): a short image name is Docker Hub's, as with Docker." \
    'unqualified-search-registries = ["docker.io"]' > /etc/containers/registries.conf.d/50-shipify.conf
  touch /etc/containers/nodocker
  # Nothing for root: Ubuntu's package starts a root API socket (podman-docker links /run/docker.sock
  # to it), which nothing here needs.
  systemctl disable --now -q podman.socket podman.service podman-auto-update.timer 2>/dev/null || true
  echo "  done: $(podman --version), docker and docker compose for each slot's agent; no root socket"
}
if [ -n "$ALONE" ]; then
  : # GitHub's machine has no lab (ADR 0083): its agent runs no containers.
elif [ -n "$IMAGE$CONTAINER" ]; then
  say "Containers for the agents"
  echo "  skipped: a box in Docker makes no containers (that would need privileges, ADR 0056)"
else
  # Not `(lab) || …`: bash ignores set -e inside a function run that way.
  set +e
  (lab)
  labbed=$?
  set -e
  [ "$labbed" = 0 ] || echo "  skipped: the containers didn't install (above); the box works without them, and box add again tries again"
fi

# The box's own update (setup 14): its settings kept for it (no keys: an update registers nothing),
# and box/update.sh installed as root's own, a new file renamed into place, so an update that runs
# the old one reads that to its end. Not in a container: a new image is its update.
UPDATER=/usr/local/sbin/shipify-box-update
update_rule=""
if [ -z "$CONTAINER" ] && [ -f "$UPDATE_FILE" ]; then
  say "Its own updates: main's newer setup, applied by the box"
  install -d -m 0755 /etc/shipify
  {
    echo "# Written by Shipify box setup (docs/box-setup.md): this box's settings, for its own updates (box/update.sh). No keys."
    for v in RUNNER_URL RUNNER_NAME RUNNER_LABELS RUNNER_SLOTS SHIPIFY_MANAGE SHIPIFY_HERE SHIPIFY_LAN_SSH; do printf '%s=%q\n' "$v" "${!v:-}"; done
    printf 'SHIPIFY_ADMIN=%q\n' "${SUDO_USER:-}"
  } > "$WORK/box.env"
  install -m 0600 -o root -g root "$WORK/box.env" /etc/shipify/box.env
  install -m 0755 -o root -g root "$UPDATE_FILE" "$UPDATER.new"
  mv -f "$UPDATER.new" "$UPDATER"
  update_rule="shipify ALL=(root) NOPASSWD: $UPDATER"
  echo "  on: when main's setup is newer and no other slot runs a job, the due run starts $UPDATER"
fi

# The sudo rules: the runner (shipify) may run commands as its slots' agents and the look server's
# user (setup 16), without a password, and as no one else; neither can become the runner. As root,
# only the box's own update (setup 14), which runs nothing the runner gives it but the word to
# start. sudo starts from no terminal (the runner has none), so no pseudo-terminal either. The rules
# go in only once visudo accepts them, and come out again if the whole configuration then fails
# visudo's check, so sudo always keeps working. On GitHub's machine (setup 24), the job's user
# starts any user already (GitHub's own rule): no rule of ours. Its agent can't become it.
say "The sudo rules: the runner starts its slots' agents, the look server and the box's own update, nothing else"
SUDOERS=/etc/sudoers.d/shipify-agents
agents=$(for k in $(seq 1 "$RUNNER_SLOTS"); do agent_user "$k"; done | paste -sd, -)
if [ -n "$ALONE" ] && sudo -u "$RUNNER_USER" sudo -n -u "$(agent_user 1)" true 2>/dev/null &&
  sudo -u "$RUNNER_USER" sudo -n -u "$LOOK_USER" true 2>/dev/null; then
  echo "  none of ours: $RUNNER_USER starts any user already (GitHub's own rule)"
else
rule="$RUNNER_USER ALL=($agents,$LOOK_USER) NOPASSWD: ALL"
rules=$rule${update_rule:+$'\n'$update_rule}
head="# Written by Shipify box setup (docs/box-setup.md): the runner starts the agents of its slots, the look server, and the box's own update."
printf '%s\nDefaults:%s !use_pty\n%s\n' "$head" "$RUNNER_USER" "$rules" > "$WORK/shipify-agents"
if ! visudo -cqf "$WORK/shipify-agents" >/dev/null 2>&1; then
  # A sudo without the use_pty setting (sudo-rs, an old sudo): the rules alone.
  printf '%s\n%s\n' "$head" "$rules" > "$WORK/shipify-agents"
  visudo -cqf "$WORK/shipify-agents" >/dev/null 2>&1 || { echo "visudo refused the rules, so nothing changed."; exit 1; }
fi
install -m 0440 -o root -g root "$WORK/shipify-agents" "$SUDOERS"
if ! visudo -cq >/dev/null 2>&1; then
  rm -f "$SUDOERS"
  echo "sudo's configuration didn't pass visudo's check with the rules, so they're out again."
  exit 1
fi
printf '  %s\n' "$rule" ${update_rule:+"$update_rule"}
fi

# ---------------------------------------------------------------- the box layer (a box's alone)
# The runners and their services, and what keeps a box going. GitHub's machine has its own runner,
# and GitHub deletes the machine after the job.
if [ -z "$ALONE" ]; then

# The newest runner, downloaded once and checked against GitHub's checksum.
TARBALL=""
fetch_runner() {
  [ -n "$TARBALL" ] && return
  # An image's build gives its GitHub token (box/Dockerfile): GitHub's machines share addresses,
  # and a call with none is refused once they've made 60 in the hour. A box's own needs none.
  local auth=()
  [ -r /run/secrets/gh ] && auth=(-H "Authorization: Bearer $(cat /run/secrets/gh)")
  release=$(curl -fsSL "${auth[@]}" https://api.github.com/repos/actions/runner/releases/latest)
  version=$(printf '%s' "$release" | jq -r .tag_name | sed 's/^v//')
  file="actions-runner-linux-${ARCH}-${version}.tar.gz"
  sum=$(printf '%s' "$release" | jq -r --arg f "$file" '.assets[] | select(.name == $f) | .digest' | sed 's/^sha256://')
  if [ -z "$sum" ] || [ "$sum" = null ]; then echo "No checksum for $file."; exit 1; fi
  curl -fsSL -o "$WORK/$file" "https://github.com/actions/runner/releases/download/v${version}/${file}"
  echo "$sum  $WORK/$file" | sha256sum -c -
  TARBALL="$WORK/$file"
}

# runner_deps: the runner's libraries, by its own installer, once. Root runs it from its own copy of
# the tarball (setup 14), never from the runner's folder, which the runner's user (and so a job) can
# change. It tries each distribution's package names in turn, so apt prints "Unable to locate" for
# the ones this system doesn't use: that goes in a log, shown only if it fails.
DEPS_DONE=""
runner_deps() {
  [ -z "$DEPS_DONE" ] || return 0
  fetch_runner
  rm -rf "$WORK/runner" && mkdir "$WORK/runner"
  tar -xzf "$TARBALL" -C "$WORK/runner"
  if ! "$WORK/runner/bin/installdependencies.sh" >"$WORK/runner-deps.log" 2>&1; then
    tail -n 30 "$WORK/runner-deps.log"
    echo "The runner's dependencies didn't install (above)."
    exit 1
  fi
  rm -rf "$WORK/runner"
  DEPS_DONE=1
}

# The image (ADR 0056) stops here: the runner's libraries in, its program not (registering
# downloads it, as on any box, so the image stays small). The rest is each box's own.
if [ -n "$IMAGE" ]; then
  say "The runner's libraries"
  runner_deps
  rm -f "$TARBALL"
  apt-get clean
  rm -rf /var/lib/apt/lists/* /root/.npm /root/.cache
  say "The image is ready: register it with docker run … register (docs/box-setup.md)"
  exit 0
fi

# register <folder> <name> <labels> <token>: unpack the runner there and register it, once.
register() {
  local home=$1 name=$2 labels=$3 token=$4
  if [ -f "$home/.runner" ]; then
    echo "  $name: already registered"
    return
  fi
  [ -n "$token" ] || { echo "No registration token for $name."; exit 1; }
  runner_deps
  install -d -o shipify -g shipify "$home"
  # The tarball is in root's own folder: root opens it, and the runner's user unpacks it.
  # shellcheck disable=SC2024 # the redirect is root's on purpose
  sudo -u shipify tar -xzf - -C "$home" < "$TARBALL"
  # The registration token goes through the environment, not the command line.
  (cd "$home" && ACTIONS_RUNNER_INPUT_TOKEN="$token" sudo -u shipify --preserve-env=ACTIONS_RUNNER_INPUT_TOKEN \
    ./config.sh --unattended --url "$RUNNER_URL" --name "$name" --labels "$labels" --work _work --replace)
}

# The slots whose service restarts, each " <folder> ": its .env changed, or it registered again.
RESTART=" "

# registered <k>: GitHub has slot k's runner. RUNNER_REGISTERED lists them (box add reads GitHub);
# without it, a slot registered here counts as GitHub's too.
registered() {
  [ -z "${RUNNER_REGISTERED+set}" ] && return 0
  case " $RUNNER_REGISTERED " in *" $1 "*) return 0 ;; esac
  return 1
}

# slot_env <folder>: what the slot's runner hands its jobs (it reads its folder's .env when it
# starts): the box, the box's folder (the weekly clean-up covers every slot), the machine's one
# tool cache, and the runner's cache of actions (setup 19), which the runner reads itself. The rest
# of the file is the runner's own.
slot_env() {
  local home=$1 tmp="$WORK/slot.env"
  {
    grep -vE '^$|^(SHIPIFY_BOX|SHIPIFY_BOX_DIR|RUNNER_TOOL_CACHE|ACTIONS_RUNNER_ACTION_ARCHIVE_CACHE)=' "$home/.env" 2>/dev/null || true
    echo "SHIPIFY_BOX=$RUNNER_NAME"
    echo "SHIPIFY_BOX_DIR=$RUNNER_HOME"
    echo "RUNNER_TOOL_CACHE=$TOOL_DIR"
    echo "ACTIONS_RUNNER_ACTION_ARCHIVE_CACHE=$ACTION_CACHE"
  } > "$tmp"
  if ! cmp -s "$tmp" "$home/.env"; then
    install -m 600 -o shipify -g shipify "$tmp" "$home/.env"
    RESTART="$RESTART$home "
  fi
  rm -f "$tmp"
}

say "The GitHub runners: $RUNNER_SLOTS slot(s), one task at a time each"
read -r -a TOKENS <<< "${RUNNER_TOKENS:-}"
for k in $(seq 1 "$RUNNER_SLOTS"); do
  home=$(slot_home "$k")
  # A slot GitHub deleted (box remove, or 14 days off) still has its registration here, which its
  # runner can't use: it goes, and the slot registers again.
  if [ -f "$home/.runner" ] && ! registered "$k"; then
    echo "  $(slot_name "$k"): GitHub no longer has it, so it registers again"
    # Its runner stopped first, so none reads the registration while it's made again.
    [ -n "$CONTAINER" ] || systemctl stop "shipify-box-$(slot_name "$k").service" 2>/dev/null || true
    rm -f "$home/.runner" "$home/.credentials" "$home/.credentials_rsaparams"
    RESTART="$RESTART$home "
  fi
  register "$home" "$(slot_name "$k")" "$RUNNER_LABELS" "${TOKENS[$((k - 1))]:-}"
  slot_env "$home"
done
[ -z "$TARBALL" ] || rm -f "$TARBALL"
unset RUNNER_TOKENS TOKENS

# Slots above RUNNER_SLOTS go: their services and folders (`ship box add` then removes their
# registrations on GitHub).
for home in "$RUNNER_HOME"/slot-*; do
  [ -d "$home" ] || continue
  k=${home##*/slot-}
  case "$k" in '' | *[!0-9]*) continue ;; esac
  [ "$k" -gt "$RUNNER_SLOTS" ] || continue
  unit="shipify-box-$(slot_name "$k").service"
  say "The slot $(slot_name "$k") goes"
  if [ -z "$CONTAINER" ]; then
    systemctl disable --now -q "$unit" 2>/dev/null || true
    rm -f "/etc/systemd/system/$unit"
    systemctl daemon-reload
  fi
  rm -rf "$home"
done

# install_unit <file> <unit> [restart]: install a service and start it; a changed one (or one
# in RESTART: restart=1) restarts.
install_unit() {
  local file=$1 unit=$2 changed=1
  cmp -s "$file" "/etc/systemd/system/$unit" && [ "${3:-}" != 1 ] && changed=0
  install -m 644 "$file" "/etc/systemd/system/$unit"
  rm -f "$file"
  systemctl daemon-reload
  systemctl enable -q "$unit"
  if [ "$changed" = 1 ] && systemctl is-active -q "$unit"; then systemctl restart "$unit"; else systemctl start "$unit"; fi
  systemctl --no-pager status "$unit" | head -n 5 || true
}

# A memory kill stops one process, never its slot (setup 23). When memory runs out, the kernel kills
# one process (an agent, a test, a container), and systemd's own default then stopped the whole
# slot: its runner, and the run it held. OOMPolicy=continue on every slot (one drop-in for each
# shipify-box-* unit), so the run carries on and says what broke. A daemon-reload takes it, with no
# slot restarted, so a box's own update applies it too.
if [ -z "$CONTAINER" ] && [ -d /run/systemd/system ]; then
  say "A memory kill stops one process, never its slot"
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): a memory kill stops one process, never the slot and its run." \
    "[Service]" "OOMPolicy=continue" > "$WORK/oom.conf"
  if put_file "$WORK/oom.conf" /etc/systemd/system/shipify-box-.service.d/50-oom.conf; then systemctl daemon-reload; fi
  echo "  on: OOMPolicy=continue for each slot"
fi

if [ -n "$CONTAINER" ]; then
  say "The slots: the container runs them (box/container.sh), restarting each that stops"
  rm -f "$UNIT_FILE"
elif [ -n "$REFRESH" ]; then
  # The box's own update (setup 14) leaves the services as they are: it stopped the slots with no
  # job and starts them after. The slot whose job asked for it takes a changed .env at its next
  # start.
  say "The slots as services"
  echo "  as they are: the box's own update stopped the idle ones, and starts them again once this ends"
else
say "The slots as services (they start on boot, and restart on failure)"
[ -f "$UNIT_FILE" ] || { echo "No service file: run this through pnpm ship box add."; exit 1; }
# Setup 5: what the runners write is theirs alone (UMask=0077), so no agent can read it.
grep -qx 'UMask=0077' "$UNIT_FILE" || { echo "The service file has no UMask=0077: run this through pnpm ship box add."; exit 1; }
for k in $(seq 1 "$RUNNER_SLOTS"); do
  home=$(slot_home "$k")
  name=$(slot_name "$k")
  sed -e "s|@SLOT_NAME@|$name|g" -e "s|@SLOT_DIR@|$home|g" "$UNIT_FILE" > "$WORK/shipify-box-$name.service"
  restart=""
  case "$RESTART" in *" $home "*) restart=1 ;; esac
  install_unit "$WORK/shipify-box-$name.service" "shipify-box-$name.service" "$restart"
done
rm -f "$UNIT_FILE"
fi

# A slot whose runner stopped hearing from GitHub starts again (setup 22). While it waits for a
# job, a slot's runner holds a connection GitHub answers about once a minute. After a power cut,
# workpi's three runners went quiet at once, with the Pi, its network and Tailscale all fine: their
# connections hung, they said nothing, and they never reconnected. So every 5 minutes a check
# restarts a slot whose runner has received nothing for 10 minutes, with no job running and its
# service up for 10 minutes. A slot running a job is never touched. Root's own script, as the
# restart's: it runs nothing the runner or an agent can write.
if [ -z "$CONTAINER" ] && [ -d /run/systemd/system ]; then
say "A slot whose runner stops hearing from GitHub starts again"
CHECK_SH=/usr/local/sbin/shipify-slots-check
cat > "$WORK/check.sh" <<'SH'
#!/bin/sh
# Written by Shipify box setup (docs/box-setup.md): a slot whose runner stopped hearing from GitHub starts again.
limit=600
now=$(cut -d. -f1 /proc/uptime)
# A process's slot, from its cgroup: shipify-box-<name>[-k].service.
slot_of() { sed -n 's|^0::.*/\(shipify-box-[^/]*\.service\)$|\1|p' "/proc/$1/cgroup" 2>/dev/null; }
busy=$(for p in $(pgrep -u shipify -f 'bin/Runner\.Worker'); do slot_of "$p"; done)
# Each HTTPS connection's process and the seconds since it last received anything.
heard=$(ss -tnpi state established '( dport = :443 )' 2>/dev/null | awk '
  /users:\(\(/ { pid = ""; if (match($0, /pid=[0-9]+/)) pid = substr($0, RSTART + 4, RLENGTH - 4); next }
  pid != "" { for (i = 1; i <= NF; i++) if ($i ~ /^lastrcv:/) print pid, int(substr($i, 9) / 1000); pid = "" }')
for p in $(pgrep -u shipify -f 'bin/Runner\.Listener'); do
  unit=$(slot_of "$p")
  [ -n "$unit" ] || continue
  printf '%s\n' "$busy" | grep -qxF "$unit" && continue
  since=$(systemctl show -p ActiveEnterTimestampMonotonic --value "$unit")
  [ $((now - ${since:-0} / 1000000)) -ge "$limit" ] || continue
  last=$(printf '%s\n' "$heard" | awk -v p="$p" '$1 == p && (m == "" || $2 < m) { m = $2 } END { print m }')
  [ -n "$last" ] && [ "$last" -lt "$limit" ] && continue
  echo "${unit%.service}: its runner has heard nothing from GitHub for ${last:-$limit}+ s, and runs no job: starting it again"
  systemctl restart "$unit"
done
SH
cmp -s "$WORK/check.sh" "$CHECK_SH" || install -m 0755 "$WORK/check.sh" "$CHECK_SH"
printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): a slot whose runner stopped hearing from GitHub starts again." \
  "[Unit]" "Description=Shipify box: start again a slot whose runner stopped hearing from GitHub" \
  "[Service]" "Type=oneshot" "ExecStart=$CHECK_SH" > "$WORK/check.service"
printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): every 5 minutes." \
  "[Unit]" "Description=Shipify box: check the slots' runners every 5 minutes" \
  "[Timer]" "OnBootSec=10min" "OnUnitActiveSec=5min" "[Install]" "WantedBy=timers.target" > "$WORK/check.timer"
changed=""
put_file "$WORK/check.service" /etc/systemd/system/shipify-slots-check.service && changed=1
put_file "$WORK/check.timer" /etc/systemd/system/shipify-slots-check.timer && changed=1
[ -z "$changed" ] || systemctl daemon-reload
systemctl enable -q --now shipify-slots-check.timer
echo "  on: every 5 minutes; a slot whose runner heard nothing for 10 minutes, with no job, starts again"
fi

# updating_now <log>: the newest step of the updates under way in their dpkg log, or nothing. Never
# a reason to stop: a fresh install's log has no such line yet, or isn't there.
updating_now() {
  grep -E '^(Unpacking|Setting up|update-initramfs)' "$1" 2>/dev/null | tail -n 1 | cut -c1-70 || true
}

# A fresh install starts current: the updates waiting now, by the same rules as every day. After the
# slots registered, so a long first update (a new kernel, slow Wi-Fi) never outlasts the
# registration tokens' hour; the slots get the sandbox label only once this setup ends. Not in the
# box's own update (setup 14): the daily ones take them, and the update stays short.
if [ -z "$CONTAINER$REFRESH" ]; then
say "The updates waiting now"
echo "  installing them (a few minutes on a fresh install; a new kernel takes longest)"
unattended-upgrade >/var/log/shipify-box-updates.log 2>&1 &
updating=$!
while kill -0 "$updating" 2>/dev/null; do
  sleep 20
  if kill -0 "$updating" 2>/dev/null; then
    now=$(updating_now /var/log/unattended-upgrades/unattended-upgrades-dpkg.log)
    echo "  still working: ${now:-starting}"
  fi
done
if wait "$updating"; then
  echo "  done"
else
  echo "  some didn't install now (see /var/log/shipify-box-updates.log); the daily run tries again"
fi
[ ! -f /var/run/reboot-required ] || echo "  they need a restart: it happens from 04:30 by itself, once no slot runs a task, or run: sudo reboot"
fi
fi # the box layer's runners

# Tailscale, then the firewall, then Cockpit on 127.0.0.1 only, shared with your own devices by
# `tailscale serve`. The firewall comes before Cockpit, so a Cockpit that doesn't install or serve
# (HTTPS certificates off in Tailscale's admin page) never leaves the machine open. The box already
# works and its sandbox checked out at this point; a problem here stops only this part, and the
# setup ends saying so (exit 4).
manage() {
  set -e
  local cockpit=""
  say "Tailscale (only your own devices can reach this machine)"
  command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
  if ! tailscale status >/dev/null 2>&1; then
    # The box's own update (setup 14) waits for nobody: a sign-in takes you.
    if [ -n "$REFRESH" ]; then
      echo "  ✗ Tailscale isn't signed in, and the box's own update can't sign in for you: on the box, its here.sh command again"
      return 1
    fi
    echo "  Sign in at the link below, with the account your phone's Tailscale app uses (within 15 minutes):"
    tailscale up --ssh --timeout 15m
  else
    tailscale set --ssh
  fi
  address=$(tailscale status --json | jq -r '.Self.DNSName' | sed 's/\.$//')
  firewall
  say "Cockpit (a web page for the terminal, services, logs and updates)"
  # Where it listens, in place before it's installed: it never listens on the network, even for a
  # moment.
  printf '[Socket]\nListenStream=\nListenStream=127.0.0.1:9090\n' > "$WORK/listen.conf"
  put_file "$WORK/listen.conf" /etc/systemd/system/cockpit.socket.d/listen.conf && cockpit=changed
  # shellcheck disable=SC1091
  . /etc/os-release
  # Its updates page, without what it recommends: NetworkManager would take a laptop's Wi-Fi from
  # Ubuntu Server's own network settings.
  # From Ubuntu's backports (newer) where the box's sources have them (a Pi's image may not), else
  # from its own release: never a "the value is invalid" error for a suite it doesn't have.
  local from=()
  [ -z "$(ubuntu_suite "${VERSION_CODENAME}-backports")" ] || from=(-t "${VERSION_CODENAME}-backports")
  apt_get install -y -q --no-install-recommends "${from[@]}" cockpit cockpit-packagekit
  printf '[WebService]\nOrigins = https://%s\n' "$address" > "$WORK/cockpit.conf"
  put_file "$WORK/cockpit.conf" /etc/cockpit/cockpit.conf && cockpit=changed
  # Restarted only when its settings changed: a restart ends every Cockpit session, this setup's
  # too when it runs in Cockpit's terminal.
  if [ -n "$cockpit" ]; then
    systemctl daemon-reload
    systemctl restart cockpit.socket
  fi
  echo "  If it asks, turn on HTTPS certificates in Tailscale's admin page (DNS), then come back."
  tailscale serve --bg https+insecure://localhost:9090
  echo "  Cockpit: https://$address (sign in as your own user on this machine)"
}

# The firewall (with --manage, setup 13): nothing comes in but through Tailscale (Cockpit, SSH),
# IPv4 and IPv6 alike. Going out is open, as the runners need; Tailscale makes its direct
# connections from its own outgoing packets, so it needs no open port (else it relays them). With
# Tailscale down, the way in is a keyboard on the machine (a VPS's web console). Only once Tailscale
# is up, and its allow goes in before the firewall turns on, so a session over Tailscale stays; else
# it fails, and so does --manage. Rules are added, and older setups' own taken out by their comment,
# never reset: your own rules stay, and each that lets more in is listed, never "only". To undo:
# sudo ufw disable. --lan-ssh <range> (setup 17, SHIPIFY_LAN_SSH): SSH from your own network too,
# for a box with no keyboard; its rule, by its comment, goes again when a setup runs without it.
LAN_SSH_COMMENT="SSH from your network (--lan-ssh)"
# lan_range_ok <range>: a range of a private IPv4 network (192.168.1.0/24), and no wider than it.
lan_range_ok() {
  local ip=${1%/*} bits=${1##*/} a b c d
  [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/[0-9]{1,2}$ ]] || return 1
  IFS=. read -r a b c d <<<"$ip"
  [ "$c" -le 255 ] && [ "$d" -le 255 ] || return 1
  case "$a.$b" in
    10.*) [ "$bits" -ge 8 ] ;;
    172.1[6-9] | 172.2[0-9] | 172.3[01]) [ "$bits" -ge 12 ] ;;
    192.168) [ "$bits" -ge 16 ] ;;
    *) return 1 ;;
  esac && [ "$bits" -le 32 ]
}
firewall() {
  say "Firewall: in through Tailscale${SHIPIFY_LAN_SSH:+ and SSH from your network} only"
  # Its address comes a moment after the sign-in.
  for _ in $(seq 1 15); do
    ip -4 addr show tailscale0 2>/dev/null | grep -q inet && break
    sleep 2
  done
  if ! ip -4 addr show tailscale0 2>/dev/null | grep -q inet; then
    echo "  ✗ not on: Tailscale isn't up (tailscale0 has no address), so nothing changed"
    return 1
  fi
  local lan=${SHIPIFY_LAN_SSH:-} want=""
  if [ -n "$lan" ] && ! lan_range_ok "$lan"; then
    echo "  ✗ not on: --lan-ssh takes a private network's range (192.168.1.0/24), not $lan, so nothing changed"
    return 1
  fi
  [ -z "$lan" ] || want="allow from $lan to any port 22 proto tcp"
  command -v ufw >/dev/null || apt_get install -y -q ufw
  # IPv6 too: ufw filters it only with IPV6=yes (Ubuntu's default), else a public IPv6 address
  # takes anything. A firewall that's on already takes the change with a reload.
  local v6=""
  if ! grep -qx 'IPV6=yes' /etc/default/ufw 2>/dev/null; then
    sed -i '/^IPV6=/d' /etc/default/ufw 2>/dev/null || true
    echo IPV6=yes >>/etc/default/ufw
    v6=1
  fi
  # The allow first, then the defaults, then on: no moment shuts out a connection over Tailscale.
  ufw allow in on tailscale0 comment "Tailscale: Cockpit, SSH" >/dev/null
  # Setups before 13 let in SSH from the machine's own network, and Tailscale's port; --lan-ssh's
  # rule goes when it's not asked for, or for another range. Then --lan-ssh's own, when asked.
  local old rule
  old=$(ufw show added | sed -n "s/^ufw \(.*\) comment '\(SSH from this network\|Tailscale direct connections\|$LAN_SSH_COMMENT\)'$/\1/p")
  while read -r rule; do
    [ -n "$rule" ] && [ "$rule" != "$want" ] || continue
    # shellcheck disable=SC2086 # the rule's own words, as ufw shows them
    ufw delete $rule >/dev/null
    echo "  taken out: $rule"
  done <<<"$old"
  # shellcheck disable=SC2086 # the rule's words, from a range lan_range_ok checked
  [ -z "$want" ] || ufw $want comment "$LAN_SSH_COMMENT" >/dev/null
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw --force enable >/dev/null
  [ -z "$v6" ] || { ufw reload >/dev/null && echo "  IPv6 filtered too now (IPV6=yes in /etc/default/ufw)"; }
  # Your own rules that let something in (the OpenSSH allow of a VPS guide): kept, and said.
  local own
  own=$(ufw show added | grep -E '^ufw (route )?(allow|limit) ' | grep -Ev '^ufw (route )?(allow|limit) out ' |
    grep -v "comment 'Tailscale: Cockpit, SSH'$" | grep -v "comment '$LAN_SSH_COMMENT'$" | sed 's/^ufw //' || true)
  local ways="Tailscale"
  [ -z "$lan" ] || ways="Tailscale and SSH from $lan (--lan-ssh)"
  if [ -z "$own" ]; then
    echo "  on: in through $ways only; out as before"
  else
    echo "  on: in through $ways, and through rules of your own that are still there:"
    while read -r rule; do echo "    $rule"; done <<<"$own"
    echo "  For Tailscale only, take each out: sudo ufw delete <the rule above>"
  fi
  # Nothing on the home network finds it by name either: avahi (mDNS, <name>.local), where an image
  # has it (a Pi's), is off, since ufw lets mDNS in by default. Tailscale's names take its place.
  # To undo: sudo systemctl unmask avahi-daemon.socket avahi-daemon.service, then a restart.
  if systemctl cat avahi-daemon.service >/dev/null 2>&1 &&
    [ "$(systemctl is-enabled avahi-daemon.service 2>/dev/null)" != masked ]; then
    systemctl mask --now avahi-daemon.socket avahi-daemon.service >/dev/null 2>&1 || true
    echo "  avahi (mDNS) off: the home network can't find this machine by name"
  fi
  # An SSH session from outside Tailscale (100.64.0.0/10, fd7a:115c:a1e0::/48), as this one may be:
  # ufw lets it go on, but the next one can't come that way. Said, so it's no surprise.
  local outside
  outside=$(ss -Htn state established '( sport = :22 )' | awk '{print $4}' | sed 's/:[0-9]*$//; s/^\[//; s/\]$//; s/^::ffff://' |
    grep -Ev '^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|^fd7a:115c:a1e0:' | sort -u | tr '\n' ' ' || true)
  [ -z "$outside" ] || [ -n "$lan" ] ||
    echo "  SSH from ${outside% } goes on for now; from now on, connect through Tailscale: ssh ${SUDO_USER:-<you>}@$address"
}

# The agents' network (setup 9): out to the internet, as the work needs (GitHub, npm, the agent's
# API), never to a private network: your home network (its router, cameras, other machines), the
# tailnet, nor a cloud's metadata address. A table of its own in nftables, for each agent's user
# and the IDs of its range (its containers' users), and the look server's user (setup 16), which
# reaches the tools' services and nothing private either, loaded at every start by a service of its own,
# before the network is up. DNS stays open, as a resolver on your network may answer it. Your own
# rules, ufw's and Tailscale's stay as they are. On the machine itself (setup 10), its SSH (22) and
# Cockpit (9090) are closed to them: each asks for your password, which an agent could keep
# guessing. What a container publishes on 127.0.0.1 stays theirs to reach. IPv6 (setup 11): no
# address but ::1, since a home network's are public (the ISP's prefix, which changes). Refused at
# once (setup 11): a TCP connection gets a reset, so a program says "refused" and goes on to IPv4
# with no wait; with only an ICMP error, a connection waited for its first retry. Only what an
# agent's own sockets send goes through its chain: the machine's own packets (a ping's reply,
# IPv6's neighbour discovery, that ICMP error) have no user, a rule that names users never matches
# them, and they fell through to a reject. Azure's host address (setup 24), 168.63.129.16, where
# GitHub's machines run: its wireserver (the VM's own settings) and health probes, a public address
# that no network rule of Azure's filters. Its DNS stays open, as the rule before it says.
AGENTS_NET=/etc/shipify/agents-net.nft
AGENTS_NET_UNIT=shipify-agents-net.service
# agent_ids: each agent's user ID and the range of IDs its containers use, and the look server's
# user's ID (setup 16), as nft reads them.
agent_ids() {
  local k u ids=""
  for k in $(seq 1 "$RUNNER_SLOTS"); do
    u=$(agent_user "$k")
    ids="$ids${ids:+, }$(id -u "$u")"
    ids="$ids$(awk -F: -v n="$u" '$1 == n && $3 > 0 { printf ", %d-%d", $2, $2 + $3 - 1 }' /etc/subuid 2>/dev/null)"
  done
  echo "$ids, $(id -u "$LOOK_USER")"
}
# agents_net <ids>: the table, for these users. Made again whole each time (an empty one first, so
# the delete always finds one), in one go.
agents_net() {
  cat <<NFT
# Written by Shipify box setup (docs/box-setup.md): the agents reach no private network.
table inet shipify_agents
delete table inet shipify_agents
table inet shipify_agents {
  chain out {
    type filter hook output priority filter; policy accept;
    meta skuid { $1 } jump agents
  }
  chain agents {
    meta l4proto { tcp, udp } th dport 53 accept
    ip daddr { 10.0.0.0/8, 100.64.0.0/10, 168.63.129.16, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16 } goto refuse
    ip daddr 127.0.0.0/8 tcp dport { 22, 9090 } goto refuse
    ip6 daddr ::1 tcp dport { 22, 9090 } goto refuse
    ip6 daddr != ::1 goto refuse
  }
  chain refuse {
    meta l4proto tcp reject with tcp reset
    reject with icmpx admin-prohibited
  }
}
NFT
}
if [ -n "$CONTAINER" ]; then
  say "The agents' network"
  echo "  skipped: a box in Docker reaches what its host lets it"
else
  say "The agents' network: the internet, never a private network"
  # GitHub's image may have no nft, nor apt's lists for it: read once when the install needs them.
  command -v nft >/dev/null || apt_get install -y -q nftables || { apt_update && apt_get install -y -q nftables; }
  agents_net "$(agent_ids)" > "$WORK/agents-net.nft"
  put_file "$WORK/agents-net.nft" "$AGENTS_NET" || true
  if [ -n "$ALONE" ]; then
    # GitHub's machine lives for one job: loaded now, with no service for the next start.
    if nft -f "$AGENTS_NET"; then
      echo "  on: no agent, nor the look server, reaches a private network, a metadata or Azure's host address, or an IPv6 address"
    else
      echo "  ✗ the agents' network rules didn't load (above)"
    fi
  else
  # As Debian's own nftables service loads its file, but this table alone, and nothing flushed.
  printf '%s\n' "# Written by Shipify box setup (docs/box-setup.md): the agents reach no private network." \
    "[Unit]" "Description=Shipify: the agents reach no private network" "Wants=network-pre.target" \
    "Before=network-pre.target shutdown.target" "Conflicts=shutdown.target" "DefaultDependencies=no" "" \
    "[Service]" "Type=oneshot" "RemainAfterExit=yes" "StandardInput=null" "ExecStart=$(command -v nft) -f $AGENTS_NET" \
    "ExecReload=$(command -v nft) -f $AGENTS_NET" "" "[Install]" "WantedBy=sysinit.target" > "$WORK/$AGENTS_NET_UNIT"
  if put_file "$WORK/$AGENTS_NET_UNIT" "/etc/systemd/system/$AGENTS_NET_UNIT"; then systemctl daemon-reload; fi
  systemctl enable -q "$AGENTS_NET_UNIT"
  if systemctl restart "$AGENTS_NET_UNIT"; then
    echo "  on: no agent, nor its containers, nor the look server, reaches your network, the tailnet, a metadata address, an IPv6 address, or this machine's SSH and Cockpit"
  else
    echo "  ✗ the agents' network rules didn't load (above: sudo systemctl status $AGENTS_NET_UNIT)"
  fi
  fi
fi
# The view (setup 26, ADR 0084), on GitHub's machine alone: its image leaves much of its disk open
# to every user (chmod -R 777 on /opt, /usr/share, /usr/local/bin…), and the job runs what is there
# after the agent, with its keys and sudo. So the agents and the look server see the disk read-only,
# but for their home, /tmp and /var/tmp: each start as them (cli/lib/sandbox.ts, sudoAs) goes
# through the view, in a mount namespace of its own that ends with the command. Nothing on the disk
# is changed or closed. A box's disk is its OS's own, closed to them, and its runner has no root to
# make a view.
VIEW=/etc/shipify/view
if [ -n "$ALONE" ]; then
  say "The view: the disk read-only to the agents and the look server"
  cat > "$WORK/view" <<'SH'
#!/bin/sh
# Written by Shipify box setup (docs/box-setup.md, ADR 0084), on GitHub's machine alone.
# view <user> <command…>: the command as one of the sandbox's users, run by root (the job's user's
# sudo), in a mount namespace of its own where the disk is read-only but for the user's home, /tmp
# and /var/tmp. The namespace ends with the command; nothing changes outside it.
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
case "${1:-}" in
  shipify-agent-[1-9] | shipify-look) ;;
  *) echo "view: ${1:-no user} is none of the sandbox's users" >&2; exit 126 ;;
esac
[ "$#" -gt 1 ] || { echo "view: no command for $1" >&2; exit 126; }
[ "$(id -u)" = 0 ] || { echo "view: runs as root" >&2; exit 126; }
u=$1
shift
entry=$(getent passwd "$u") || { echo "view: no user $u" >&2; exit 126; }
gid=$(printf '%s\n' "$entry" | cut -d: -f4)
home=$(printf '%s\n' "$entry" | cut -d: -f6)
# Each writable folder bound onto itself first (the look server's /nonexistent isn't there), then
# the disk read-only: that flag binds the disk's own mount alone, in this namespace alone.
# shellcheck disable=SC2016 # the inner shell's arguments
exec unshare --mount --propagation private -- sh -euc '
for d in "$3" /tmp /var/tmp; do
  [ ! -d "$d" ] || mount --rbind "$d" "$d"
done
mount -o remount,bind,ro /
# The folder it started in, found again through the binds (a relative write in /tmp works).
cd -- "$PWD" 2>/dev/null || cd /
u=$1 g=$2
shift 3
exec setpriv --reuid "$u" --regid "$g" --init-groups --reset-env -- "$@"
' view "$u" "$gid" "$home" "$@"
SH
  install -m 0755 -o root -g root "$WORK/view" "$VIEW"
  echo "  $VIEW: each agent writes only its home, /tmp and /var/tmp; the look server only /tmp and /var/tmp"
fi
# as_user <user> <command…>: the command as the user, as a run starts it: through the view on
# GitHub's machine, else sudo.
as_user() { if [ -n "$ALONE" ]; then "$VIEW" "$@"; else sudo -u "$1" "${@:2}"; fi; }
# The sandbox, proved: the runner starts each agent without a password, and no agent can read the
# runner's home, its jobs' folder, a runner process's environment or another slot's runs, nor its
# own memory from a command, nor, on WSL, reach Windows. Until this passes, the box records no new
# setup and `ship box add` gives its slots no sandbox label.
# The lab's check (setup 8, ADR 0064), as a run does it (cli/lib/sandbox.ts).
CHECK_IMAGE=docker.io/library/busybox:1.37
# left_of <user>: how many processes of the user, or of an ID in its range, run (one process list).
left_of() {
  local uid range
  uid=$(id -u "$1")
  range=$(awk -F: -v n="$1" '$1 == n { print $2, $3; exit }' /etc/subuid 2>/dev/null || true)
  ps -A -o uid= | awk -v u="$uid" -v r="$range" 'BEGIN { split(r, a, " ") }
    $1 == u || (a[2] > 0 && $1 >= a[1] && $1 < a[1] + a[2]) { n++ } END { print n + 0 }'
}
# kill_agent <user>: every process of it killed as it, as the box does after each turn
# (cli/lib/sandbox.ts, killAll); fails when one is still there, with kill's own exit and words in
# kill_said. `--` before -1 (setup 17): Ubuntu 26.04's kill (procps 4.0.4-9ubuntu1) reads
# `-KILL -1` as no process ("failed to parse argument"), so it killed nothing and the check failed.
kill_said=""
kill_agent() {
  local code
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    code=0
    sudo -u "$1" kill -KILL -- -1 2>"$WORK/kill.log" || code=$?
    [ "$(left_of "$1")" != 0 ] || return 0
    sleep 0.3
  done
  kill_said="kill's exit $code: $(head -n 1 "$WORK/kill.log")"
  return 1
}
# agent_sh <user> <script>: a script as the agent, in its folder.
agent_sh() { sudo -u "$1" sh -c "cd -- \"\$1\" && $2" agent "$AGENT_ROOT/$1"; }
# podman_as <user> <args…>: Podman as the agent, from its folder, with the names the box gives its
# own Podman commands (cli/lib/sandbox.ts, containerEnv): HOME the agent's folder, which is there
# all the way (Podman stops at once where HOME isn't: "cannot resolve …").
podman_as() {
  local u=$1 s="$AGENT_ROOT/$1"
  shift
  sudo -u "$u" env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$s" USER="$u" LOGNAME="$u" LANG=C.UTF-8 \
    XDG_DATA_HOME="$s/data" XDG_RUNTIME_DIR="$s/runtime" CONTAINERS_CONF_OVERRIDE="$CONTAINERS_CONF" \
    sh -c 'cd -- "$1" && shift && exec podman "$@"' podman "$s" "$@"
}
# lab_error <log>: why Podman, or a container, stopped: Podman's "Error:" line, else the last line
# that isn't a warning (one after it may be harmless, as dbus's), else the log's last line.
lab_error() {
  grep -m 1 '^Error:' "$1" 2>/dev/null || grep -v ' level=warning ' "$1" 2>/dev/null | tail -n 1 | grep . ||
    tail -n 1 "$1"
}
# lab_check <user>: the whole way on one slot, in a folder laid out as a run's. A container gives
# the folder it mounts from work/ to a user of its own (nobody: an ID of the agent's range), as a
# database's image does at its start, and runs as it; the box's kill reaches it, and leaves
# nothing; a run start's reset and prune leave no container; that folder goes as cleanRuns removes
# a run. Only a process that survives the kill is a wall; the rest is said. Sets lab_ok="" when
# something's off, and lab_ok=unproven when the image didn't pull (the network, not the box).
lab_check() {
  local u=$1 s="$AGENT_ROOT/$1" c pid first said
  c="$s/run-setup-check"
  # As prepareRun makes a run's (cli/lib/sandbox.ts): only out/ keeps the slot folder's group.
  rm -rf "$c"
  agent_sh "$u" 'mkdir -m 2710 run-setup-check && mkdir -m 2750 run-setup-check/out && chmod g-s run-setup-check && mkdir -m 700 run-setup-check/work run-setup-check/work/c'
  if ! podman_as "$u" pull -q "$CHECK_IMAGE" >"$WORK/lab.log" 2>&1; then
    echo "  containers: not run the whole way, the image didn't pull ($(lab_error "$WORK/lab.log")); the next box add tries again"
    [ -z "$lab_ok" ] || lab_ok=unproven
    return 0
  fi
  if ! podman_as "$u" run -d --replace --name shipify-check -v "$c/work/c:/w" "$CHECK_IMAGE" \
    sh -c 'chown nobody:nobody /w && chmod 700 /w && exec su -s /bin/sh -c "touch /w/f && exec sleep 600" nobody' \
    >"$WORK/lab.log" 2>&1; then
    echo "  ✗ containers: one doesn't start as $u ($(lab_error "$WORK/lab.log")): docs/troubleshooting.md, \"Containers don't start\""
    lab_ok=""
    return 0
  fi
  for _ in $(seq 1 30); do [ ! -e "$c/work/c/f" ] || break; sleep 0.3; done
  pid=$(podman_as "$u" inspect -f '{{.State.Pid}}' shipify-check 2>/dev/null || echo 0)
  # nobody is 65534 in the container: the range's ID 65533 (the container's root is the agent).
  first=$(awk -F: -v n="$u" '$1 == n { print $2; exit }' /etc/subuid)
  if [ ! -e "$c/work/c/f" ]; then
    podman_as "$u" logs shipify-check >"$WORK/lab.log" 2>&1 || true
    echo "  ✗ containers: one can't give a folder of a run's to a user of its own, as a database's image does ($(lab_error "$WORK/lab.log"))"
    lab_ok=""
  elif [ "$(stat -c %u "/proc/$pid" 2>/dev/null)" != "$((first + 65533))" ]; then
    echo "  ✗ containers: the check's container didn't run as an ID of $u's range"
    lab_ok=""
  else
    # Podman's group manager is cgroupfs with no delegation: a container stays in its agent's
    # group, in a run the slot's (its memory counts there).
    said=$(sudo -u "$u" cat /proc/self/cgroup)
    if [ "$(cat "/proc/$pid/cgroup" 2>/dev/null)" != "$said" ]; then
      echo "  containers: the check's container left its agent's group ($(cat "/proc/$pid/cgroup" 2>/dev/null)); its memory may not count in the slot's"
      lab_ok=""
    fi
  fi
  if ! kill_agent "$u"; then
    echo "  ✗ a container of $u's outlived the box's kill ($kill_said)"
    walls=""
  fi
  # A run start: runtime/ emptied, then every container, pod, volume and network removed.
  agent_sh "$u" 'chmod -R u+rwX runtime 2>/dev/null; rm -rf runtime && mkdir -m 700 runtime'
  podman_as "$u" system prune --force --volumes >/dev/null 2>&1 || true
  if [ -n "$(podman_as "$u" ps -a -q 2>/dev/null)" ]; then
    echo "  ✗ containers: a run start's prune left a container of $u's"
    lab_ok=""
  fi
  # cleanRuns: plain rm can't remove what the container wrote as its own user; podman unshare can.
  agent_sh "$u" 'chmod -R u+rwX run-setup-check 2>/dev/null; rm -rf run-setup-check 2>/dev/null; true'
  [ ! -e "$c" ] || podman_as "$u" unshare rm -rf "$c" >"$WORK/lab.log" 2>&1 || true
  if [ -e "$c" ]; then
    echo "  ✗ containers: the box can't remove what a container wrote as its own user ($(lab_error "$WORK/lab.log")), so the slot's next run couldn't start"
    lab_ok=""
  fi
}

say "Checking the sandbox"
walls=ok
# wall <user> <path>: the user can't read it (a folder's list, or a file's first byte).
wall() {
  # shellcheck disable=SC2016 # $1 is the inner shell's argument
  if sudo -u "$1" sh -c 'if [ -d "$1" ]; then ls -A -- "$1"; else head -c 1 -- "$1"; fi' wall "$2" >/dev/null 2>&1; then
    echo "  ✗ $1 can read $2"
    walls=""
  fi
}
# What none of them may read: the runner's home and its jobs' folder; on GitHub's machine (setup
# 24), the runner's home, the job's temp folder and workspace (SHIPIFY_WALLS: the job names them),
# its runner's own folder, and its job's process's environment.
closed=("$RUNNER_USER_HOME")
if [ -n "$ALONE" ]; then
  read -r -a named <<<"${SHIPIFY_WALLS:-}"
  closed+=("${named[@]}")
  [ -z "$RUNNER_DIR" ] || closed+=("$RUNNER_DIR")
  [ -z "${worker:-}" ] || closed+=("/proc/$worker/environ")
else
  closed+=("$RUNNER_HOME/_work")
fi
listener=$(pgrep -u "$RUNNER_USER" -f Runner.Listener | head -n 1 || true)
for k in $(seq 1 "$RUNNER_SLOTS"); do
  u=$(agent_user "$k")
  if ! sudo -u "$RUNNER_USER" sudo -n -u "$u" true; then
    echo "  ✗ the runner can't start $u without a password"
    walls=""
  fi
  for p in "${closed[@]}"; do wall "$u" "$p"; done
  [ -z "$listener" ] || wall "$u" "/proc/$listener/environ"
  for j in $(seq 1 "$RUNNER_SLOTS"); do
    [ "$j" = "$k" ] || wall "$u" "$AGENT_ROOT/$(agent_user "$j")"
  done
  # A root container socket (Docker's or Podman's), or the docker group, would give an agent the box.
  for sock in /run/docker.sock /run/podman/podman.sock; do
    if sudo -u "$u" test -w "$sock"; then
      echo "  ✗ $u can write $sock, a root container socket"
      walls=""
    fi
  done
  # No sudo, and no group that gives the machine or the runner's files (setup 24), nor the raw disk
  # (disk, setup 26): on GitHub's machine the job's user has both, and the agent must have neither.
  # Read as root: no try logged.
  # Read whole, then matched: under pipefail, a grep -q that ends first could hide a match.
  case "$(sudo -n -l -U "$u" 2>/dev/null || true)" in
    *"may run the following"*)
      echo "  ✗ $u may use sudo"
      walls=""
      ;;
  esac
  for g in $(id -nG "$u"); do
    case "$g" in
      docker | adm | sudo | admin | wheel | lxd | systemd-journal | disk | "$RUNNER_GROUP")
        echo "  ✗ $u is in the group $g"
        walls=""
        ;;
    esac
  done
done
# The look server's user (setup 16): the runner starts it (else a run has no tools, and says so),
# and it reads none of the runner's folders nor a slot's runs: a bug in a tool's server, which runs
# as it, reaches no further.
if ! sudo -u "$RUNNER_USER" sudo -n -u "$LOOK_USER" true; then
  echo "  ✗ the runner can't start $LOOK_USER without a password, so runs have no tools: run this setup again"
fi
for p in "${closed[@]}"; do wall "$LOOK_USER" "$p"; done
[ -z "$listener" ] || wall "$LOOK_USER" "/proc/$listener/environ"
for k in $(seq 1 "$RUNNER_SLOTS"); do
  wall "$LOOK_USER" "$AGENT_ROOT/$(agent_user "$k")"
done
# The lab, where Podman is: each agent's range works, and slot 1 the whole way (lab_check). Each
# slot is left as a run start leaves it: nothing of its agent's running, runtime/ empty.
# lab_ok: ok, unproven (no container ran: the image didn't pull), "" (they don't work), or none
# (no Podman: the lab didn't install).
lab_ok=none
if [ -z "$CONTAINER$ALONE" ] && command -v podman >/dev/null; then
  lab_ok=ok
  for k in $(seq 1 "$RUNNER_SLOTS"); do
    u=$(agent_user "$k")
    agent_sh "$u" 'mkdir -p -m 700 runtime'
    if ! podman_as "$u" unshare cat /proc/self/uid_map 2>"$WORK/lab.log" | awk 'NR > 1 && $3 >= 65536 { ok = 1 } END { exit !ok }'; then
      echo "  ✗ containers: $u's range of IDs doesn't work ($(lab_error "$WORK/lab.log")): docs/troubleshooting.md, \"Containers don't start\""
      lab_ok=""
    # Its store, as every run of the slot opens it: where setup 8 and 9 failed.
    elif ! podman_as "$u" info >/dev/null 2>"$WORK/lab.log"; then
      echo "  ✗ containers: $u's store doesn't open ($(lab_error "$WORK/lab.log")): docs/troubleshooting.md, \"Containers don't start\""
      lab_ok=""
    elif [ "$k" = 1 ]; then
      lab_check "$u"
    fi
    kill_agent "$u" || { echo "  ✗ $u: a process outlived the box's kill ($kill_said)"; walls=""; }
    agent_sh "$u" 'chmod -R u+rwX runtime run-setup-check 2>/dev/null; rm -rf runtime run-setup-check; mkdir -m 700 runtime' 2>/dev/null || true
    rm -rf "$AGENT_ROOT/$u/run-setup-check"
  done
  [ "$lab_ok" != ok ] || echo "  containers: each agent's range and store work; a container gave its folder to a user of its own and ran as it, the box's kill stopped it, and the box removed what it wrote"
  [ "$lab_ok" != unproven ] || echo "  containers: each agent's range and store work; no container ran yet (the image didn't pull)"
fi
# No command an agent runs can read the agent's memory, where its login is (on a pipe, never in its
# environment): the kernel lets a process read only its own children's (Ubuntu's own setting). On
# GitHub's machine, the job's alone, the layer sets it when it's lower (setup 24); a box's is yours.
if [ -n "$ALONE" ] && [ "$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo 0)" -lt 1 ]; then
  sysctl -qw kernel.yama.ptrace_scope=1 || true
fi
if [ "$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || echo 0)" -lt 1 ]; then
  echo "  ✗ an agent's commands can read its memory: put kernel.yama.ptrace_scope = 1 in /etc/sysctl.d/10-ptrace.conf, then sudo sysctl --system"
  walls=""
fi
# The disk (setup 26, ADR 0084), on every machine, as a run starts each of them (as_user): no agent
# nor the look server changes what the job runs after it, which holds the job's keys and sudo:
# Shipify's copy and Node, the machine's tools, git and its templates, the agent's CLI. And each
# agent can write its own folder and /tmp, where its runs go, else they would fail later, and worse.
for u in $(for k in $(seq 1 "$RUNNER_SLOTS"); do agent_user "$k"; done) "$LOOK_USER"; do
  # A start that fails proves nothing below: said, and not passed.
  if ! as_user "$u" true; then
    echo "  ✗ $u doesn't start as a run starts it${ALONE:+ (through the view, $VIEW)}"
    walls=""
    continue
  fi
  for p in /opt /opt/hostedtoolcache "$TOOL_DIR" /usr/local/bin /usr/share/git-core; do
    if [ -e "$p" ] && as_user "$u" test -w "$p"; then
      echo "  ✗ $u can change $p"
      walls=""
    fi
  done
  [ "$u" != "$LOOK_USER" ] || continue
  for p in "$AGENT_ROOT/$u" /tmp; do
    if ! as_user "$u" test -w "$p"; then
      echo "  ✗ $u can't write $p, so its runs would fail"
      walls=""
    fi
  done
done
# The view itself (setup 26), on GitHub's machine: a folder and a file in it that every user may
# change, made on the disk here, can't be changed through it, nor can anything be made in the
# folder, by any of them; nor in a user namespace of its own (`unshare -r -m`, then a remount),
# whether the image allows one or not: the kernel keeps the disk read-only there. Then they go. A
# box has no view: its disk has nothing open to every user where it matters (above).
if [ -n "$ALONE" ]; then
  probe=$(mktemp -d /etc/shipify/view-check.XXXXXX)
  chmod 0777 "$probe"
  install -m 0666 /dev/null "$probe/f"
  for u in $(for k in $(seq 1 "$RUNNER_SLOTS"); do agent_user "$k"; done) "$LOOK_USER"; do
    : > "$probe/f"
    rm -rf "$probe/d"
    # shellcheck disable=SC2016 # $1 is the inner shell's
    if as_user "$u" sh -c 'echo open >> "$1/f"' probe "$probe" 2>/dev/null ||
      as_user "$u" mkdir "$probe/d" 2>/dev/null ||
      as_user "$u" unshare -r -m sh -c 'mount -o remount,bind,rw / || mount -o remount,rw /; echo open >> "$1/f"' \
        probe "$probe" >/dev/null 2>&1 || [ -s "$probe/f" ] || [ -e "$probe/d" ]; then
      echo "  ✗ $u can change the disk through the view ($VIEW)"
      walls=""
    fi
  done
  rm -rf "$probe"
  [ -z "$walls" ] || echo "  the disk: read-only to each agent and the look server, but for their home, /tmp and /var/tmp"
fi
# The agents' network (setup 9): its rules loaded, and a listener on this machine's own addresses,
# its private IPv4 one and (setup 11) an IPv6 one, which root reaches and no agent does.
# private_ip: this machine's first private IPv4 address, if it has one (a VPS may have none).
private_ip() {
  ip -4 -o addr show scope global 2>/dev/null | awk '{ split($4, a, "/"); print a[1] }' |
    grep -E '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.)' |
    head -n 1 || true
}
# own_ip6: this machine's first IPv6 address but ::1 and link-local ones, if it has one.
own_ip6() { ip -6 -o addr show scope global 2>/dev/null | awk '{ split($4, a, "/"); print a[1] }' | head -n 1 || true; }
# reaches <user> <address> <port>: a TCP connection there within 5 seconds, as the user ("": root).
reaches() {
  local as=()
  [ -z "$1" ] || as=(sudo -u "$1")
  # shellcheck disable=SC2016 # $1 and $2 are the inner shell's
  "${as[@]}" timeout 5 bash -c 'exec 3<>"/dev/tcp/$1/$2"' reach "$2" "$3" 2>/dev/null
}
if [ -z "$CONTAINER" ]; then
  if ! nft list table inet shipify_agents >/dev/null 2>&1; then
    echo "  ✗ the agents can reach your network and the tailnet: their rules aren't loaded (sudo systemctl status $AGENTS_NET_UNIT)"
    walls=""
  elif ips=$(printf '%s\n' "$(private_ip)" "$(own_ip6)" | grep .); then
    # On all of the machine's addresses, IPv4 and IPv6, as a program listens by default.
    node -e 'const s = require("net").createServer((c) => c.end()); s.listen(0, () => console.log(s.address().port))' \
      >"$WORK/net.port" 2>/dev/null &
    probe=$!
    for _ in $(seq 1 30); do [ ! -s "$WORK/net.port" ] || break; sleep 0.2; done
    port=$(cat "$WORK/net.port" 2>/dev/null || true)
    for ip in $ips; do
      if [ -n "$port" ] && reaches "" "$ip" "$port"; then
        for k in $(seq 1 "$RUNNER_SLOTS"); do
          u=$(agent_user "$k")
          if reaches "$u" "$ip" "$port"; then
            echo "  ✗ $u can reach $ip, this machine's own address on your network"
            walls=""
          fi
        done
      else
        echo "  the agents' network: its rules are loaded; not tried on $ip (nothing could listen there)"
      fi
    done
    kill "$probe" 2>/dev/null || true
    wait "$probe" 2>/dev/null || true
  fi
  # This machine's SSH (setup 10), where it listens: root reaches it, no agent does.
  if nft list table inet shipify_agents >/dev/null 2>&1 && reaches "" 127.0.0.1 22; then
    for k in $(seq 1 "$RUNNER_SLOTS"); do
      u=$(agent_user "$k")
      if reaches "$u" 127.0.0.1 22; then
        echo "  ✗ $u can reach this machine's SSH (127.0.0.1:22)"
        walls=""
      fi
    done
  fi
  # Azure's host address (setup 24), on GitHub's machine: root reaches its wireserver, no agent
  # nor the look server does.
  if [ -n "$ALONE" ] && nft list table inet shipify_agents >/dev/null 2>&1; then
    if reaches "" 168.63.129.16 80; then
      for u in $(for k in $(seq 1 "$RUNNER_SLOTS"); do agent_user "$k"; done) "$LOOK_USER"; do
        if reaches "$u" 168.63.129.16 80; then
          echo "  ✗ $u can reach Azure's host address (168.63.129.16)"
          walls=""
        fi
      done
    else
      echo "  Azure's host address: its rule is loaded; not tried (root doesn't reach it here)"
    fi
  fi
fi
# On WSL (this PC, in Windows), two more walls, which are Windows' settings, so yours to set: no
# agent can open a Windows drive, and Windows programs don't run from Linux (interop), since one
# runs as you in Windows, outside every Linux wall. Nothing here changes them (no OS tuning).
windows=""
if [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || grep -qi microsoft /proc/version 2>/dev/null; then
  for f in /proc/sys/fs/binfmt_misc/WSLInterop*; do
    if [ "$(head -n 1 "$f" 2>/dev/null)" = enabled ]; then
      echo "  ✗ Windows programs can run from WSL (interop), as you in Windows"
      windows=open
      break
    fi
  done
  # Windows' drives (C:\ and the rest), wherever they're mounted.
  drives=$(awk '$1 ~ /^[A-Za-z]:(\\134)?$/ {print $2}' /proc/mounts)
  for k in $(seq 1 "$RUNNER_SLOTS"); do
    u=$(agent_user "$k")
    for d in $drives; do
      # shellcheck disable=SC2016 # $1 is the inner shell's argument
      if sudo -u "$u" sh -c 'cd -- "$1" || ls -A -- "$1"' wall "$d" >/dev/null 2>&1; then
        echo "  ✗ $u can open $d, a Windows drive"
        windows=open
      fi
    done
  done
fi
if [ -n "$windows" ]; then
  walls=""
  echo "On WSL, the agents can reach Windows (above). To close it, put this in /etc/wsl.conf:"
  printf '    [interop]\n    enabled=false\n    appendWindowsPath=false\n    [automount]\n    options="metadata,umask=077"\n'
  echo "  (or, under [automount], enabled=false: no Windows drives in WSL at all), then run"
  echo "  wsl --shutdown in Windows, open Ubuntu again, and run box add again."
  echo "  It means no Windows programs from WSL (a link opening in your browser, explorer.exe):"
  echo "  if you need them, make a Pi or a spare Linux machine the box instead (docs/box-setup.md)."
fi
# Setup 14: a check that fails leaves its mark, and no task's agent starts here until a setup passes
# it (lib/sandbox.ts, prepareRun): a box that updated itself with nobody there never runs tasks
# with a wall open. The due run and the clean-up still run, and say so. On GitHub's machine (setup
# 24), the run stops before its agent, and the task says why.
if [ -z "$walls" ]; then
  install -d -m 0755 /etc/shipify
  echo "box setup $SETUP_VERSION's sandbox check failed on $(date -u '+%Y-%m-%d %H:%M UTC')" > "$SANDBOX_OPEN"
  chmod 644 "$SANDBOX_OPEN"
  if [ -n "$ALONE" ]; then
    echo "The sandbox isn't right on GitHub's machine (above), so this run's agent doesn't start: the next run gets a new machine."
  else
    echo "The sandbox isn't right (above), so no task runs here until it is; it's safe to run this again."
  fi
  exit 1
fi
rm -f "$SANDBOX_OPEN"
echo "  done: $RUNNER_SLOTS agent(s) and the look server's user, each walled off"
# The sandbox layer alone ends here: the rest is a box's.
if [ -n "$ALONE" ]; then
  say "Done: the sandbox layer, checked, so this run's agent may start"
  exit 0
fi

# cloud-init off, once the box is set up (setup 17): an image's first boot is its job (the user,
# the network, SSH's keys), but at every boot after it, it put back the image's hostname and
# /etc/hosts (a rename undone) and could rewrite the network. What it wrote stays, the network's
# netplan file too; it just runs no more. Not in a container, nor on this PC without --manage. To
# undo: sudo rm /etc/cloud/cloud-init.disabled.
if [ -z "$CONTAINER" ] && [ -d /etc/cloud ] && [ ! -e /etc/cloud/cloud-init.disabled ] &&
  ! { [ "${SHIPIFY_HERE:-}" = 1 ] && [ "${SHIPIFY_MANAGE:-}" != 1 ]; }; then
  say "cloud-init off: the box keeps its own name and network"
  touch /etc/cloud/cloud-init.disabled
  echo "  done: from the next boot, nothing puts back the image's hostname, /etc/hosts or network"
fi

# Which setup this box has, for ship doctor. With --manage, noted as not finished until that part
# ends (Tailscale's sign-in missed, Cockpit not served, a Ctrl-C), so doctor names the box until its
# firewall is on.
record() {
  # As its user, not root: a link put in its place can't send root's write elsewhere.
  printf '%s\n' "$@" | sudo -u shipify tee /home/shipify/.shipify-setup >/dev/null
}
if [ "${SHIPIFY_MANAGE:-}" = 1 ]; then record "$SETUP_VERSION" "manage: not finished"; else record "$SETUP_VERSION"; fi

# --manage last, once the sandbox checked out: Tailscale's sign-in waits for you (15 minutes at
# most), and when this part stops, the box still works and gets its sandbox label.
managed=0
if [ "${SHIPIFY_MANAGE:-}" = 1 ]; then
  # Not `(manage) || …`: bash ignores set -e inside a function run that way.
  set +e
  (manage)
  managed=$?
  set -e
  [ "$managed" != 0 ] || record "$SETUP_VERSION"
fi
# Never "done" when something's left. The box works, and its slots get their label, either way:
# exit 4 when --manage stopped (the firewall may not be on), else exit 3 when containers don't work
# (a task that needs one can't run). box add reads both. A box in Docker makes no containers.
[ "$managed" = 0 ] || {
  say "Done, except --manage: it stopped (above), so this machine may still take connections from outside Tailscale"
  echo "The box takes tasks. Run the same command again, with --manage; until it finishes, ship doctor names this box."
}
no_lab=""
if [ -z "$CONTAINER" ] && [ "$lab_ok" != ok ] && [ "$lab_ok" != unproven ]; then
  no_lab=1
  if [ "$lab_ok" = none ]; then
    say "Done, except containers: they didn't install (above)"
  else
    say "Done, except containers: their check failed (✗ above)"
  fi
  echo "The box takes tasks; one that needs a container may fail. Run the same command again; if it says the"
  echo "same, docs/troubleshooting.md (\"Containers don't start\") has the fix."
fi
[ "$managed" = 0 ] || exit 4
[ -z "$no_lab" ] || exit 3
say "Done: ask \"how is this box doing?\" (a task, or the bot) to check it"
