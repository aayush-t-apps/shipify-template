---
name: verification-before-completion
description: Use when about to claim work is complete, fixed, or passing, before committing or creating PRs - requires running verification commands and confirming output before making any success claims; evidence before assertions always
---

# Verification Before Completion

## Overview

**Core principle:** Evidence before claims, always.

**Violating the letter of this rule is violating the spirit of this rule.**

## The Iron Law

```
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE
```

If you haven't run the verification command in this message, you cannot claim it passes.

**In Shipify:** in a task, your claim is about your change. Run the test files it touches (one file
is `pnpm exec vitest run <file>`), the quick checks (format, lint, types) and `<ship> pr <clone>
--check`. Never run the box's full set yourself (`make verify`, `pnpm verify`, a project's whole
`make test`): the box runs it once, right after you, and a second run on a shared box only doubles
the minutes and slows the other runs. "FULL" below means the whole command that proves your claim,
not the whole suite, even when you have time for it. A change under the core's own folders also
touches the core's rule tests (`tests/core.test.ts` and `tests/architecture.test.ts`): they hold
every file there, comments too, to words the core may not name.

## The Gate Function

```
BEFORE claiming any status or expressing satisfaction:

1. IDENTIFY: What command proves this claim?
2. RUN: Execute the FULL command (fresh, complete)
3. READ: Full output, check exit code, count failures
4. VERIFY: Does output confirm the claim?
   - If NO: State actual status with evidence
   - If YES: State claim WITH evidence
5. ONLY THEN: Make the claim

Skip any step = lying, not verifying
```

## Common Failures

| Claim | Requires | Not Sufficient |
|-------|----------|----------------|
| Tests pass | Test command output: 0 failures | Previous run, "should pass" |
| Linter clean | Linter output: 0 errors | Partial check, extrapolation |
| Build succeeds | Build command: exit 0 | Linter passing, logs look good |
| Bug fixed | Test original symptom: passes | Code changed, assumed fixed |
| Regression test works | Red-green cycle verified | Test passes once |
| Agent completed | VCS diff shows changes | Agent reports "success" |
| Requirements met | Line-by-line checklist | Tests passing |

## When The Check Repeats The Product

- **Config edits:** before the PR, scan them for key-like public IDs. Allow one line with `gitleaks:allow` and its reason.
- **Test values shaped like keys:** a value with a real key's shape (a token prefix at its usual length, a JWT) fails the secret scan and blocks the push, even in a test. Build such values at run time, and run the secret scan on the changed files before you ask for the PR: a quick PR check may not run it.
- **Tests that read files at run time:** `make verify` runs only tests that import a changed TypeScript file. After you change a script, JSON or Markdown file, grep `tests/` for its name and run those tests.
- **A release's check:** repeat it on a tree built as the release builds it: leave out the owner's files, and add the template as `origin`.
- **A PR a later run carries on:** check that the PR's head commit has the earlier commit before you say it has.
- **A check that repeats the product:** use the product's exact settings and folder layout.
- **A check that runs the real thing:** check the state it leaves (folder modes, owners), not only its result.
- **A file you hand over:** put it in your out folder and name it in the files list. Say so only when both are done.
- **A file an earlier reply named:** open it and check it has what the reply said before you build on it.
- **A PR you ask for again:** read its description on GitHub before you say its kind changed. Its commits can update while its description and task line stay as they were.
- **What a PR's merge will do:** read the footer the box wrote on GitHub ("Closes" or "Part of") before you tell the owner. It can differ from the kind you asked for.

## Red Flags - STOP

- Using "should", "probably", "seems to"
- Expressing satisfaction before verification ("Great!", "Perfect!", "Done!", etc.)
- About to commit/push/PR without verification
- Trusting agent success reports
- Relying on partial verification
- Thinking "just this once"
- Tired and wanting work over
- **ANY wording implying success without having run verification**

## Rationalization Prevention

| Excuse | Reality |
|--------|---------|
| "Should work now" | RUN the verification |
| "I'm confident" | Confidence ≠ evidence |
| "Just this once" | No exceptions |
| "Linter passed" | Linter ≠ compiler |
| "Agent said success" | Verify independently |
| "I'm tired" | Exhaustion ≠ excuse |
| "Partial check is enough" | Partial proves nothing |
| "Different words so rule doesn't apply" | Spirit over letter |

## Key Patterns

**Tests:**
```
✅ [Run test command] [See: 34/34 pass] "All tests pass"
❌ "Should pass now" / "Looks correct"
```

**Regression tests (TDD Red-Green):**
```
✅ Write → Run (pass) → Revert fix → Run (MUST FAIL) → Restore → Run (pass)
❌ "I've written a regression test" (without red-green verification)
```

**Build:**
```
✅ [Run build] [See: exit 0] "Build passes"
❌ "Linter passed" (linter doesn't check compilation)
```

**Requirements:**
```
✅ Re-read plan → Create checklist → Verify each → Report gaps or completion
❌ "Tests pass, phase complete"
```

**Agent delegation:**
```
✅ Agent reports success → Check VCS diff → Verify changes → Report actual state
❌ Trust agent report
```

## When To Apply

**ALWAYS before:**
- ANY variation of success/completion claims
- ANY expression of satisfaction
- ANY positive statement about work state
- Committing, PR creation, task completion
- Moving to next task
- Delegating to agents

**Rule applies to:**
- Exact phrases
- Paraphrases and synonyms
- Implications of success
- ANY communication suggesting completion/correctness
