// Storage for Cloudflare apps (ADR 0022): the deploy script finds each KV namespace and D1 database
// by name or makes it, applies the migrations, then deploys with the ids filled in, and a preview
// never touches production's data. Run for real against a fake Cloudflare API and a fake pnpm.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT } from "./helpers.ts";

const SCRIPT = join(ROOT, "stacks/_cloudflare/files/scripts/shipify/cloudflare.mjs");

/** A fake fetch for Cloudflare's API: what exists, and every call, in FAKE_CF (JSON). */
const FAKE_FETCH = `
import { readFileSync, writeFileSync } from "node:fs";
const file = process.env.FAKE_CF;
globalThis.fetch = async (url, init = {}) => {
  const s = JSON.parse(readFileSync(file, "utf8"));
  const u = new URL(url);
  const path = u.pathname.replace(/^\\/client\\/v4\\/accounts\\/[^/]+/, "");
  const method = init.method ?? "GET";
  s.calls.push(method + " " + path + u.search);
  const json = (status, body) => {
    writeFileSync(file, JSON.stringify(s));
    return new Response(JSON.stringify(body), { status });
  };
  if (path === "/storage/kv/namespaces" && method === "GET")
    return json(200, { result: s.kv, result_info: { total_pages: 1 } });
  if (path === "/storage/kv/namespaces" && method === "POST") {
    const title = JSON.parse(init.body).title;
    s.kv.push({ id: "kv-" + s.kv.length, title });
    return json(200, { result: { id: "kv-" + (s.kv.length - 1), title } });
  }
  if (path === "/d1/database" && method === "GET")
    return json(200, { result: s.d1.filter((d) => d.name === u.searchParams.get("name")), result_info: { total_pages: 1 } });
  if (path === "/d1/database" && method === "POST") {
    const name = JSON.parse(init.body).name;
    s.d1.push({ uuid: "db-" + s.d1.length, name });
    return json(200, { result: { uuid: "db-" + (s.d1.length - 1), name } });
  }
  if (path === "/r2/buckets" && method === "GET")
    return json(200, { result: { buckets: s.r2.map((name) => ({ name })) } });
  if (path === "/r2/buckets" && method === "POST") {
    s.r2.push(JSON.parse(init.body).name);
    return json(200, { result: {} });
  }
  if (path.startsWith("/r2/buckets/") && path.endsWith("/lifecycle") && method === "PUT") {
    s.rules[path.split("/")[3]] = JSON.parse(init.body).rules;
    return json(200, { result: {} });
  }
  // Every Worker is there but those the test lists as missing.
  if (path.endsWith("/subdomain"))
    return (s.missing ?? []).some((w) => path === "/workers/scripts/" + w + "/subdomain")
      ? json(404, { errors: [{ code: 10007 }] })
      : json(200, { result: { enabled: true } });
  if (path === "/workers/domains" && method === "GET") return json(200, { result: [] });
  return json(404, { errors: [{ message: "not faked: " + path }] });
};
`;

/** A fake pnpm: it logs `exec wrangler …` and, for --config, the file it was given. */
const FAKE_PNPM = `#!/usr/bin/env node
const { appendFileSync, mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const at = args.indexOf("--config");
const config = at >= 0 ? JSON.parse(readFileSync(args[at + 1], "utf8")) : undefined;
appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args, config, ci: process.env.CI }) + "\\n");
// A dry run's bundle: the Worker as one file, where --outdir says.
const out = args.indexOf("--outdir");
if (out >= 0) {
  mkdirSync(args[out + 1], { recursive: true });
  writeFileSync(args[out + 1] + "/index.js", "export default {};");
}
`;

