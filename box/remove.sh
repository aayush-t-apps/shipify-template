#!/usr/bin/env bash
# Take Shipify off this machine (docs/box-setup.md, "Taking Shipify off a machine"): what
# box/setup.sh made for the box, and nothing of the machine's own. `pnpm ship box remove <name>
# --purge` runs it with sudo (here.sh --remove --purge too), once GitHub has forgotten the slots.
# Goes: the slots' services; the users shipify, shipify-agent-<k> and shipify-look (setup 16), with
# their ID ranges, folders and processes (the containers' images too); the sudo rules; the update rule for the slots; the
# agents' network rules; the containers' settings for the agents; /opt/shipify; the box's own
# update (setup 14), with its settings, its folder and its log; the slots' check (setup 22); the
# slots' memory rule (setup 23).
# Stays, as the machine's own: automatic updates (with the restart from 04:30, shipify-restart),
# Ubuntu's normal updates where setup added them, SSH by key only, zram, never sleeping, the
# watchdog, the journal's limit, cloud-init off (setup 17), and with --manage Tailscale, Cockpit and
# the firewall; and the tools it installed (Node, gh, Podman), which the docs say how to remove.
# Safe to run again: what's gone already is skipped.
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run it with sudo."; exit 1; }
say() { printf '\n== %s\n' "$*"; }

# Setup 21 named the restart's units shipify-box-restart, as a slot's: moved to setup 22's name, so
# the restart stays with the machine's own updates and goes with no slot.
if [ -e /etc/systemd/system/shipify-box-restart.timer ]; then
  systemctl disable --now -q shipify-box-restart.timer 2>/dev/null || true
  for x in service timer; do
    [ ! -e "/etc/systemd/system/shipify-box-restart.$x" ] ||
      mv "/etc/systemd/system/shipify-box-restart.$x" "/etc/systemd/system/shipify-restart.$x"
  done
  systemctl daemon-reload
  systemctl enable -q --now shipify-restart.timer 2>/dev/null || true
fi

say "The slots' services, their check (setup 22) and their memory rule (setup 23)"
systemctl disable --now -q shipify-slots-check.timer 2>/dev/null || true
rm -f /etc/systemd/system/shipify-slots-check.timer /etc/systemd/system/shipify-slots-check.service \
  /usr/local/sbin/shipify-slots-check
rm -rf /etc/systemd/system/shipify-box-.service.d
for f in /etc/systemd/system/shipify-box-*.service; do
  [ -e "$f" ] || continue
  unit=${f##*/}
  systemctl disable --now -q "$unit" 2>/dev/null || true
  rm -f "$f"
  echo "  ${unit%.service}: gone"
done
systemctl daemon-reload

say "The agents' network rules"
systemctl disable --now -q shipify-agents-net.service 2>/dev/null || true
rm -f /etc/systemd/system/shipify-agents-net.service /etc/shipify/agents-net.nft
nft delete table inet shipify_agents 2>/dev/null || true
systemctl daemon-reload
echo "  gone"

say "The runner's, the agents' and the look server's users, with their ID ranges, folders and processes"
for u in $(getent passwd | cut -d: -f1 | grep -E '^shipify(-agent-[0-9]+|-look)?$' || true); do
  # As the user first: that reaches its containers too, which run as IDs of its range. `--` before
  # -1: Ubuntu 26.04's kill reads `-KILL -1` as no process.
  sudo -u "$u" kill -KILL -- -1 2>/dev/null || true
  pkill -KILL -u "$u" 2>/dev/null || true
  usermod --del-subuids 0-4294967294 --del-subgids 0-4294967294 "$u" 2>/dev/null || true
  if userdel "$u"; then echo "  $u: gone"; else echo "  ✗ $u stays (above)"; fi
done
rm -rf /home/shipify /srv/shipify-agent-* /opt/shipify /var/log/shipify-box-updates.log
for deny in /etc/cron.deny /etc/at.deny; do
  [ ! -f "$deny" ] || sed -i -e '/^shipify-agent-[0-9]*$/d' -e '/^shipify-look$/d' "$deny"
done

say "Its rules"
rm -f /etc/sudoers.d/shipify-agents /etc/needrestart/conf.d/50-shipify-box.conf \
  /etc/containers/shipify-agents.conf /etc/containers/registries.conf.d/50-shipify.conf /etc/containers/nodocker
# The box's own update (setup 14): the command, its settings, its folder, its log, and a failed
# sandbox check's mark.
rm -f /usr/local/sbin/shipify-box-update /etc/shipify/box.env /etc/shipify/sandbox-open /var/log/shipify-box-update.log
rm -rf /var/lib/shipify
rmdir /etc/shipify 2>/dev/null || true
echo "  the sudo rules, the update rule for the slots, the agents' container settings and the box's own update: gone"

say "Checking nothing of the box is left"
left=$(
  {
    systemctl list-unit-files 'shipify-box*' 'shipify-agents-net*' 'shipify-slots-check*' --no-legend 2>/dev/null
    getent passwd | grep '^shipify'
    grep -H '^shipify' /etc/subuid /etc/subgid
    ls -d /home/shipify /srv/shipify-agent-* /opt/shipify /etc/sudoers.d/shipify-agents /usr/local/sbin/shipify-box-update \
      /usr/local/sbin/shipify-slots-check /etc/systemd/system/shipify-box-.service.d
  } 2>/dev/null || true
)
if [ -n "$left" ]; then
  printf '  ✗ still here:\n%s\n' "$(printf '%s\n' "$left" | sed 's/^/    /')"
  echo "It's safe to run this again."
  exit 1
fi
echo "  nothing: Shipify is off this machine"
