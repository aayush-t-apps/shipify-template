// The workflows (ADR 0031): who may start a run, which keys each step holds, and that a box is a
// clean machine. Plus their inline scripts: a single quote inside `node -e '…'` ends the shell's
// string (shellcheck SC1011), so `pnpm verify` catches it before the PR.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { REPOS_PERMISSIONS } from "../cli/commands/bot.ts";
import { permissionsRule, prRules, setupRule, setupVersionOf } from "../cli/commands/workspace.ts";
import { NEEDS_YOU_LABEL } from "../cli/contracts/labels.ts";
import { GIVE_UP_MS } from "../cli/kernel/decide.ts";
import { agentCache, agentOf, agentRepos, keyRunsOut } from "../cli/kernel/run.ts";
import { HOSTED_JOB_MINUTES, JOB_MINUTES } from "../cli/kernel/stay.ts";
import { FINISH_MINUTES, THINK_HOSTED_MINUTES, THINK_MINUTES } from "../cli/kernel/think.ts";
import { STALE_RUN_MS } from "../cli/lib/sandbox.ts";
import type { Plan, Snapshot } from "../cli/kernel/types.ts";
import { NODE_MAJOR } from "../cli/lib/node-support.ts";
import {
  factsOf,
  HOLD_COMMIT,
  hold,
  holdOf,
  ON_HOLD_COMMIT,
  ontoHold,
  patchParts,
  runsBeforeMerge,
  whenItRuns,
  workflowsMismatch,
} from "../cli/kernel/workflows.ts";
import { loginOf, readExecutors } from "../cli/lib/agents.ts";
import { WAITING_LABEL } from "../cli/lib/repeat.ts";
import { newState, TASK_LABELS, type TaskState } from "../cli/lib/task.ts";
import { ROOT } from "./helpers.ts";

const dir = join(ROOT, ".github", "workflows");
/** How a box's steps start the CLI (ADR 0051): the built file in the copy made first. */
const BUILT = 'node "$SHIPIFY_COPY/cli/dist/ship.mjs"';
/** The read key after think: its own when think ran long, else plan's (task #785). */
const AFTER_THINK = `\${{ steps.apply_token.outputs.token || steps.read.outputs.token }}`;
/** The agent's read key: plan's when plan named no repos (a talk run), else its own (ADR 0081). */
const AGENT_READ = `\${{ steps.plan.outputs.repos == '' && steps.read.outputs.token || steps.agent_token.outputs.token }}`;
type Step = {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  "continue-on-error"?: string | boolean;
};
type Job = {
  if?: string;
  "runs-on": unknown;
  "timeout-minutes"?: number;
  steps: Step[];
  env?: Record<string, unknown>;
};
const wf = (f: string) =>
  parse(readFileSync(join(dir, f), "utf8")) as {
    jobs: Record<string, Job>;
    on: unknown;
    permissions: Record<string, string>;
    concurrency?: Record<string, unknown>;
  };

/** A think plan whose task names this agent. */
const planFor = (agent: string): Plan => ({
  do: "think",
  why: "x",
  think: { profile: "talk", why: "new", notes: [], fresh: [], web: true },
  state: { ...(newState() as TaskState), use: { agent, label: agent } },
});