function app(opts: { staging: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), "ship-storage-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "pnpm"), FAKE_PNPM);
  chmodSync(join(bin, "pnpm"), 0o755);
  writeFileSync(join(dir, "fetch.mjs"), FAKE_FETCH);
  writeFileSync(
    join(dir, "shipify.json"),
    JSON.stringify({ id: "notes", staging: opts.staging, secrets: { runtime: [] } }),
  );
  const storage = (worker: string) =>
    `"kv_namespaces": [{ "binding": "KV" }],\n  "d1_databases": [{ "binding": "DB", "database_name": "${worker}-db" }],\n  "r2_buckets": [{ "binding": "R2", "bucket_name": "${worker}-r2" }],`;
  writeFileSync(
    join(dir, "wrangler.jsonc"),
    `// A D1 and KV app.\n{\n  "name": "notes",\n  ${storage("notes")}\n${
      opts.staging
        ? `  "env": { "staging": { "name": "notes-staging", ${storage("notes-staging")} "vars": {} } },\n`
        : ""
    }  "vars": {}\n}\n`,
  );
  mkdirSync(join(dir, "migrations"));
  writeFileSync(join(dir, "migrations/0001_init.sql"), "CREATE TABLE t (k TEXT);\n");
  const cf = join(dir, "cf.json");
  writeFileSync(cf, JSON.stringify({ kv: [], d1: [], r2: [], rules: {}, calls: [] }));
  const log = join(dir, "wrangler.log");
  writeFileSync(log, "");
  const run = (command: string, env: Record<string, string> = {}) =>
    spawnSync(process.execPath, ["--import", join(dir, "fetch.mjs"), SCRIPT, command], {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_CF: cf,
        FAKE_LOG: log,
        CLOUDFLARE_ACCOUNT_ID: "acct",
        CLOUDFLARE_API_TOKEN: "test-token",
        CF_WORKERS_SUBDOMAIN: "sub",
        SHIPIFY_SHA: "abc1234",
        SHIPIFY_VERSION: "1.0.0",
        SHIPIFY_PR: "7",
        CI: "",
        ...env,
      },
    });
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map(
        (l) =>
          JSON.parse(l) as {
            args: string[];
            config?: {
              kv_namespaces?: unknown[];
              d1_databases?: unknown[];
              env?: { staging?: { kv_namespaces?: unknown[]; d1_databases?: unknown[] } };
            };
            ci?: string;
          },
      );
  const api = () =>
    JSON.parse(readFileSync(cf, "utf8")) as {
      kv: unknown[];
      d1: unknown[];
      r2: string[];
      rules: Record<string, unknown[]>;
      calls: string[];
    };
  return { dir, run, calls, api };
}

