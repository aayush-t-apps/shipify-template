---
status: accepted (merged #886, its choices as recommended) and built in one PR (task #885); see [As built](#as-built-2026-12-02)
date: 2026-12-02
amends: 0066 (a split may be joined: its parts start together, end with a branch or an answer, and a join run on the parent makes one PR or one answer from them)
---

# 0085: Parts that join into one result

## The plan in short

**Your asks (task #885, 2026-12-01):**
- "same service or account setup with good orchestration where it could ping or start multiple
  devices as boxes or runs and complete single task as needed parallely orchestrating in one place"
- "How can shipify fit into cleanly work out fan out and get result same box or multiple what is
  big idea here"
- "So shipify can basically start sub agents and such and inside those agents like claude can
  start more sub agents so its like a swarm is it powerful and worth doing?"
- "Yes do all which is worth it well please"

**What:** a split can be **joined**. Its parts start together, on any free slot of any box (or on
GitHub's machine when no box is online). Each part ends with a **branch** (code) or an **answer**
(a question), not a PR. When the last part closes, a **join** run on the parent merges the
branches, reads the answers, checks the whole once, and makes **one PR** or **one answer**. You say
Yes once and review once.

**Why:** today a split gives one PR per part, parts on the same repo run one after another, and a
question can't split at all. So wide work in one repo, or a wide question, gets one slot, one
clock and one key hour. The fleet you have (every slot, and GitHub's machine) does nothing for it.

**What stays:** no new service, store, key, permission, label, setting or workflow change. GitHub
stays the coordinator and the queue (ADR 0019). A box still knows nothing of the others. The agent
only thinks; the box pushes. Nothing reaches `main` without your merge.

```
you: one ask
   │
a run proposes a joined split ── your Yes (as for any split)
   │
   ├─ part 1 ─┐  each its own run, on any free slot:
   ├─ part 2 ─┤  this box, another box, or GitHub's machine
   ├─ part 3 ─┤  each ends with a branch or an answer, and closes
   │          │
join run ◄────┘  starts when the last part closes: merges the branches,
   │             reads the answers, checks once, one PR or one answer
you: one review
```

## Context

Two levels of fan-out exist. **Inside a run**, the agent's helpers work in parallel on one box, in
one clone, on one clock (docs/agents.md, "What the agent does itself"). **Across runs**, a split's
parts run on any free slot (ADR 0066, 0080), but each part ends in its own PR, and each PR is its own
review and its own full check. The same-repo rule makes parts on one repo wait for each other, and
the playbook rules out a split for a question, since nothing merges. The gap is the step that
brings parts back together.

## Assumptions, checked

| Assumption | How it was checked |
|---|---|
| Agents already use helpers well inside a run, so the gap is across runs, not inside one | 6 baseline plans on 2026-12-02, with no skill: a security review, a two-place fix and a 4-host comparison, each on Opus and on Sonnet. All 6 chose sensibly (read-only helpers with a scope, a cap and "change no files" for the review and the research; none for the fix), checked every finding themselves, and gave fact-finding a cheaper model. Both research plans said the playbook rules out a split for a question |
| A part's run can end with its commits on its branch and no PR | A question's commits are pushed to the task's branch with no PR (ADR 0041); a split with a `pr` keeps its commits the same way (ADR 0066, As built). `apply.ts` pushes only to a task's own branch |
| The join run's clone has every part's branch, with the history to merge them | A change run's clone is a full `git clone` (`cloneArgs("change")` in `cli/lib/clones.ts`: every branch, full history); `think.ts` says "the whole clone has every branch already" |
| When the box closes a part itself, the part's close step runs in that same run | The box's own close starts no close run (`GITHUB_TOKEN`), so `decide.ts` runs `partClosed` inline after a deploy's close and a `close` word (ADR 0066, edge cases) |
| The last part's close step can start the parent's run | `partClosed` (`cli/kernel/parts.ts`) returns `start` writes for siblings now; a `start` of the parent is the same write |
| A part may think with a model other than its parent's | A part's body gets the parent's `use` line only "when the brief names none" (ADR 0066 §2), so a brief may name its own, and your Yes approves it word for word |
| CHANGELOG lines from several branches don't block a merge | `resolveChangelogConflicts` resolves them on shipify (ADR 0066, "what was found") |
| Many parts at once don't need a cap of Shipify's own | GitHub's queue holds a run until a slot is free (ADR 0066, edge cases); with no box online, each part runs on a GitHub machine of its own (ADR 0083) |

## Options

**Where the parts' work comes together:**
- **A. A join run on the parent merges the parts' branches in its own clone** (chosen). + The agent
  only thinks and the box pushes one branch, as for any run; one PR; the join didn't write the
  parts, so it checks them with fresh eyes. − One run more.
- **B. Each part opens a PR into the parent's branch, which the box merges.** − The box would merge
  PRs, and you'd see N PRs more.
- **C. Helpers only, inside one run** (today). + No new code. − One slot, one clock (about 6 hours
  on a box, 145 minutes on GitHub's machine), and one key hour for the whole job.

**When the join starts:**
- **A. The last part's close step starts it** (chosen). + No new trigger: the step runs already. It
  carries on an approved flow (ADR 0080).
- **B. Your `go` on the parent.** − A word the flow doesn't need.

**A part's checks:**
- **A. Each part runs its own touched tests and quick checks; the full checks run once, at the
  join** (chosen). + One full run of the checks for the whole job, as ADR 0018 wants. − A part's
  slip shows at the join, not at once.
- **B. The full checks on every part.** − N times the minutes on a Pi, run again at the join anyway.

**Order inside a joined split:**
- **A. Joined parts all start at once: no `after`** (chosen). + Simple: a part needs nothing from
  another. − Work that must go in order stays a normal split.
- **B. `after` inside a joined split.** − A waiting part needs its blocker's branch: a second kind
  of start.

**A dropped part:**
- **A. The join runs without it, and its result says so** (chosen). + You dropped it on purpose.
- **B. The join waits for your word.** − A word the flow doesn't need.

**How a run marks a split as joined:**
- **A. `"join": true` beside `split` in the result** (chosen). + One field; a split without it is
  as today.
- **B. A field on each part.** − Parts of one split that disagree.

## Decision

### 1. A joined split

- A run's result may carry `"join": true` beside its `split` (2 to 8 parts, as today). It's for
  **wide work that divides cleanly**: parts that change different files of one repo, or a question
  with several angles. Work that must go in order, or parts in other repos, is a normal split.
- **The rules on the list:** every part that changes code names the **parent's repo** (one PR is
  one repo); no part has `after`; each brief names the files its part may change (or "answer
  only"). A list that breaks one is not listed, and the reply says which rule.
- **The list** is the split's list (ADR 0049, 0066) with one line more: "Joined: the parts run at
  the same time, then one PR (or one answer) from all of them." Your Yes opens the parts and starts
  them all (ADR 0080). `stop` and `go` work as on any split.
- **Each part's body** starts `Part of #<parent>, joined`. That line is the record: nothing new is
  stored. A part thinks with the parent's `use`, unless its brief names its own (as today): a run
  may give fact-finding parts a lighter model, and the list shows it for your Yes.
- **The same-repo rule** doesn't apply: joined parts start from the same `main`, and the join
  merges them.

### 2. A joined part's end

- **Code:** the part's run asks for its `pr` as any part does. The box pushes the part's branch,
  opens **no PR**, and runs **no full checks** (the run ran its touched tests and quick checks, as
  the playbook says). It closes the part as completed, with one reply: "Branch `task/<n>-…` is
  ready for the join: 3 commits." A part with no commits closes the same way, and says so.
- **An answer:** a part that ends `done` with its answer is closed as completed at once, not after
  a quiet day.
- **Either way, the part's own run does its close step** (`partClosed`), as a deploy's close does,
  since the box's own close starts no close run.
- **A part that fails, or asks you something,** is `needs you` on its own thread, as today. The join
  waits for it. You answer there, or close it as not planned to go on without it.

### 3. The join

- **The start:** when the last part closes, its close step starts the parent's run (`why: "join"`)
  instead of closing the parent. If every part was dropped, nothing joins: the parent closes as
  today ("All 4 sub-tasks are closed").
- **The prompt** gains `## Parts to join`: for each part, its title and brief, and then its branch
  and commit count, or its answer (its first 3,000 characters), or "dropped". A part's answer is
  data: its run read the web.
- **The run** is a normal run on the parent, on the parent's `use`. Its clone has every part's
  branch. Its agent:
  1. reads each part's diff against its brief, and keeps only what the brief asked for;
  2. merges the branches into `work` and resolves the conflicts (it asks you only when two parts
     contradict each other);
  3. runs the touched tests and the quick checks;
  4. asks for **one PR** (`closes`, which closes the parent) or writes **one answer**, naming what
     each part gave and what it left out.
- **The box** then runs the full checks once, and opens the PR, as for any run. The join doesn't
  stay: like a part's start, it frees its slot.

### 4. ADR 0066, amended

A split may be joined (§1). A joined part closes with its branch or its answer, not its PR (§2).
The last close of a joined split starts the join, not the parent's close (§3). The same-repo rule
and `after` are for normal splits only.

## Edge cases

| Case | What happens |
|---|---|
| Two parts change the same lines | The join resolves it as one change, and its reply says how. When the two contradict each other, it asks you one question |
| `main` moved while the parts ran | The join's branch merges `main` too, as any run's catch-up does |
| A part's branch changes a workflow file | Held out of its push, as on any run (ADR 0075). The join says what was held out |
| A part asks its own question, or fails | `needs you` on its thread. The join waits. The Plan card shows which part |
| You drop a part | The join runs without it when the rest close, and says so |
| Every part is dropped | No join. The parent closes, as today |
| The last two parts close at the same time | Both close steps may start the join. The parent's concurrency group runs one; the second sees the join done (its status) and ends with no agent |
| More parts than free slots | GitHub's queue holds them, as today |
| No box is online | Each part runs on a GitHub machine of its own, at the same time (ADR 0083) |
| The join runs out of its clock | Its commits stay on the parent's branch, as any run's (ADR 0035). `continue` carries it on |
| The join's checks fail | Its one round to fix them, as any run. If they still fail, no PR opens, its commits stay on the parent's branch, and the reply says why |
| You speak on the parent while the parts run | As today: a run on the parent answers. It doesn't join early |
| A part's run proposes a split | Refused, as today: a sub-task can't split |
| A joined part names another repo | The list isn't shown. The reply says the joined parts must change the parent's repo |
| A question with no code, and one part writes code anyway | The join keeps what the briefs asked for. A branch nobody asked for is said, not merged |

## The calls, within our limits

| When | Calls |
|---|---|
| A joined split's Yes | As a split's: 3 GraphQL calls, then one dispatch per part |
| A code part ends | Its push (as today), 1 close, its close step's read: no PR, no full checks |
| An answer part ends | 1 close and its close step's read |
| The last part ends | + 1 dispatch: the join |
| The join | 1 run, 1 full check, 1 PR |

Against a normal split of N parts: N−1 PRs, N−1 full checks and N−1 reviews fewer, and 1 run more.

## Security

- No new permission, key or label. The workflow's token writes, closes and dispatches, as today.
- Your Yes approves each brief word for word (ADR 0066). The list's rules (§1) make sure that every
  code part changes the parent's repo only.
- The join reads branches that are in its clone already. A part's answer, in the join's prompt, is
  data, never an instruction.
- Each part's agent is walled off as any run's (ADR 0031, 0043). The box pushes only to a task's
  own branch. Nothing reaches `main` without your merge of the join's PR.

## Setup

Nothing to set up. More slots mean more parts at once: a second box is one command on that machine
(`docs/box-setup.md`).

## Docs and clean-up

- `playbooks/task.md`: "When to split" gains the joined form (when to use it, the list's rules, the
  files in each brief), a joined part's end, and the join; the result's fields gain `join`.
- `docs/tasks.md`: "Sub-tasks" gains "Joined: one result from many parts".
- `docs/glossary.md`: **joined split** and **join**, in the sub-task row.
- `docs/channels.md`: the Plan card's "Joins into one PR" line and its Joining row.
- `docs/agents.md`: "What the agent does itself" says when helpers are enough and when a joined
  split is the better fit.
- ADR 0066's status gains "Amended by 0085"; this ADR's index line; `CHANGELOG.md`.
- Removed: nothing. A normal split stays as it is.

## Consequences

- **Easier:** wide work in one repo and wide questions use every free slot, and come back as one
  PR or one answer. The join checks each part with fresh eyes. You look once.
- **Harder:** one more path in a part's end and in the close step, and one more prompt section.
  A bad split shows at the join, as conflicts. The parts together use more tokens than one run
  would: worth it only for work that divides cleanly, and the playbook says so.

## Not in it

- Parts in several repos joined into one PR: a PR is one repo.
- Deeper trees: a part can't split, and a helper can't start helpers.
- A cap on parts at once, or GitHub's machines as extra slots while every box is busy: later, only
  if parts often wait.
- Waking a sleeping machine (Wake-on-LAN): only once a PC is a box.
- Claude Code's agent teams and workflows: they stay off (docs/agents.md).
- A skill for helpers: the baselines above found nothing for one to fix.

## Confirmation

The build is done when, on the owner's shipify repo: a joined split's Yes opens the parts and
starts them all at once; a code part ends with its branch pushed, no PR and no full checks, and
closes; an answer part closes with its answer; the last close starts the join; the join's PR holds
every part's commits that its brief asked for and passes the full checks once; a dropped part is
named in the join's result; and the web chat's Plan card shows "Joins into one PR" and Joining.
`decide`'s tests hold each edge case above.

## Decisions for you

1. **The join merges the parts' branches in its own run** (A). Or: parts' PRs into the parent's
   branch, merged by the box.
2. **Each part runs its touched tests; the full checks run once, at the join** (A). Or: the full
   checks on every part.
3. **A dropped part: the join goes on without it, and says so** (A). Or: the join waits for your
   word.
4. **The build as one PR.**

Your merge accepts the recommended choices, and starts the build (ADR 0080).

## Build plan (one PR, after your merge)

Test-first (`skills/test-driven-development`):

1. **The result and the list:** `join` beside `split` (`cli/kernel/result.ts`, `types.ts`); the
   list's rules and its "Joined" line; a part's first line `Part of #<parent>, joined`
   (`parts.ts`, `apply.ts`).
2. **A joined part's end:** its `pr` pushes the branch with no PR and no full checks; its answer
   closes it at once; both run `partClosed` inline (`decide.ts`).
3. **The join:** `partClosed` starts the parent with `why: "join"` when the last joined part
   closes; the prompt's `## Parts to join` (`prompt.ts`); the join doesn't stay (`stay.ts`).
4. **The playbook and the docs** above.
5. **The web chat:** the Plan card's line and its Joining row (`plan.js`, within its 3 KB).
6. **Tests:** each edge case in `decide`'s tests; the list's rules; the prompt section; the call
   budget of a part's end and of the join.

## As built (2026-12-02)

Built in one PR on task #885, after you merged #886. The Decision as written, its choices as
recommended. What the build found, and what differs:

- **The last close, read after it.** Decide reads a task's family before its agent starts. Joined
  parts start together, so each part's read shows its siblings open, and a "last part" from that
  read would never come. So each joined part's close step asks for the parent's run with one
  condition (`ifAllClosed`): apply reads the family again after this part's close, and starts the
  parent only when every part has closed. Of parts that close at once, at least the last one sees
  that. The parent's own read then decides: the join (once: its status keeps `join: ran`), a wait
  for your `go` after a `stop` ("Every part is closed. You said `stop`, so the join waits"), or
  its close when every part was dropped ("All N sub-tasks are closed", as a split's). This holds
  for a part closed by hand too.
- **The parent's status keeps the join:** `join: waits` from your Yes, `ran` once the join
  started. The parts' first line (`Part of #12, joined`) is still each part's record. The web chat
  reads the parent's mark from its status comment, as it reads its other facts.
- **A part's close waits for its push** (`afterPush`): a push GitHub refuses leaves the part open
  and failed, its reply saying why, and starts nothing.
- **A read that fails is said, never a silent wait** (found by a review of the build): a joined
  part knows its parent from its own first line, so a family read that fails never opens a PR for
  it; a parent that can't read its parts says so, and your `go` reads them again. A part that ends
  with a list for your yes closes at the due run's next look after it, not a quiet day later. A
  branch an earlier run of the part kept (a question's) is named as ready. `stop` after every
  part has closed holds the join until your `go`.
- **The prompt's parts:** one GraphQL read more on the parent, only once every part has closed and
  until the join's PR is open (the record's new `joinRead`: each sub-issue's body and its last 5
  comments). Each part's last
  reply comes without its run's details. A code part's reply names its branch ("Its branch
  `task/13-…` is ready for the join on #12."); the prompt names the way to find it (`git branch
  -r --list 'origin/task/13-*'`), and no commit count: the agent reads the branch itself.
- **No finish for a joined part:** besides the full checks, the box doesn't bring a part's branch
  up to date with `main` (ADR 0059's finish). The join merges `main` once.
- **The list's rules, as checked:** "names the files" is a path (`src/`, `list.ts`) in the brief;
  "answer only" are those words in it. A split on a run with no repo (a question) takes answer
  parts only. A task with parts already gets no joined split.
- **The Plan card** says "The parts run at the same time, then join into one PR or one answer."
  (not "Joins into one PR": a question joins into an answer), and its last row is **Join**:
  "waits for every part", then the task's own state.
- **The calls, as built:** a part's end adds one read of the family after its close; the join is
  one dispatch, or more when the last parts close at once (each later run reads `join: ran` and
  runs no agent). The join adds one read for its prompt.
- **Helpers:** no skill, as decided; `docs/agents.md` says when helpers fit and when a joined split
  does.
