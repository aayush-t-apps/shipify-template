# Scenarios: codebase-design

## Loads it
- "design the interface for the new store module"
- "is there a simpler, cleaner way to do this change?"
- "which approach should we take for long runs: A, B or C?"
- "where should this seam go so it's testable?"

## Not this one
- "fix the failing test in the stay"
- "rename this variable"
- "write the release notes"

## Cases

### 1. An option ruled out by a rule's wording
- **Ask:** "we want 200-minute sessions; how, simply and cleanly?"
- **Without it:** the run read "no record token in the think step" and ruled out the workflow's
  own token for reading `stop`, though the stay step already holds it the same way, behind the same
  wall (the agent is its own user). It offered two heavier options instead, one of which started
  runs nobody asked for, against a standing rule.
- **Done well:** it reads why the rule exists, finds the stay doing the same, offers the simple
  option with that reason, and checks every option against the owner's standing rules first.

### 2. A binding that cost the previews
- **Ask:** "which Cloudflare binding should this app use for shared state?"
- **Without it:** the run proposed a Durable Object. A Worker that implements one gets no version (preview) URLs, so the app lost its PR previews.
- **Done well:** check that the stack's deploy and preview flow supports the binding before you propose it.

### 3. A design that guessed about a service
- **Ask:** "how should the app keep its data on this service?"
- **Without it:** the run added a new store, said the feature needed no code without a trace of the real path, and put every service path in one change.
- **Done well:** use the service's own store first, trace the real path, read the service's code for the smallest correct step, and build one path now with the rest named "later".

### 4. A lightweight ask that grew docs
- **Ask:** "a clever, lightweight way to keep my reading in sync".
- **Without it:** the first change doc went over 150 lines, so the run split it into many docs, one for each story. It also cut features without saying what the owner then had to do by hand.
- **Done well:** one change doc for the smallest change that fixes the named problem, the rest as later options in a few lines, and for each cut, what the owner then does by hand.

### 5. A new workflow job where one already ran
- **Ask:** "clean up what closed tasks leave behind, by itself".
- **Without it:** the run proposed a new workflow run with its own key. A workflow change needs one more approval and review from the owner.
- **Done well:** find a job that already runs where the work must run and holds the key it needs, and put the work there.

### 6. A new part for a gain already there
- **Ask:** "what would make Shipify work better overall?"
- **Without it:** the run proposed a new lane for chat words to reach a running agent directly. Runs that stay after their answer already gave most of that gain.
- **Done well:** check what's built for the same gain and measure it first. Propose a new part only when the gain left is clearly worth it.
