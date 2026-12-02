# Security

Who holds which key, what the agent can and can't reach, and what to do if something leaks. The
design is ADR 0031's; the baseline every project gets is ADR 0006's.

**In short:**
- **You are the only approver.** Your merge on GitHub, or your `yes` to a list, from GitHub or your
  chat (ADR 0049). Nothing else approves, and nothing merges or deploys from a chat.
- **The agent only thinks.** It runs as a Linux user of its own, with read-only keys, and writes
  only its own folder. The box makes every change.
- **Write keys come after it.** They're minted once the agent has stopped, for the one repo the
  run changes, and an act key only for calls you approved.
- **A box keeps no secret between runs.** What needs more keys runs on GitHub's machines.

## Who holds which key

Names only: no value appears in any doc, file or log. This table says what each key may do and
which steps hold it. The list of every key, when each expires and how to replace it:
[setup.md](setup.md#tokens-and-secrets).

| Key | What it may do | Where it lives | Lasts |
|---|---|---|---|
| your GitHub login | everything: asks, approvals, merges | you, with two-factor sign-in on | always |
| `shipify-pc` | `gh` and `ship` on the PC: fine-grained, the org only | the PC's `gh` login | the date you give it (`ship doctor` warns) |
| `SHIPIFY_BOT_KEY` | mint the bot's one-hour tokens | shipify secret; a run's mint steps and the `github` job, never the agent's step | doesn't expire |
| `SHIPIFY_REPOS_KEY` | mint the repos App's one-hour tokens, on the accounts that installed it (ADR 0045) | shipify secret; its mint steps in a run and the `github` job, never the agent's step; the one step that reads every secret (a new project's keys) skips it by name, as the bot's | doesn't expire |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude Code's login | shipify secret; the think step (and a stay's, ADR 0057) only when the run's agent is Claude Code, handed to the agent on a pipe it reads once, never in its environment | a year |
| `CODEX_AUTH` | Codex's login: your ChatGPT session (ADR 0074): it can use Codex on your plan | shipify secret; the think step (and a stay's) only when the run's agent is Codex, written as a file in its run's own home, which its commands can read, so never in a read run or a guest's; written back by `ship run renew` with a token for that alone, only as the same account's newer session | until OpenAI ends the session (sign out of all sessions in ChatGPT's security settings to end it at once) |
| `AI_GATEWAY_API_KEY` | pi's and OpenCode's models, through Vercel's AI Gateway (a gateway; the `-vercel` agents): it can spend your Vercel credits | shipify secret; the think step only when the run's agent is one of those, handed to the agent on a pipe it reads once, never in its environment; the PC's credentials file | until you delete it in Vercel. Set a spend limit there |
| `OPENROUTER_API_KEY` | pi's and OpenCode's models, through OpenRouter (a gateway): it can spend your credits there | shipify secret; the think step only when the run's agent is pi or OpenCode, handed to the agent on a pipe it reads once, never in its environment; the PC's credentials file | until you delete it on OpenRouter. Set a spend limit there |
| `SHIPIFY_NOTION_READ`; Drop's read token (`SHIPIFY_DROP_READ_ID`, `SHIPIFY_DROP_READ_SECRET`) | read the Notion pages you connect; list your drops (Drop refuses a change from it once its `ACCESS_READ_ID` names it: [tools.md](tools.md#drop-setting-it-up-once-about-10-minutes)) | shipify secret; the think step (a look key), which hands it to the run's look server (`shipify-look`, ADR 0077) on its stdin, never to the agent; never a guest run's (ADR 0071) | no expiry; Drop's, the duration you gave it |
| `SHIPIFY_NOTION_WRITE`; Drop's write token (`SHIPIFY_DROP_WRITE_ID`, `SHIPIFY_DROP_WRITE_SECRET`) | change those pages; make, change or revoke drops | shipify secret; the apply step only, and only for calls decide found approved | no expiry; Drop's, the duration you gave it |
| `SHIPIFY_DOOR_APP_KEY` | the door App (below): write your words onto tasks, read runs, runners and variables, on shipify only | the edge Worker only, put there from the PC by `ship door setup` | doesn't expire; rotate yearly (the watch reminds you) |
| `TELEGRAM_TOKEN` | the bot speaks and reads its own chats | the edge Worker; the PC's credentials file. Never on a box | until you revoke it in @BotFather |
| `TELEGRAM_SECRET` | proves a call to `/door/telegram` came from Telegram | the edge Worker; the PC's credentials file | until `ship add telegram --new` |
| `CF_DEPLOY_TOKEN` (`shipify-deploy`) | deploy Workers | each app's `CLOUDFLARE_API_TOKEN`; shipify secret (the edge's deploy, a merged plan's `prepare`); the PC's credentials file | see Cloudflare |
| a box's runner registration | take shipify's jobs, by its labels; no GitHub API access | on the box | until removed (GitHub drops a runner offline 14 days) |
| a project's deploy and runtime keys | deploy and run that app | that project's secrets | each its own |

**The tokens a run gets,** only while it runs:

| Token | Which steps | What it can do |
|---|---|---|
| the bot's read-only tokens (one hour each) | plan's, minted right before plan, which a talk run's agent reads with too (ADR 0081); the finish's, decide's and apply's: plan's while it lasts, else one minted after think (think's `long`; ADR 0059: the finish fetches main with it, with no agent) | read every project: code, PRs, issues, statuses, runs, a PR's checks. Every read token of the job has these same permissions |
| the agent's read-only token (one hour, minted right before think, and not renewed: an agent working longer reads GitHub only in its first hour, ADR 0059) | think (the agent's copy), when plan names the repos its agent reads (`repos`) | read the same, but in a work run only its project or repo and Shipify. A talk run's agent reads every project, as its profile says: it gets no token of its own, but plan's, which has the same reach (ADR 0081). It could revoke that token, which would only fail its own run's reads after it. A read run's agent gets none: the box keeps it, for the task and your repos it reads (ADR 0044). A guest run's agent gets no GitHub key at all: its secrets are empty but for its login, and a guest's stay hands its agent no token (ADR 0071, [below](#a-guests-run)) |
| the run's look token (`SHIPIFY_LOOK_TOKEN`, 32 random bytes, made by think for each ask's look server: a stay's turn gets a new one) | think (the agent's copy), when the run offers tools (ADR 0077) | the run's look calls, through its look server on `127.0.0.1`: on this box alone (nothing comes in), and only until the run ends, when the server ends with it |
| `GITHUB_TOKEN` (the workflow's own) | the task step, plan, decide, apply; the runner of think and of a stay, never their agent (below) | write shipify's issues and comments, start runs |
| the write token | apply, minted after decide | contents and PRs on the one repo decide named; workflows write whenever the run's commits touch a workflow file, and for the push of a workflow change you approved (below) |
| the files token | apply, when the run made files | write shipify's `shipify-files` branch |
| an act key (a tool's write key) | apply, when decide found the calls approved | the approved calls, made by the box |
| the run's OIDC token | apply, and the plan step's file fetch | prove the run to the door; nothing else |
| the bot's full token | the `github` job, on GitHub's machines, no agent | a merged plan's repo, settings and keys; release, down, up, rollback (its Actions write starts an app's pipeline: no other token has it); on the status task, once a week, started by the clean-up: closes the open PRs of tasks closed 7 days ago or more, and deletes their `task/…` branches, in every repo the bot reaches (task #779) |
| the bot's status token | the due run | read commits, statuses and runs, to follow deploys and previews |
| the repos App's tokens (ADR 0045), on a task on another of your accounts | plan's (read); the agent's (read, its repos there only); apply's write token (contents and PRs, one repo, never workflows); the `github` job's (its PRs there) | the same as the bot's, on that account alone |

## The agent's sandbox

On a Pi or VPS ([box-setup.md](box-setup.md#the-agents-own-user)), slot k's agent
runs as `shipify-agent-<k>`, a system user with no password and no login shell.

- **Started through one sudo rule:** `shipify ALL=(shipify-agent-1,…,shipify-look) NOPASSWD:
  ALL`, in `/etc/sudoers.d/shipify-agents`, installed only once `visudo` accepts it. The runner can
  become an agent or the look server's user (below); neither can become the runner or anyone else.
- **The tools' look keys stay with the run's look server** (ADR 0077, box setup 16): for a run that
  offers tools, think starts it as `shipify-look`, a user of its own with no home, shell or range
  of IDs, and hands it the look keys and a new run token on its stdin. It starts each tool's server
  with that tool's keys, listens on `127.0.0.1` only, and answers only a request with the run's
  token, for the run's look calls: an act call, or one the run doesn't offer, is refused and sent
  nowhere. The agent holds the token alone, so a command it runs, or a package a project's tests
  load (the npm worms of 2025 took every token in reach), finds no look key: the token reaches
  nothing off the box, and stops when the run does. The server records each call it sends on,
  so a look call a command made counts as the run's read too. Its user reads none of the runner's
  folders nor a slot's runs (the sandbox check proves it), and the agents' network rules cover it.
- **As root, the runner may only start the box's own update** (setup 14):
  `shipify ALL=(root) NOPASSWD: /usr/local/sbin/shipify-box-update`, root's own file. It reads a
  read token on stdin, and root downloads `box/setup.sh` from your copy's default branch itself,
  into a folder only root opens; nothing the runner or an agent can write is run as root. So a
  job's code can start the update, never choose what it runs: what runs as root is what you
  merged, as when you ran the setup yourself. A setup whose sandbox check fails leaves a mark, and
  no agent starts on the box until a setup passes it.
- **Kept per slot, never per task's work:** the slot's `cache` and `data` (its `~/.cache` and
  `~/.local/share` link there), so packages, pnpm and a test browser download once per slot. Only
  that slot's agent can reach them; pnpm checks its store's files before it uses them; the weekly
  clean-up trims what no run has read in 30 days. A task's work, home and files never outlive it.
  Its containers' images are kept in `data/containers` for at most a week
  ([What a box keeps between runs](#what-a-box-keeps-between-runs)).
- **A guest's run has caches of its own** (ADR 0071): its `~/.cache` and `~/.local/share` are
  folders inside its own run folder, not links to the slot's. Every other run on a slot shares the
  slot's (ADR 0071's stress test found it), so what a run leaves there, a later run uses. A guest's
  run leaves nothing there that reaches a later run of yours: its caches go with its run folder.
- **A fresh folder per run:** `/srv/shipify-agent-<k>/run-<id>/`:

  | Folder | Holds |
  |---|---|
  | `home`, `config`, `tmp` | its HOME, the agent's settings and sessions (Claude Code's with a link to the skills in its read-only copy of Shipify, made as the agent), its temp files |
  | `work` | its own clone of the project or repo it changes, never the runner's checkout |
  | `read` | the repos the task reads (`look at`, ADR 0044), and what a talk run clones itself: newest commit only |
  | `in` | what it reads: the prompt (the playbook in it), your files, its tools' settings (`in/tools`, pi's settings folder and OpenCode's config), written as the agent |
  | `out` | what the runner takes back: `result.json`, files, its commits as a git bundle |

- **An empty environment:** every command starts with `env -i` and only the names it needs.
  Secrets come on stdin, never on a command line.
- **What it holds:** its login (only the run's agent's: its own, or its gateway's key, which
  reaches it because it calls the model), a read-only GitHub token, and the run's look token (not
  a tool's key: the look server holds those, above). A read run's agent holds its login alone
  (below), and so does a guest run's: no GitHub key, no tool, no notebook
  ([A guest's run](#a-guests-run)).
- **Its login on a pipe, never in its environment:** the wrapper puts it on fd 3, a pipe the agent
  reads once at its start. Claude Code reads it with its own setting, and pi and OpenCode through
  Shipify's gate, which hands it to the gateway's provider alone (OpenCode's config holds no key, so
  an OpenCode without the gate can't call the model). So a command the agent runs, or a page that tricks it into
  running one, finds it nowhere: not in its own environment, not in the agent's
  (`/proc/<pid>/environ`), not in a file, and the pipe is empty by then. Nor in the agent's memory:
  the kernel lets a process read only its own children's (`kernel.yama.ptrace_scope` 1, Ubuntu's
  own). The sandbox check proves both with a dummy login. The read-only GitHub token and the look
  token stay in its environment, since `gh` and the agent's tools' settings read them there.
- **A new version under check** (ADR 0079): when a work run on Shipify moves its agent's pin, the
  think step installs that version and asks it a few fixed questions with the login, before you
  review its PR (before, a version got the login only after your merge). The walls are think's:
  the agent's own user, in the run's own `check/` folder, its own HOME and settings, the login on
  fd 3 and no other key (no GitHub token, look token or tool), the network as think's. Nothing the
  agent wrote runs then: the install's words, the adapter, the prompts and the reader are main's,
  and from the branch the box takes one value, a plain version, with the install otherwise main's
  and no advisory listed against it; the branch's code runs only in `make verify`, after, with no
  login. So a bad release reaches what it would after your merge, only sooner. Its record
  (`tests/fixtures/checked/<agent>.json`) holds fixed fields only: never the login, a key or the
  agent's words; the secret scan checks its commit, as every commit.
- **Codex's login is a file its commands can read** (ADR 0074, accepted with its merge): Codex
  takes your ChatGPT session only from its home, so the run writes it there (the run's own
  `config/codex/auth.json`, mode 600). A page that tricks it into running a command could send
  the session out: someone could then use Codex on your plan until you sign out of all sessions in
  ChatGPT's security settings. So Codex thinks for your own runs only, as they hold your read-only
  GitHub key: never for a read run (it runs no command, and Codex has no way to turn its commands
  off) or a guest's (their commands could read your session, and OpenAI's terms forbid sharing
  your account). Those runs go to the default agent; a guest's picker doesn't list Codex, and a
  guest's `use codex` is refused. The box writes a renewed session back only when it's the same
  account's, refreshed later.
- **Codex's sign-in from a chat** (`codex sign in`, ADR 0074) runs on GitHub's machine, in the
  github job, with no agent: never on a box, which holds no key to set secrets. Only you say it:
  the door refuses it from a guest, and the box reads a guest's as words. Its one-time code is
  shown on your task and in your chat, which only you see; it works once, for 15 minutes, and
  only signs in the account that types it (someone who saw it could at most put their own session
  in its place, which the ✓ reply's plan would show). Codex's sign-in is handed none of the job's
  keys (only what `npx` needs: `PATH`, `HOME` and the like). The session goes from Codex's own file
  straight to the secret, never printed, and the folder is gone after.
- **Its clone's key** reaches git through the clone's own environment, on stdin (`GIT_CONFIG_*`,
  `cli/lib/clones.ts`), never on its command line, where `ps` would show it to the box's other
  users. The agent's own git is given no key: its clone has every object it needs (the same read
  token reaches the agent as `GH_TOKEN` in a talk or a work run, for `gh`).
- **What it never holds:** a write token, `GITHUB_TOKEN`, an act key, a channel's key, the door's
  keys, a deploy key, the run's OIDC request. The sandbox refuses those names outright
  (`cli/lib/sandbox.ts`).
- **Its own settings only:** Claude Code starts with `--setting-sources user --strict-mcp-config`,
  pi with `--no-approve` (nothing of a project's `.pi`), and OpenCode with no project config,
  plugins, Claude Code files, repo's skills or logins of its own, and its own config folder
  read-only, so nothing in a project's files adds hooks or tools, and nothing is installed when it
  starts.
- **One repo's instructions:** a work run's agent follows its clone's `AGENTS.md` alone, never a
  repo it reads, your files or Shipify's copy: Claude Code reads the clone's `CLAUDE.md` as an
  added folder's, never one in a folder it writes (`claudeMdExcludes`), and OpenCode gets the file
  by its path, its gate dropping the instructions its read tool adds from any other folder. A talk
  run and a read run follow no repo's ([agents.md](agents.md#where-it-runs-and-what-it-holds)).
- **The same rules at every ask:** before each one (the first, a catch-up, the fix round), what its
  agent reads its rules or code from that a command could write is made fresh, as the agent: its
  settings folder (`in/tools`, pi's whole settings folder) emptied and given again, Claude Code's
  `settings.json`, OpenCode's `~/.opencode`, its cache and its own config folder. So a run, or a
  dependency's install script it ran, can't change the rules a later ask starts with: a hook, a
  plugin, an extension, an address for the model's calls. OpenCode's sessions' database stays
  between asks (its sessions are there), and holds a login whose config OpenCode fetches, so its
  gate also checks the config OpenCode runs with: a plugin besides the gate, or the gateway's
  calls sent anywhere else, and the key is never handed, and the run says why.
- **pi's gate is Shipify's rules, not pi's:** pi has no permission system of its own, so Shipify's
  gate (`cli/lib/agents/pi-gate.mjs`) checks each of its tool calls before it runs: the commands
  every agent must never run, the folders it may write, the look calls
  ([agents.md](agents.md#pis-adapter)). OpenCode loads the same checks as its plugin
  (`opencode-gate.mjs`), since its own rules miss `env git push` and `/usr/bin/git push`; its
  helpers run in its process, under the same gate, which names each call it checks, so a helper's
  read of the web counts as the run's ([agents.md](agents.md#opencodes-adapter)). The Linux user,
  the read-only tokens and no write key remain the real boundary.
- **An agent's own rules are a layer, not a wall** (ADR 0041, ADR 0043): so there's no list of what
  it may run. It runs any command but `git push` and `git stash` (refused in every part of a
  command, and after git's options), reads anywhere its Linux user can, and writes in its clone and
  `out/`. Those rules keep it from the box's jobs and bind the helpers it starts in its own
  process. pi's and OpenCode's gate also looks inside another command (`sh -c '…'`, `eval`, find's
  `-exec`) and past a wrapper or a path (`/usr/bin/env`, `sudo -u who`); Claude Code's rules
  don't, and a program a script runs isn't matched by any. Those fail all the same on the walls
  below, which hold for it, its helpers and anything it starts.
- **The walls it can't cross:**
  - the runner's home, `/home/shipify` (0700): its runners, jobs' folders, logins and caches,
    its cache of actions too (box setup 19: what's in it runs with the bot's key);
  - anything the runner writes (its services run with `UMask=0077`);
  - a runner process's environment (`/proc/<pid>/environ`), where the job's tokens are;
  - another slot's runs (each slot's folder is 2711, its own: another user can pass through it,
    never list it or enter a folder in it);
  - on WSL, Windows: its drives and its programs, which `/etc/wsl.conf` closes
    ([box-setup.md](box-setup.md#this-pc));
  - any private network (box setup 9): your home network (the router, a camera, a NAS, another
    box), the tailnet and a cloud's metadata address; and every IPv6 address but `::1` (box setup
    11), since a home network's IPv6 addresses are public. A table of its own in nftables refuses
    what the agent's user, or an ID of its containers' range, sends there; DNS alone stays open.
    The setup proves it, over IPv4 and IPv6, before the slots get their label
    ([box-setup.md](box-setup.md#the-agents-own-user));
  - the box's own SSH and Cockpit on `127.0.0.1` and `::1` (ports 22 and 9090, box setup 10), where
    an agent could keep guessing your password. Another service of yours on the box's `127.0.0.1`
    is open to it: keep a password on it;
  - a root container socket (`/run/docker.sock`, `/run/podman/podman.sock`) or the docker group:
    either would give it the box, so it can write to neither;
  - the machine's tools in `/opt/shipify`: it reads and runs them, and changes none.
- **Containers, its own** (box setup 8, ADR 0064): `docker run` and `docker compose` are rootless
  Podman as the agent's own user, in a user namespace it owns, with a range of 65,536 IDs of its
  own (`/etc/subuid`). No Docker Engine, no root daemon, no socket. A container reaches only what
  its agent reaches (the network, its slot's folder), and gets no key the agent doesn't pass it.
  **The one limit set aside:** inside that namespace the agent is root, so it reaches more of the
  kernel's code (mounts, network namespaces, firewall rules there); a kernel bug there could give
  it the box. It could already do this before, through `aa-exec` and one of Ubuntu's own AppArmor
  profiles, so this isn't a new reach, and Ubuntu's limit on user namespaces was never a wall here.
  What defends it is the kernel's security updates, installed each day with a restart from 04:30
  when one needs it, once no slot runs a task. A stronger wall (gVisor, a VM per run) is for later, if a run ever needs it.
- **Nothing outlives its run:** after it thinks, and at its time limit, every process of its user
  is killed, and checked gone (its range's too: its containers' processes) before any step with a
  write key starts. It can't use cron or at. Its containers' records, volumes and networks go when
  the slot's next run starts.
- **A check** (`checks/<name>.mjs`, a repeat's script) runs the same way: as the agent's user, with
  no keys, for a minute at most.
- **Proven, then labelled:** `box add` checks every wall before it gives the slots the `sandbox`
  label, which run jobs need. With Podman, that includes a container run as one agent the whole
  way: the box's kill must leave no process of the agent or its range. `ship doctor` checks again
  in each box's weekly clean-up (the socket wall too), and `pnpm ship selftest sandbox` reads that
  from the status task.
- **Every box is set up this way,** this PC's too (`box add` with no target): one script, one
  sandbox, and the same check before the label (ADR 0047). On this PC, its SSH settings and network
  are left as they are.
- **In a job, an agent runs only in a sandbox** (ADR 0083, `onBox()` in `cli/lib/sandbox.ts`): a
  box's slot, or slot 1 on GitHub's machine once its layer's check passed. Otherwise the run stops
  before the agent and says why. Before, a run that landed off a box would have run its agent as
  the runner's own user, which there has sudo. Only your PC, outside Actions, runs an agent as you.
- **Since setup 24, every box too:** the wall also refuses Azure's host address `168.63.129.16`
  (after DNS, which stays open), and the check also proves no agent may use sudo and none is in a
  group that gives the machine or the runner's files (docker, adm, sudo, admin, wheel, lxd,
  systemd-journal, the runner's group), nor the raw disk (disk, since setup 26).
- **One promise on every machine** (setup 26, ADR 0084): the agent can write only its own folder
  and `/tmp`, and neither it nor the look server can change what the job runs after them. The
  check proves it before an agent starts, on a box and on GitHub's machine alike, as each agent and
  the look server's user, started as a run starts them: none can change `/opt`, the machine's tools
  (`/opt/shipify/tool`, GitHub's tool cache), `/usr/local/bin` or git's templates, and each agent
  can write its own folder and `/tmp`. A box keeps it with its OS's own disk, closed to other
  users; GitHub's machine with the view (below).
- **On GitHub's machine** (ADR 0083, while no box is online,
  [box-setup.md](box-setup.md#when-no-box-is-online-githubs-machines)): each run sets up box
  setup's sandbox layer (`SHIPIFY_LAYER=sandbox`) and its check, before the agent. The same walls
  and the same user (`shipify-agent-1`), with these differences:
  - **The one new risk is the runner's root:** there, the job's own user may start anyone through
    GitHub's sudo rule. The layer keeps the agent off it: the agent can't use sudo, is in none of
    the groups above, and can't read the job's temp folder and workspace, the runner's folder or the
    job process's environment (the check proves each, and sets `kernel.yama.ptrace_scope` to 1).
    The layer fails closed: `/etc/shipify/sandbox-open` stays until the check passes, so a changed
    image stops the run before the agent, and the next run gets a new machine. The CLI's umask is
    077 there.
  - **Nothing the job runs after the agent is the agent's to change: the disk is read-only to it**
    (setup 26, ADR 0084). GitHub's image leaves much of its disk open to every user (`chmod -R 777`
    on `/opt`, `/usr/share`, `/usr/local/bin`, `/usr/lib/jvm` and more), which would let an agent
    change Shipify's copy in the tool cache or put a `git` ahead of the real one, and the job would
    run it with its keys. So the agent and the look server see the disk through the view,
    `/etc/shipify/view`: root's, written by the layer, it starts each command as them in a mount
    namespace of its own where the disk is read-only, but for the user's home, `/tmp` and
    `/var/tmp`. Read-only covers every file, whatever the image leaves open; nothing on the disk is
    changed or closed. A user namespace the agent makes keeps it read-only (the kernel locks those
    mounts), and the check tries one. Node and pnpm come from box setup itself
    (`SHIPIFY_LAYER=node`, in `/opt/node`), never the image's tool cache.
  - **The one rule the view adds:** no process of the agent's or the look server's user runs
    outside a view while an agent runs, as such a process could reach the writable disk through
    another's `/proc/<pid>/root`. Every start as them goes through one function, `sudoAs()` in
    `cli/lib/sandbox.ts`, the kill too, and a test holds the CLI to it; `killAll()` proves none is
    left before a run. Nothing else starts one: `sudo` starts no systemd user session, there is no
    linger, and cron and at are denied to them. `onBox()` starts no agent without the view.
  - **The check proves the view itself:** as each agent and the look server, a folder and a file
    that every user may change, which the check makes on the disk, can't be changed through it,
    nor can anything be made in the folder, in a user namespace of its own too. Then the check
    removes them. If any of it fails, no agent starts, and the next run gets a new machine: there is
    no fallback.
  - **Less is kept than on a box:** one run a machine, no kept caches, and GitHub deletes the
    machine after the job.
  - **No way in:** no SSH, Tailscale or Cockpit; the runner only connects out to GitHub.
  - **The host's address refused:** root reaches `168.63.129.16:80`, and the check proves no agent
    nor the look server does.
  - **Actions' cache** (the built CLI, the agent's CLI) is written only from main, before the agent
    starts; its token is never the agent's.
  - **GitHub sees the run,** as it sees CI.
  - CI's `sandbox` job runs box setup's Node and the layer with its check, with no key and no
    agent, when a merge changes `box/setup.sh` or `task.yml`.

## A repo you don't own

ADR 0044. A repo outside your account (`look at acme/tool`) is data. A prompt injection needs three
things: your private data, the untrusted text, and a way out. The **read** profile leaves only the
text, and a command list never could (`cat /proc/self/environ` and the web reach past one).

- **Reading tools only:** Claude Code runs with `--restricted --tools Read,Grep,Glob` (no command or
  code tool, no WebFetch, file tools kept inside its folders; checked live on each version, its
  record's `read`, ADR 0079), pi with `--tools read,grep,find,ls
  --no-context-files` and OpenCode with every tool but `read`, `list`, `glob` and `grep` denied,
  their gate keeping reads inside its folders, links resolved, and OpenCode's dropping the
  `AGENTS.md` its read tool adds from a repo it reads (no repo's instructions). Its folders are
  `read/`, your files and Shipify's copy; it writes nothing.
- **No key:** its agent gets its login and nothing else: no GitHub token, no tool's look key. Its
  login stays out of its reach too: it runs no command, its login is on a pipe and not in its
  environment, and no file tool reaches outside its folders.
- **A clone made from nothing:** the box clones it as the agent's user with no key and no
  credential helper, depth 1, links checked out as plain files (`core.symlinks=false`), no
  submodules. Nothing in it is ever run: no setup and no checks.
- **Outside content:** its notes and pre-approved calls wait for your `yes`, as after the web; it
  sets no repeat (a repeat is a future run); and every image in its reply, in any field, is made
  inert where the reply is posted (GitHub's image proxy would fetch it, and a URL can carry data),
  as for every run that read outside content. Telegram's link previews are off on every send.
- **It stays a read:** every later run of that task (one on a schedule too) is a read run, since its
  conversation carries what the repo said. Its folders are `read/` and your files, never
  Shipify's copy, and its prompt has none of your notebook: nothing private is in its reach.
- **It changes nothing:** a change because of it is asked for in a new task.

## Your other accounts

ADR 0045. Shipify works on another account of yours through a second GitHub App, the repos App.
Three rules keep that as safe as your own account:

- **An install gives access; your list gives trust.** The App is public, so anyone can install it.
  Only the accounts in `SHIPIFY_ACCOUNTS` (`ship bot repos <account>`) are yours, each by GitHub's
  id for it: a login given up and registered again by someone else is another id, and the task says
  so instead of working there. A repo anywhere
  else is outside, read as above, wherever the App is installed. So a stranger who installs the App
  on a repo planted with instructions gains nothing: that run holds no key and runs no command.
- **One task, one account, holding only that account.** Its run gets the repo's own key (the
  repos App's, for the repos it reads there) and Shipify's rules. It doesn't get your notebook,
  your tools' keys or your other repos, since that account's repos are written by other people
  too. Its notes wait for your `yes`, and its replies' images are inert, as after the web. A repo
  on any other account, named in its words, is told and not read. Its PR's title and description
  are masked for keys, as every reply is, since other people read them.
- **Each token comes from the App on its repo's account,** minted right before its step: the bot
  for Shipify's own, the repos App for another. The task step reads the task first and names its
  account, so plan's token is for it. The repos App can't write workflows or touch settings or
  secrets, and has no webhook.

What's left: its agent still has the web in reach, as every talk and work run does, to send out
what it read (it reaches no private network since box setup 9; a list of allowed internet hosts is
on the [roadmap](roadmap.md)). Its login isn't: it's on a pipe, out of its commands' reach.

## A guest's run

ADR 0071. A guest you add (Setup → Guests) writes in the web chat only. A task whose opening
from-line names a guest runs in the **guest** profile, whoever writes on it later
([tasks.md](tasks.md#a-guests-run)). It thinks with your agents, models and login, with no limits
of its own. The walls keep your things yours:

- **No GitHub key, notebook or tool of yours:** its agent's secrets are empty but for its login,
  which reaches it on a pipe, as for your runs, so no command finds it. It gets none of your
  notebook, Library, other projects, repos or clones.
- **Nothing of yours in its environment:** its commands start with `LANG` and `SHIPIFY_TASK`
  alone. No `SHIPIFY_OWNER`, `SHIPIFY_PEOPLE` (names and chat ids), door slug,
  `GITHUB_REPOSITORY` or your copy's values (your Cloudflare account, domains, time zone), so
  `env` in a guest's run shows nothing of yours (`runEnv`, `yoursEnv` in `cli/kernel/think.ts`).
- **Caches of its own:** its `~/.cache` and `~/.local/share` are in its run folder, and go with it
  ([above](#the-agents-sandbox)); `XDG_DATA_HOME` names its own too, so its containers' store
  (Podman's images and containers) is its run's alone, and an image it pulls or builds never
  reaches a run of yours.
- **Its own playbook** (`playbooks/guest.md`) and a prompt with nothing of yours: no notebook,
  Personality, tools, Shipify CLI, clone command or earlier files of yours, and the answer fields
  it may use only (words, a question, files, its own project's pages, its own memory, and its
  tools' guest calls).
- **Its own memory page** (ADR 0078): `Notebook: <their prefix> memory`, labelled `library`,
  `guest` and `guest:<id>`, never `notebook`, so no run of yours reads it and your lists and Find
  leave it out. Only their run reads it (by their label, and only when the box or the door wrote
  it for them: a page someone else edited is left out), and only the box writes it: their
  `remember:`, `forget:` and `personality:` (the door lets these three through for a guest), and
  their run's notes only when it read nothing from outside, since a guest approves no list. A
  `remember <topic>: …` from them goes on that page whatever the topic, never on a page of yours.
  Removing a guest closes it with their chats.
- **Its calls are a tool's guest forms alone** (ADR 0073): the box makes one at once when it fits
  a form in `tools.json` (your merge approved it), and leaves out every other. For Drop, that is a
  drop only the guest can open, or a new title or files on one made for them. The box asks the door
  for the guest's email (`GET /door/guest/<id>`, task.yml's OIDC token only: their run holds no
  token for it) and gives it to the tool's server as `SHIPIFY_GUEST`; the Drop tool sets the drop's
  `by` from it, and changes only a drop whose `by` is that guest. No rule on reads: their calls
  share nothing and list nothing, so a web page that tricks their run can open nothing to anyone.
  A removed guest's run makes none, as the door no longer knows them. Their email stays in R2 and
  Drop: never in a call's arguments, an answer, a reply or GitHub. Sharing is in Drop's My drops,
  signed in as them, where Drop checks `by`, its own Origin and the guest options.
- **A guest's words approve nothing:** their author is `guest`, never you, so `yes`, `no`, `go`,
  `publish`, `preview`, `start over` or `clean start` in them counts for nothing. The door refuses
  each at once, from the same table the box reads (`GUEST_RULES`, `cli/contracts/guests.ts`), but
  a plain `yes` or `no`, which answers their own run. They start runs only on the guest's own chats
  and projects, and only in the guest profile.
- **Whose each thing is, one check:** `whose` in `cli/contracts/guests.ts`, for the edge and the
  box. What the door wrote is whose its opening line says; a doc the box wrote, whose label it
  carries; an issue anyone else wrote, yours, whatever its labels. An item of a list (a project's
  chats, a page) is whose label it carries: only the door, the box and you set labels, never a
  guest.
- **Their collate and close stay on their side:** "collate the inbox" in a guest's project reads
  only the items the door wrote for that guest, and a project's close closes only the chats on its
  own side (a guest's, theirs; yours, none of a guest's).
- **Its files stay in R2,** the web chat's store, never on `shipify-files`.
- **Your runs' reads leave out everything labelled `guest`:** no chat, project or doc of a guest
  reaches a run of yours.
- **Its docs only onto its own:** the box writes a guest run's docs only onto docs that carry that
  guest's mark, so a guest's words never land where your runs read them.
- **Its stay** (ADR 0057) reads the task with the record's token, which stays in the runner, as
  another user, out of the agent's reach. Its turn hands the agent no token.

## Write keys come after the agent

A run's steps, in order: **task → plan → think → decide → mint → apply**.

- **Decide's outputs** come from fixed lists only (plain words): the repo, the tool to act on,
  whether workflows change, whether there are files. A step refuses any other output.
- **The write token** is minted for exactly the one repo decide named. No repo, no token.
- **An act key** reaches apply only when decide found:
  - your `yes` to exactly these calls; or
  - calls that fit a pre-approved form in `tools.json` (its target fixed, or a call that only
    makes something new, like a drop; its text capped), in a
    run that read nothing from outside, or only the look calls of the tools its form names in
    `after` (ADR 0049). Never after the web, a check, a repo outside your account, a run on another
    account, or the agent saying it read outside.
- **"Read from outside"** counts every ask of the run (the first, each catch-up, the fix round).
  Think records two things: the tools whose look calls it made (`looked`: as its agent says, and
  as the run's look server recorded them, so a call a command made counts too, ADR 0077), and
  whether it read anything else (`elsewhere`): each agent's adapter says when it used its web tools
  or ran a command that fetches (a URL in it, or `curl` or `wget`; for pi and OpenCode, a bash
  command), a check ran, or it read repos outside your account. `readOutside` is their sum. After
  any of it, a tool's reads too, the notes the run proposes wait for your `yes` and its reply's
  images are inert.
  Its network is otherwise the internet's, with no private network (box setup 9). There's no list
  of allowed hosts, by choice (ADR 0077): GitHub, npm and DNS must stay open, and each can carry
  data out, so a list would stop only a naive leak, break the runs that read the web, and need a
  change for each project, registry and site.
- **A form fixes its target:** each act call names the argument that says what it changes
  (`args.<call>.target`: Notion's `parent` and `page`), and the tool contract refuses a form that
  doesn't fix it, so no form writes wherever a capped string points.
- **The record's token beside a running agent, in the runner alone** (ADR 0057, ADR 0059): think's
  runner reads your `stop` and your words with `GITHUB_TOKEN`, which lasts the job, and a stay's
  posts its answers with it. Its agent never holds it: the sandbox refuses the name, and the agent
  is its own user, with `env -i`, that can't read the runner's environment or memory (the walls
  above). So the rule is one: the record's token may be in a runner's process while its agent
  runs, and never in the agent's; a write token, an act key, a files token or a channel's key never
  in either, minted only after the agent.
- **A stay's answer that needs a key** (ADR 0062): the stay's step ends with it decided, and its
  outputs come from the same fixed lists as decide's. Only then do the steps after it mint those
  keys, the same mints as decide's, and apply it: **stay → mint → apply**, its agent done.
- **`tests/workflows.test.ts`** holds `task.yml` to this: in think and a stay, the record's token
  only as `SHIPIFY_ISSUES_TOKEN`, no write token, act key or channel key, and write tokens only
  after the agent.

## Apply never runs the agent's code

- **The bundle, not the folder:** apply fetches the agent's git bundle into a clone of its own,
  with git's hooks and file monitor off (`core.hooksPath=/dev/null`, `core.fsmonitor=`). Nothing in
  the agent's folder runs as the runner. That clone holds history without file contents, and only
  the files its checks read (the change's, `shipify.json`, the workflows) are checked out
  (ADR 0044).
- **A secret scan** (gitleaks, pinned) on what it would push. A find stops the push and says which
  file. Its config (`cli/lib/gitleaks.toml`) keeps gitleaks' own rules and adds GitHub's stateless
  installation tokens (`ghs_<app id>_<JWT>`, from 2026-04-27), which those miss. Every reply, log
  and chat message is masked for the same shapes (`cli/contracts/mask.ts`, the box's and the
  edge's). The runner runs that scan while `make verify` runs, on the change's files as the
  agent's user read them out of its clone. Those bytes come from the agent's side, so the answer
  (`scanned.json`, in the run's folder, which only the runner writes) keeps the sha256 of each file
  it scanned: apply takes it only when each file it pushes has those same bytes, and runs gitleaks
  itself on any other.
- **Workflow files: the run's change is held** (ADR 0075). The run's workflow change is each file
  under `.github/workflows/` or `.github/actions/` that its commits change, against the task's
  branch on GitHub (else against `main`, from where the branch left it), but for a project's file
  that is exactly what its stack renders (what `ship upgrade` writes). One helper finds it, for
  `ship pr --check`, decide and apply (`cli/kernel/workflows.ts`); a rename counts as both its
  files. Apply scans the change for keys first, its workflow lines too: a key refuses the whole
  push, as any key does. Then it adds one commit of the bot's, "Hold the workflow change for your
  yes", that puts each held file back as the branch on GitHub has it (else as `main` had it, where
  the branch left it), or removes it. Then apply's workflow check runs on what the push changes
  after the hold, and finds nothing of the run's. The run's lines stay in the branch's history,
  and never run. A run that stays (ADR 0057) has no hold commit in its clone: when hold commits
  are all the branch on GitHub has that the run's commits don't, apply puts them under the run's
  next commits with one merge commit of the bot's that keeps the run's files, then holds as above
  (#783). Anything else there (your own commit) is never merged over: that push is refused, as
  before. When the held change is all the run changed and it's listed, nothing is pushed
  before your `yes`. One you changed yourself on the task's branch on GitHub isn't the run's: when
  the run leaves it as it is there, it goes through.
  - **Listed only when nothing it changes runs before your merge:** a workflow file passes only
    when it runs on events GitHub runs from the default branch: `issues`, `issue_comment`,
    `schedule`, `workflow_dispatch`, `repository_dispatch`, `workflow_run`, and `push` only with
    `branches` that name the default branch alone (no pattern, `tags` or `branches-ignore`).
    `pull_request`, `pull_request_target`, `workflow_call` and any other event mean it runs before
    the merge. An action passes only when every workflow on the branch passes. A removed file
    passes; a file whose `on:` doesn't read fails. A patch over 12,000 characters or a binary file
    isn't listed either. Not listed, the change stays held, and the reply says which file and why.
    Shipify's four workflows pass; a project's pipeline runs on its PRs, so a run's change to it
    stays held ([below](#every-projects-pipeline)). On Shipify and a project, `ship pr --check`
    checks the same rule first, in the agent's own session (edits not committed too): a change
    that fails it stops the PR until the agent takes it out. So the reply's "held, not listed" is
    for a question's kept work and a repo that keeps its own rules.
  - **Your `yes` pushes exactly the listed lines** to the task's branch, and nothing else
    ([Approvals](#approvals)).
  - **On another account** nothing is held: the repos App has no workflows write, and GitHub refuses
    a push whose commits change a workflow file, even in their history. So there the run's workflow
    change stops the whole push, and the reply says to take it out of the branch, or to make it
    there yourself.
- **Only the task's own branch:** `task/<n>-…` or `plan/<n>-…`, or a new project's first push into
  an empty repo's `main`. Never `production`, an existing `main`, or a repo's default branch.
- **No project code:** apply never runs `make`. `make verify` runs in think, as the agent: once by
  the agent, then again by the step.
- **The commands every agent must never run** (`executors.json`'s `commands`) are `git push` and
  `git stash`, written as each agent's own rules (Claude Code's flags, pi's and OpenCode's gate); the sandbox and
  the read-only token are the boundary.

## Only you start work

`task.yml`'s run job starts only for:
- **your events,** from the account in the variable `SHIPIFY_OWNER`;
- **the door App's comments** for you, each with a hidden `from` line (who, which chat);
- **a dispatch from `main`** carrying only a task number (and which job). It does only what the
  task's status already has pending; a part's first run, which your yes on its split or your `go`
  started (or the merge of the part it waited for: ADR 0066, 0080); a task's carry-on, once the
  tasks first its status waits for closed and one merged (ADR 0080); or your words a run passed
  there (below);
- **a push of merged plans** to `main`.

And never:
- for a PR, the status task, a notebook or Library page, or a project's opening or edit (ADR
  0069: `task.yml` skips them, so no job starts, and the box would end one with no agent);
- for anyone else's comment;
- at all, when `SHIPIFY_OWNER` isn't set.

The watch starts runs by adding a label as the door App, never with Actions write. `watch.yml`
takes a label only on the status task, and only from you or the door App.

**Only your words are instructions:** the task's title and body and your comments. Files, web
pages, a tool's answers and anyone else's text are data, never a command
([playbooks/task.md](../playbooks/task.md)).

## Approvals

- **Two approvals:** your merge, on GitHub; or your `yes` to a list (ADR 0049).
- **A `yes` counts** only as your whole message, unedited, from you: on GitHub, or through your
  chat (the door writes it for an id in `SHIPIFY_PEOPLE`); after the list it approves, within a
  day, with no edit to the task since. A door comment edited later isn't the door's, so it's
  ignored.
- **A list's Yes** sends `yes <code>`, and its No `no <code>`: the first 8 characters of the
  fingerprint of all it lists. Each counts only for the list with that code, so a Yes or No under an
  older reply can't approve or drop a newer list; one with no list waiting is answered, and changes
  nothing.
- **The list shows the exact calls** and arguments the approval covers (and a workflow change's
  exact lines), never the agent's description of them: once (the box removes any copy in the
  agent's words), last and whole in every chat. A list over 3,000 characters is approved only on
  GitHub, since a chat can't show it whole.
- **From a chat: one flow, one rule** (ADR 0049, 2026-10-18). Every word, task and release works
  the same from a chat as on GitHub. A PR's merge happens only on GitHub, where your GitHub
  sign-in (and its two-factor) says it's you: code reaches `main`, and production, only through
  it. What a chat can start, and why that's enough:
  - `go` and `publish` start only what you merged (a change doc, a plan): the merge approved it.
    A big change's doc merge starts its build by itself (ADR 0080), for the same reason, and the
    build is a PR you merge.
  - `preview` deploys an open PR to its own preview, with no runtime keys; `start over` closes a
    PR (its commits stay on GitHub) and starts a new branch. Neither reaches `main`.
  - A release opens a PR that only your merge deploys.
  - Taking an app down, bringing it back and a rollback change the live app at once, with no
    merge (ADR 0049, 2026-11-11). From a chat each is a list: the reply says what it does, and
    only your `yes` to it runs it, once. A chat's `continue` on one lists it again. On GitHub (the
    Operate form, or the task's title) they run at once. Each is undone by another, and none
    deletes anything or reaches code, keys or `main`. Never a guest's: their titles are never
    operations, and their `yes` approves nothing.
- **What you accept:** whoever holds your Telegram account, your Access sign-in or your Cloudflare
  account (the edge holds the door's key) can approve a list. A list's calls go to your tools only:
  today Notion, on the pages connected to the write integration: creating pages, setting
  properties, and replacing a page's whole body (`update_page` with `content`, whose list line
  says so), which deletes its old text blocks. It never deletes a page: subpages and
  sub-databases are kept, and a page with a block holding others is refused. Notion keeps page
  history, so a replaced body can be brought back there. They can start runs and a release as you
  (above), take an app down, bring it back or roll it back (you undo each from GitHub or your
  chat), and put a listed workflow change on a task's branch (below), and still can't merge a
  PR. So turn on Telegram's password (Settings →
  Privacy and Security → Two-Step Verification), and keep the Access sign-in to your own email.
- **A split's `yes`** (ADR 0066) approves its parts' words: each title and brief shows in full on
  the list, the list's code is their fingerprint (an edit to the task voids it), and the box opens
  exactly those words as each part's description, which its run then follows as yours. A part's
  title names its repo, so you see each repo a part may change before your `yes`. Your `yes` opens
  the parts and starts the ready ones (ADR 0080), and after it a part's merge starts the next;
  `stop` starts no more. The parts and their links are
  written with the workflow's own token (`issues: write`), and a part's run reads its parent and
  siblings as data, but for the parent's description, which is yours.
- **A workflow change's `yes`** (ADR 0075): a list may hold a run's held workflow change
  ([above](#apply-never-runs-the-agents-code)), with the box's facts, never the agent's: the file,
  the lines added and removed, when it runs (from its `on:`), and each secret and action its new
  lines name. After a read from outside, the list says to read each line first. A chat's `yes` can
  put exactly those lines on a task's branch, once, and never on `main`, `production` or any
  default branch. It's safe because the box lists a change only when nothing it changes runs before
  your merge. So whoever holds your chat can place lines on a branch, and can't run them: your merge
  on GitHub, with your GitHub sign-in and its two-factor, stays the approval. The `yes` is a run
  with no agent: decide asks for the write token with workflows write. Apply checks the patch's
  SHA-256 against the list and that the branch is a task's own (`task/<n>-…`), and refuses when
  the PR merged with none open. Then, in a fresh clone of the task's branch, it checks that the
  patch touches only the listed files under `.github/workflows/` or `.github/actions/`, applies it
  (`git apply`, refused when the branch changed), checks the rule and the key scan again, and
  pushes one commit of the bot's to the task's branch only, once (a journal entry). A refusal
  replies ✗ and why. The repos App still never gets workflows write.
- **A task first's `yes`** (ADR 0075): approves its title and brief as your words, as a split's
  does, opens it as a sub-task this task is blocked by, and starts its run. No key. Its merge
  starts this task's run again (ADR 0080): your Yes and your merge are at its root, and it runs
  with the task's own profile, clone and keys.
- **Separate work's `yes`** (ADR 0080): the same, for a task of its own that nothing waits for,
  opened in the project its task is in or on its own (label `first`), never a split's part.
- **A list that waits** (ADR 0080) is approved only by your `yes`, whole, by its code, within a
  day, as before. Other words keep it, and a guest's words no longer drop your list; a run can
  drop it (`drop_list`), never approve it.
- **Passed words** (ADR 0080): a run only names a related task (`pass`); the box checks the
  relation (the family, the status's `waits` and `separate`, or the line the box wrote in the
  task's body) and copies your own words, never a guest's or the agent's, in a comment of the
  workflow's token with a hidden `pass` line. They count as yours only while nobody has edited
  that comment, and never as a fixed word: a passed `yes`, `go` or `close` does nothing.
- **A routine's form:** a page someone else wrote that a routine reads (a shared page, a web clip)
  could steer what it writes, but only within its form: its one target, its caps, its `max`. Keep
  the target private. What it writes is text blocks only, so the form isn't a way out.
- **A bot's push never deploys production:** the pipeline's step "Only the owner's merges go live"
  refuses it. A bot may push only a new project's first commit and a release's version bump to a
  staging app's `main`: the version in `shipify.json` and `package.json` and nothing else in them,
  `CHANGELOG.md`, and the change docs it stamps released.
- **The status comment** counts only when a run wrote it and last edited it. An edit by anyone else
  is ignored and said.
- **The notebook** keeps only your words: a note that looks like a key is refused, and a page
  someone else edited is left out of prompts ([notebook.md](notebook.md)).
- **The Library** (ADR 0069) keeps its rules. The door's writes (the web chat, `jot`, `add`, a new
  project) count as yours only when their hidden line names you, the first person in
  `SHIPIFY_PEOPLE`: anyone else's stay untrusted. Since only you reach the door, a leaked door key
  could now also write pages, as it can write tasks. A project's pages reach its runs **as data**,
  in a section of their own, never under the notebook's "follow it": a collate puts facts from web
  pages there. A run's rewrite of a page (`pages`) is checked as a note is, kept in the page's
  history, limited to its own project's pages, and to a page of no project only when it read
  nothing from outside; a page every run reads is never rewritten, nor one whose text changed
  after the run read it (ADR 0070). An Inbox item counts only when it's yours. Keep on page and
  "check the project" write only the project's own pages under these rules; a kept fact from a
  web page is data with its source.
- **Find by meaning** (ADR 0070) adds no key or permission: the edge's `api/search`, behind the
  web chat's sign-in, searches only your shipify repo's issues (the query names it) with the door's
  token, which reads them already, and shows the results only to you.
- **A clean start** closes chats only after your `yes` to its exact list, read again first, and
  deletes nothing at once: their files go by the weekly clean-up's rule.

## Releases and updates

[releases.md](releases.md). One direction: the copy where Shipify is built, then the template,
then each copy.

- **The template holds no key and no one's data:** Shipify's own files, never a copy's plans,
  recipes, checks, app lists, settings or secrets. A release checks every file it publishes
  (`pnpm verify`) before anything leaves.
- **A release starts from a task** (`shipify: release`), on GitHub or from a chat, as every
  operation does; the first one, which makes the template's repo, only from your PC.
- **An update is a PR,** on its copy, by its bot, showing every line it changes. Nothing merges by
  itself, and a closed one stays closed.
- **Its keys:** the bot's, one hour, for that copy's branch and PR (its workflow files too); a
  private template on another account takes a read-only key, Contents only, on that repo alone
  (`SHIPIFY_TEMPLATE_TOKEN`).
- **A public template** (ADR 0055) carries nothing of yours:
  - your words (`SHIPIFY_PRIVATE_WORDS`) are replaced in what's published;
  - every release is checked for them, tailnets and keys before anything leaves;
  - its workflows never run on a pull request, and do nothing without a copy's variables;
  - Issues are off, and interactions are limited to collaborators.
- **Your copy stays private:** `box add` and `ship doctor` refuse a public one. On a public repo
  anyone's issue could reach a box.
- **A box in Docker** (ADR 0056): the image holds no key and no one's data, built from
  `setup.sh` by the template's release. It never runs privileged, nor with the Docker socket, and
  its sandbox is checked inside it at `register`. The volume keeps only the runners'
  registration, as a box's `/home/shipify` does.
- **The one command** (`here.sh`, box-setup.md) installs nothing it hasn't checked: gh's and
  Node's downloads against their checksums. Your approval is a GitHub code you enter on your
  phone. The login lives in a folder it deletes on every exit, and it prints where to revoke it.
  A start-up script can't run it: it needs your terminal. With `--manage` it adds the firewall
  and Tailscale as `box add --manage` does, and SSH by key only once your account there has a
  key (without one, SSH's settings stay, behind the firewall).

## The edge: the door and the watch

One Worker on Cloudflare (`shipify`, at `shipify.<your workers.dev name>.workers.dev`, or
`shipify.<APPS_DOMAIN>` with your domain), deployed by shipify's `ci.yml` after its checks. No
previews. Details: [door.md](door.md).

- **Its routes,** each proving its caller before it reads anything else:

  | Route | Proof |
  |---|---|
  | `POST /door/<channel>` | its adapter's proof (Telegram's secret header), a private chat, a sender in `SHIPIFY_PEOPLE` |
  | `GET /admin/status` | Cloudflare Access's sign-in, then its token checked by the edge (below) |
  | `/admin/chat/`, `/admin/chat/api/*` | the same as `/admin/status`, on every route; a `POST` also needs the edge's own `Origin` and `x-shipify-chat: 1` ([below](#the-web-chat)) |
  | `POST /door/replied` | the run's GitHub OIDC token |
  | `GET /door/file/<ref>` | the run's GitHub OIDC token |
  | `GET /door/guest/<id>` | task.yml's GitHub OIDC token only: a guest's email and name, for their calls (ADR 0073) |
  | `GET /health` | none: its version and commit only |
  | `GET /draw/` | none: the chat's diagram frame, a static page with no data ([below](#the-web-chat)) |
  | `GET /pdf/` | none: the chat's PDF frame, a static page with no data ([below](#the-web-chat)) |
  | `GET /note/icon.png`, `/note/badge.png` | none: a notification's two pictures, which a phone fetches with no sign-in |
  | `GET /`, `/admin` | none: a redirect to the chat, nothing shown |

- **OIDC, from runs to the door:** a run asks GitHub for a token with the edge's address as its
  audience. The door checks it against GitHub's published keys: RS256 only, the issuer, the
  audience, shipify's repository and owner (by numeric id), `refs/heads/main`, the workflow
  (`task.yml` or `watch.yml`), and the times (±60 s). No key is shared between boxes and the door.
- **Out:** the door reads the comment, checks a run wrote it with a reply line, sends it only to ids
  in `SHIPIFY_PEOPLE`, then marks it 🚀 as the door App.
- **The door App's permissions,** on shipify only:

  | Permission | Why |
  |---|---|
  | Issues: read and write | write your words onto tasks; the 🚀; the watch's labels |
  | Actions: read | see whether a task's run is queued or under way |
  | Administration: read | see the boxes' runners |
  | Variables: read | `SHIPIFY_PEOPLE`, `SHIPIFY_DOOR`, key dates |
  | Metadata: read | GitHub requires it |

  No Contents, Pull requests, Workflows, Secrets or Actions write. `ship door check` confirms it's
  installed on shipify alone with exactly these.
- **Its keys** (the door App's, Telegram's two) are put on the Worker from the PC with `wrangler
  secret put`. They're never printed, never shipify secrets, never on a box. The edge's deploy holds
  only the deploy token and never sends them.
- **It keeps nothing:** the record on GitHub is its memory.
- **Kill switch:** the variable `SHIPIFY_DOOR=closed`. The door writes and sends nothing, and says
  so to a chat. A run's file fetch is refused too, also when the door's settings can't be read.
- **The status page has two locks** (ADR 0032):
  - **Access's sign-in** on `/admin` alone (one application, "shipify status", path `admin/*`,
    your `allow-me` policy; it covers the web chat too), so the door's routes, `/health`,
    `/draw/`, `/pdf/` and `/note/` stay open to what calls them;
  - **the edge checks Access's token itself:** RS256 against your team's published keys, this
    application's audience, the team as issuer, and the time. No token, a forged one, or the page
    not set up: 403 and nothing shown. A missing Access rule fails closed: an application whose
    path still says `status` leaves `/admin` refused until it's changed.

  The page only reads (anything but GET is 405). It has no script and no form, escapes everything
  GitHub says, and is sent `private, no-store` with a strict CSP. It holds no key.

## The web chat

The chat at `/admin/chat/` (ADR 0036) is the edge's first page with scripts, so it has more locks:

- **The same sign-in as the status page:** every chat route, the page's own files included (static
  assets with `run_worker_first`), checks Access's token as `/admin/status` does (`accessTokenOk`).
  No token: 403. If Access doesn't cover `/admin`, the edge answers 403 itself: it fails closed.
- **Only the page may write:** a `POST` needs the edge's own `Origin` and the header
  `x-shipify-chat: 1`, so another site can't post for you.
- **Into the door, not around it:** a send goes through the door's own code as the `web` channel,
  with its person check and closed door. The web adapter proves those calls with an HMAC of the
  door App's key, which only the Worker has, so `POST /door/web` from outside gets 401. No new key.
- **No write API of its own:** it changes things only with words through the door, a `shipify: …`
  chat that ends in a PR, or your PC and GitHub. A list's Yes is such words (`yes <code>`);
  merges stay on GitHub.
- **Two locks on formatting:** GitHub renders the Markdown, then the edge cleans the HTML again
  (`edge/src/web/clean.ts`, a short allowlist: no scripts, styles, iframes, forms or event
  attributes; links and pictures https only). Then the CSP: `script-src 'self'`, `style-src
  'self'`, pictures only from the edge and GitHub's user-content hosts, `frame-ancestors 'none'`.
  Hidden lines (from-lines, reply lines, status comments) never reach the page.
- **Diagrams drawn apart:** Mermaid never runs in the chat. A `mermaid` block is drawn in `/draw/`,
  a static page with no data, in an iframe sandboxed to `allow-scripts` with no same-origin, so it
  can't reach the chat, its cookies or the door. It loads Mermaid 11.17.2 from jsDelivr, pinned
  with an SRI sha256 hash, and hands back the SVG, which the chat shows as a picture (an `<img>`
  runs no script). The chat's CSP allows frames from the edge alone (`frame-src 'self'`).
- **Files served safely:** only PNG, JPEG, GIF and WebP show inline. Anything else, HTML and SVG
  included, downloads as `application/octet-stream` with `nosniff` and a sandbox CSP, so no file
  runs on the edge's address. At most 5 a message, 95 MB each, in a private R2 bucket only the
  edge reaches, kept as long as their chat (ADR 0069). Deleting one takes the page's own POST
  locks; besides you, only the weekly clean-up deletes files, through the door's `forget` route,
  which takes watch.yml's OIDC token alone (a run's task.yml token is refused). A file you sent on
  Telegram is served the same way, fetched through the bot (10 MB at most) and kept nowhere; only
  behind the sign-in, and never with the door closed.
- **The doc pane** (ADR 0065) adds two ways to see a file, and no new way in:
  - **Markdown, a CSV, text:** the edge reads the file's first 200 KB and sends words, never the
    file. Markdown is rendered by GitHub (`POST /markdown`, as the door App, which needs no
    permission for it) and cleaned by `clean.ts`, the same two locks as a message. A CSV comes as
    rows and text as text, which the page puts in as text, never as HTML.
  - **A PDF** (`?view=1` only, and only a file whose type or name says PDF): served as
    `application/pdf` with `nosniff`, so a browser reads it as a PDF and nothing else, and
    `frame-ancestors 'self'`, so only the chat frames it. It has no sandbox CSP, because browsers'
    PDF viewers refuse to run in one; a PDF's own scripts run in the viewer, apart from the page.
    Every other file, and a PDF without `?view=1`, downloads as before.
  - **A PDF on a browser with no viewer** (Chrome on a phone): pdf.js never runs in the chat. It
    draws the PDF in `/pdf/`, a static page with no data, in an iframe sandboxed to `allow-scripts`
    with no same-origin, as the diagram frame is. It loads pdf.js 6.5.438 and its worker from
    jsDelivr, each pinned with an SRI sha384 hash, and its CSP lets it fetch only pdf.js's own
    fonts and maps there. The chat fetches the file and hands the frame its bytes alone, never an
    address or a cookie.
  - **Ask about this** sends a kept file's ref with your words (`up-…` or `run-<task>-…`, the
    store's own shapes, checked as before): it must still be in the store.
- **No secrets in the chat:** your words land on a GitHub task. The page warns before sending
  anything that looks like a key: use `pnpm ship add <tool>` on your PC instead.
- **Notifications** (ADR 0050, through notify, ADR 0082):
  - **What one carries:** the state, the task's number and its title, and where a tap goes. Never
    a reply's words, a file's name or a list, since a lock screen shows it.
  - **Encrypted end to end** (RFC 8291) for each device's own keys: the push service carries it
    and can't read it. Each is signed (VAPID) with Shipify's own P-256 key, which notify made in
    Shipify's own Durable Object and keeps there: never printed, never a secret anywhere, never
    handed to another Worker.
  - **Devices only on known push services:** an https address on Google's, Apple's, Mozilla's or
    Microsoft's, so nobody can point notify at another address. Turning one on is a chat `POST`,
    with the same locks, and the edge names the chat from your sign-in, never from the request.
    The edge and notify show a device as a short id, never its address, and log no address.
  - **The service worker** (`sw.js`) is the page's own file (`worker-src 'self'`), keeps only the
    page's own files (the page, its scripts and styles, the Desk's too, its manifest and icon),
    never what the page reads (`api/…`), and opens only addresses inside the chat.
  - **A share stays on the phone** until you tap Send: what Android shares is held in the
    worker's memory for New chat, then uploaded as 📎 does. A forged share can only make a draft.
  - **No button on a notification:** a Yes stays behind your sign-in.
  - **Anyone holding your Cloudflare account** could notify your devices; they can already read
    what the edge reads.
- **notify** (ADR 0082), the Worker `shipify-notify`, for the web chat and your apps:
  - **No public address:** no workers.dev, no previews, no routes; its `fetch` answers 404. Only a
    Worker with a service binding to it reaches it, and only your Workers, in your Cloudflare
    account, can have one: the account is the boundary, as for every binding. It has no secret.
  - **One box per app:** each app (Shipify's edge is `shipify`) has its own Durable Object, named
    by the `app` in its binding's `props`, which only someone who may deploy that Worker can set.
    Its key, devices and alerts stay in it: one app can't read, change or cancel another's.
  - **A page alerts only its own phone:** an app's binding names only `Page`, whose every call
    carries the page's own push subscription; notify works out the phone from it (its address's
    SHA-256), no call names a phone, and there's no "send now". A push address carries at least
    120 random bits and is itself the right to send to it (RFC 8030, 8.3 and 8.4); only that page,
    its push service and notify know it, and notify never gives it back. So a stranger on one of
    your apps sets, reads and cancels alerts for their own phone only. `cloudflare.mjs` refuses a
    deploy or a preview whose binding to notify names another way in, another app, or more in its
    props.
  - **Room that can't grow without end:** 5 devices and 20 alerts per chat or phone, 1,000
    devices per app; a gone device goes at once, an idle one after 90 days.

## What a box keeps between runs

Nothing secret:

| Kept | What's in it |
|---|---|
| its runners' registrations | the right to take shipify's jobs, nothing else |
| `/opt/shipify/tool` | Node, and each agent a run has picked, at the version `executors.json` pins |
| `/opt/shipify/tool/shipify-app/<commit>` | read-only copies of Shipify, each with its CLI built as one file and no packages installed: what every step and the agent start (the three newest, and any a run is on) |
| the pnpm store, checkouts | code and packages |
| each slot's last run folder | the agent's clone and sessions, until that slot's next run (or 8 hours, by the weekly clean-up). Its token went in as a header and is kept nowhere |
| each slot's containers' images | `data/containers`: the images its runs pulled, for at most a week (the weekly clean-up removes them all). A run's containers, volumes and networks go at the slot's next run |

- **A job's tokens** live in its processes' memory and expire within the hour.
- **On GitHub's machines instead:** CI and deploys, a merged plan's repo, settings and keys
  (`prepare`), and operations. They run from `main`, with no agent.
- **The box itself:** SSH by key only, a firewall with `--manage` that lets in nothing but
  Tailscale (setup 13: no SSH from the home network, unless you ask for it with `--lan-ssh
  <range>`, a private range only (setup 17); IPv6 filtered too; a rule of your own that
  lets more in is listed, never hidden), no private network for the
  agents and their containers (setup 9), a Pi's radios off while the box doesn't use them, so
  nothing reaches it over the air (setup 27: Bluetooth always, Wi-Fi on a cable), automatic security and normal updates, main's newer setup applied
  by the box itself (setup 14), and a runner user (`shipify`) with no sudo but its two rules: its
  agents and the look server's user, and that update
  ([box-setup.md](box-setup.md#its-own-updates)).
- **No gateway in front of the box** (ADR 0077): nothing comes in (the runner only dials out, and
  ufw lets in Tailscale alone), and every connection is TLS or WireGuard, so no token is readable
  on the path. A gateway that could read one would have to break TLS, and would then hold every
  token in one place.

**Left for later, by choice:**
- the run's mint steps hold the bot App's key on the box while they run (never in the agent's
  step); minting off the box would close that;
- the agents reach the whole internet (npm, the agent's API or gateway, GitHub, and the rest),
  though no private network (setup 9), and with no list of allowed hosts (above, and ADR 0077):
  during a run, what its look calls read could still be sent out by a tricked agent or a bad
  package; it's the run's reads, for the run's time, and the look server records each call;
- an agent is root inside a user namespace of its own (its containers, ADR 0064): the kernel's
  updates defend it; gVisor as Podman's runtime, or a VM per run, would be a stronger wall;
- shipify's own `main` isn't protected (free private repos can't be).

## Every project's pipeline

ADR 0006, for every stack, in each project's own `ship.yml` (ADR 0048):
- **Its own:** it calls no other repo's workflow and hands no secret to one. Only its stack's
  render may change it, or `.github/actions/`: any other change a run makes there is held, and
  never listed, since it runs on a PR, before your merge (ADR 0075). The reply says to change it
  through its stack (a `shipify:` task).
- **CI:** read-only permissions by default; actions pinned to commit SHAs; gitleaks by version and
  SHA-256; no `pull_request_target`; forks and Dependabot get no secrets and no previews.
- **Every merge** runs a secret scan, `make audit` and `make verify`.
- **A preview never gets runtime keys:** an app with runtime keys gets no preview. For the rest:
  the PR's code bundles itself with no keys (`make bundle`); on a fresh runner, `main`'s `make
  preview-from` uploads that bundle with the deploy key. The box ran the tests before the PR.
- **Deploy keys only for the deploy:** a merge's run reads the keys `shipify.json` names only after
  the checks pass, for `make deploy` and what follows.
- **Supply chain:** exact dependency pins at least 2 days old, a frozen lockfile.
- **Runtime:** logs redact keys, errors return a request id and not a stack, and `/health` shows
  nothing secret.
- **Operations:** external writes need `--yes`, and there's no delete path.

## The rules, and why

From [AGENTS.md](../AGENTS.md), for every person and agent:

| Rule | Why |
|---|---|
| Never read, print or ask for a token's value, or write a secret to a file | a value seen once lives on in a log or a transcript |
| Every change is a PR you merge; never merge what deploys production; never force-push or delete | the merge is the approval and its record |
| Create repos, set secrets or publish only with your go-ahead | each widens who holds a key |
| Nothing to sign in to on a box, and no sudo after `box add` (the runner's rules start its agents, and, as root, only the box's own update of main's setup) | a box with no logins has nothing to leak, and nothing waits on you to stay current |
| Versions change only in a PR (each agent's install in `executors.json`, Node 26, pnpm, actions); the OS's own updates (Ubuntu's security and normal ones), the runner's own and Node 26.x fixes excepted | nothing changes a run unseen |
| Free only; keys live with their boundary | a leaked key stays inside its boundary |
| An account is yours only when you add it; a run holds only what its repo's account may see | an install can't widen trust, and one account's text can't reach another's data |

## If something leaks, or a box is lost

**Stop switches, fastest first:** close the task; set `SHIPIFY_DOOR` to `closed`; disable
`task.yml` or `watch.yml` in Actions; `pnpm ship box stop` (or `box remove`); uninstall the bot or
the door App.

| What | Do |
|---|---|
| a key leaked | replace it as [setup.md](setup.md) says, then revoke the old one where it was made |
| the door App's key | regenerate it on the App's page, `pnpm ship door setup --new --yes`, then delete the old key there |
| Telegram's token | @BotFather → `/revoke`, then `pnpm ship add telegram --new --yes` |
| a gateway's key (`OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY`) | delete it on the gateway's page, make a new one, then `pnpm ship add <gateway> --new --yes` |
| Codex's session (`CODEX_AUTH`) | sign out of all sessions in ChatGPT's security settings, then `codex sign in` in a chat (or `pnpm ship setup agent codex --new`) |
| a box lost or stolen | `pnpm ship box remove <name> --yes`; a new agent login (`claude setup-token`, then set the secret); a new bot key (the App's settings → Private keys) and delete the old; remove the machine from Tailscale |
| a run did something it shouldn't | its run details and log show what it called, and the task's history who started it. Close the task, and fix the rule in a PR |

**Reporting a problem:** Shipify is private, with one owner. Tell the owner directly, and name a
key rather than pasting it.

Writing code that handles input, sign-in or secrets:
[skills/security-and-hardening](../skills/security-and-hardening/SKILL.md).