describe("storage: the deploy script (ADR 0022)", () => {
  it("makes what's missing, migrates, then deploys with the ids; the next deploy finds them", () => {
    const a = app({ staging: false });
    const r = a.run("deploy");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Made KV namespace notes-kv.");
    expect(r.stdout).toContain("Made D1 database notes-db.");
    const [migrate, deploy] = a.calls();
    expect(migrate?.args.slice(0, 7)).toEqual([
      "exec",
      "wrangler",
      "d1",
      "migrations",
      "apply",
      "DB",
      "--remote",
    ]);
    expect(migrate?.ci).toBe("true");
    expect(deploy?.args.slice(0, 3)).toEqual(["exec", "wrangler", "deploy"]);
    expect(deploy?.config?.kv_namespaces).toEqual([{ binding: "KV", id: "kv-0" }]);
    expect(deploy?.config?.d1_databases).toEqual([
      { binding: "DB", database_name: "notes-db", database_id: "db-0" },
    ]);

    // Again, from a fresh checkout (no ids anywhere): the same ones, none made.
    expect(a.run("deploy").status).toBe(0);
    expect(a.api().kv).toHaveLength(1);
    expect(a.api().d1).toHaveLength(1);
    expect(a.calls().at(-1)?.config?.kv_namespaces).toEqual([{ binding: "KV", id: "kv-0" }]);
  });

  it("gives staging its own, and a preview runs there without new migrations", () => {
    const a = app({ staging: true });
    expect(a.run("deploy", { SHIPIFY_ENV: "staging" }).status).toBe(0);
    expect(a.api().d1).toEqual([{ uuid: "db-0", name: "notes-staging-db" }]);
    expect(a.calls()[0]?.args).toContain("--env");
    const p = a.run("preview");
    expect(p.status, p.stderr).toBe(0);
    const upload = a.calls().at(-1);
    expect(upload?.args.slice(0, 4)).toEqual(["exec", "wrangler", "versions", "upload"]);
    expect(upload?.config?.env?.staging?.d1_databases).toEqual([
      { binding: "DB", database_name: "notes-staging-db", database_id: "db-0" },
    ]);
    expect(a.calls().filter((c) => c.args.includes("migrations"))).toHaveLength(1);
  });

  it("a PR's preview: its own code bundles with no keys or storage; main's uploads it as it is", () => {
    const a = app({ staging: true });
    const w = readFileSync(join(a.dir, "wrangler.jsonc"), "utf8").replace(
      '"name": "notes",',
      '"name": "notes",\n  "main": "src/worker/index.ts",\n  "assets": { "directory": "./dist" },',
    );
    writeFileSync(join(a.dir, "wrangler.jsonc"), w);
    mkdirSync(join(a.dir, "dist"));
    writeFileSync(join(a.dir, "dist/index.html"), "<p>hi</p>");
    // make bundle, in the PR's job: no key, no account, no call to Cloudflare.
    const out = join(a.dir, "bundle");
    const b = a.run("bundle", {
      SHIPIFY_BUNDLE: out,
      CLOUDFLARE_API_TOKEN: "",
      CLOUDFLARE_ACCOUNT_ID: "",
    });
    expect(b.status, b.stderr).toBe(0);
    type Seen = {
      args: string[];
      config?: Record<string, unknown> & { env?: { staging?: Record<string, unknown> } };
    };
    const dry = a.calls().at(-1) as Seen | undefined;
    expect(dry?.args).toEqual(expect.arrayContaining(["deploy", "--dry-run", "--outdir"]));
    for (const c of [dry?.config, dry?.config?.env?.staging]) {
      expect(c?.kv_namespaces).toBeUndefined();
      expect(c?.d1_databases).toBeUndefined();
    }
    expect(a.api().calls).toEqual([]);
    expect(existsSync(join(out, "worker/index.js"))).toBe(true);
    expect(readFileSync(join(out, "assets/index.html"), "utf8")).toBe("<p>hi</p>");
    // make preview-from, in main's checkout on a fresh runner: that bundle, as it is.
    const p = a.run("preview", { SHIPIFY_BUILT: out });
    expect(p.status, p.stderr).toBe(0);
    const up = a.calls().at(-1) as Seen | undefined;
    expect(up?.args).toContain("--no-bundle");
    expect(up?.config?.main).toBe(join(out, "worker/index.js"));
    expect((up?.config?.assets as { directory?: string })?.directory).toBe(join(out, "assets"));
  });

  it("makes no preview for an app that keeps data and has no staging", () => {
    const a = app({ staging: false });
    const p = a.run("preview");
    expect(p.status).toBe(0);
    expect(p.stdout).toContain("No preview: this app keeps data");
    expect(a.calls()).toEqual([]);
  });

  it("applies the migrations locally before make dev and the browser tests", () => {
    const a = app({ staging: false });
    expect(a.run("local").status).toBe(0);
    expect(a.calls().map((c) => c.args)).toEqual([
      ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--local"],
    ]);
    expect(a.api().calls).toEqual([]);
  });
});

