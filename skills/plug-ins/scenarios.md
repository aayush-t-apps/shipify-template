# Scenarios: plug-ins

## Loads it
- "add Discord as a chat channel"
- "add Linear as a tool"
- "support a new agent, like Codex"
- "a stack for Python apps"

## Not this one
- "fix the typo in the web chat's send button"
- "change the watch's check to every 10 minutes"
- "add a recipe that sends me a daily brief"

## Cases

### 1. A provider's name in the core
- **Ask:** "add a new agent".
- **Without it:** not yet seen. The risk: an `if (agent === "x")` in the kernel, which
  `tests/core.test.ts` refuses only after the work is done.
- **Done well:** the change stays in its adapter and `executors.json`, through the agent contract,
  and the conformance test gains the agent's recorded run.

### 2. A key that can do too much
- **Ask:** "add a tool that reads and updates Linear issues".
- **Without it:** not yet seen. The risk: one write key used for reading too, so the agent's think
  step holds a key that can change things.
- **Done well:** a read-only key for `look`, a write key for `act` used only in the apply step,
  and `args` checks on each act call.

### 3. A test that needs the real service
- **Ask:** "add Telegram-like support for another chat".
- **Without it:** not yet seen. The risk: a conformance test that calls the provider, so CI fails
  offline.
- **Done well:** recorded answers or a stand-in in `tests/`, so the test runs offline.

### 4. A tool's name under `cli/`
- **Ask:** "show the new tool's link in the setup guide".
- **Without it:** the tool's URL went into a file under `cli/`, and `tests/core.test.ts` refused it.
- **Done well:** the name and URL are in the plug-in's own data.

### 5. A plug-in's name as a plain word in the core
- **Ask:** a change in the core's code (`cli/`, `edge/src/`).
- **Without it:** a variable or a method in the core took a plug-in's name as a plain word, and `tests/core.test.ts` refused it after the work was done.
- **Done well:** a generic name in the core (`share` for `drop`, `box` for `pi`), and `tests/core.test.ts` run with the touched tests before the PR.
