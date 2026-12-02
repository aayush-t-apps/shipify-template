# Tasks

A **task** is one issue on the shipify repo: a conversation and everything it leads to (a PR, a
repeat, a deploy). You write on GitHub, or to the bot on Telegram, which the door writes onto the
task for you. Every answer is a **reply** on the task, and the door copies it to your chat
([door.md](door.md), [channels.md](channels.md)). The agent's side of a run:
[playbooks/task.md](../playbooks/task.md). A run gets only what applies to it: a talk run (no
clone) has no `<!-- work -->` part (lanes, checks, the PR's shape), and a task's first run no
`<!-- later -->` part (`cli/kernel/prompt.ts`, `playbookFor`).

## Writing a task

**Open an issue on shipify** (a blank one is fine from the GitHub app), **or write to the bot**:
anything that isn't a reply to one of its messages becomes a new task, titled from your words.

**The title's first word says what you want.** There are six intents, written once in
`intents.json` (its words, its form, its chat command):

| You write | Intent | What you get |
|---|---|---|
| plain words, `ask: …`, `question: …`, `do: …` | question | an answer; or a change it found, shown first (tool calls for your `yes`, a note, a repeat, work on a project) |
| `<project or repo>: …` (`acme-site: bigger margins`, `shipify: …`, `notes-api: fix the typo`) | change | a PR that closes the task; merging it ships it. Another of your repos is changed its own way ([Any repo](#any-repo)) |
| `<account>/<repo>: …` (`acme/api: rate-limit /login`) | change | the same, on a repo on another of your accounts ([Any account](#any-account)) |
| `new: …` | new | a plan PR; merging it builds and publishes the app |
| `remember: …`, `remember <topic>: …` | remember | a note in the [notebook](notebook.md), written with no agent; the task closes |
| `personality: …` (a preset, your own words, `default` or `undo`) | remember | how Shipify talks to you, your Personality page, written with no agent ([notebook.md](notebook.md#your-personality-adr-0078)); the task closes |
| `repeat: …`, or the Repeat form | repeat | a reminder, a job or a check on a schedule ([Repeats](#repeats)) |
| the Operate form, or its title from any channel (`<app>: release`, `take it down`, `bring it back`, `roll back production`) | operate | a release, take-down, bring-back or rollback, run once on GitHub's machines with no agent |
| `shipify: release`, `shipify: release minor` or `major` | operate | a release of Shipify itself: checked, versioned (patch by default) and published to the template, which offers it to every copy as a PR ([releases.md](releases.md)) |
| `shipify: update <agent> to <version>` (the weekly digest names it) | change | an agent's new version in one PR: its agent moves the pin, and the box checks the version live and commits its record before its checks ([agents.md](agents.md#a-new-version), ADR 0079). The run thinks with the agent it updates: add `use pi` or `use opencode` for theirs |

- **The body is optional:** details, links, screenshots.
- **A first word that names no project or repo of yours** ("Bug: the login is blank") is read as
  plain words: a question. If the answer is a change to a project, a work run on it follows.
- **`look at <repo>`,** anywhere in your words, reads that repo first: one of yours, on any of
  your accounts, or anyone's public one ([Any repo](#any-repo)).
- **In a chat,** `/ask`, `/change`, `/new`, `/remember` and `/repeat` map to the same intents, and
  each always starts a new task (even sent as a reply). A fresh message is a new task; a reply
  carries one on; `/tasks` lists them and `/use` picks the model, answered at once with no task
  ([channels.md](channels.md#using-telegram)).

**The two forms** (on GitHub's "New issue" page):

| Form | You fill in | What happens |
|---|---|---|
| **Repeat something** | What, When, Kind (reminder, job, check), Check (a check's script name), Model | the repeat is set with no agent, and the reply says when it runs next |
| **Release or take down** (Operate) | Project, Action (release, take down, bring back, roll back), Version (rollbacks only) | it runs once on GitHub's machines. A release opens its PR for you to merge |

- **Checked first:** a missing answer, a schedule it can't read, or a version that isn't like
  `v1.0.3` gets a "needs you" reply and runs nothing. Edit the issue (**⋯ → Edit**) to fix it: that
  starts it.
- **Editing a Repeat form later** changes the repeat, with no agent.
- **An operation:** the form on GitHub, or its words as a task's title (`spotter: release`,
  `spotter: take it down`, `spotter: bring it back`, `spotter: roll back production`). A release
  works from any chat too: it opens a PR, and your merge deploys it. The other three change the
  live app at once, with no merge: on GitHub they run at once (and again with `continue`); from a
  chat the reply lists what it does, and only your Yes runs it (a chat's `continue` lists it
  again). A guest can't ask for one (ADR 0049).

## What happens: one run, one reply

Each time there's something new on a task (your comment, an edit, a repeat's time), one **run**
picks it up on a box, or on GitHub's machine while no box is online (ADR 0083,
[box-setup.md](box-setup.md#when-no-box-is-online-githubs-machines)): the same steps, with no stay
and no containers there. A run has five steps:

| Step | Runs as | Does |
|---|---|---|
| **task** | the box | reads the task once (its issue, comments and status), and names the account it works on, so plan's keys are for it ([Any account](#any-account)) |
| **plan** | the box | carries on from that read: reads fixed words and the intent, and decides whether the agent is needed. With no agent, it puts 👀 on your new words |
| **think** | the agent's own Linux user | only when needed: the box puts 👀 on your new words and "Working on it." on the task as it gets the agent ready (ADR 0081); the agent reads and suggests, and writes its result. On a project it changes files and commits in its own clone |
| **decide** | the box | keeps what the task allows from the result, and names the one repo to write and the one tool to act with |
| **apply** | the box | makes every change: the reply, the push and PR, notes, the repeat, approved tool calls. Then it tells the door |

- **One reply per run.** Its kind is answer, needs you, live, alert or failed.
- **Who hears it:** where you wrote. The chats of the messages it answered (none for words on
  GitHub); the chat the task came from on its first answer, and when no new words started the run
  (a PR's checks, a deploy, a cut-off run). A task you carry on in GitHub or the web chat stays
  there, even when it needs you. Your default channels get an alert, a repeat's reply (a reminder,
  a job, a check that changed) and every reply on a task Shipify opened itself. Every step that
  replies (a run, a crashed run's report, an operation, a release) sends the same way.
- **The agent only thinks.** It never pushes, opens a PR, calls a tool that changes something, or
  writes a note. The box does all of that, after the agent has stopped ([agents.md](agents.md)).
- **What the agent may touch** (its profile):
  - **talk:** the web, the tools' look calls, and your projects' and repos' code, which it clones
    itself, read-only, only when a question needs it. Questions use this.
  - **work:** one project's or repo's clone, on the task's branch. Changes and new apps use this.
  - **read:** only the repos the task reads, files only: no command, no web, no key. A task that
    reads a repo outside your account uses this ([Any repo](#any-repo)).
  - **guest:** a guest's task (ADR 0071): the web, commands and containers, as talk has them, but
    no GitHub key and nothing of yours: no notebook, Library, other projects, tools, repos or
    clones. Its answer is words and files, and a tool's guest calls ([below](#a-guests-run)).
- **A second run, only when you asked for a change:** words that ask for one with no project
  prefix ("fix acme-site's button") get a work run on that project, which follows by itself. Its
  reply always ends "A work run on <project> starts now, from this reply: say `stop` to stop it." A
  question or a check ("can you look at…") gets an answer, saying what it would change; your "go
  ahead" starts that run.
- **Nothing new, nothing done:** a run that finds no new words, edit or due time ends at once.
- **Words while it works:** see [below](#words-while-a-run-works): this run takes them in before
  it answers, or you `stop` it.

### Words while a run works

A run reads its task when it starts, and the agent can't take a message mid-step. So:

- **Read again as the agent starts:** getting ready (the clone, the project's setup) can take a
  while, so the run reads the task once more just before the agent starts. Plain words you wrote
  since are marked NEW in its prompt, as if the run had begun with them.
- **Taken in before it answers:** when the agent has its answer, and before anything is posted, the
  run reads the task again. Plain words you wrote since go to the same agent session, which takes
  them in (changing the work if they ask). Then it reads again, in case you wrote more meanwhile,
  until a read finds nothing new (no round count, ADR 0060). You get one reply that covers it all:
  the agent's first ask, and each catch-up,
  lists every one of your asks so far, numbered (the task's own words, then each message), so none
  is left out. 👀 goes on each message it took in when the
  reply is posted (the run's agent step has no key that can write on GitHub). The next run finds
  nothing new. The run details say so.
  - **Files too:** a screenshot or a file with your words (pasted on GitHub, or sent through a
    chat) is fetched first, beside the run's own, the same way a run's start fetches them. That
    costs a read only when there's a file.
  - **What waits for the next run instead:** a fixed word, a `use`, a command, a note, a lone
    thanks, an edited comment, and anything after one of those. As before, the next run reads
    them, and the run details say how many wait.
  - **Only with time left:** with less than 5 minutes left on the agent's 200, the next run reads
    them.
- **`stop`:** while the agent works, the run reads the task about once a minute for a `stop`. It
  stops the agent and everything it started; what it committed (and edits it hadn't) is kept on
  the task's branch, as when a run stops by itself ([ADR 0035](adr/0035-runs-keep-their-work.md)).
  The reply says "Stopped": say what's next, or `continue`. The run then stays, as after any
  answer: your next words carry on in the same session. A `stop` once the agent has answered (its
  checks running, the reply going out) finds nothing to stop, and says so.
- **Sent as the reply was written** (while the box's checks ran, after its last read): the run reads
  the task once more as it replies. The reply says how many of your messages are next, so its
  "needs you" never hides them. The run their comments queued reads them now.
- **In the web chat:** each message of yours a run read shows a tick, as in any chat (GitHub's 👀
  count comes with the comments the page already reads). A run queued before the last reply still
  shows as Queued or Working while your newest message has no 👀.
- **A merge before a run read your words:** the PR's merge closes the task, and its **Merged** (or
  **Live**) reply says that a message of yours came in before the merge and no run read it. Words
  you write after that reopen the task, and the run reads those older words as new too.
- **What it costs:** one small read of the comments written since the run started as the agent
  starts, about once a minute while it works, and one before it answers (one more after each round
  that took words in). A run that's stopped saves the rest of its time.

### A run that stays

After a run answers your words, it stays (ADR 0057): for `SHIPIFY_STAY` quiet minutes (30 unless
you set it; `0` turns it off) it reads the task every 2 seconds: an ETag read on one kept
connection (Node's `fetch`, not a `gh` process a read), free when nothing changed. **One rule**
(ADR 0063): it does
with your next words what a normal run would do, in the same job and agent session, so they're
answered in seconds rather than in a new run. It hands over only what needs something a stay
can't have.

- **When:** after every answer to your words (ADR 0060), whatever the run did: an answer, a
  question, a PR it opened or updated, a list for your `yes`; on a task your words reopened too
  (after its PR merged, or its app went live). Not when its answer started another run (a work
  run, the GitHub job) or closed the task, nor after a repeat, a due run or a check. Nor on
  GitHub's machine (ADR 0083): your next words start a new run, which picks up from the branch and
  the handoff.
- **On a project:** the stay carries on in the run's clone, the same session, and makes a change
  you ask for itself (ADR 0076): it commits, the box checks it, and the stay's own job pushes it
  and opens or updates the PR. No new run starts, and nothing is thought again. Only a talk run,
  which has no clone, starts a work run for a change (once: that run then stays on the project).
- **The same answer as a run's:** each turn is plan, think, decide and apply, with 👀, the run
  details ("The run stayed…") and one reply for everything you sent meanwhile, each ask numbered.
- **A new model or effort keeps the session** (ADR 0063): `use opus high`, alone or with your
  words, is answered in the stay, and your next words go to the same session with the new model.
  Only another agent (`use pi`) needs a new session: a normal run.
- **The fixed words are the stay's too:** `continue` carries on in the session; `no`, `resume`,
  `stop repeating`, `reopen`, a thanks and `/ping` are answered in the stay, which keeps staying;
  `close` closes the task, and `publish` starts the build, then the stay ends.
- **Your `stop`:** a turn that's working stops (as a run does, within a minute) and says
  "Stopped"; with no turn working, the stay says there was nothing to stop; one that came as a turn
  answered is said in that answer. Either way it keeps staying, in the same session.
- **What goes to a normal run instead:** only what a stay can't have: another agent, repo or
  account; a fresh clone (`start over`, `go`); or the task's text read again (an edit).
- **The box's own files are never shared:** a reply never uploads the agent's handoff or result,
  which the box keeps itself. A file shared before, unchanged, is linked ("… (unchanged)"), not
  uploaded. Neither needs a key, so the stay goes on.
- **An answer that needs a write key** (a new or changed file, your `yes` to a list, a push; ADR
  0062): the stay ends with it decided, and its own job mints just those keys and posts it. No new
  run, nothing thought twice. Words you send after it go to a normal run, which reads every word
  the stay hasn't answered. A turn that commits nothing needs no key: its PR, when one is open,
  stays as it is, even when the agent names it again. A turn that commits sends every commit
  GitHub may not have yet, so a fix on top of a push the secret scan refused goes with the
  refused commits. What went wrong after the stay's last answer (that refusal, a call that
  failed) is told to its next turn, as its session never saw it.
- **It ends** after its quiet minutes, when its job's time is nearly up (no cap of its own: past an
  hour, only the agent's own GitHub reads fail, as in a long work run), on a close, when its label
  is taken off (your merge of its plan does that, so the build runs next), or when another
  task's run, or its box's weekly clean-up, waits for its slot. It answers words already waiting
  first. Stays on different slots give way one at a time, so one slot frees per run that waits. Words that came as it left go
  to a run of their own: never unanswered.
- **On the task:** the label `staying` while it does. No run starts for your comments meanwhile
  (each shows as a skipped run in Actions); a close or an edit on GitHub runs after the stay. The web chat says **Staying**, in the list and the thread.
  A stay whose box died leaves its label: the watch takes it off within 5 minutes of GitHub ending
  its job, so your next words start a run.

**Same session, or a new run:** one rule, which plan applies to your next words: the stay does
what a normal run would do with them, else a new run does.

| Your next words | Who answers | The agent's session | Its cache |
|---|---|---|---|
| plain words, `continue`, `stop`, a `use` of the same agent (any model or effort) | the stay | the same, resumed (`--resume`) | warm: only the new words are new |
| `no`, `resume`, `stop repeating`, `reopen`, a thanks, `/ping` | the stay, with no agent | kept for your next words | warm |
| a change on the stay's project (a PR), `yes` to a list, an answer with a new file | the stay thinks and decides; its job mints the key and posts it | ends with that job | — |
| `close`, `publish`; from a talk run, a change to a project | the stay; then the task closes, the build or a work run starts | new, with the thread and the handoff | cold, once |
| another agent, repo or account; `start over`, `go`; an edit | a normal run | new | cold, once |

A change on a project is the stay's own (ADR 0076): its clone is set up already, and the write key
it needs is minted by its job's own steps after the agent, never handed to it (ADR 0031, 0062). A
stay can't come back after its job posts an answer: GitHub runs a job's steps once, in order, and
the keys are made after the agent's step. So your words after a push go to a normal run, which
reads every word and the handoff.

**Where you see it:**
- **👀** on your comment, and on the task itself for its own words: a run has read it (the web
  chat shows ✓✓).
- **The label:** `working`, then `needs you`, `answered` or `failed`. `deploying` while a merged
  PR goes live; `stuck` (shown as Stopped) when a run ended before it finished, or no run answered
  your words, both even after the watch started a run once more: say `continue`.
- **The status comment** at the top: the state, the model, the PRs, what's waiting, and the last
  runs. Only a run edits it; if anyone else does, it's ignored and rebuilt from the task.

### A guest's run

ADR 0071. A guest you add (Setup → Guests) writes in the web chat only. A task whose opening
from-line names a guest (the door writes `"guest": "<id>"` on it) runs in the **guest** profile,
whoever writes on it later. Your own words on a guest's task on GitHub are instructions, but the
run stays in the guest profile, so nothing of yours reaches it.

- **What it holds:** no GitHub key, and none of your notebook, Library, other projects, tools,
  repos or clones. Its project's docs only when the task is in the guest's own project (labels
  `guest:<id>`). Caches of its own, in its run folder, gone with it
  ([security.md](security.md#a-guests-run)).
- **The same as yours:** the web, commands and containers, as talk has them; your agents, models
  and login (your pick, or the guest's `use`); the run's clock; and the stay
  ([above](#a-run-that-stays)), whose turn hands the agent no token.
- **Its answer** may hold only words, a question, choices, files, pages onto its own project's
  docs (docs that carry that guest's mark), calls that fit a tool's guest forms (ADR 0073:
  Drop's, a page only they open, or a change to one made for them), which the box makes at once
  for that guest ([tools.md](tools.md#guests-calls)), and notes, lines to forget and a
  Personality for the guest's own memory page (ADR 0078), written only when the run read nothing
  from outside. Anything else (a PR, work, other calls, a split, a repeat, quiet) is dropped, and
  the reply names why, as a read run's refusals are.
- **Its prompt** holds the guest's own memory page: their Personality first, then their notes, 8
  KB in all ([notebook.md](notebook.md#a-guests-memory-adr-0078)).
- **A guest's words are never yours:** their author is `guest`, so `yes`, `no`, `go`, `publish`,
  `preview`, `start over` or `clean start` in them approves nothing (`GUEST_RULES`, the one table
  of what a guest may do, in `cli/contracts/guests.ts`).
- **Nothing of yours in its environment:** its commands start with `LANG` and `SHIPIFY_TASK`
  alone ([security.md](security.md#a-guests-run)).
- **Its files** go to the web chat's store (R2) only, never to `shipify-files`
  ([Files in and out](#files-in-and-out)).
- **Its prompt** follows `playbooks/guest.md`, not the task playbook, and names nothing of yours.
  A new doc its run makes gets the guest's labels, so it shows in their window and never in yours.

## Any repo

ADR 0044. Shipify reads any GitHub repo, and changes any repo in your account through a PR.

- **`look at <repo>[, <repo>…]`** in your words (`look at acme/tool and tell me what it does`): a
  `<repo>` is a project's name, one of your repos, an `owner/name` or a github.com link. Before the
  agent starts, the box clones each one into the run's `read/` folder, newest commit only. Every run
  of that task reads them again, since its conversation carries what they said.
  - **A name that's no repo** (`look at src/App.tsx`, a repo GitHub doesn't have) is only words:
    plan asks GitHub once about each `owner/name`, and nothing about the run changes.
  - **Yours** are read with the run's read-only key. **Anyone else's** (public) is read with no key,
    and the task's runs, on a schedule too, are in the **read** profile: the agent reads files and nothing else (no
    command, no web, no key, nothing outside the repos it was given), notes and calls from it wait
    for your `yes`, it sets no repeat, and images in its reply are inert (shown as links). Nothing in
    such a repo is ever run. An agent whose login is a file its commands can read (Codex, ADR 0074)
    never takes such a run: the default agent does, on its Auto, and the run's details say why. To
    change something because of it, ask in a new task, saying what to take from the answer.
  - **The disk is the one limit:** GitHub's size before the clone, then the files' own size before
    they're written, each leaving doctor's 5 GB free. A repo that doesn't fit, isn't there (or is
    private to another account), or GitHub won't serve now, is said in the reply; the others are
    read anyway. The clone's clock is 5 minutes.
- **A plain question clones nothing up front.** When it needs a project's or a repo's code, the
  agent clones that one itself, read-only.
- **`<repo>: …` on another of your repos** (one in your account with no `shipify.json`): a change
  run on it, its own way. The agent follows the repo's own rules first (its `AGENTS.md`,
  `CONTRIBUTING`, README, its commands and CI), then Shipify's: its own branch, a PR you merge, the
  secret scan, and a change to its workflow files held, listed for your `yes` when it runs only
  after your merge ([PRs and Live](#prs-and-live)): a change to its PR checks stays yours. The box
  runs no project checks on it: its CI checks the PR. Shipify adds none of its own files to it.
  Its PR goes against its default branch, `main` or not (ADR 0045). It isn't deployed, released or
  listed as an app.

## Any account

ADR 0045. Shipify works on repos on your other accounts too: your company's org, your own user
account, another org of yours. You add each one, and its admins install Shipify's small **repos
App** there ([setup.md](setup.md#another-account-the-repos-app)).

- **Your accounts:** Shipify's own, and each one you add (`pnpm ship bot repos acme`). An account
  you haven't added is anyone's: its repos are only read, as in [Any repo](#any-repo), even where
  someone installed the App. A change asked there gets the box's own reply, saying how to add it.
- **`<account>/<repo>: …`** (`acme/api: rate-limit /login`): a change on it, its own way, as for
  your own repos. Its PR goes against its default branch, opened by the repos App (`<name>[bot]`),
  its commits in the App's name. A change to its workflow files isn't held: the repos App can't
  push one, so the push is refused, and the reply says to take it out of the branch, or to make it
  there yourself.
- **`look at acme/api`** reads it, private repos too.
- **One task, one account.** A task works on the account its repo is on: from its title, or, for a
  question, the first of your accounts its `look at` names. A repo on another account is said in
  the reply, and not read: ask for it in a task of its own.
- **What a run there holds:** that repo's key, Shipify's rules, and that repo's own notebook page
  ([notebook.md](notebook.md#a-repos-own-notes)). Never the rest of your notebook, your tools' keys
  or your other repos: that account's repos are written by other people too. Its notes wait for
  your `yes`.
- **The repos App missing,** not set up, or not given that repo: the box replies itself, with no
  agent, saying which, in GitHub's own words where it gave some (an IP allow list, say), with the
  link that fixes it. Nothing changes, and your later words on that task go to the agent as usual.
- **A title like `CI/CD: …`** is a repo only when it's on one of your accounts, or GitHub has it:
  otherwise it's plain words, a question.
- **Its PR, from open to merged:**
  - its checks run in the repo's own CI, and nothing follows them in the background: you look.
    Ask "why did the checks fail?" and a run reads them and says; ask it to fix them, and it does,
    on the same PR while it's open, or in a new PR once it's merged;
  - merged, the task closes with it (GitHub does that across accounts), and its next run says the
    PR was merged; `close` closes it;
  - `start over` closes it with that account's key, as on your own.
- **Not here:** previews, deploys, releases and the watch's following are a project's, on
  Shipify's own account.

### Which repos

Every repo is one kind of extension (ADR 0047): what the App's install reaches, its own file
deciding its kind. `/repos` (on GitHub, Telegram or the web chat) lists them as a task names them,
and the web chat's **Change a repo** offers the same list (a tap writes "acme-site: " for you).

| | **Project** (Shipify built it) | **Repo** (anyone's) |
|---|---|---|
| **Its kind** | its `shipify.json` | no `shipify.json` |
| **Named** | `acme-site: …` | `notes-api: …`; on another account `acme/api: …` |
| **Its rules** | its stack's | its own: `AGENTS.md`, README, CI |
| **The check before a PR** | `make verify` | its own CI, on the PR |
| **After the merge** | deploy, Live, releases | its own pipeline |
| **Always applies** | its notes (`remember acme-site: …`) | its notes (`remember acme/api: …`) |

- **Shipify's own account:** the daily check lists its repos, projects first, from the read it
  already makes for the apps. Nothing more is read for `/repos`: the door reads the status task.
- **Another of your accounts:** `/repos` names it from your accounts list (`SHIPIFY_ACCOUNTS`), and
  you name its repos as `owner/name`. The first task on one checks Shipify can reach it, and says
  what's missing if not.
- **A repo made since** works by its name at once: every run asks GitHub. The list only catches up.
- **Not listed:** an archived repo, or one the App wasn't given (on GitHub: the account's Settings →
  Applications → the App → Configure).
- **No second list:** GitHub's install says which repos, your accounts list says whose.

## Fixed words

A **fixed word** is a whole comment the box reads itself, with no agent. **One flow, one rule:**
each works the same from GitHub or any chat. Only GitHub gives a PR's merge, and starts what
changes the live app at once (taking an app down, bringing it back, a rollback) (ADR 0049).

| Word | What it does | When it counts |
|---|---|---|
| `yes` | makes exactly the listed tool calls (and notes), once each; pushes a listed workflow change to the task's branch ([PRs and Live](#prs-and-live)); opens a split's parts and starts the ready ones, and opens and starts a listed task first or separate work ([Sub-tasks](#sub-tasks-one-task-a-few-prs)). A list's **Yes** in a chat sends `yes <its code>` | your whole, unedited message, after the list, within a day. A list over 3,000 characters can't be shown whole in a chat, so it's approved on GitHub, where you see it all |
| `no` | drops the list (its calls, a workflow change, a task first): nothing changes. A list's **No** in a chat sends `no <its code>` | a list waits |
| `continue` (or `again`) | tries again after a failure; on an operation, runs it again. `again` on a repeat or a recipe runs its job now. On a task that waits for its tasks first, the box says so, with no agent: it carries on by itself when they merge (ADR 0080) | always; taking an app down, bringing it back or a rollback runs again only from GitHub |
| `start over` | closes the open PR and begins again from the repo's default branch | a PR is open, or not |
| `preview` | a live preview of the open PR, with its checks run against it | a PR is open |
| `publish` | a merged plan's repo, keys and build, or again after they stopped | the plan is merged |
| `go` | builds a big change again after you stopped it, or one whose doc merged before ADR 0080 or is a part's (a doc's merge starts its build by itself); on a new project's task until it's built, the same as `publish`. On a split task, starts its ready sub-tasks after a `stop` (your yes started them); `go #n` starts that one now; on a sub-task that hasn't started, starts it now ([Sub-tasks](#sub-tasks-one-task-a-few-prs)) | the doc (or plan) is merged; the task has open sub-tasks; the sub-task never ran |
| `stop repeating` | ends a repeat and closes the task | it repeats |
| `resume` | starts a paused repeat again | it's paused |
| `close` | closes the task: a repeat pauses while it's closed (any reopen carries it on); write again to reopen it. Its open PRs stay for 7 days, and its reply names each one: then the weekly clean-up closes them and deletes the task's branches, unless you merge them first or write on the task ([Carrying on and closing](#carrying-on-and-closing)). From a chat, the door closes it at once with its state labels, the chat answers "Closed · #12", and no run starts: the next run that reads the task notes it (ADR 0040). A split's part, a project and a task waiting on you (`needs you`: a PR to merge, a question) are the exceptions: a run with no agent sees to the close, as it starts what waited for the part (ADR 0066), closes the project's open chats and its pages ([knowledge.md](knowledge.md#open-or-closed)), or names the PRs that stay open, and until when. On GitHub, a run closes it and says so | always |
| `reopen` | reopens a closed task with no agent, and it waits for what you'd like next. From a chat, the door reopens it at once ("Reopened · #12") and no run starts: your next words do. A project's reopen is seen to by a run with no agent, which opens its pages again. On GitHub, a run reopens it, a minute or more after it closed, and says so | it's closed |
| `stop` | stops the run that's going, within a minute: what it committed stays on the task's branch, and the run stays ([above](#a-run-that-stays)), so your next words carry on in the same session ([below](#words-while-a-run-works)). On a split task, no more sub-tasks start; the ones that run finish | always |
| `clean start` | lists, with no agent, the open chats outside your projects that nothing keeps open (the 30-day close's rules, whatever their age: no repeat, errand, open PR or part, none at work or waiting on you), the oldest 100, but this one (ADR 0070). On `yes`, the box reads them again and closes each as done, as the 30-day close does: one with new words since the list stays open. Their files go 30 days later; your projects and pages stay. Export first what you want to keep | anywhere, as a whole message or a new chat |
| `sign in` · `<agent> sign in` | signs an agent whose login is a sign-in (Codex, ADR 0074) in to your own account, with no agent and no box: `codex sign in` (or `sign in to codex`; `sign in` alone when only one agent signs in). On GitHub's machine, the github job starts the agent's own sign-in with a code; in a minute or two a reply shows a link and a one-time code (15 minutes, once), for your phone or any device. Once you've used them, the job keeps the session as the agent's secret (`CODEX_AUTH`) and says ✓ with your plan; else it says why, and nothing changes. Words that name no such agent ("please sign in") are plain words | anywhere, as a whole message or a new chat; never a guest's |
| `remember: …` · `forget: …` | keeps or removes a note in the notebook, with no agent ([notebook.md](notebook.md)); a guest's, on their own memory page (ADR 0078) | always |
| `personality: …` · `personality: default` · `personality: undo` | sets your Personality page whole (a preset by its name, or your words), closes it for the Default, or puts its last words back, with no agent; a guest's, on their own page (ADR 0078). Setup's menu and **Change it back** send it | always |
| `jot: …` · `add <project>: …` · `project: <name>` | from a chat, the door saves them with no run (ADR 0069): a dated line in this month's Journal, an item in a project's Inbox, a new project ([knowledge.md](knowledge.md)) | from a chat, as a new message |
| `/ping` · `/apps` · `/repos` · `/help` · `/notebook` · `/recipes` · `/models` | the same answer a chat gets, with no agent | anywhere |
| `use <model>` | the model (or effort, or agent) for the task's runs: alone, from your next message (from a chat it starts no run; on GitHub a run says so); as a line in a message, from that message's run | anywhere |

Anything else is plain words: the next run reads them, and the agent answers.

**Your `yes`** is the only approval besides a merge ([tools.md](tools.md), ADR 0049):
- **Whole and unedited:** the message is just `yes` (or a list's Yes, `yes <code>`), from you on
  GitHub or through your chat, never changed after you wrote it.
- **After the list,** and **within a day** of it.
- **A list's Yes names its list:** under an older reply it approves nothing, and one with no list
  waiting is answered with no agent: nothing was changed.
- **A list over 3,000 characters** can't be shown whole in a chat: it gets no Yes there, and is
  approved on GitHub only.
- **Other words after the list keep it** (ADR 0080): yours, `continue`, `go`, `stop`, a guest's.
  The run they start sees the list and lists it no more; its reply ends "Your list of 11:20 still
  waits for your `yes`." When your words change it, the run lists the new one, which replaces it
  whole (the old one's Yes then approves nothing); when they drop it ("don't make that page"), the
  run drops it, and says so. A list also goes with a close, `start over`, or after a day.
- **A list that lapsed unanswered** (its day passed, or a merge or your `close` closed its task,
  with no `yes` or `no` of yours) is named once in the next weekly digest, under what waits on you,
  with its task and what it held (task #786): a fix a run found is never lost. Write on its task to
  have it listed again ([watch.md](watch.md)).
- **With nothing listed,** `yes` and `no` are plain words: the agent reads them (an answer to its
  own question).

**`use <model>`** picks what the task's runs think with:
- `use opus`, `use opus high`, `use sonnet low`, `use claude-opus-5-5`, `use auto`.
- **A model names its agent** (ADR 0042): a listed model picks its own agent from any task, so
  `use sonnet` on a pi task moves it to Claude Code, and `use glm-5.3-flash` on a Claude task moves
  it to pi. A gateway's model goes by its name after the maker (`glm-5.3-flash` for
  `z-ai/glm-5.3-flash`) when no other listed model shares it. A model two agents take (pi and
  OpenCode share OpenRouter's) stays on the task's agent when it's one of them, else goes to pi. The
  models of an agent through another gateway (`pi-vercel`) are named through it: `use pi-vercel
  glm-5.3`, or a bare word on a task already on it.
- **Another agent by name:** `use pi` (pi on its Auto), `use pi z-ai/glm-5.3 high` (any model id at
  its gateway: `/models <word>` finds them), `use opencode` the same, `use pi-vercel` pi through
  Vercel's AI Gateway; `use claude` goes back.
- **One grammar:** the door and the box read `use` with the same code (`cli/contracts/use.ts`), so
  a chat never takes a pick the box would refuse.
- **Alone** (a chat message, or a comment, that is only `use …`): a setting, from your next
  message on. From a chat (Telegram, the web chat) it starts no run: the door answers at once
  ("From your next message: Opus · #12"), or refuses one that names no model, and marks it so
  `task.yml` and the watch leave it for your next words. On GitHub, a comment of it alone is
  answered by a run ("From the next run: Opus").
- **Your model** (a chat): `use …` or `/use` sent with no task sets the model your new tasks start
  with, kept per chat at the edge; each new task gets it as a `use` line before your words, and
  its "Got it" names it. A reply on a task changes that task only
  ([channels.md](channels.md#picking-a-model-your-model)).
- **As a line of its own in a message** ("how sure are we?" then `use opus` below it), on GitHub or in
  a chat, or in a new task's text: that message's run already thinks with it, and the run details
  name the model. Words that name no agent or model (`use tailwind`) stay words for the agent.
- **Picks build on each other** in the order you said them: `use sonnet`, then `use high`, is
  Sonnet at high, whatever the task was on. `/use` alone answers the task's pick and what a `use`
  takes; your other words in the same run still run.
- **A pick that can't be used is told, never dropped:** one that names an agent or a model but
  can't be taken (`use haiku max`, two agents, a model no agent lists) is answered with the choices,
  and nothing runs with a model you didn't choose: from a chat the door answers at once and writes
  nothing; on GitHub the run says so, runs no agent, and counts your words as read, so you send
  them again with a pick it can use.
- **The choices** come from `executors.json`. Claude Code's: the models (haiku, sonnet, opus,
  fable), any Claude model id, and the efforts (low, medium, high, xhigh, max); **Auto** is Sonnet
  at medium effort. pi's and OpenCode's: any id their gateway has (a few listed first, `/models`), and the
  efforts (off, low, medium, high, max) as far as each model takes them; **Auto** is Nemotron, free,
  at high, through OpenRouter (`pi`, `opencode`), GLM 5.3 Flash at high through Vercel (`pi-vercel`,
  `opencode-vercel`). The default agent is Claude Code, unless
  the variable `SHIPIFY_AGENT` names another ([agents.md](agents.md)).
- **The Repeat form's Model** sets a job's model when you open it: on the web chat's page, a choice
  of each agent as `executors.json` makes them (Claude Code's models, Pi, OpenCode, Pi · Vercel, …);
  on GitHub, the words a `use` line says (`opus`, `pi-vercel zai/glm-5.3`), empty for Auto.
- The task keeps its choice in its status comment. More: [agents.md](agents.md).

## Repeats

A **repeat** is a task with a time. One you want to keep and review as a file is a **recipe**
([recipes.md](recipes.md)).

**Set one up:**
- **In words:** `repeat: every Monday at 9, acme-site's dependency updates`. The agent reads the
  schedule, and the reply confirms it: "Set: every Monday at 09:00. Next: …".
- **With the Repeat form:** no agent at all.

**Three kinds:**

| Kind | At each time | At most | Replies |
|---|---|---|---|
| **reminder** | posts its text; no agent | every 15 minutes | every time |
| **job** | the agent does the job (talk) | every hour | only when it has something to say |
| **check** | runs a script from `checks/` as the agent's user, with no keys, for a minute at most | every 15 minutes | only when its output changes |

- **Schedules:** "every day at 09:00", "every weekday at 8:30", "every Monday at 9", "on the 1st of
  every month at 09:00", "every hour", "every 6 hours", "every 2 hours from 9am to 9pm". Times are
  in your time zone (your copy's `SHIPIFY_TIME_ZONE`), and every chat says
  it beside a time of day ("every Sunday at 14:00 IST", "Next: Sun 11 Oct, 14:00 IST"). A schedule
  may name that zone ("every Sunday at 2 pm IST"); another zone's is refused, never converted.
- **Once, then it ends** (a check-back): "in 15 minutes", "in 5 hours", "in 2 hours and 30
  minutes", "at 17:30" (its next), "today at 5pm", "tomorrow at 9". Ask on the task it's about:
  "check PR #12's CI in 15 minutes and tell me" (a job: the agent looks once, with the whole
  thread, and always says what it found), or "remind me in an hour to call Sam" (a reminder).
  - The soonest is in 5 minutes, the furthest 30 days ahead.
  - It isn't skipped while the task's PR waits: looking at that PR is often the point.
  - After it fires, its `repeats` label comes off and the task is answered: it folds into Quiet
    after a week, and you close it when you're done (ADR 0069).
  - One per task: asking again moves it. A task that repeats takes none; a check is never once.
  - The status line says "**Once** at Thu 15 Oct, 17:30 IST (a job for the agent)". Closing the
    task drops it, and `stop repeating` cancels it.
- **Errands: when something happens, once** (ADR 0054): a time once that waits for a PR or a
  branch instead of a clock. Ask on the task it's about, in words, the Repeat form or `/repeat`:
  - **Its checks end:** "when links#12's checks finish", "when the PR's checks end" (the task's
    newest PR), "when shipify's main checks finish" (a branch's newest commit, a pipeline after a
    merge). A push while it waits makes the new commit's checks the ones it waits for.
  - **Merged:** "when #405 merges" (or is closed without merging).
  - **Deployed:** "when #405 is live", "when it's deployed": merged, then every check on its merge
    commit ended. For an app that's its deploy, Live or failed; elsewhere its CI on `main`.
  - **Which PR:** its link, `<repo>#<n>`, or `#<n>` on the task's own repo (its project's, else
    shipify's). Only your own account's repos: the due run holds no key elsewhere.
  - **How long:** a day, or as you say, at least 10 minutes and at most 7 days: "… for 3 days",
    "… within 2 hours".
  - **How it waits:** the task is labelled `waiting` (`gh issue list --label waiting` lists every
    errand), and its status line says "**Waiting** for links#12's checks to finish, then a reminder
    · until Fri 16 Oct, 09:00 IST". The due run looks with one GitHub read and no agent, every 10
    minutes in its first hour and every 30 after, and lists it in "Coming up" at its next look.
  - **When it happens:** the task's run reads it again, then fires once. A **reminder** says what
    happened ("links#12: 5 passed, 1 failed (e2e)", each failed check linked) and your text, with
    no agent. A **job** runs the agent once with the whole thread and what happened; it changes
    something only when your words said "fix it", and merging stays yours (GitHub's own
    **Enable auto-merge** is your button where a repo allows it).
  - **When it doesn't:** at its end, or after three reads in a row that fail, it says so with no
    agent ("Stopped waiting at …: #405 is still open"), even for a job.
  - **The task's own PR:** for "merges" or "is deployed", your merge already starts the task's
    close run, which fires it after **Merged** (or an app's Live or failed), with no looks before;
    the task stays closed. Where no app deploys (Shipify itself), it's looked at from the merge on.
  - **Shipify's and projects' PRs run no checks before the merge** (ADR 0018): "when #12's checks
    finish" there says so at its first look, and "when it's deployed" is the one to ask.
  - One per task, as a time once: asking again replaces it, and a task that repeats takes none. It
    isn't skipped while the task's PR waits. `stop repeating` cancels it; a close by hand drops it,
    but a merge doesn't.
- **When it runs:** the watch looks every 5 minutes, so a run starts within 5 minutes of its time.
  The status task's "Coming up" lists every live repeat's next time, built in one place by each
  due run, so none drops off (one whose run is going, or one just started, included).
- **Due while its task is busy** (a run of your words going): it runs once the task is free.
  "Coming up" lists it at the time it's looked at again, 10 minutes on.
- **A reminder always fires,** even while words on its task wait unread: they wait for your
  `continue`, and the reminder isn't held up. A reminder also puts a task that failed back to
  repeating.
- **Changing one:** say it on the task ("make it 8am", "make it daily"). The agent is shown the
  task's repeat (when, kind and text) and sends the whole repeat back; the reply confirms it.
- **A check** is a reviewed script, `checks/<name>.mjs`, merged by PR: it prints the value to watch
  ([checks/README.md](../checks/README.md)). To watch something new:
  `shipify: a check that tells me when <x> changes` → its PR → merge →
  `repeat: every hour, check <name>`.
- **A PR waiting for you:** a repeat that comes due while its PR is open skips that time. A PR
  that closes nothing (a recipe's `part-of`) starts no run when you merge it, so the due run (at
  least once a day) reads the PRs of each repeating task that needs you: once all have merged or
  closed, it starts the task's run, which takes `needs you` off and says it once, with no agent
  ("PR #7 merged, so nothing here waits for you. It repeats as before: next …"). A list that waits
  for your `yes` keeps the task as it is.

**Pausing and stopping:**
- **A repeating task stays open:** it's labelled `repeats`, which is how the due run finds it,
  and it never closes as quiet.
- **Three failures in a row** pause it, and the reply says so once. `resume` starts it again.
  A failure is a check whose script fails (it exits non-zero, runs for more than a minute, or isn't
  there), said as **Failed** with its cause, never as a change; or a job that fails, or whose result
  doesn't read. One that runs starts the count over.
- **`stop repeating`** ends it, closes the task and takes its `repeats` label off, so it leaves
  every list (closing alone only pauses it).
- **Closing the task** pauses it: the due run reads only open tasks. Reopen it any way (`reopen`,
  GitHub's Reopen button, `resume`, or your words on it), and it carries on: the next due run, a
  day later at most, lists it again. A time it missed while closed runs then, once.

## Carrying on and closing

- **To carry on:** comment on the task, or reply to the bot's message about it (or start a chat
  message with `#12`).
- **A question's answers:** a run that asks may give up to three short answers (`choices`). They're
  written under its question ("Answers: “Yes, match it” · “No, leave it”") for GitHub and Telegram,
  and the web chat shows them as buttons; any answer is just your words.
- **Next steps** (ADR 0078): a reply with no question may end with up to three next steps
  (`choices` alone), when one is clear ("Make it a task"). Every chat shows them as buttons that
  send their words; never `yes` or `no`, never under a list, and nothing starts until you tap.
- **Memory and your Personality from a run** (ADR 0078): besides `notes`, a run may name lines
  your newer words undo (`forget`, taken off first) and your Personality page's new words
  (`personality`, with **Change it back**). The same rule as a note: written at once from your
  words; after a run that read outside content, listed for your `yes`.
- **A lone thanks** (`ok`, `thanks`, 👍) answers a question waiting on you. After a PR to merge,
  a list for your `yes`, or an answer, it's a thanks: a 👍, and the agent isn't run.
- **Answered, then quiet:** the task stays open (ADR 0069). With no new word for 7 days it folds
  into **Quiet** at the foot of the web chat's list, and comes back up when anyone writes. You
  close it when you're done. Only a split's part still closes a day after it's answered (the due
  run closes it, with no run of its own, and its close starts what waited for it). A chat outside
  a project with no word for 30 days, no open PR, repeat, errand or open part, and not waiting on
  you (`needs you`), is closed as completed by the weekly clean-up, its status line saying "Closed
  after 30 quiet days: write on it to open it again"; a project and its chats never close this
  way. Its files go 30 days after.
- **Buttons that say nothing in the thread:** Close, Reopen, Stop and Stop repeating from the web
  chat send their word marked as a button's: the thread doesn't show it. Close and Reopen show as
  a faint "Closed · 13:40" from the task's own state; Stop's and Stop repeating's answer goes to
  the status comment's **Last action** line instead of a reply. Typed words still get a reply.
- **One run at a time, and one waiting:** words sent while a run works are read by it before it
  answers, or by the one run waiting after it; a newer run takes the waiting one's place (ADR 0040).
  A waiting run whose words the run before it already answered finds nothing new, and ends.
- **Your merge** of its PR closes it (the PR says `Closes shipify#12`), and its run says Live (or
  Merged): a task with a PR open says `needs you`, and a close of one starts its run. A PR you
  opened from the PC with `ship pr --task 12` counts the same when the task says `needs you`;
  otherwise the merge closes it quietly. It stays closed: nothing reopens it, and nothing follows
  its checks (ADR 0046). What happens next is yours to ask ([After your merge](#after-your-merge)).
- **GitHub's Close and Reopen buttons** start no run (ADR 0053), unless the task still says
  `needs you` (a PR, a question, a list) or `working` (a run under way): the next run reads the
  rest.
- **A new project or a release** closes once its deploy is Live in production (on staging it
  stays open for its release); an operation once it ran.
- **To drop it:** close it as **not planned** (or as a **duplicate**). Its open PRs are closed and their branches deleted.
- **What a closed task leaves goes by itself** (task #779): 7 days after a task closed, the
  weekly clean-up closes its open PRs, each with a comment that says why, and deletes its
  `task/<n>-…` branches, in every repo of Shipify's own account (Shipify, your projects and your
  other repos). Before then, your merge keeps a PR's work, and words on the task carry it on, its
  PRs and all. A closed PR's commits stay on GitHub: **Restore branch** on the PR brings the
  branch back. A branch with no PR goes for good. Only Shipify's branches go: one named so by
  hand (its newest commit not a run's, and no PR of Shipify's open from it) stays. A repo on
  another of your accounts isn't reached: close its PRs there yourself. The status task's
  **Recent** says what each clean-up did.
- **A closed task comes back** when you write on it: from a chat at any time after it closed (a
  chat's `close` aside), and on GitHub a minute or more after (sooner, your words are its "Close
  with comment"). The run it starts reopens it first, so it's open and working while the agent
  reads your words, and the web chat says "Starting…" until then. A lone thanks leaves it closed,
  with a 👍. `reopen` alone opens it with no agent, ready for your next words.
- **An edit of the task's text** counts as new words.
- **Notebook pages and the status task** start nothing.

## Lanes: how much process a change gets

The agent picks the lane. When in doubt it takes the bigger one, and you can always say "treat this
as a feature".

| Lane | For example | You get | You do |
|---|---|---|---|
| **tweak** | a margin, a colour, a wording, a bug | one PR: the code, a patch bump | look, merge |
| **feature** | dark mode, a new filter | one PR: the change doc, the code, the spec, a minor bump | read the doc, look, merge |
| **big** | a database, sign-in, a new service | a doc PR first (a change doc, and an ADR when it's hard to undo) | merge it: your merge starts the build, which comes as a second PR (ADR 0080) |

- **Why a feature is one PR:** the agent's time is cheap and your review isn't. One PR is one
  review.
- **A new app** is always big: its plan is the doc.
- **Only a big change has a doc PR.** A tweak's or a feature's PR is the change itself, its change
  doc in it: the box opens it as `closes` even when the agent asked for `part-of`, so its merge only
  deploys (task #851).
- **A doc PR's merge builds it** (ADR 0080): the doc's PR says "Closes" and "Merging this accepts it
  and starts its build". The merge closes the task, and its close run opens it again and builds,
  from `main` (a fresh clone), with no `go`: the build's reply comes next, and `stop` stops it.
  Your merge accepts the doc as written, its choices as recommended; comment before you merge to
  change it. A part's doc, a split's PR and a doc merged before ADR 0080 say "Part of": `go`
  builds those after the merge, as before. So does a repeating task's `part-of` PR (a recipe's
  lessons), whose close would pause the repeat; one whose merge closed its task anyway (its PR said
  "Closes", from ADR 0080's build until this was fixed) opens it again, still repeating, with no
  build.
- **Apps with staging** get no version bump in PRs. Merging deploys staging; the Operate form's
  "Release to production" (or `<app>: release`) opens the release PR.
- **More than one PR's work:** split it into sub-tasks ([below](#sub-tasks-one-task-a-few-prs)).

## Sub-tasks: one task, a few PRs

A task can **split** into **sub-tasks** (ADR 0066): each is a task of its own, with its own run,
PR and thread. GitHub keeps them as the task's **sub-issues**, with **blocked by** links for their
order, so Shipify stores nothing, and GitHub's app shows the tree and its progress too.

| Good fit | Poor fit (one task instead) |
|---|---|
| one change across repos: `shipify:` a new field → `links:` uses it | a tweak or a fix |
| an ADR's build plan, each step a short PR | parts in one repo that don't build alone |
| the same job on many projects, in parallel | a question, research, a check (unless joined, below) |
| find out first (a spike's doc), then build | unclear work: ask first |
| a job too big for one run, in safe steps | repeats, errands, reminders |

1. **Split.** Ask for it ("split it"), or a run suggests it when the job is more than one PR worth
   a review by itself. Its reply lists 2 to 8 parts, each with its title (which names its repo, as
   any task's does), its brief and what it waits for, under **To do after your `yes`**, with Yes
   and No. Your `yes` approves those words as each part's description.
2. **Open.** On your `yes`, the box opens the parts as sub-issues (label `sub-task`, first line
   `Part of #12`) with their blocked-by links. Each part thinks with the task's model and effort:
   its last line is the task's `use` pick (when it has one), unless its brief names its own; a
   `use` on the part changes it.
3. **Start.** The same `yes` starts every **ready** part (open, never run, and every part it
   waits for merged or closed as done), each on a free slot; GitHub's queue holds what has none
   (ADR 0080): "Opened #13 and #14 as sub-tasks of this task, and started #13. #14 starts when #13
   merges. `stop` starts no more." The task gets the label `started`. `go #14` starts that part
   now, whatever it waits for, and says what it skipped. `stop` takes `started` off: no new part
   starts, and the ones that run finish. `go` carries on after it.
4. **Next.** When a part's PR merges, its close run (no agent) starts each part that waited only
   for it, unless you said `stop`. No polling. A part the box closes
   itself does the same: a new project's part when its first deploy is live, and an answered
   part a day after its answer (the due run then starts its run, with no agent). So does your `close`
   on a part: from a chat, the door writes that word as words, not a setting, so a run sees to
   it even when a run was under way (GitHub keeps one waiting run per task, and the newest takes
   its place).
5. **End.** When every part is closed, the task says so once, a line for each part with its title
   and PR ("- #13 `shipify: a new field`: merged (PR #20)"), and closes.

- **One level:** a part can't split; say it as a task of its own.
- **Its own repo, one PR:** a part's PR is `closes`, so its merge closes the part. The parent's own
  PR, once it has a split's parts, is `part-of`: it closes with its parts. A split isn't listed
  while the task's own `closes` PR is open: merge or close it first.
- **Parts on the same repo go one after the other** (each waits for the one before), unless the run
  says why they touch different files: each then starts from a `main` that has the part before it.
- **A split comes alone:** a PR, a change or calls in the same answer aren't made (a PR's commits
  are kept on the task's branch); ask again once the parts are open. Other words after the list
  keep it, as any list.
- **A part's run** gets its parent's title and description, and one line for each part, in one
  read. When the box started it (your yes, `go`, or a merge), it doesn't stay after its answer: its slot is
  free for the next part. Your words on a part later work as on any task.
- **Your words on a part that waits** (it never ran, and what it waits for isn't done) start
  nothing. The box answers once, with no agent: "#14 waits for #13, so it hasn't started. It
  starts when #13 merges, and its run reads your words. Say `go` here to start it now." It still
  starts as planned, and its run reads what you wrote. `go` on the part starts it now and says what
  it skipped; `stop`, `close` and `use` work as on any task.
- **A dropped part** (closed as not planned) isn't done: what waits for it doesn't start, and the
  task is told once: "`go #15` starts it anyway, or close it as not planned too." A chat shows
  each `go #n` a reply names as a button.
- **A part that fails or asks you** is `needs you` on its own thread; what waits for it waits.
- **Closed as done by hand,** with no PR, a part counts as done. A link you add or take off on
  GitHub counts at once: the box reads the links each time. A sub-issue you add by hand has no
  `sub-task` label: its run gets no parent context, and its close tells the parent nothing.
- **Parts that wait for each other** (a loop of links) don't start: `go` says which.
- **The parent closed:** no part starts. Its open parts stay open, for you to close or keep.
- **In the web chat** ([channels.md](channels.md)): a bar and "2/4" on the task, its parts folded
  under it, a grey **Waiting** state, and a **Plan card** with Start, Start all ready and Stop.

### Joined: one result from many parts

A split can be **joined** (ADR 0085): for wide work that divides cleanly, such as parts that
change different files of one repo, or a question with several angles. You say Yes once and
review once.

1. **Split.** The run's `split` comes with `"join": true`. The list has one line more: "Joined:
   the parts run at the same time, then one PR (or one answer) from all of them." The box lists
   it only when it keeps the rules: it's the task's only split; no part has `after`; a part that
   changes code names this task's repo, and its brief names the files it may change; a part with
   no code says "answer only". Else the reply says which rule it broke.
2. **Start.** Your `yes` opens the parts (first line `Part of #12, joined`) and starts them all,
   each on a free slot of any box, or on GitHub's machines when no box is online. "When the last
   one closes, a join run here makes one PR or one answer from them." The same-repo rule doesn't
   apply: every part starts from the same `main`.
3. **Each part ends** with its branch or its answer, and closes in its own run, as completed. A
   part that asks for a PR gets its branch pushed ("Its branch `task/13-…` is ready for the join on
   #12."), with no PR, no full checks and no catch-up with `main`: its run ran the tests its change
   touches and the quick checks. A part with no commits says so. An "answer only" part closes with
   its answer at once, not a quiet day later. A push GitHub refuses leaves the part open, and its
   reply says why.
4. **The join.** After each close, the box reads the parts again, and when every one has closed,
   it starts a run on the task: once, as a second start finds the join started. That run gets
   `## Parts to join`: each part's brief, and its last reply (its branch's line, or its answer, the
   first 3,000 characters), or "dropped". Its agent checks each part against its brief, merges the
   branches into the task's branch and resolves the conflicts as one change, runs the tests they
   touch and the quick checks, and asks for **one PR** (`closes`), or writes **one answer**. The box
   then runs the full checks once and opens the PR, as for any run. The join frees its slot after
   its answer: it doesn't stay.

- **A part that fails or asks you** is `needs you` on its own thread, and the join waits. Answer
  there, or close it as not planned to go on without it.
- **A dropped part** (closed as not planned) is left out, and the join's reply names it. Every part
  dropped: nothing joins, and the task closes with them.
- **`stop`** on the task while its parts run (or once they've all closed): they finish, and the
  join waits for your `go`: "Every part is closed. You said `stop`, so the join waits: say `go` to
  join them." Parts it couldn't read are said too: "Say `go` to try again."
- **A part that ends with a list for your yes** (calls, notes) closes at the due run's next look
  after your answer, and the join goes on.
- **A part's workflow change** is held out of its push, not listed: the join makes it again, and
  lists it for your yes.
- **Your words on the task while its parts run** get a run as on any task; it doesn't join early.
- **More parts than free slots:** GitHub's queue holds them. A second box gives more at once
  ([box-setup.md](box-setup.md)).
- **Inside one run**, the agent's own helpers already work in parallel ([agents.md](agents.md)):
  cheaper, and the better fit for reading, research and reviews that fit one run's clock.

**A task first** (`first`, ADR 0075): when `main`'s code must change before this task can go on
(the box runs `main`'s code), a run proposes the fix as one task, its brief 600 characters at most.
It comes alone: a PR, work or calls in the same answer aren't made (the run's commits are kept on
the task's branch), and with a split, the split is listed and the task first left out. Never from
a read run, a guest's run or a project's own thread. The list says "Open and start `<title>`
first; this task waits for it, and carries on by itself when it merges: <brief>". On your `yes`,
the box opens it as a sub-task (labels `sub-task` and `first`) of this task, or of this task's
parent when this task is a part, marks this task blocked by it, keeps its number in this task's
status (`waits`), and starts it at once. One with the same title that's open already isn't listed
again: the task waits for that one. **When it merges, this task carries on by itself** (ADR
0080): its close run (no agent) starts this task's run (a stay there leaves first), which carries
on from where it stopped with the reason `carry-on`, once each task first it waits for has closed
and one merged. Closed as done by hand counts as done. Closed as not planned: "#N was closed
without a merge, and this task still needs its fix", and your words decide. `continue` while one
is still open gets the box's answer, with no agent: "#12 waits for #30, which is still open. It
carries on by itself when it merges." A task first opened before ADR 0080 still says "say
`continue`" when it merges. It never turns this task's PR into `part-of`: a parent with only tasks
first closes with its own PR, and a split's parent closes with its parts, as before.

**Separate work** (`first` with `"separate": true`, ADR 0080): work a run found that its task
doesn't need, or a new task you asked for in its thread. It may come with the run's PR, calls and
notes. The list says "Open and start `<title>` as a task of its own; this task doesn't wait for
it: <brief>". On your `yes`, the box opens it where its work belongs: as a chat of the project
this task is in (or this task's split is in), else as a chat of its own, which **Move to
project** can file later. Never a split's part: no parent waits for it, and its runs read no other
task's goal. Its body starts "From #12: opened there; that task doesn't wait for this one", its
label is `first` alone, and it starts at once. This task's status keeps its number (`separate`),
so this task's last merge names it.

**Your words about another task** (ADR 0080): when your words on one task are about a related one
(its parent, a part, a sibling, a task it opened, or the one that opened it), the run names it in
`pass`. The box copies your words there, as you wrote them, each with its time and "Your words on
#12, passed here by the box", and starts that task's run; the reply here ends "Passed to #13.". There
they're yours to read, never a fixed word: a passed `yes`, `go` or `close` does nothing. Only your
words pass, never a guest's or an agent's, and a task that isn't related gets none.

**One report at the end** (ADR 0080): a flow says nothing while it carries on, and tells you when
it needs you (a PR to merge, a question, a failure) and at its end: a split's parent in its "All N
sub-tasks are closed" reply, and a task with no split in its merge's Merged or Live reply, which
names the rest of its flow (its doc, its tasks first, its separate work).

## Projects, and long threads (ADR 0069)

- **A project you make** is an issue `Project: <name>` (`project: <name>` from any chat, or **New
  project** in the web chat), with no run, made with its main page (its brief and an empty Map). Its chats are its sub-issues (**New chat here**, or
  **Move to project**), 100 at most. Each chat's run gets the project's brief, its other chats'
  titles and states (the newest 30 and every one at work, waiting on you or failed, the rest
  counted; it reads the ones that bear on the ask), and its pages (the Library's pages labelled
  `project:<name>`), read as data: what a run gets, step by step, is in
  [knowledge.md](knowledge.md#what-a-run-gets). A
  chat in a project splits as any task does; the project itself is never a split parent, and
  never closes by itself. With one repo (`project: shop repos: shop-web`), a change asked in a
  chat goes to it. The process, the Inbox and the Journal: [knowledge.md](knowledge.md).
- **Progress:** where the task's work stands (Goal, Done, Next, Decisions, Open), up to 16,000
  characters. The agent calls it its handoff: the next run starts with it in `out/handoff.md` and
  edits it in place, and the web chat shows it above the thread, folded. A plain answer writes
  none (ADR 0078): a chat that only talks shows no Progress, and its run takes one turn less.
- **A long thread:** past 40 KB of conversation, a run gets its Progress, the newest 8 messages
  and every new one whole, and each older one as a line (its date, who, its first line and its
  id); `ship task read <id>` prints one whole. At 200 messages a run reads about 85 KB instead of
  500 KB. Every word stays on GitHub.

## PRs and Live

**A change:**
1. **The agent works in its own clone,** on the task's branch. When `main` has moved past it (a
   sibling task's PR merged first), the box brings it up to date with `ship refresh` first, as on
   the PC: main merged, both changelogs kept, a clashing change doc renumbered and the version
   bumped again on top of main's. A real conflict is left for the agent, with the files named. It
   commits, and runs only the test files its change touches and the quick checks: the full
   `make verify` is the box's, next, so a box never runs it twice.
2. **The box checks again,** as the agent's user, with the same checks `ship pr` makes in a
   terminal: first what the PR needs besides tests (`ship pr <clone> --check`: every change doc
   readable, the version bumped with its changelog section when merging ships one; for Shipify, a
   changelog line, stack versions, box setup's version and the Apps' "Action needed" note), then
   `make verify`. When they fail, the agent gets one round,
   in the same session (up to 20 minutes), to fix what they found. If they still fail, no PR opens
   and the reply shows the end of their output. The agent's commits are kept on the task's branch, so `continue`
   carries on from them. Shipify itself keeps the same targets: on it, `make verify` checks what
   the change reaches, quickly (its `Makefile` says how).
   **One check at a time per 4 cores** (task #791): the box's checks take turns across all of its
   slots, so each has the CPU to itself and none times out from the others' load (one turn on a
   4-core Pi, two on 8 cores). A check waits up to 15 minutes for its turn, then runs anyway, so a
   run never outgrows its clocks; the run's details say how long it waited.
   **Up to date when it finishes** (ADR 0059): after the agent, with a key minted then, the box
   fetches `main` again. When it moved while the agent worked, the box refreshes the branch as
   above and checks it again, so the PR opens up to date; the run's details say so. It runs the
   tests again (`make verify`) only when main's new commits changed a file the branch changed too,
   besides the changelog and the version bump, which refresh settles itself. Otherwise it runs
   `ship pr --check` and the quick checks (`make check`: format, lint and types; `make verify`
   for a project that has no `check`). Where the refresh stops on a conflict, or the checks fail
   on the merged branch, the PR opens as the agent left it, as a draft, and the reply says why
   first: your `continue` brings it up to date, and once its checks pass, the PR is ready for
   review again. A private repo on GitHub's free plan has no drafts: there the PR opens as a
   normal one, and the reply says so.
   **Kept work, whatever stops a run** (ADR 0035): an agent that stops before its answer keeps its
   commits the same way, with any edits it hadn't committed as one `Work in progress` commit. That
   covers its 200-minute clock, your plan's limit, a crash, or an answer that doesn't read. The reply
   names the stop: "The agent stopped before it finished: it ran for 200 minutes", or "Your plan's
   5-hour limit is used up" with when it resets. Reply `continue` to carry on. Two exceptions,
   each said in the reply: never into an open PR (you might merge it), and never a new project's
   first push (it goes to `main`, which deploys).
   **A question mid-change keeps its work too** (ADR 0041): when the agent stops to ask you
   something, its commits wait on the task's branch the same way, and your answer's run carries on
   from them. Its reply reads as any question does; the same two exceptions apply, silently, and
   a push that fails (a workflow file on another account, a key the scan finds, no write token) is
   in the run's log only, the question posted as before.
   **Its handoff:** the agent keeps the task's Progress current as it works (Goal, Done, Next,
   Decisions, Open), and the box keeps it in the status comment however the run ends, even when
   it's stopped. The next run reads it, then checks the branch and the tests before trusting it.
   A run after a stay ends starts a fresh agent session: it reads the whole thread, this handoff,
   the branch and the notebook, not the old session's working notes. Only a stay keeps the same
   session, in the run's folder.
   **Helpers:** an agent may work with helpers of its own (Claude Code does, in parallel). Every
   rule binds them, since the rules sit outside the agent: its own user, read-only keys, the box
   making every change. A checkout inside the clone (a helper's worktree) is never committed.
3. **Apply pushes and opens the PR** from the agent's commits, on `task/<n>-<words>`, after a scan
   for keys. Every PR reads the same way (ADR 0045): the repo's own PR template filled in, or
   Shipify's sections (what and why, Changes, Checked, Notes), then, below a line, the task it's
   for and what made it ("Made by Claude Code (Opus 5.5) with Shipify", with the run's link on
   Shipify's own account). Its commits carry the App's name (`<name>[bot]`), so GitHub shows them
   as Shipify's.
   **A workflow change is held** (ADR 0075): a file under `.github/workflows/` or `.github/actions/`
   goes only as `ship upgrade` renders it for the stack, or as you approved. For any other change
   the run made there, one commit of the bot's ("Hold the workflow change for your yes") puts the
   file back as the branch on GitHub has it (else as `main` had it), and the rest of the work is
   pushed. The run's lines stay in the branch's history, and never run. A run that stays works on
   in its clone, which doesn't have that commit: its next push goes on it first, in one merge
   commit of the bot's that keeps the run's files, and is held again as any push is (#783). When
   the held change is all the run changed and it's listed, nothing is pushed yet. The reply lists
   the change for your
   `yes` only when nothing it changes runs before your merge (Shipify's four workflows, or one that
   runs only from `main`): one item for each file, "Change `<file>` on `<branch>` (PR #n) (+a −r).
   It runs only from `main`, after your merge: on … .", the secrets and actions its new lines use,
   then its exact lines. A change that runs on a PR (a project's `ship.yml`, a repo's PR checks),
   a patch over 12,000 characters or a binary file isn't listed: it stays held, and the reply says
   which file and why. On Shipify and a project, `ship pr --check` refuses a change that runs on a
   PR before that, so the agent takes it out in its own session. A project's pipeline changes
   through its stack (a `shipify:` task). A key in it refuses the whole push, as any key does. Your
   `yes` pushes exactly those lines to the task's branch, once, and opens the PR the run asked for
   when there was none; a refusal (its PR merged, the branch changed) replies ✗ and why. Your merge
   still decides what reaches `main`. On another account the push is refused: the repos App can't
   push a workflow file.
4. **You review and merge.** Comment to change it: the next run updates the same PR, its title
   and description too (`Closes` or `Part of` as that run asked).
5. **Live:** the run your merge starts follows the deploy itself and replies as soon as the
   pipeline marks it, usually within a minute or two: "**Live:** acme-site at <link>" ("On staging"
   for an app with staging), or that it failed, or that it never showed up after 30 minutes (the
   deploy job stops itself at 25). Merges close together are covered: a commit whose own run GitHub
   dropped is live with the later deploy that holds it. A merge with nothing to deploy (Shipify
   itself, a package, a recipe) says "**Merged**". A staging release and a new project's first
   deploy have no event of their own: they're labelled `deploying` and followed by the watch's due
   runs. GitHub can hold a deploy run for approval ("this workflow file may be malicious"), as it
   did a new project's first push by the bot: the task says so once, with the run's link, for
   you to look at it and approve it; then it follows the deploy on, and says Live.

**A preview** (`preview`) deploys a live copy of the PR and runs its checks. Nothing
follows them: look at the PR, and ask why they failed or to fix them (ADR 0046). A preview's link
is public. The box adds the
`preview` label after the PR is open (making it when the repo has none), then pushes an empty commit
so the pipeline's next run carries it; a label never stops a PR from opening.

**When a step fails, `continue` picks up:** a push that went through but whose PR didn't open gets
its PR on the next run, with no new commits needed; an approved call that failed can run again.
`start over` starts the new branch from `main`, never the old PR's commits.

**A new app:** `new: …` → a plan PR → your merge → its repo and keys are made on GitHub's machines
→ a box builds it → the first push → Live, and the task closes. The plan's `task:` line links it
to its task, so the box finds it from the file, never from what a run said. Your merge starts it: a run that
stays on the task leaves for it, and if a newer run took its place in the queue, that run starts it
(once). If a key or permission was missing, the reply names it; fix it, then say `publish` (or
`go`), from GitHub or a chat. If its first build fails its checks, `continue`
builds it again in the new repo (the failed attempt isn't kept: a first push goes to `main`).

**Shipify itself:** `shipify: …` works the same way, as a PR to this repo checked by `pnpm verify`.

### After your merge

The task closes with the merge, and its one run says Live (or Merged, or that the deploy failed,
with its run). Then nothing happens by itself (ADR 0046): no run, no reopening, no checks followed,
unless you asked for an errand ([Repeats](#repeats)): "when it's deployed, check the login page" is
fired by that same run, or looked at from the merge on where no app deploys, and the task stays
closed.
The task keeps its whole thread, so anything you ask later starts from all of it. Ask on GitHub, in
Telegram or the web chat, the same way: reply to its message, or start with `#12`.

| After the merge | You | What happens |
|---|---|---|
| all good | nothing | it stays closed |
| a thanks | `thanks` or 👍 | a 👍; it stays closed |
| something's off, or needs changing | say what, on the task | it reopens as its run starts, and the agent carries on with the whole thread: a new PR on a new branch from the repo's default branch, never the merged one's commits again |
| undo it | "revert it" | the same: a new PR that reverts the change, for you to merge. An app's deploy can also go back at once with the Operate form's roll back |
| the deploy failed, or CI fails on the default branch | "why did it fail? fix it" | a run reads the run's log itself, says what failed and why, and fixes it in a new PR |
| be told when CI on `main` ends | "tell me when shipify's main checks finish" | an errand: told once, with no agent, when they've all ended |
| you want it open, to come back to | `reopen` | open again with no agent, waiting for your words; `close` closes it again |
| you wrote before the merge, and no run read it | nothing | the merge's reply says so; write again and the task carries on with it |

A PR that doesn't close the task (`Part of #12`) leaves it open; the task's next work also starts a
new branch, since a merge ends its branch.

## Files in and out

| You send | The agent gets | When it can't |
|---|---|---|
| words, markdown, code, tables | all of it, as written | — |
| an image pasted on GitHub, a Telegram photo | the image, to look at (the newest 10, 10 MB each) | larger ones are named and left out |
| a document from Telegram (PDF, `.md`, CSV, text, code) | the file | over 10 MB, or more than 5 a message: the rest are named |
| a photo or file from the web chat (any type: PDF, documents, a screenshot) | the file (photos shrunk to 2,048 px in your browser), kept while the chat is open and 30 days after (ADR 0069) | over 95 MB, or more than 5 a message: refused before it's sent |
| more chat files on one task than a run takes | 5: the newest files sent first, then the newest files runs made in the places left | the older ones are named: a file sent, ask for it again; a run's, it's under "Files earlier runs made" |
| a link to a file in your repos | the file, fetched before the agent starts (10 at most, 25 MB each) | — |
| a link to a page or a gist | the page, read from the web | a page it can't reach: said |
| a file attached on GitHub | nothing: GitHub serves private attachments only to a signed-in browser | said once: paste the text, or link the file |
| a voice note or a video | nothing: the agent reads words and pictures | said once: type it, or send a screenshot |

**What comes back:**
- **The reply** is GitHub markdown; its first paragraph stands alone. Telegram shows up to about
  3,500 characters, then "the rest is on GitHub".
- **Files the run made** (up to 10) go on shipify's private `shipify-files` branch: images show in
  the reply, other files are links. Telegram gets each as a photo or a document.
- **Each also gets a copy in the web chat's store (R2),** whatever chat the task came from (ADR
  0071). The reply's line names each copy (its ref), so the web chat shows them as chips under the
  reply and opens them there. A guest's run's files go to R2 only, never to `shipify-files`.
- **A file a tool's call took, when the call worked** (a page given to Drop, ADR 0072), is in
  neither the reply nor the web chat's store: the call's answer, with its link, stands for it. It
  stays on `shipify-files`, and a later run reads it there (its prompt's "Files earlier runs
  made"). When the call fails or waits for your Yes, the file shows as above.
- **The next run in the chat gets them:** 5 files of the chat, the ones runs made too, as it gets
  yours. So "make the PDF shorter" works on the PDF the last run made. Your newest files come
  first, and runs' files fill the places left, so a run's screenshots never push out a file you
  sent while it worked.
- **One new doc a run at most:** a reply names a new doc plainly ("New doc: Research"). The box
  writes no second one, and the reply says so ([knowledge.md](knowledge.md)).
- **Anything that looks like a key** is masked before it's posted or sent.

## Run details

Every reply ends with a folded **Run details** block:
- the run's link, the box and the step times ("workpi (slot 2)", or "GitHub's machine (backup)"
  while no box is online, ADR 0083);
- the agent, its model and effort (marked Auto when they were);
- tokens, turns, the tools it called and any calls it was refused; the cost when the agent knows it;
- your plan's 5-hour and weekly use (Claude Code).

On Telegram it's one line: "Sonnet · 48 s · 3 tool calls". The status comment keeps a table of the
last 20 runs, quiet ones included. The run's Actions log shows each step as it happens.

## When something fails

**Every run ends in a reply, and nothing is tried again behind your back** (ADR 0042). A failure is
a `failed` reply that says what happened, with its real cause, and the one thing to do:
- **The agent's own words when it ends with an error:** "glm-5.3-flash at openrouter.ai answered:
  Upstream error from Nvidia: Service temporarily overloaded". An agent may try its model again on
  its own first (pi does); that's the agent's.
- **An answer that didn't fit the result's shape** names what was wrong, with the agent's words
  below it, where a chat shows them. The run stays (ADR 0061): your next words go to the same
  session, which can send it again. When the agent fixed its answer itself before it ended, the
  fixed one is taken, never the file it wrote first.
- **A run that broke before it could answer:** the job says so on the task with the task as it is
  now, naming the step that broke: one of Shipify's, with its error ("The run's plan step failed:
  …"), or one of the workflow's own ("The run's “A read-only token for plan…” step failed").
- **If it can't even do that** (a power cut, the box or its slot restarted mid-run), the watch
  finds the task still working and starts it once more by itself (task #853), with one comment of
  the door App's on the task ("This task's run stopped before it finished (the box restarted, or
  the run broke off), so Shipify started it once more."). That run carries on as your `continue`
  would. Only when it ends early too, or none starts in 10 minutes, is the task marked
  **Stopped** (the label `stuck`): the same comment says so, with one alert; then only your
  `continue` carries it on from where it got to (ADR 0040).
- **Your words with no reply** after 10 minutes, and no run going for them, are your ask, late:
  the watch starts their run once more by itself (task #786), with one comment of the door App's
  on the task ("No run answered your words here for 10 minutes, so Shipify started one for them
  again."). It's never your words, so it approves nothing. Only when that run doesn't answer in 10
  minutes either is the task marked **Stopped**, with one alert that asks for `continue`
  ([watch.md](watch.md)).

**The problems** (`cli/contracts/problems.ts`, one catalogue for replies, the CLI, the door and the
watch):

| Code | You see | You do |
|---|---|---|
| `box-offline` | no box is online | start it (`pnpm ship box start <box>`), or `pnpm ship box status` |
| `key-missing` | a tool's key isn't set | `pnpm ship add <tool>` |
| `key-refused` | a tool refused its key | `pnpm ship add <tool> --new --yes` |
| `tool-refused` | a tool refused a call, with its own words | change the request and say it again, or fix it in the tool |
| `verify-failed` | the box's checks (`ship pr --check`, `make verify`) failed, so no PR | `continue`, or say what to change |
| `agent-stopped` | the agent stopped before it finished (its clock, a crash, an answer that didn't read); its work is kept | `continue` |
| `agent-error` | the agent ended with its model's error, in its words ("… at openrouter.ai answered: …") | `continue`, or another model (`/use`) |
| `agent-not-signed-in` | the agent isn't signed in (its login isn't set), so the run stopped before it started (ADR 0078) | `<agent> sign in` (`codex sign in`), then `continue`; or another agent (`/use`) |
| `agent-login-missing` | the agent's login or its gateway's key isn't set, so the run stopped before it started | `pnpm ship setup agent <agent>` on a PC, then `continue`; or another agent (`/use`) |
| `result-wrong` | the agent's answer didn't fit the result's shape, named, with its words below | `continue`, or another model (`/use`) |
| `plan-used-up` | your plan's limit is used up, and when it resets; the work is kept | `continue` after that time |
| `step-failed` | one of the run's steps broke, named with its error | `continue`; if it fails the same way, it's Shipify's: the run's log has the rest |
| `secret-in-change` | the change has something like a key, so it wasn't pushed | say how to remove it, then `continue` |
| `github-down` | a chat's message couldn't reach GitHub: nothing was saved | send it again in a minute |
| `github-unread` | GitHub couldn't be read just now (an instant answer, a thanks) | try again in a minute |
| `github-refused` | GitHub refused the door's write: nothing was saved | send it again, or write it on GitHub |
| `door-closed` | the door is closed (`SHIPIFY_DOOR`): nothing was saved | delete the variable, then send it again |
| `door-failed` | the door itself broke: nothing was saved | send it again; if it happens again, the edge's logs have the rest |
| `turn-failed` | a `close` or `reopen` GitHub didn't take: nothing was saved | send it again |
| `chat-refused` | the chat can't be reached (the bot blocked, the chat gone) | unblock or start the bot again, then `pnpm ship selftest chat` |
| `chat-rendering` | the chat refused a reply as Shipify made it: Shipify's bug, in the chat's own words | read the reply on GitHub |
| `files-unsent` | some of a reply's files didn't send to the chat | open them on the reply on GitHub |
| `files-unkept` | the web chat's store didn't keep some of a guest's run's files, which have no backup (ADR 0071) | ask again: the run makes them again |
| `stopped` | the task's run stopped before it finished, and so did the one the watch started once more (or none started) | `continue` (it carries on from where it got to), or close it |
| `words-unanswered` | no run replied to your words, nor to the one the watch started for them once more (none started, or one broke before it could say so) | `continue` |
| `form-wrong` | a form has a wrong answer | edit the issue |
| `no-such-task` | a chat message names a task that doesn't exist | reply to one of the bot's messages, or use the right number |
| `no-such-project` | the work names no project | name one of the projects it lists |
| `approval-expired` | the `yes` came after the list stopped being good | ask again for a fresh list |
| `list-gone` | a list's Yes for a list that isn't waiting (made, dropped, expired, or an older one) | tap Yes under the newest list, or ask again |
| `list-too-long` | a chat's `yes` to a list too long to show whole there | comment `yes` on the task on GitHub |
| `too-big` | something is too big to keep | ask for less at a time |
| `door-key-refused` | GitHub refused the door App's key | a new key on the App's page, then `pnpm ship door setup --new --yes` |
| `key-expiring` | a key expires soon | what the alert says |
| `runner-old` | a box's runner is too old for GitHub | `pnpm ship box add <box> --manage --yes` |
| `reply-unsent` | a reply didn't reach the chat: the watch's one notice, with its link | open it on GitHub; `pnpm ship selftest chat` if it keeps happening |
| `unexpected` | anything else, with its first line | `continue`; the run's log has the rest |