describe("storage: R2 (ADR 0067)", () => {
  const lifecycle = (a: ReturnType<typeof app>, text: string) =>
    writeFileSync(join(a.dir, "r2-lifecycle.json"), text);

  it("makes the bucket, then finds it; the rules come from r2-lifecycle.json", () => {
    const a = app({ staging: false });
    lifecycle(a, '{ "tmp/": 7, "exports/": 30 }');
    const r = a.run("deploy");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("Made R2 bucket notes-r2.");
    expect(a.api().r2).toEqual(["notes-r2"]);
    expect(a.api().rules["notes-r2"]).toEqual([
      {
        id: "expire-tmp/",
        enabled: true,
        conditions: { prefix: "tmp/" },
        deleteObjectsTransition: { condition: { type: "Age", maxAge: 7 * 86400 } },
      },
      {
        id: "expire-exports/",
        enabled: true,
        conditions: { prefix: "exports/" },
        deleteObjectsTransition: { condition: { type: "Age", maxAge: 30 * 86400 } },
      },
    ]);
    // A removed line removes its rule; the bucket is found, not made again.
    lifecycle(a, '{ "tmp/": 7 }');
    expect(a.run("deploy").status).toBe(0);
    expect(a.api().r2).toHaveLength(1);
    expect(a.api().rules["notes-r2"]).toHaveLength(1);
  });

  it("leaves the rules alone when there is no r2-lifecycle.json", () => {
    const a = app({ staging: false });
    expect(a.run("deploy").status).toBe(0);
    expect(a.api().rules).toEqual({});
  });

  it.each(["not json", "[]", '{ "": 7 }', '{ "tmp/": 0 }', '{ "tmp/": 1.5 }'])(
    "stops before any change on a bad r2-lifecycle.json: %s",
    (text) => {
      const a = app({ staging: false });
      lifecycle(a, text);
      const r = a.run("deploy");
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("r2-lifecycle.json");
      expect(a.api().r2).toEqual([]);
      expect(a.calls()).toEqual([]);
    },
  );

  it("gives staging its own bucket; a preview makes it but sets no rules", () => {
    const a = app({ staging: true });
    lifecycle(a, '{ "tmp/": 7 }');
    expect(a.run("preview").status).toBe(0); // not deployed: no upload, but the bucket is ready
    expect(a.api().r2).toEqual(["notes-staging-r2"]);
    expect(a.api().rules).toEqual({});
    expect(a.run("deploy", { SHIPIFY_ENV: "staging" }).status).toBe(0);
    expect(a.api().rules["notes-staging-r2"]).toHaveLength(1);
    expect(a.api().r2).not.toContain("notes-r2");
  });

  it("makes no preview for an R2-only app without staging", () => {
    const a = app({ staging: false });
    writeFileSync(
      join(a.dir, "wrangler.jsonc"),
      '{ "name": "notes", "r2_buckets": [{ "binding": "R2", "bucket_name": "notes-r2" }] }',
    );
    const p = a.run("preview");
    expect(p.stdout).toContain("(KV, D1 or R2)");
    expect(a.api().calls).toEqual([]);
  });
});

describe("storage: Durable Objects (ADR 0068)", () => {
  const counter = '"Counter": { "type": "durable-object", "storage": "sqlite" }';
  const bindings =
    '"durable_objects": { "bindings": [{ "name": "COUNTER", "class_name": "Counter" }] }';
  /** A DO app: its classes in `exports` (staging inherits them), and staging's own when given. */
  const objects = (
    a: ReturnType<typeof app>,
    exports: string,
    opts: { staging?: string; extra?: string } = {},
  ) =>
    writeFileSync(
      join(a.dir, "wrangler.jsonc"),
      `{\n  "name": "notes",\n  ${bindings},\n  "exports": { ${exports} },${opts.extra ?? ""}\n  "env": { "staging": { "name": "notes-staging", ${bindings}${
        opts.staging ? `, "exports": { ${opts.staging} }` : ""
      } } },\n  "vars": {}\n}\n`,
    );

  it("deploys with the classes in exports, as wrangler.jsonc has them", () => {
    const a = app({ staging: true });
    objects(
      a,
      `${counter}, "Room": { "type": "durable-object", "state": "created", "storage": "sqlite" }`,
    );
    for (const env of [{}, { SHIPIFY_ENV: "staging" }] as Record<string, string>[]) {
      const r = a.run("deploy", env);
      expect(r.status, r.stderr).toBe(0);
    }
    const deploys = a.calls().filter((c) => c.args[2] === "deploy");
    expect(deploys).toHaveLength(2);
    expect(deploys[1]?.args).toContain("--env");
  });

  it.each([
    ["a deleted class", `${counter}, "Old": { "type": "durable-object", "state": "deleted" }`, {}],
    [
      "a renamed class",
      '"Counter": { "type": "durable-object", "state": "renamed", "renamed_to": "Tally" }',
      {},
    ],
    [
      "a moved class",
      '"Counter": { "type": "durable-object", "state": "transferred", "transferred_to": "other" }',
      {},
    ],
    ["a class with no SQLite", '"Counter": { "type": "durable-object", "storage": "kv" }', {}],
    [
      "migrations",
      counter,
      { extra: '\n  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Counter"] }],' },
    ],
    [
      "staging's own deleted class",
      counter,
      { staging: '"Counter": { "type": "durable-object", "state": "deleted" }' },
    ],
  ])("stops before any change on %s", (_, exports, opts) => {
    const a = app({ staging: true });
    objects(a, exports, opts);
    const r = a.run("deploy");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("ADR 0068");
    expect(a.calls()).toEqual([]);
    expect(a.api().calls).toEqual([]);
  });

  it.each([true, false])("makes no preview, with staging %s", (staging) => {
    const a = app({ staging });
    objects(a, counter);
    const p = a.run("preview");
    expect(p.status, p.stderr).toBe(0);
    expect(p.stdout).toContain("No preview: this app has Durable Objects");
    expect(a.calls()).toEqual([]);
    expect(a.api().calls).toEqual([]);
  });
});