describe("the workflows' inline node scripts", () => {
  it("hold no single quote, which would end the shell's string", () => {
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
      const text = readFileSync(join(dir, f), "utf8");
      for (const m of text.matchAll(/node -e '\n([\s\S]*?)\n\s*'/g)) {
        const at = text.slice(0, m.index).split("\n").length;
        (m[1] ?? "").split("\n").forEach((line, i) => {
          if (line.includes("'")) bad.push(`${f}:${at + 1 + i}: ${line.trim()}`);
        });
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("task.yml (ADR 0031)", () => {
  const t = wf("task.yml");
  const run = t.jobs.run as Job;
  const github = t.jobs.github as Job;
  const step = (id: string) => run.steps.find((s) => s.id === id) as Step;
  const at = (id: string) => run.steps.findIndex((s) => s.id === id);

  it("runs one per task at a time, with one waiting (ADR 0040): no queue of runs with nothing new", () => {
    expect(t.concurrency?.group).toContain("task-{0}{1}");
    // Your comment while a run stays skips in a group of its own: it never takes a waiting run's
    // place (ADR 0057).
    expect(t.concurrency?.group).toContain(
      "github.event_name == 'issue_comment' && contains(github.event.issue.labels.*.name, 'staying') && '-staying' || ''",
    );
    expect(t.concurrency?.["cancel-in-progress"]).toBe(false);
    expect(t.concurrency?.queue).toBeUndefined();
  });

  it("has two jobs: a run on a sandbox box, and the github job on GitHub's machines", () => {
    expect(Object.keys(t.jobs).sort()).toEqual(["github", "run"]);
    // A box's sandbox slot, or GitHub's arm64 machine while no box is online (ADR 0083): one
    // variable, read as the run starts, its Ubuntu named (never `latest`).
    expect(run["runs-on"]).toBe(
      `\${{ vars.SHIPIFY_BACKUP == 'github' && 'ubuntu-24.04-arm' || fromJSON('["self-hosted","shipify-box","sandbox"]') }}`,
    );
    expect(github["runs-on"]).toBe("ubuntu-latest");
  });

  it("on GitHub's machine, sets itself up in steps a box skips: box setup's Node, Actions' cache, the sandbox layer (ADR 0083)", () => {
    const hosted = run.steps.filter((s) => s.if?.includes("runner.environment == 'github-hosted'"));
    expect(hosted.map((s) => s.name)).toEqual([
      "Node and pnpm, as on a box (GitHub's machine)",
      "Shipify's CLI from Actions' cache (GitHub's machine)",
      "Shipify's CLI into Actions' cache, as soon as it's built (GitHub's machine, main only)",
      "The agent's CLI from Actions' cache (GitHub's machine)",
      "The agent's CLI into Actions' cache, before the agent (GitHub's machine, main only)",
      "The sandbox layer and its check (GitHub's machine, a run that thinks)",
    ]);
    // Each only there: every step that names an action besides the token's runs only there.
    for (const s of run.steps.filter((x) => x.uses && !x.uses.includes("create-github-app-token")))
      expect(s.if, s.name).toContain("runner.environment == 'github-hosted'");
    // Box setup's own Node and pnpm, before the CLI is built: every step and the agent run them.
    const node = run.steps.findIndex((s) => s.run === "sudo SHIPIFY_LAYER=node bash box/setup.sh");
    expect(node).toBe(1);
    // The sandbox layer only for a run that thinks, right before its think: after every step that
    // writes the machine's tools (the CLI, the agent's CLI and their cache), as it closes them.
    const layer = run.steps.findIndex((s) => s.run?.includes("SHIPIFY_LAYER=sandbox"));
    const layerStep = run.steps[layer] as Step;
    expect(layerStep.if).toBe(
      "runner.environment == 'github-hosted' && steps.plan.outputs.do == 'think'",
    );
    expect(layerStep.run).toBe(
      'sudo SHIPIFY_LAYER=sandbox SHIPIFY_WALLS="$RUNNER_TEMP $GITHUB_WORKSPACE" bash "$SHIPIFY_COPY/box/setup.sh"',
    );
    expect(layer).toBe(at("think") - 1);
    // Cache entries: written only from main, each right after it's made, never after the agent.
    const saves = run.steps.filter((s) => s.uses?.startsWith("actions/cache/save@"));
    expect(saves).toHaveLength(2);
    for (const s of saves) {
      expect(s.if).toContain("github.ref == 'refs/heads/main'");
      expect(run.steps.indexOf(s)).toBeLessThan(layer);
    }
    // Restores and saves name the same entry: the CLI by commit, the agent by its pin's path.
    const restores = run.steps.filter((s) => s.uses?.startsWith("actions/cache/restore@"));
    expect(restores.map((s) => s.with?.key)).toEqual(saves.map((s) => s.with?.key));
    expect(restores.map((s) => s.with?.path)).toEqual(saves.map((s) => s.with?.path));
    // The agent's entry is plan's word for it, the path its install has in the tool cache.
    expect(step("agent_cache").with?.path).toBe(
      `\${{ runner.tool_cache }}/\${{ steps.plan.outputs.agent_cache }}`,
    );
  });

  it("names each agent's install in the tool cache for its cache entry: one per agent and pin (ADR 0083)", () => {
    for (const [id, entry] of Object.entries(readExecutors())) {
      if (!entry || typeof entry !== "object" || !("install" in entry) || !entry.install) continue;
      const i = entry.install as { dir?: string; version: string };
      expect(agentCache(id), id).toBe(`${i.dir ?? id}/${i.version}`);
      expect(agentCache(id)).toMatch(/^[a-z][a-z0-9_-]{0,40}\/[0-9A-Za-z][0-9A-Za-z._-]{0,40}$/);
    }
    expect(agentCache("")).toBe("");
  });

  it("fits a backup run's clocks in GitHub's 6 hours, with room for its own setup (ADR 0083)", () => {
    // think there (the agent's shorter clock, no turn to wait for), plan's follow of a deploy, and
    // about 15 for setup, decide and apply; never a stay. And 5 more for that machine's own setup
    // (Node and pnpm, Actions' cache, the sandbox layer: about 2).
    expect(THINK_HOSTED_MINUTES + GIVE_UP_MS / 60_000 + 15).toBeLessThanOrEqual(
      HOSTED_JOB_MINUTES - 5,
    );
    expect(HOSTED_JOB_MINUTES).toBe(360);
  });

  it("downloads no checkout or setup-node on a box: the box's Node, Shipify fetched only when needed (ADR 0057)", () => {
    // The runner downloads every action a job names on every job, so the run job names neither.
    for (const s of run.steps) {
      expect(String(s.uses ?? "")).not.toMatch(/^actions\/(checkout|setup-node)@/);
    }
    const fetch = run.steps[0] as Step;
    expect(fetch.name).toBe("Shipify at this commit, only if this box has no copy of it");
    // Its key only in this step, and only in git's environment: never on a command line or a file.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, not a template
    expect(fetch.env?.FETCH_TOKEN).toBe("${{ github.token }}");
    expect(fetch.run).toContain("GIT_CONFIG_VALUE_0=");
    for (const line of (fetch.run ?? "").split("\n").filter((l) => /\bgit\b/.test(l)))
      expect(line).not.toContain("FETCH_TOKEN");
    expect(
      run.steps.slice(1).every((s) => !JSON.stringify(s.env ?? {}).includes("FETCH_TOKEN")),
    ).toBe(true);
  });

  it("fetches Shipify only when the box has no copy, a push's two ends too, and empties the workspace (ADR 0057)", () => {
    const script = (run.steps[0] as Step).run ?? "";
    const tmp = mkdtempSync(join(tmpdir(), "fetch-"));
    const origin = join(tmp, "origin");
    const bin = join(tmp, "bin");
    mkdirSync(origin);
    mkdirSync(bin);
    const git = (...a: string[]) => execFileSync("git", ["-C", origin, ...a], { encoding: "utf8" });
    const commit = (file: string) => {
      writeFileSync(join(origin, file), file);
      git("add", ".");
      git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", file);
      return git("rev-parse", "HEAD").trim();
    };
    git("init", "-q");
    git("config", "uploadpack.allowReachableSHA1InWant", "true");
    const before = commit("a.txt");
    const after = commit("plans.md");
    const go = (ws: string, env: Record<string, string>, node = `v${NODE_MAJOR}.1.0`) => {
      mkdirSync(ws, { recursive: true });
      writeFileSync(join(bin, "node"), `#!/bin/sh\necho ${node}\n`, { mode: 0o755 });
      return spawnSync(
        "bash",
        ["-c", script.replace("https://github.com/$GITHUB_REPOSITORY", origin)],
        {
          cwd: ws,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            RUNNER_TOOL_CACHE: join(tmp, "tools"),
            GITHUB_SHA: after,
            GITHUB_REPOSITORY: "o/r",
            FETCH_TOKEN: "t0ken",
            PUSH: "",
            BEFORE: "",
            ...env,
          },
        },
      );
    };
    // No copy yet: this commit, checked out, and an earlier job's file gone.
    const ws = join(tmp, "ws");
    mkdirSync(ws);
    writeFileSync(join(ws, "stale.txt"), "old");
    expect(go(ws, {}).status).toBe(0);
    expect(readdirSync(ws).sort()).toEqual([".git", "a.txt", "plans.md"]);
    expect(readFileSync(join(ws, ".git", "config"), "utf8")).not.toContain("t0ken");
    // A copy built: nothing fetched, the workspace left empty.
    mkdirSync(join(tmp, "tools", "shipify-app", after), { recursive: true });
    writeFileSync(join(tmp, "tools", "shipify-app", after, ".built"), "");
    expect(go(ws, {}).status).toBe(0);
    expect(readdirSync(ws)).toEqual([]);
    // A push: both ends, so its plans step can compare them, copy or not.
    const pushed = join(tmp, "push");
    expect(go(pushed, { PUSH: "yes", BEFORE: before }).status).toBe(0);
    const diff = execFileSync("git", ["-C", pushed, "diff", "--name-only", before, after], {
      encoding: "utf8",
    });
    expect(diff.trim()).toBe("plans.md");
    // A box on the Node before (22) runs on, with a warning, until its own setup update moves it.
    const moving = go(join(tmp, "moving"), {}, "v22.23.5");
    expect(moving.status).toBe(0);
    expect(moving.stdout).toContain(
      `::warning::this box's Node is v22.23.5, not ${NODE_MAJOR} yet`,
    );
    // Any other Node says so, with its fix.
    const old = go(join(tmp, "old"), {}, "v20.1.0");
    expect(old.status).not.toBe(0);
    expect(old.stdout).toContain(`not ${NODE_MAJOR}: run its box setup again`);
  });

  it("starts a run only for you or the door App, never for the status issue, a notebook page or a PR", () => {
    expect(run.if).toContain("github.event.sender.login == vars.SHIPIFY_OWNER");
    expect(run.if).toContain("format('{0}[bot]', vars.SHIPIFY_DOOR_SLUG)");
    expect(run.if).toContain("!contains(github.event.issue.labels.*.name, 'shipify-status')");
    expect(run.if).toContain("!contains(github.event.issue.labels.*.name, 'notebook')");
    // A setting (a `use …` alone from a chat) starts no run: the next one reads it.
    expect(run.if).toContain(`!contains(github.event.comment.body, '"setting":true')`);
    // A reopen, or a close with nothing waiting on the task, is a change of state (ADR 0053): only
    // a close that still says `needs you` or `working` starts a run. The labels are the core's own.
    expect(run.if).toContain("github.event.action != 'reopened'");
    // An errand's `waiting` too: closed by hand or from a chat, its close run drops it (ADR 0054).
    for (const label of [NEEDS_YOU_LABEL, TASK_LABELS.working.name, WAITING_LABEL.name])
      expect(run.if).toContain(`contains(github.event.issue.labels.*.name, '${label}')`);
    expect(run.if).toContain("!github.event.issue.pull_request");
  });

  it("takes no label as a start: the watch never starts a run (ADR 0042)", () => {
    const on = t.on as { issues?: { types?: string[] } };
    expect(on.issues?.types).not.toContain("labeled");
    expect(run.if).not.toContain("labeled");
  });

  it("runs a dispatch only from main, in both jobs: a branch's code never gets their keys", () => {
    expect(run.if).toContain("github.ref == 'refs/heads/main'");
    expect(github.if).toContain("github.ref == 'refs/heads/main'");
    expect(github.if).toContain("inputs.job == 'github'");
  });

  it("the think step holds the agent's login and read-only keys, and the record's token for the runner alone: no write token or key", () => {
    const env = step("think").env ?? {};
    expect(Object.keys(env)).not.toContain("SHIPIFY_WRITE_TOKEN");
    expect(Object.keys(env).filter((k) => k.endsWith("_WRITE"))).toEqual([]);
    // The runner reads your `stop` and words with the record's token, which lasts the job, as a
    // stay's does (ADR 0059); the sandbox keeps it from the agent (sandbox.test.ts).
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
    expect(env.SHIPIFY_ISSUES_TOKEN).toBe("${{ github.token }}");
    expect(env.GH_TOKEN).toBe(AGENT_READ);
    // The chosen agent's login alone (plan names the secret: an agent's login or its gateway's key).
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
    expect(env.SHIPIFY_AGENT_LOGIN).toBe("${{ secrets[steps.plan.outputs.login] }}");
  });

  it("names no agent: it installs the one plan names, from executors.json (ADR 0038)", () => {
    const text = readFileSync(join(dir, "task.yml"), "utf8");
    expect(text).not.toMatch(/claude|CLAUDE/);
    const install = run.steps.find((s) => s.run?.includes('ship.mjs" run agent')) as Step;
    expect(install.if).toBe("steps.plan.outputs.agent != ''");
    expect(at("plan")).toBeLessThan(run.steps.indexOf(install));
    expect(run.steps.indexOf(install)).toBeLessThan(at("think"));
  });

  it("hands every step the default agent (SHIPIFY_AGENT), so plan's `use` lines and think agree", () => {
    const top = (t as unknown as { env: Record<string, string> }).env;
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
    expect(top.SHIPIFY_EXECUTOR).toBe("${{ vars.SHIPIFY_AGENT }}");
    for (const s of run.steps) expect(Object.keys(s.env ?? {})).not.toContain("SHIPIFY_EXECUTOR");
  });

  it("mints write tokens only after the agent, for exactly the repo decide named", () => {
    expect(at("write")).toBeGreaterThan(at("think"));
    expect(at("write")).toBeGreaterThan(at("decide"));
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
    expect(step("write").with?.repositories).toBe("${{ steps.decide.outputs.repo }}");
    expect(step("write").if).toContain("steps.decide.outputs.repo != ''");
    expect(step("read").with?.["permission-contents"]).toBe("read");
  });

  it("posts a question even when the write token for its kept commits can't be minted (ADR 0041)", () => {
    expect(step("write")["continue-on-error"]).toBe(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
      "${{ steps.decide.outputs.keep == 'quiet' }}",
    );
    // Only then: a PR's token, or any other push's, still stops the run when it can't be minted.
    expect(String(step("write")["continue-on-error"])).not.toContain("||");
  });

  it("mints each phase's read token right before it: plan's, the agent's for plan's repos, decide and apply's (ADR 0035)", () => {
    const apply = run.steps.find((s) => s.name?.startsWith("Apply")) as Step;
    expect(at("read")).toBeLessThan(at("plan"));
    expect(at("agent_token")).toBeGreaterThan(at("plan"));
    expect(at("agent_token")).toBeLessThan(at("think"));
    expect(at("apply_token")).toBeGreaterThan(at("think"));
    expect(at("apply_token")).toBeLessThan(at("decide"));
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
    expect(step("agent_token").with?.repositories).toBe("${{ steps.plan.outputs.repos }}");
    expect(step("read").with?.repositories).toBeUndefined();
    expect(step("apply_token").with?.repositories).toBeUndefined();
    const perms = (id: string) =>
      Object.entries(step(id).with ?? {}).filter(([k]) => k.startsWith("permission-"));
    // Every read token in the job reads the same: a PR's checks too, for "why did they fail?" (on
    // request only), so plan's can be a talk run's agent's (ADR 0081).
    expect(perms("read")).toContainEqual(["permission-checks", "read"]);
    for (const id of ["agent_token", "apply_token", "stay_token", "stay_apply_token"])
      expect(perms(id), id).toEqual(perms("read"));
    // The agent's own token only when plan names its repos (a work run, a read run, a guest's,
    // another account's); a talk run's agent, with empty `repos`, reads with plan's, which reads
    // every project as its own would. Plan's never stands in for an agent token that failed.
    expect(step("agent_token").if).toBe(
      "steps.plan.outputs.do == 'think' && steps.plan.outputs.repos != '' && vars.SHIPIFY_BOT_CLIENT_ID != ''",
    );
    expect(step("agent_token")["continue-on-error"]).toBeUndefined();
    for (const k of ["SHIPIFY_AGENT_READ_TOKEN", "SHIPIFY_READ_TOKEN", "GH_TOKEN"])
      expect(step("think").env?.[k], k).toBe(AGENT_READ);
    // Decide and apply's own only when think ran long (it says so); plan's otherwise, the same
    // permissions, so a box run, a talk run and a short one mint one read token fewer.
    expect(step("apply_token").if).toBe(
      "steps.think.outputs.long == 'yes' && vars.SHIPIFY_BOT_CLIENT_ID != ''",
    );
    for (const s of [step("decide"), apply]) {
      expect(s.env?.SHIPIFY_READ_TOKEN).toBe(AFTER_THINK);
      expect(s.env?.GH_TOKEN).toBe(AFTER_THINK);
    }
  });

  it("says think ran long only when plan's read key may not last to apply's end", () => {
    const at = Date.parse("2026-11-19T10:00:00Z");
    const min = 60_000;
    // A talk run's answer, or a box run: plan's key does (an hour, with 15 minutes for the rest).
    expect(keyRunsOut(at, 0, at + 5 * min)).toBe(false);
    expect(keyRunsOut(at, 0, at + 44 * min)).toBe(false);
    expect(keyRunsOut(at, 0, at + 46 * min)).toBe(true);
    // A PR the finish may bring up to date and check again: its clock counts too.
    expect(keyRunsOut(at, FINISH_MINUTES, at)).toBe(false);
    expect(keyRunsOut(at, FINISH_MINUTES, at + min)).toBe(true);
    // A plan's time it can't read: never taken as short.
    expect(keyRunsOut(Number.NaN)).toBe(true);
  });

  it("finishes a work run after think with the read key minted then, before decide: no agent, no write key (ADR 0059)", () => {
    expect(at("finish")).toBeGreaterThan(at("apply_token"));
    expect(at("finish")).toBeLessThan(at("decide"));
    expect(step("finish").if).toBe(
      "steps.think.outcome == 'success' && steps.plan.outputs.profile == 'work'",
    );
    expect(step("finish").env).toEqual({ SHIPIFY_READ_TOKEN: AFTER_THINK });
    expect(step("finish").run).toContain('run finish "$ISSUE"');
  });

  it("starts every step of a box's run from the CLI built once per commit, in a copy made first (ADR 0051)", () => {
    const copyAt = run.steps.findIndex((s) => s.run?.includes("scripts/build-cli.mjs"));
    const copy = run.steps[copyAt] as Step;
    // Made on every run, right after Shipify's fetch, before any step needs the CLI.
    expect(copyAt).toBeGreaterThan(-1);
    expect(copy.if).toBeUndefined();
    expect(run.steps.slice(0, copyAt).every((s) => !s.run?.includes(BUILT))).toBe(true);
    expect(copy.run).toContain('"$dir/.built"');
    expect(copy.run).toContain("SHIPIFY_COPY=$dir");
    // No `pnpm ship` on a box, and no step before the copy is named after the CLI.
    const starts = run.steps.filter((s) => s.run?.includes(BUILT));
    expect(starts.length).toBeGreaterThanOrEqual(7);
    for (const s of run.steps) expect(s.run ?? "").not.toContain("pnpm ship");
    // The workspace stays where the checkout's `../projects` put it, not in the shared tools.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, not a template
    expect(run.env?.SHIPIFY_PROJECTS_DIR).toBe("${{ github.workspace }}/../projects");
    // GitHub's own machines keep the source, through pnpm: edits need no build there.
    expect(github.steps.some((s) => s.run?.includes("pnpm ship run github"))).toBe(true);
  });

  it("builds the CLI's copy once when runs start together on a new commit (#352-#356)", async () => {
    // The step's own script, run five times at once against a throwaway repo, with a slow pnpm and
    // a slow build standing in for the real ones.
    const script = run.steps.find((s) => s.run?.includes("scripts/build-cli.mjs"))?.run ?? "";
    const tmp = mkdtempSync(join(tmpdir(), "copy-race-"));
    const repo = join(tmp, "repo");
    const bin = join(tmp, "bin");
    mkdirSync(join(repo, "scripts"), { recursive: true });
    mkdirSync(bin);
    writeFileSync(join(bin, "pnpm"), "#!/bin/sh\nsleep 0.2\n", { mode: 0o755 });
    writeFileSync(
      join(repo, "scripts", "build-cli.mjs"),
      [
        'import { mkdirSync, writeFileSync } from "node:fs";',
        'import { dirname } from "node:path";',
        "const out = process.argv[process.argv.indexOf('--out') + 1];",
        "await new Promise((r) => setTimeout(r, 200));",
        "mkdirSync(dirname(out), { recursive: true });",
        "writeFileSync(out, 'built');",
      ].join("\n"),
    );
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" });
    git("init", "-q");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c");
    const sha = git("rev-parse", "HEAD").trim();
    const tools = join(tmp, "tools");
    const one = (id: number) =>
      new Promise<number>((done) =>
        spawn("bash", ["-e", "-c", script], {
          cwd: repo,
          stdio: "ignore",
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            RUNNER_TOOL_CACHE: tools,
            RUNNER_TEMP: join(tmp, `temp-${id}`),
            GITHUB_SHA: sha,
            GITHUB_RUN_ID: String(id),
            GITHUB_ENV: join(tmp, `env-${id}`),
          },
        }).on("close", (code) => done(code ?? 1)),
      );
    expect(await Promise.all([1, 2, 3, 4, 5].map(one))).toEqual([0, 0, 0, 0, 0]);
    // One copy, built, with the commit's files, and nothing of another run's inside or beside it.
    const base = join(tools, "shipify-app");
    expect(readdirSync(base)).toEqual([sha]);
    expect(readdirSync(join(base, sha)).sort()).toEqual([".built", ".git", "cli", "scripts"]);
    expect(readFileSync(join(base, sha, "cli", "dist", "ship.mjs"), "utf8")).toBe("built");
    for (const id of [1, 2, 3, 4, 5])
      expect(readFileSync(join(tmp, `env-${id}`), "utf8")).toBe(
        `SHIPIFY_COPY=${join(base, sha)}\n`,
      );
  });

  it("stays after an answer with no write key, its events skipped, its label off however it ends (ADR 0057)", () => {
    expect(run.if).toContain(
      "!(github.event_name == 'issue_comment' && contains(github.event.issue.labels.*.name, 'staying'))",
    );
    const stayStep = step("stay");
    expect(stayStep.if).toBe("steps.decide.outputs.stay == 'yes'");
    expect(stayStep.run).toContain(`${BUILT} run stay`);
    for (const [k, v] of Object.entries(stayStep.env ?? {})) {
      expect(k).not.toMatch(/_WRITE$/);
      expect(String(v)).not.toMatch(/steps\.(write|write_account|files)\./);
    }
    // After apply: the answer is out before it stays.
    const at = (s: Step) => run.steps.indexOf(s);
    const applied = run.steps.find((s) => s.name?.startsWith("Apply")) as Step;
    expect(at(stayStep)).toBeGreaterThan(at(applied));
    const off = run.steps.find((s) => s.name === "Its stay's label off, however the job ends");
    expect(off?.if).toBe("always() && steps.decide.outputs.stay == 'yes'");
    expect(off?.run).toContain("/labels/staying");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub expression, not a template
    expect(step("decide").env?.SHIPIFY_STAY).toBe("${{ vars.SHIPIFY_STAY }}");
  });

  it("applies a stay's answer that needs a token in the same job, with decide's mints (ADR 0062)", () => {
    const at = (s: Step) => run.steps.indexOf(s);
    const named = (prefix: string) => run.steps.filter((s) => s.name?.startsWith(prefix));
    const [apply, stayApply] = named("Apply") as [Step, Step];
    expect(stayApply.name).toBe("Apply the stay's answer (as apply does)");
    expect(stayApply.if).toBe(
      "steps.stay.outcome == 'success' && steps.stay.outputs.apply == 'yes'",
    );
    // The same steps as decide's, each reading the stay's outputs: nothing more is minted. Its read
    // key is the stay's own while it lasts, as decide's is plan's (the stay says `long`).
    const asStay = (v: unknown) =>
      JSON.stringify(v)
        .replaceAll("steps.decide.outputs.", "steps.stay.outputs.")
        .replaceAll("steps.think.outputs.long", "steps.stay.outputs.long")
        .replaceAll("steps.read.outputs.", "steps.stay_token.outputs.")
        .replace(
          /steps\.(apply_token|write|write_account|files)\.outputs/g,
          "steps.stay_$1.outputs",
        );
    const pairs = [
      ["apply_token", "stay_apply_token"],
      ["write", "stay_write"],
      ["write_account", "stay_write_account"],
      ["files", "stay_files"],
    ] as const;
    for (const [was, now] of pairs) {
      expect(JSON.stringify(step(now).with), now).toBe(asStay(step(was).with));
      expect(String(step(now)["continue-on-error"] ?? ""), now).toBe(
        JSON.parse(asStay(String(step(was)["continue-on-error"] ?? ""))),
      );
      expect(step(now).if, now).toContain("steps.stay.outputs.apply == 'yes'");
      // Only after the stay, its agent done: no write key while an agent runs.
      expect(at(step(now)), now).toBeGreaterThan(at(step("stay")));
      expect(at(step(now)), now).toBeLessThan(at(stayApply));
    }
    for (const [was, now] of pairs)
      expect(step(now).if, now).toBe(
        `steps.stay.outputs.apply == 'yes' && ${JSON.parse(asStay(step(was).if))}`,
      );
    expect(JSON.stringify(stayApply.env)).toBe(asStay(apply.env));
    expect(stayApply.run).toBe(apply.run);
    // Then the label's step, however the job ends.
    const off = run.steps.find((s) => s.name === "Its stay's label off, however the job ends");
    expect(at(off as Step)).toBeGreaterThan(at(stayApply));
  });

  it("gives the job the sum of its clocks, and keeps a run's copy of Shipify at least as long (ADR 0035)", () => {
    const job = run["timeout-minutes"] ?? 0;
    // think's steps, plan's follow of a deploy, and about 15 for setup, decide and apply. A stay
    // takes what's left of the job, by the job's limit it knows (ADR 0057).
    expect(job).toBeGreaterThanOrEqual(THINK_MINUTES + GIVE_UP_MS / 60_000 + 15);
    expect(JOB_MINUTES).toBe(job);
    const copy = run.steps.find((s) => s.run?.includes("scripts/build-cli.mjs"))?.run ?? "";
    expect(Number(/now - \$1 > (\d+)/.exec(copy)?.[1])).toBeGreaterThanOrEqual(job * 60);
    // Nor is a run's folder swept as left over while its job can still be using it (ADR 0059).
    expect(STALE_RUN_MS).toBeGreaterThanOrEqual(job * 60_000);
  });

  it("reads only outputs its steps write, each a plain word or a list of them (#174)", () => {
    const yml = readFileSync(join(dir, "task.yml"), "utf8");
    const src = readFileSync(join(ROOT, "cli", "kernel", "run.ts"), "utf8");
    const written = new Set([...src.matchAll(/output\("([a-z_]+)"/g)].map((m) => m[1]));
    const read = [...yml.matchAll(/steps\.(?:task|plan|decide)\.outputs\.([a-z_]+)/g)].map(
      (m) => m[1],
    );
    expect(read.length).toBeGreaterThan(0);
    for (const name of new Set(read)) expect(written).toContain(name);
  });

  it("gives a tool's write key only to apply, only for calls decide found approved", () => {
    const writes = run.steps.filter((s) =>
      Object.keys(s.env ?? {}).some((k) => k.endsWith("_WRITE")),
    );
    // Apply, and the apply of a stay's answer (ADR 0062), each for the calls its own decide found.
    expect(writes.map((s) => s.name)).toEqual([
      expect.stringMatching(/^Apply \(/),
      "Apply the stay's answer (as apply does)",
    ]);
    for (const [s, by] of [
      [writes[0], "decide"],
      [writes[1], "stay"],
    ] as const)
      for (const [k, v] of Object.entries(s?.env ?? {}))
        if (k.endsWith("_WRITE")) expect(v).toContain(`steps.${by}.outputs.act ==`);
  });

  it("mints each token for another of your accounts from the repos App, for that account alone (ADR 0045)", () => {
    const expr = (x: string) => `\${{ ${x} }}`;
    const repos = {
      app: expr("vars.SHIPIFY_REPOS_CLIENT_ID"),
      key: expr("secrets.SHIPIFY_REPOS_KEY"),
    };
    // The task step reads the task before any token, and names its account for them.
    expect(at("task")).toBeLessThan(at("read"));
    expect(at("read_account")).toBeLessThan(at("plan"));
    expect(step("task").run).toBe(`${BUILT} run task "$ISSUE"`);
    // Each one: the repos App, the owner the step before named, and no more than the bot's own.
    // Each: its id, its owner, its repos, and what it waits for (no other account: no step).
    const minted = [
      ["read_account", "steps.task.outputs.account", undefined, "steps.task.outputs.account"],
      [
        "agent_account_token",
        "steps.plan.outputs.account",
        "steps.plan.outputs.account_repos",
        "steps.plan.outputs.account_repos",
      ],
      [
        "write_account",
        "steps.decide.outputs.account",
        "steps.decide.outputs.repo",
        "steps.decide.outputs.account",
      ],
    ] as const;
    for (const [id, owner, only, guard] of minted) {
      const w = step(id).with ?? {};
      expect(w["client-id"], id).toBe(repos.app);
      expect(w["private-key"], id).toBe(repos.key);
      expect(w.owner, id).toBe(expr(owner));
      expect(w.repositories, id).toBe(only ? expr(only) : undefined);
      // Never workflows: GitHub refuses the repos App's push of a workflow file too.
      expect(w["permission-workflows"], id).toBeUndefined();
      // With no other account, the step doesn't run: every flow is today's.
      expect(step(id).if, id).toContain(`${guard} != ''`);
    }
    // No mint asks the repos App for more than it has: a permission its installs lack fails the mint.
    const gh0 = (t.jobs.github as Job).steps.find((s) => s.id === "account") as Step;
    for (const s of [step("read_account"), step("agent_account_token"), step("write_account"), gh0])
      for (const [k, v] of Object.entries(s.with ?? {}).filter(([k]) =>
        k.startsWith("permission-"),
      )) {
        const name = k.slice("permission-".length).replace("-", "_");
        const has = REPOS_PERMISSIONS[name as keyof typeof REPOS_PERMISSIONS];
        expect(has, `${s.id}: ${k}`).toBeDefined();
        if (v === "write") expect(has, `${s.id}: ${k}`).toBe("write");
      }
    expect(gh0.if).toContain("steps.task.outputs.pr_repos != ''");
    expect(gh0.with?.repositories).toBe(expr("steps.task.outputs.pr_repos"));
    expect(gh0["continue-on-error"]).toBe(true);
    expect(
      Object.entries(step("read_account").with ?? {}).filter(([k]) => k.startsWith("permission-")),
    ).toEqual(Object.entries(step("read").with ?? {}).filter(([k]) => k.startsWith("permission-")));
    // A missing install is plan's to tell; the bot's write step never runs for another account.
    expect(step("read_account")["continue-on-error"]).toBe(true);
    expect(step("write").if).toContain("steps.decide.outputs.account == ''");
    expect(step("write_account").if).toContain("steps.decide.outputs.account != ''");
    const apply = run.steps.find((s) => s.name?.startsWith("Apply")) as Step;
    expect(apply.env?.SHIPIFY_WRITE_TOKEN).toBe(
      expr("steps.write.outputs.token || steps.write_account.outputs.token"),
    );
    expect(step("plan").env?.SHIPIFY_ACCOUNT_TOKEN).toBe(expr("steps.read_account.outputs.token"));
    expect(step("think").env?.SHIPIFY_ACCOUNT_READ_TOKEN).toBe(
      expr("steps.agent_account_token.outputs.token"),
    );
    // The github job reads the task first too, and closes another account's PRs with its token.
    const gh = t.jobs.github as Job;
    const g = (id: string) => gh.steps.findIndex((s) => s.id === id);
    expect(g("task")).toBeGreaterThan(-1);
    expect(g("account")).toBeGreaterThan(g("task"));
    expect(gh.steps[g("account")]?.with?.owner).toBe(expr("steps.task.outputs.account"));
    expect(gh.steps.find((s) => s.name === "Run what's pending")?.env?.SHIPIFY_ACCOUNT_TOKEN).toBe(
      expr("steps.account.outputs.token"),
    );
  });

  it("asks GitHub for its own token (OIDC), which runs prove themselves to the door with", () => {
    expect(t.permissions["id-token"]).toBe("write");
  });

  it("no job on a box gets a repo secret but the Apps' keys, the agent's login and the tools' keys", () => {
    const text = JSON.stringify(run);
    const secrets = text.match(/secrets\.[A-Z_]+/g) ?? [];
    expect([...new Set(secrets)].sort()).toEqual(
      [
        "secrets.SHIPIFY_BOT_KEY",
        "secrets.SHIPIFY_REPOS_KEY",
        "secrets.SHIPIFY_NOTION_READ",
        "secrets.SHIPIFY_NOTION_WRITE",
        "secrets.SHIPIFY_DROP_URL",
        "secrets.SHIPIFY_DROP_READ_ID",
        "secrets.SHIPIFY_DROP_READ_SECRET",
        "secrets.SHIPIFY_DROP_WRITE_ID",
        "secrets.SHIPIFY_DROP_WRITE_SECRET",
      ].sort(),
    );
    // The Apps' keys go to the pinned mint action alone, never to a step of Shipify's, in either
    // job; the one step that reads every secret (a new project's keys) skips them both by name.
    for (const job of [run, t.jobs.github as Job])
      for (const s of job.steps) {
        if (/secrets\.SHIPIFY_(BOT|REPOS)_KEY/.test(JSON.stringify(s)))
          expect(s.uses, s.name).toMatch(/^actions\/create-github-app-token@/);
        if (JSON.stringify(s.env ?? {}).includes("toJSON(secrets)"))
          for (const key of ["SHIPIFY_BOT_KEY", "SHIPIFY_REPOS_KEY"])
            expect(s.run, s.name).toContain(`"${key}"`);
      }
    // One secret by name, the agent's login, which plan takes from executors.json alone: to think,
    // to a stay's turns, which think again in the same session (ADR 0057), and to the renew, which
    // writes back only that login's newer self (ADR 0074).
    expect(new Set(text.match(/secrets\[[^\]]+\]/g))).toEqual(
      new Set(["secrets[steps.plan.outputs.login]"]),
    );
    expect(
      run.steps.filter((s) => JSON.stringify(s.env ?? {}).includes("secrets[")).map((s) => s.id),
    ).toEqual(["think", "stay", "renew"]);
    // Its token writes this repo's secrets alone, minted after the agent and its stay, only when
    // the run's agent renews its login (ADR 0074).
    const renewing = step("renew_token");
    expect(renewing.with?.repositories).toBe("${{ github.event.repository.name }}");
    expect(
      Object.entries(renewing.with ?? {}).filter(([k]) => k.startsWith("permission-")),
    ).toEqual([
      ["permission-secrets", "write"],
      ["permission-metadata", "read"],
    ]);
    expect(renewing.if).toContain("steps.plan.outputs.renews == 'yes'");
    expect(run.steps.indexOf(renewing)).toBeGreaterThan(at("stay"));
    const h = readExecutors(join(ROOT, "executors.json"));
    const logins = new Set(Object.values(h.executors).map((e) => loginOf(e, h.gateways)?.secret));
    for (const [id, e] of Object.entries(h.executors))
      if (e.adapter)
        expect(agentOf(planFor(id)).login, id).toBe(loginOf(e, h.gateways)?.secret ?? "");
    expect([...logins].filter(Boolean).sort()).toEqual([
      "AI_GATEWAY_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CODEX_AUTH",
      "OPENROUTER_API_KEY",
    ]);
    // A mistyped SHIPIFY_AGENT ("Claude Code"): plan still installs the default (think says why).
    const was = process.env.SHIPIFY_EXECUTOR;
    process.env.SHIPIFY_EXECUTOR = "Claude Code";
    try {
      expect(agentOf(planFor("claude code"))).toEqual({
        agent: "claude",
        login: "CLAUDE_CODE_OAUTH_TOKEN",
      });
    } finally {
      if (was === undefined) delete process.env.SHIPIFY_EXECUTOR;
      else process.env.SHIPIFY_EXECUTOR = was;
    }
  });
});

describe("ci.yml's sandbox check on GitHub's arm64 machine (ADR 0083)", () => {
  const ci = wf("ci.yml");
  const t = wf("task.yml");
  const job = ci.jobs.sandbox as Job;
  it("runs box setup's Node and sandbox layer with its check as a backup run does, with no key, only when they changed", () => {
    expect(job["runs-on"]).toBe("ubuntu-24.04-arm");
    expect(job.if).toBe("needs.verify.outputs.sandbox == 'true'");
    const steps = (t.jobs.run as Job).steps;
    const node = steps.find((s) => s.run?.includes("SHIPIFY_LAYER=node"));
    const layer = steps.find((s) => s.run?.includes("SHIPIFY_LAYER=sandbox"));
    // The same commands, in the same order, from the checkout in place of the run's copy.
    expect(job.steps.slice(-2).map((s) => s.run)).toEqual([
      node?.run,
      layer?.run?.replace('"$SHIPIFY_COPY/box/setup.sh"', "box/setup.sh"),
    ]);
    expect(JSON.stringify(job)).not.toMatch(/secrets\.|create-github-app-token/);
    const changed = (ci.jobs.verify as Job).steps.find((s) => s.id === "changed")?.run ?? "";
    expect(changed).toContain(
      "grep -qE '^box/setup\\.sh$|^\\.github/workflows/task\\.yml$'; then\n  echo \"sandbox=true\"",
    );
  });
});

describe("ci.yml's release (ADR 0047, ADR 0055)", () => {
  const job = wf("ci.yml").jobs.release as Job;
  const run = job.steps.find((s) => s.name === "Tag and release")?.run ?? "";
  it("attaches box/here.sh, with its SHA-256 in the notes: latest/download/here.sh finds it", () => {
    expect(run).toMatch(/gh release create [^\n]*box\/here\.sh$/m);
    expect(run).toContain("sha256sum box/here.sh");
    expect(run).toContain("releases/latest/download/here.sh | bash");
  });
  it("builds the box's image only after a release, only where the repo is public (ADR 0056)", () => {
    const jobs = wf("ci.yml").jobs as Record<
      string,
      Job & { needs?: unknown; permissions?: unknown }
    >;
    expect(jobs.image?.if).toContain("needs.release.result == 'success'");
    expect(jobs.image?.if).toContain("!github.event.repository.private");
    // A skipped job before it (golden) skips it unless it says always(), as the release does.
    expect(jobs.image?.if).toMatch(/^always\(\) && /);
    expect(jobs["image-tags"]?.if).toBe("always() && needs.image.result == 'success'");
    expect(jobs.image?.permissions).toEqual({ contents: "read", packages: "write" });
    expect(jobs["image-tags"]?.needs).toBe("image");
    // No secret but the run's own token: the image holds no key.
    expect(JSON.stringify(jobs.image)).not.toContain("secrets.");
  });
  it("never runs on a pull request: a public template's runs are its owner's pushes alone", () => {
    const on = wf("ci.yml").on as Record<string, unknown>;
    expect(Object.keys(on).sort()).toEqual(["push", "workflow_dispatch"]);
  });
});

describe("watch.yml (ADR 0031)", () => {
  const w = wf("watch.yml");
  const job = w.jobs.watch as Job;
  it("rings by labels on the status task, from the door App or you; dispatches only from main", () => {
    expect(job.if).toContain("startsWith(github.event.label.name, 'watch:')");
    expect(job.if).toContain("contains(github.event.issue.labels.*.name, 'shipify-status')");
    expect(job.if).toContain("format('{0}[bot]', vars.SHIPIFY_DOOR_SLUG)");
    expect(job.if).toContain("github.ref == 'refs/heads/main'");
  });
  it("takes its own doorbell off, so the next ring fires", () => {
    expect(job.steps.some((s) => s.name?.startsWith("Its doorbell off"))).toBe(true);
  });
  it("runs a due run on your merge that touched recipes/, and only yours (ADR 0032)", () => {
    const on = w.on as { push?: { branches?: string[]; paths?: string[] } };
    expect(on.push).toEqual({ branches: ["main"], paths: ["recipes/**"] });
    expect(job.if?.replace(/\s+/g, " ")).toContain(
      "github.event_name == 'push' && github.ref == 'refs/heads/main' && github.event.sender.login == vars.SHIPIFY_OWNER",
    );
    expect(String(job.env?.RUN)).toContain("github.event_name == 'push'");
  });
  it("its clean-up runs only on its box, never on GitHub's machines or your PC", () => {
    expect(String(job["runs-on"])).toContain(
      "inputs.run == 'cleanup' && fromJSON(format('[\"self-hosted\",\"box-{0}\"]', inputs.box))",
    );
  });
  it("runs a due run on GitHub's machine while no box is online, after the clean-up's and the alert's own rules (ADR 0083)", () => {
    const on = String(job["runs-on"]);
    const due =
      "vars.SHIPIFY_BACKUP == 'github' && (github.event_name == 'push' || github.event.label.name == 'watch:due' || inputs.run == 'due') && 'ubuntu-24.04-arm'";
    expect(on).toContain(due);
    expect(on.indexOf("inputs.run == 'cleanup'")).toBeLessThan(on.indexOf(due));
    expect(on.indexOf("'watch:alert-github' && 'ubuntu-latest'")).toBeLessThan(on.indexOf(due));
    // Its due run's condition is the RUN env's own.
    expect(String(job.env?.RUN)).toContain(
      "github.event_name == 'push' || github.event.label.name == 'watch:due' || inputs.run == 'due'",
    );
  });
});

describe("the workflow rule: a run's workflow change is held, and listed only when it runs after your merge (ADR 0075)", () => {
  it("apply's last check: a project's actions as its workflows (ADR 0048), both in a repo that isn't one", () => {
    const repo = mkdtempSync(join(tmpdir(), "not-a-project-"));
    mkdirSync(join(repo, ".github/actions/setup"), { recursive: true });
    mkdirSync(join(repo, ".github/workflows"), { recursive: true });
    writeFileSync(join(repo, ".github/actions/setup/action.yml"), "runs: {}\n");
    writeFileSync(join(repo, ".github/workflows/ci.yml"), "on: push\n");
    expect(workflowsMismatch(repo, [".github/actions/setup/action.yml"])).toContain(
      ".github/actions/setup/action.yml would be pushed",
    );
    expect(workflowsMismatch(repo, [".github/workflows/ci.yml"])).toContain(
      ".github/workflows/ci.yml would be pushed",
    );
    // A file the hold removed is gone from the checkout: nothing of the run's is pushed.
    expect(workflowsMismatch(repo, [".github/workflows/gone.yml"])).toBeUndefined();
    expect(workflowsMismatch(repo, [".github/dependabot.yml", "src/index.ts"])).toBeUndefined();
  });

  it("Shipify's own four workflows run only from main, after a merge", () => {
    const files = readdirSync(dir).map((f) => `.github/workflows/${f}`);
    const read = (f: string) => readFileSync(join(ROOT, f), "utf8");
    expect(files).toHaveLength(4);
    expect(runsBeforeMerge(files, read, files)).toBeUndefined();
    expect(whenItRuns(read(".github/workflows/task.yml"))).toEqual({
      words: ["an issue", "a comment", "a push to `main`", "a start"],
    });
  });

  it("finds each event that runs before the merge, and a file whose `on:` doesn't read", () => {
    const why = (text: string) => {
      const r = whenItRuns(text);
      return "why" in r ? r.why : "";
    };
    expect(why("on: pull_request\n")).toContain("`pull_request`, before the merge");
    expect(why("on:\n  pull_request_target:\n")).toContain("`pull_request_target`");
    expect(why("on: push\n")).toContain("any branch");
    expect(why("on: [push, workflow_dispatch]\n")).toContain("any branch");
    expect(why("on:\n  push:\n    branches: ['main', 'release/*']\n")).toContain("more than");
    expect(why("on:\n  push:\n    branches: ['ma*']\n")).toContain("more than");
    expect(why("on:\n  push:\n    branches: [main]\n    tags: ['v*']\n")).toContain("`tags`");
    expect(why("on:\n  push:\n    branches-ignore: [x]\n")).toContain("`branches-ignore`");
    expect(why("on: workflow_call\n")).toContain("whichever workflow calls it");
    expect(why("on: merge_group\n")).toContain("may run from this branch");
    expect(why("# notes\nNot a workflow at all.\n")).toBe("can't read its `on:`");
    expect(why("on: [\n")).toBe("can't read its `on:`");
    // Only from the default branch: its own name, when it isn't main.
    expect(whenItRuns("on:\n  push:\n    branches: [trunk]\n", "trunk")).toEqual({
      words: ["a push to `trunk`"],
    });
  });

  it("an action passes only when every workflow on the branch does; a removed file runs nothing", () => {
    const files: Record<string, string> = {
      ".github/workflows/deploy.yml": "on:\n  push:\n    branches: [main]\n",
      ".github/workflows/pr.yml": "on: pull_request\n",
      ".github/actions/setup/action.yml": "runs: {}\n",
    };
    const read = (f: string) => files[f];
    const all = [".github/workflows/deploy.yml", ".github/workflows/pr.yml"];
    expect(runsBeforeMerge([".github/actions/setup/action.yml"], read, all)).toContain(
      "is an action, and `.github/workflows/pr.yml`, which may use it, runs on `pull_request`",
    );
    expect(
      runsBeforeMerge([".github/actions/setup/action.yml"], read, [".github/workflows/deploy.yml"]),
    ).toBeUndefined();
    expect(runsBeforeMerge([".github/workflows/old.yml"], read, all)).toBeUndefined();
    expect(runsBeforeMerge([".github/workflows/pr.yml"], read, all)).toContain("`pull_request`");
  });

  it("says the facts of a change: its lines, when it runs, the secrets and actions its new lines name", () => {
    const text = "on:\n  issue_comment:\n  workflow_dispatch:\njobs: {}\n";
    const diff = [
      "diff --git a/.github/workflows/task.yml b/.github/workflows/task.yml",
      "--- a/.github/workflows/task.yml",
      "+++ b/.github/workflows/task.yml",
      "@@ -1 +1,3 @@",
      "-  old: line",
      "+      - uses: actions/create-github-app-token@abc123 # v3",
      "+        with: { key: ${{ secrets.CODEX_AUTH }} }",
    ].join("\n");
    expect(factsOf(".github/workflows/task.yml", text, diff)).toBe(
      "(+2 −1). It runs only from `main`, after your merge: on a comment or a start. Its new lines use the secret `CODEX_AUTH` and the action `actions/create-github-app-token@abc123`.",
    );
    expect(factsOf(".github/workflows/gone.yml", undefined, "")).toBe("(+0 −0). It's removed.");
    expect([...patchParts(`${diff}\n${diff.replaceAll("task.yml", "ci.yml")}\n`).keys()]).toEqual([
      ".github/workflows/task.yml",
      ".github/workflows/ci.yml",
    ]);
  });

  it("holds a renamed workflow as both its files: the old one put back, the new one removed", () => {
    const repo = mkdtempSync(join(tmpdir(), "workflow-rename-"));
    const git = (...a: string[]) =>
      execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
        encoding: "utf8",
        stdio: "pipe",
      });
    mkdirSync(join(repo, ".github/workflows"), { recursive: true });
    writeFileSync(join(repo, ".github/workflows/a.yml"), "on: workflow_dispatch\njobs: {}\n");
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-qm", "main");
    git("checkout", "-qb", "task/1-x");
    git("mv", ".github/workflows/a.yml", ".github/workflows/b.yml");
    git("commit", "-qm", "The run's rename");
    const h = holdOf(git, repo, "main", "HEAD");
    expect(h?.files.sort()).toEqual([".github/workflows/a.yml", ".github/workflows/b.yml"]);
    if (h) hold(git, h, { name: "bot", email: "bot@x" });
    expect(git("diff", "--name-only", "main", "HEAD")).toBe("");
    rmSync(repo, { recursive: true, force: true });
  });

  it("puts a stay's next commits on the hold its clone never had: held again, a fast-forward, never over your commit (#783)", () => {
    const repo = mkdtempSync(join(tmpdir(), "workflow-stay-"));
    const git = (...a: string[]) =>
      execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
        encoding: "utf8",
        stdio: "pipe",
      });
    const by = () => ({ name: "bot", email: "bot@x" });
    const ci = ".github/workflows/ci.yml";
    const put = (f: string, text: string) => {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      writeFileSync(join(repo, f), text);
    };
    put(ci, "on: workflow_dispatch\n");
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-qm", "main");
    // The run's change, with a workflow line, pushed: `gh` stands for the branch on GitHub, the
    // hold on top of it.
    git("checkout", "-qb", "task/1-x");
    put(ci, "on: workflow_dispatch\n# the run's\n");
    put("change.txt", "x\n");
    git("add", "-A");
    git("commit", "-qm", "The change");
    git("checkout", "-qb", "gh");
    const first = holdOf(git, repo, "main", "gh");
    if (first) hold(git, first, by());
    expect(git("log", "-1", "--format=%s").trim()).toBe(HOLD_COMMIT);
    // The stay's next turn, in its clone without the hold: a fix that leaves the workflow alone.
    git("checkout", "-q", "task/1-x");
    put("fixed", "x\n");
    git("add", "-A");
    git("commit", "-qm", "Fix what the checks found");
    const turn = git("rev-parse", "HEAD^{tree}");
    // As it was: the old merge-base puts the run's lines back, and the last check refuses it.
    const stale = holdOf(git, repo, "gh", "task/1-x");
    expect(stale).toBeUndefined();
    expect(workflowsMismatch(repo, git("diff", "--name-only", "gh", "task/1-x").split("\n"))).toBe(
      `${ci} would be pushed as the run changed it`,
    );
    // Now: on the hold, with the turn's files; the workflow line held again; a fast-forward.
    expect(ontoHold(git, "gh", "task/1-x", by)).toBe(true);
    expect(git("rev-parse", "HEAD^{tree}")).toBe(turn);
    expect(git("log", "-1", "--format=%s %P").trim()).toMatch(
      new RegExp(`^${ON_HOLD_COMMIT} [0-9a-f]+ ${git("rev-parse", "gh").trim()}$`),
    );
    const again = holdOf(git, repo, "gh", "task/1-x");
    expect(again).toEqual({ files: [ci], at: git("rev-parse", "gh").trim() });
    if (again) hold(git, again, by());
    const left = git("diff", "--name-only", "gh", "task/1-x").trim();
    expect(left).toBe("fixed");
    expect(workflowsMismatch(repo, [left])).toBeUndefined();
    git("merge-base", "--is-ancestor", "gh", "task/1-x");
    expect(ontoHold(git, "gh", "task/1-x", by)).toBe(false);
    // A turn that takes the workflow line out again (#779): nothing left to hold or list.
    git("reset", "-q", "--hard", "HEAD~2");
    put(ci, "on: workflow_dispatch\n");
    git("commit", "-qam", "No workflow change after all");
    expect(ontoHold(git, "gh", "task/1-x", by)).toBe(true);
    expect(holdOf(git, repo, "gh", "task/1-x")).toBeUndefined();
    expect(git("diff", "--name-only", "gh", "task/1-x").trim()).toBe("fixed");
    // Your own commit on the branch on GitHub is never merged over: the push stays refused.
    git("reset", "-q", "--hard", "HEAD~2");
    git("checkout", "-q", "gh");
    put("yours.txt", "x\n");
    git("add", "-A");
    git("commit", "-qm", "Your commit");
    git("checkout", "-q", "task/1-x");
    const head = git("rev-parse", "HEAD");
    expect(ontoHold(git, "gh", "task/1-x", by)).toBe(false);
    expect(git("rev-parse", "HEAD")).toBe(head);
    rmSync(repo, { recursive: true, force: true });
  });

  it("lets through, in ship pr --check, a workflow file you changed on the task's branch on GitHub, left as it is there", () => {
    const root = mkdtempSync(join(tmpdir(), "workflow-yours-"));
    const clone = join(root, "clone");
    const git = (...a: string[]) =>
      execFileSync("git", ["-C", clone, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    const put = (f: string, text: string) => {
      mkdirSync(dirname(join(clone, f)), { recursive: true });
      writeFileSync(join(clone, f), text);
    };
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", join(root, "origin.git")]);
    execFileSync("git", ["clone", "-q", join(root, "origin.git"), clone], { stdio: "pipe" });
    // Shipify's own checkout on main, then the task's branch on GitHub with your step in task.yml.
    const files = ["cli/cli.ts", "intents.json", "executors.json", "stacks/.keep", "CHANGELOG.md"];
    for (const f of files) put(f, "x\n");
    put(".github/workflows/task.yml", "on: push\n");
    git("add", "-A");
    git("commit", "-qm", "main");
    git("push", "-q", "origin", "HEAD:main");
    git("checkout", "-qb", "task/1-x");
    put(".github/workflows/task.yml", "on: push\n# your step\n");
    git("commit", "-qam", "Your step, on GitHub");
    git("push", "-qu", "origin", "task/1-x");
    // The run's own change, on top of it.
    put("CHANGELOG.md", "x\n- A change\n");
    git("commit", "-qam", "The change");
    const task = process.env.SHIPIFY_TASK;
    process.env.SHIPIFY_TASK = "1";
    try {
      expect(prRules(clone)).toBeUndefined();
      // Refused, as each runs before a merge: the run's own edit to it (committed or not), a new
      // workflow file, an action, and your step on a branch with no copy on GitHub.
      const refused = (f: string) =>
        `This workflow change would run before the owner's merge, so the box can't list it for their yes: \`.github/${f}\``;
      put(".github/workflows/task.yml", "on: push\n# your step\n# the run's\n");
      expect(prRules(clone)).toContain(refused("workflows/task.yml"));
      git("checkout", "-q", ".github/workflows/task.yml");
      put(".github/workflows/new.yml", "on: pull_request\n");
      expect(prRules(clone)).toContain(refused("workflows/new.yml"));
      git("add", "-A");
      git("commit", "-qm", "A new workflow");
      expect(prRules(clone)).toContain(refused("workflows/new.yml"));
      git("reset", "-q", "--hard", "HEAD~1");
      put(".github/actions/setup/action.yml", "runs: {}\n");
      expect(prRules(clone)).toContain(refused("actions/setup/action.yml"));
      rmSync(join(clone, ".github/actions"), { recursive: true });
      // One that runs only from main goes through: the box holds it for the owner's yes.
      put(".github/workflows/later.yml", "on:\n  push:\n    branches: [main]\n");
      expect(prRules(clone)).toBeUndefined();
      rmSync(join(clone, ".github/workflows/later.yml"));
      git("branch", "-q", "--unset-upstream");
      expect(prRules(clone)).toContain(refused("workflows/task.yml"));
    } finally {
      if (task === undefined) delete process.env.SHIPIFY_TASK;
      else process.env.SHIPIFY_TASK = task;
    }
  });
});

describe("ship pr --check: what boxes and the Apps run with changes only with its note", () => {
  const setup = readFileSync(join(ROOT, "box/setup.sh"), "utf8");
  const bot = readFileSync(join(ROOT, "cli/commands/bot.ts"), "utf8");

  it("refuses a change to box/setup.sh's commands that keeps its SETUP_VERSION", () => {
    const v = setupVersionOf(setup);
    expect(v).toBeGreaterThanOrEqual(13);
    // Comments and blank lines aren't run: nothing to bump.
    expect(setupRule(setup, `${setup}\n# a comment\n\n`)).toBeUndefined();
    const changed = `${setup}\necho one more step\n`;
    expect(setupRule(setup, changed)).toContain(
      `its SETUP_VERSION is ${v} and main's is ${v}: set it to ${v + 1}`,
    );
    const bumped = changed.replace(/^SETUP_VERSION=\d+$/m, `SETUP_VERSION=${v + 1}`);
    expect(setupRule(setup, bumped)).toBeUndefined();
    // Main moved past the branch's bump (a sibling's merged first): one more.
    const ahead = setup.replace(/^SETUP_VERSION=\d+$/m, `SETUP_VERSION=${v + 1}`);
    expect(setupRule(ahead, bumped)).toContain(`set it to ${v + 2}`);
    // A new script, or one taken out, has no box behind it.
    expect(setupRule(undefined, setup)).toBeUndefined();
  });

  it("refuses a change to the Apps' permissions without an Action needed note", () => {
    const more = bot.replace(/^ {2}statuses: "read",$/m, '  statuses: "write",');
    expect(more).not.toBe(bot);
    const log = (lines: string) => `# Changelog\n\n## [Unreleased]\n\n${lines}\n\n## [0.1.0]\n`;
    expect(permissionsRule(bot, more, log("- A fix."))).toContain("Action needed once");
    // An older version's note doesn't count.
    expect(
      permissionsRule(bot, more, `${log("- A fix.")}\n- **Action needed once:** old.\n`),
    ).toContain("Action needed once");
    expect(
      permissionsRule(bot, more, log("- **Action needed once:** set Statuses to Read and write.")),
    ).toBeUndefined();
    // The repos App's are the same; the rest of bot.ts isn't a permission.
    const repos = bot.replace(/^ {2}issues: "read",$/m, '  issues: "write",');
    expect(repos).not.toBe(bot);
    expect(permissionsRule(bot, repos, log("- A fix."))).toContain("Action needed once");
    expect(permissionsRule(bot, `${bot}\n// a note\n`, log("- A fix."))).toBeUndefined();
  });
});

describe("each project's pipeline (ADR 0048: the stack's ship.yml)", () => {
  const pipeline = readFileSync(
    join(ROOT, "stacks/_base/files/.github/workflows/ship.yml"),
    "utf8",
  );
  it("is its own: it calls no other repo's workflow, and hands no secret out", () => {
    expect(pipeline).not.toMatch(/uses:\s*[\w.-]+\/[\w.-]+\/\.github\/workflows\//);
    expect(pipeline).not.toContain("secrets: inherit");
    expect(pipeline).not.toContain("workflow_call");
    // Nothing a machine's settings would render differently: the workflow rule's check is the same
    // on a box and on the PC.
    expect(pipeline).not.toMatch(/\{\{[A-Z_]+\}\}|#if /);
  });
  it("uses every anchor it defines (actionlint fails on one that isn't)", () => {
    // A YAML anchor: after "- " or ": ", never a shell redirect (2>&1).
    for (const [, name] of pipeline.matchAll(/(?:- |: )&([A-Za-z_][\w-]*)/g))
      expect(pipeline, `anchor ${name}`).toContain(`*${name}`);
  });
  it("runs every commit on main and production, docs too (each gets its mark); a PR of docs runs nothing", () => {
    const on = (parse(pipeline) as { on: Record<string, Record<string, unknown>> }).on;
    expect(on.pull_request?.["paths-ignore"]).toEqual(["docs/**", "**/*.md"]);
    expect(on.push).toEqual({ branches: ["main", "production"] });
    expect(pipeline).not.toMatch(/^ {2}(merged|redeploy):/m);
  });
  it("lets a bot push a staging app's release to main (ship release), and nothing more", () => {
    const steps = (parse(pipeline) as { jobs: Record<string, Job> }).jobs.main?.steps ?? [];
    const script = steps.find((st) => st.name?.startsWith("Only the owner's merges"))?.run ?? "";
    const repo = mkdtempSync(join(tmpdir(), "bot-push-"));
    const git = (...a: string[]) =>
      execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], {
        encoding: "utf8",
      }).trim();
    const put = (f: string, text: string) => {
      mkdirSync(dirname(join(repo, f)), { recursive: true });
      writeFileSync(join(repo, f), text);
    };
    const json = (v: object) => `${JSON.stringify(v, null, 2)}\n`;
    git("init", "-q");
    put("shipify.json", json({ id: "a", version: "0.1.0", staging: true }));
    put("package.json", json({ name: "a", version: "0.1.0", private: true }));
    put("CHANGELOG.md", "# Changelog\n");
    put("docs/changes/0001-x.md", "released: null\n");
    put("src/a.ts", "1\n");
    git("add", "-A");
    git("commit", "-qm", "base");
    const before = git("rev-parse", "HEAD");
    const push = (change: () => void) => {
      git("reset", "-q", "--hard", before);
      change();
      git("add", "-A");
      git("commit", "-qm", "push");
      const env = { ACTOR: "app[bot]", BEFORE: before, STAGING: "true", GITHUB_REF_NAME: "main" };
      const r = spawnSync("bash", ["-eo", "pipefail", "-c", script], {
        cwd: repo,
        encoding: "utf8",
        env: { ...process.env, ...env, GITHUB_SHA: git("rev-parse", "HEAD") },
      });
      return `${r.status} ${r.stdout}${r.stderr}`;
    };
    // versionApp's files: both versions (package.json by make version), the changelog, the stamp.
    const release = () => {
      put("shipify.json", json({ id: "a", version: "0.2.0", staging: true }));
      put("package.json", json({ name: "a", version: "0.2.0", private: true }));
      put("CHANGELOG.md", "# Changelog\n\n## [0.2.0]\n");
      put("docs/changes/0001-x.md", "released: 0.2.0\n");
    };
    expect(push(release)).toMatch(/^0 /);
    expect(push(() => (release(), put("src/a.ts", "2\n")))).toMatch(/^1 /);
    expect(
      push(() => (release(), put("package.json", json({ name: "a", version: "0.2.0" })))),
    ).toMatch(/^1 /);
    // A file moved into the change docs leaves its old place: code gone, so it's refused.
    expect(push(() => (release(), git("mv", "src/a.ts", "docs/changes/0002-y.md")))).toMatch(/^1 /);
  });
  const s = /- name: Preview \(main's make preview-from[\s\S]*?\n {6}- /.exec(pipeline)?.[0] ?? "";
  it("gives an app with runtime keys no preview, and the rest only their deploy keys", () => {
    expect(s).toContain("(.secrets.runtime // []) | length");
    expect(s).toContain("exit 0");
    expect(s).toContain("($m[0].secrets.deploy // []) as $k");
    expect(s).not.toContain("secrets.runtime // [])) as $k");
  });
});

describe("plan's repos: what a work run's agent may read (ADR 0035, ADR 0044)", () => {
  const snap = {
    projects: ["links", "spotter"],
    repos: [
      { name: "links", repo: "o/links", sizeKB: 1, project: true, branch: "main" },
      { name: "spotter", repo: "o/spotter", sizeKB: 1, project: true, branch: "main" },
      { name: "My.Notes", repo: "o/My.Notes", sizeKB: 1, project: false, branch: "main" },
    ],
  } as unknown as Snapshot;
  const thinking = (profile: "work" | "talk" | "read", project?: string, reads?: unknown[]) =>
    ({
      do: "think",
      think: { profile, ...(project ? { project } : {}), ...(reads ? { reads } : {}) },
    }) as unknown as Plan;
  const saved = process.env.GITHUB_REPOSITORY;

  it("its project and Shipify for a work run; every repo (empty) for the rest", () => {
    process.env.GITHUB_REPOSITORY = "o/shipify";
    try {
      expect(agentRepos(snap, thinking("work", "links"))).toBe("links,shipify");
      expect(agentRepos(snap, thinking("work", "shipify"))).toBe("shipify");
      // A new project isn't on GitHub before its repo is made.
      expect(agentRepos(snap, thinking("work", "fresh"))).toBe("");
      expect(agentRepos(snap, thinking("talk"))).toBe("");
      expect(agentRepos(snap, { do: "nothing", why: "x" })).toBe("");
      // Another of your repos: its own name, dots and capitals kept.
      expect(agentRepos(snap, thinking("work", "My.Notes"))).toBe("My.Notes,shipify");
      // A read run: the key stays with the box, for the task and your repos it reads.
      const reads = [
        { name: "spotter", repo: "o/spotter", mine: true },
        { name: "acme/x", repo: "acme/x", mine: false },
      ];
      expect(agentRepos(snap, thinking("read", undefined, reads))).toBe("spotter,shipify");
      expect(agentRepos(snap, thinking("read", undefined, [reads[1]]))).toBe("shipify");
      // A change run that reads one of your repos clones it with the same key (ADR 0044).
      expect(agentRepos(snap, thinking("work", "links", [reads[0]]))).toBe("links,spotter,shipify");
    } finally {
      if (saved === undefined) delete process.env.GITHUB_REPOSITORY;
      else process.env.GITHUB_REPOSITORY = saved;
    }
  });
});