describe("notifications: the notify option (ADR 0082)", () => {
  const binding = (app: string, entrypoint = "Page", props = `{ "app": "${app}" }`) =>
    `"services": [{ "binding": "NOTIFY", "service": "shipify-notify", "entrypoint": "${entrypoint}", "props": ${props} }]`;
  /** An app with notify and no storage: production's binding, and staging's own. */
  const notified = (
    a: ReturnType<typeof app>,
    top = binding("notes"),
    staging = binding("notes-staging"),
  ) =>
    writeFileSync(
      join(a.dir, "wrangler.jsonc"),
      `{\n  "name": "notes",\n  ${top},\n  "env": { "staging": { "name": "notes-staging", ${staging} } },\n  "vars": {}\n}\n`,
    );

  it("deploys each Worker with its binding as itself, and a PR keeps its preview", () => {
    const a = app({ staging: true });
    notified(a);
    for (const env of [{}, { SHIPIFY_ENV: "staging" }] as Record<string, string>[]) {
      const r = a.run("deploy", env);
      expect(r.status, r.stderr).toBe(0);
    }
    expect(a.api().calls).toContain("GET /workers/scripts/shipify-notify/subdomain");
    const p = a.run("preview");
    expect(p.status, p.stderr).toBe(0);
    expect(p.stdout).toContain("url=https://pr-7-notes-staging.sub.workers.dev");
  });

  it.each([
    ["the edge's way in", binding("notes", "Notify"), binding("notes-staging")],
    ["another app's name", binding("other"), binding("notes-staging")],
    ["no app", binding("notes", "Page", "{}"), binding("notes-staging")],
    [
      "more in its props",
      binding("notes", "Page", '{ "app": "notes", "to": "me" }'),
      binding("notes-staging"),
    ],
    ["staging as production", binding("notes"), binding("notes")],
  ])("stops before any change on %s", (_, top, staging) => {
    const a = app({ staging: true });
    notified(a, top, staging);
    for (const command of ["deploy", "preview"]) {
      const r = a.run(command);
      expect(r.status, command).toBe(1);
      expect(r.stderr).toContain("ADR 0082");
    }
    expect(a.calls()).toEqual([]);
  });

  it("stops before any change when notify isn't deployed on the account, and says who deploys it", () => {
    const a = app({ staging: false });
    notified(a);
    const cf = JSON.parse(readFileSync(join(a.dir, "cf.json"), "utf8"));
    writeFileSync(join(a.dir, "cf.json"), JSON.stringify({ ...cf, missing: ["shipify-notify"] }));
    const r = a.run("deploy");
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("notify isn't deployed on this Cloudflare account");
    expect(a.calls()).toEqual([]);
  });
});
