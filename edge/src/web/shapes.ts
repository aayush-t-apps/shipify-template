// The web chat's answers (ADR 0036, "How the parts talk"): one shape per route, checked as it leaves
// the edge, so the page (edge/public/admin/chat/) reads one format. Every error is `{ error, fix }`:
// what happened and what to do, never a status code to show.
import { z } from "zod";
import { PICK } from "../../../cli/contracts/index.ts";
import { FILE_REF } from "../env.ts";
import { DOC_KINDS } from "./docs.ts";

const iso = z.string().max(40);
const url = z.string().max(2_000);

/**
 * A task's state, as one word the page shows as a mark. `waiting`: open, no run, and blocked by a
 * task still open (ADR 0066); not the `waiting` label, which is an errand's.
 */
export const STATES = ["needs-you", "working", "stuck", "waiting", "open", "closed"] as const;
/** Where a task started: "github", "repeat", "recipe", or the chat channel's id it came through. */
const origin = z.string().regex(/^[a-z][a-z0-9-]{0,30}$/);

export const Box = z.object({
  name: z.string(),
  online: z.boolean(),
  slots: z.number(),
  busy: z.number(),
});

export const Row = z.object({
  n: z.number(),
  title: z.string(),
  state: z.enum(STATES),
  from: origin,
  updated: iso,
  url,
  /** A run stays on it, for your next words (ADR 0057). */
  staying: z.literal(true).optional(),
  /** Its labels other than those the row already says (the list filters by them). */
  labels: z.array(z.string()).optional(),
  /** A split task's parts (ADR 0066): closed of all, from GitHub's own count. */
  parts: z.object({ done: z.number(), total: z.number() }).optional(),
  /** A part's parent, or a chat's project, from its body's first line `Part of #<n>`. */
  parent: z.number().optional(),
  /** A project you made (ADR 0069): its name, and how many chats it has. */
  project: z.object({ name: z.string(), chats: z.number() }).optional(),
});

/** A part of a split task, as its parent's Plan card shows it (ADR 0066). */
export const Part = z.object({
  n: z.number(),
  title: z.string(),
  state: z.enum(STATES),
  /** Closed as not planned: not done, so what waits for it waits. */
  dropped: z.literal(true).optional(),
  /** Open, never ran, every blocker closed as completed: `go` starts it. */
  ready: z.literal(true).optional(),
  /** What it waits for: its blockers not closed as completed. */
  after: z.array(z.number()).optional(),
  /** The open PR that closes it. */
  pr: z.object({ n: z.number(), url }).optional(),
});

export const Running = z.object({
  n: z.number(),
  title: z.string(),
  since: iso,
  /** The live log. */
  url,
  queued: z.boolean(),
});

/**
 * Where runs go while no box is online (ADR 0083): `on`, GitHub's machines take them; `asked`, the
 * switch to them is on its way (Shipify asked for it in the last 10 minutes). None: they wait.
 */
export const Backup = z.enum(["on", "asked"]);

export const List = z.object({
  v: z.literal(1),
  version: z.string(),
  boxes: z.array(Box),
  /** Where runs go while no box is online (`Backup`). Not in a guest's. */
  backup: Backup.optional(),
  running: z.array(Running),
  tasks: z.array(Row),
  /** Open tasks (the default), or the closed ones (`?closed=1`), which carry only their tasks. */
  closed: z.boolean(),
  /** Which page of the list this is (`?page=`): older pages carry only their tasks. */
  page: z.number().int().min(1),
  /** Whether there's an older page. */
  more: z.boolean(),
  /** GitHub couldn't be read just now: this is the last good answer (the page retries). */
  stale: z.literal(true).optional(),
});

/** A file in a message: shown by the edge when it keeps it (`src`), else its name alone. */
export const FileSeen = z.object({
  name: z.string(),
  type: z.string().optional(),
  size: z.number().optional(),
  /** The edge's own address for it: one it keeps (as long as its chat), or a chat's (Telegram's). */
  src: z.string().optional(),
  /**
   * A run's file of yours, backed up on `shipify-files` (ADR 0071): where its chip links once the
   * kept copy has gone (**Archived**).
   */
  backup: url.optional(),
});

export const ReplySeen = z.object({
  kind: z.string(),
  state: z.string(),
  brief: z.string().optional(),
  /** The run in numbers (its reply line's `run`), for the task's totals. */
  run: z
    .object({
      secs: z.number(),
      tokens: z.number().optional(),
      usd: z.number().optional(),
      plan: z.boolean().optional(),
      model: z.string().optional(),
    })
    .optional(),
  question: z.string().optional(),
  /** Short answers to the question, shown as buttons. */
  choices: z.array(z.string()).optional(),
  links: z.array(z.tuple([z.string(), z.string()])),
  /** Its buttons, as every chat has them (contracts' replyButtons): each sends its words. */
  buttons: z.array(z.object({ label: z.string(), words: z.string() })),
});

export const Msg = z.object({
  /** The comment's id, or 0 for the task's own words. */
  id: z.number(),
  who: z.enum(["you", "shipify", "other"]),
  name: z.string(),
  at: iso,
  /** GitHub's rendering, cleaned (clean.ts). */
  html: z.string(),
  /** The words as written, hidden lines left out: for Copy and Download. */
  md: z.string(),
  /** Its run's details, folded on GitHub: shown under its run line. */
  details: z.string().optional(),
  reply: ReplySeen.optional(),
  files: z.array(FileSeen),
  /** A `use …` line it starts with. */
  use: z.string().optional(),
  /** Your words a run has read (its 👀 on them). */
  read: z.literal(true).optional(),
  /**
   * Your words that start no run (task.yml): a project's own (ADR 0069), and any on a PR, the
   * status task, a notebook or a Library page. The page shows no "Starting…" for them.
   */
  norun: z.literal(true).optional(),
  /**
   * A button's word (ADR 0069: Close, Reopen, Stop the run, Stop repeating): the page draws nothing
   * for it, and counts it as yours (a run it starts, your Stop).
   */
  tap: z.literal(true).optional(),
  url,
});

export const Thread = z.object({
  v: z.literal(1),
  task: z.object({
    n: z.number(),
    title: z.string(),
    state: z.enum(STATES),
    from: origin,
    open: z.boolean(),
    /** When it closed: the thread's faint "Closed" line, for a close from a button (ADR 0069). */
    closed: iso.optional(),
    /** Closed, and your last words carry it on: the run they start opens it again. */
    wakes: z.literal(true).optional(),
    repeats: z.boolean(),
    /** A run stays on it, for your next words (ADR 0057). */
    staying: z.literal(true).optional(),
    url,
    /** What its runs think with: its status comment's choice, or a `use …` said since. None is Auto. */
    model: z.string().optional(),
    /** Its PRs, each opened on GitHub, with its state as its status last saw it ("" for none). */
    prs: z.array(z.object({ n: z.number(), url, state: z.string() })),
    /** A run going now: since when, and its log. */
    running: Running.optional(),
    /** A part's parent (ADR 0066). */
    parent: z.number().optional(),
    /** A split task after your `go`: a part's merge starts the next. */
    started: z.literal(true).optional(),
    /** A split task's parts, in order: its Plan card. None when GitHub's read failed. */
    plan: z.array(Part).max(100).optional(),
    /** A joined split (ADR 0085): its parts run and the join waits, or the join run started. */
    join: z.enum(["waits", "ran"]).optional(),
    /**
     * A project you made (ADR 0069): its chats (no Plan card) and its pages; its main page's Now,
     * and its one next step (ADR 0070).
     */
    project: z
      .object({
        name: z.string(),
        chats: z.array(Part).max(100),
        /**
         * Its docs (ADR 0071: its Docs tab), each with its short name ("Research"), its size and
         * when it changed; its Inbox, how many finds wait.
         */
        pages: z.array(
          z.object({
            n: z.number(),
            topic: z.string(),
            name: z.string(),
            first: z.string(),
            size: z.number(),
            updated: iso,
            waiting: z.number().optional(),
            url,
          }),
        ),
        now: z.array(z.string()).max(6).optional(),
        /** Its one next step, from counts (reads.ts `nextStep`); closed, what stays and Reopen. */
        step: z.string(),
        /** Open, what Close asks first (ADR 0069): its open chats, and what stays and goes. */
        ask: z.string().optional(),
      })
      .optional(),
    /** Its Progress (ADR 0069): the last run's handoff, as cleaned HTML. Only in a task's newest
     * view, not an older page or a PR's. */
    progress: z.string().optional(),
    /**
     * A doc (ADR 0071: a notebook or Library page): its short name, its project's, and when it
     * last changed, which a save sends back (`…/api/edit`).
     */
    doc: z
      .object({
        name: z.string(),
        project: z.string().optional(),
        /** Its project's number, open or closed: the doc opens over its Docs. */
        of: z.number().optional(),
        /** Its project is closed (task #744): read-only, with no Edit, until it opens again. */
        shut: z.literal(true).optional(),
        updated: iso,
      })
      .optional(),
  }),
  messages: z.array(Msg),
  /** Older messages left out: GitHub's pages of 100, and `page` is the one here (?page= reads one). */
  earlier: z.boolean(),
  page: z.number().int().min(1).optional(),
  /** Whether the task takes words from the chat (yours, not a PR, the status task, a page…). */
  writable: z.boolean(),
  /** GitHub couldn't be read just now: this is the last good answer (the page retries). */
  stale: z.literal(true).optional(),
});

export const Menu = z.object({
  v: z.literal(1),
  /** The agents a `use` line may name, each with its models and Auto; a chip when there's two. */
  agents: z.array(
    z.object({
      id: z.string(),
      /** Its name for people (executors.json's `name`: OpenCode), when it isn't its id's. */
      name: z.string().optional(),
      /** Its gateway (executors.json's `gateways`), when its models come through one. */
      gateway: z.string().optional(),
      /** The agent this is through another gateway (pi-vercel: pi): the picker shows it under its tab. */
      of: z.string().optional(),
      /** Its gateway's name for people ("Vercel"): the tab's word, and its gateway's in the row. */
      via: z.string().optional(),
      /** Its efforts: a model its gateway has that isn't listed takes them (the chip's search). */
      efforts: z.array(z.string()),
      models: z.array(
        z.object({ id: z.string(), efforts: z.array(z.string()), about: z.string().optional() }),
      ),
      auto: z.object({ model: z.string(), effort: z.string() }),
    }),
  ),
  /** The default agent's models and Auto. */
  models: z.array(
    z.object({ id: z.string(), efforts: z.array(z.string()), about: z.string().optional() }),
  ),
  auto: z.object({ model: z.string(), effort: z.string() }),
  /** What "Change a repo" offers, and the kinds a title names (ADR 0047): Shipify's own account's
   * repos, as the record keeps them. */
  repos: z.array(z.string()),
  /** Those of them Shipify built (a shipify.json): a project's page links its spec and decisions. */
  projects: z.array(z.string()),
  /** The apps the watch looks at, from the same record: a project's page says if it's up. */
  apps: z.array(z.object({ id: z.string(), url, failing: z.boolean(), paused: z.boolean() })),
  commands: z.array(z.tuple([z.string(), z.string()])),
  files: z.object({ on: z.boolean(), most: z.number(), bytes: z.number() }),
  /** Notifications (ADR 0050), when notify answers (ADR 0082): the key to subscribe with. */
  notifications: z.object({ key: z.string() }).optional(),
  /** The most characters a message may have (SendBody's words). */
  chars: z.number(),
  /** The Repeat form's choices, as `4-repeat.yml` has them (forms.ts). */
  repeat: z.object({
    kinds: z.array(z.string()),
    /** The Model choices: the words sent, and how each reads ("pi-vercel", "Pi · Vercel"). */
    models: z.array(z.object({ words: z.string(), label: z.string() })),
    when: z.string(),
    /** The owner's time zone, as a repeat's times are said: "IST". */
    zone: z.string(),
  }),
  version: z.string(),
  /**
   * At the guests' door (ADR 0071): who the guest is. The page shows their own Desk with the Guest
   * tag, and none of yours (Library, Apps, Repeats, Setup, run details): `yours`, the screens it
   * never opens for them (the contract's GUEST_RULES).
   */
  guest: z.object({ name: z.string(), yours: z.array(z.string()) }).optional(),
});

/** A search of an agent's gateway for models (`…/api/models?agent=&q=`), each as `use` takes it. */
/** Models an agent's gateway has (`…/api/models`), each with what the gateway says of it. */
export const Models = z.object({
  v: z.literal(1),
  models: z.array(
    z.object({
      id: z.string(),
      name: z.string().optional(),
      maker: z.string().optional(),
      price: z.tuple([z.number(), z.number()]).optional(),
      context: z.number().optional(),
      output: z.number().optional(),
      can: z.array(z.enum(["tools", "reasoning", "images"])).optional(),
      efforts: z.array(z.string()).optional(),
    }),
  ),
});

export const Repeats = z.object({
  v: z.literal(1),
  repeats: z.array(
    z.object({
      n: z.number(),
      title: z.string(),
      open: z.boolean(),
      every: z.string().optional(),
      next: iso.optional(),
      url,
    }),
  ),
  /** Errands (ADR 0054): tasks labelled `waiting`, each with what it waits for and its next look. */
  waiting: z
    .array(
      z.object({
        n: z.number(),
        title: z.string(),
        every: z.string().optional(),
        next: iso.optional(),
        url,
      }),
    )
    .optional(),
  recipes: z.array(
    z.object({
      name: z.string(),
      task: z.number().optional(),
      every: z.string().optional(),
      next: iso.optional(),
      paused: z.boolean(),
      url,
    }),
  ),
});

export const Notebook = z.object({
  v: z.literal(1),
  /** The pages every run reads, each with its number: it opens in the pane, with Edit (ADR 0071). */
  pages: z.array(
    z.object({
      n: z.number().optional(),
      topic: z.string(),
      first: z.string(),
      lines: z.number(),
      url,
    }),
  ),
  /**
   * The Library's pages (ADR 0069), newest first: each with its number, its short name (ADR 0071),
   * and its project.
   */
  library: z
    .array(
      z.object({
        n: z.number(),
        topic: z.string(),
        name: z.string(),
        first: z.string(),
        lines: z.number(),
        url,
        project: z.string().optional(),
      }),
    )
    .optional(),
  /** Your projects, open and closed (ADR 0069), the newest first: each by its number and name. */
  projects: z
    .array(z.object({ n: z.number(), name: z.string(), open: z.boolean(), closed: iso.optional() }))
    .optional(),
});

/**
 * Find by meaning (ADR 0070): GitHub's hybrid search's chats, projects and pages, the best first;
 * `words` when GitHub searched by words instead (its limit, or it answered so).
 */
export const Found = z.object({
  v: z.literal(1),
  words: z.literal(true).optional(),
  items: z
    .array(
      z.object({
        n: z.number(),
        title: z.string(),
        kind: z.enum(["chat", "project", "page"]),
        open: z.boolean(),
      }),
    )
    .max(10),
});

/** The files kept, newest first, each with its chat when it has one; the count and bytes of all. */
export const Files = z.object({
  v: z.literal(1),
  count: z.number(),
  bytes: z.number(),
  /** The chat each file's task is under, by number (a project, closed ones too: ADR 0069). */
  parents: z.record(z.string(), z.number()).optional(),
  files: z.array(
    z.object({
      ref: z.string(),
      name: z.string(),
      type: z.string(),
      size: z.number(),
      task: z.number().optional(),
      by: z.enum(["you", "run"]),
      at: iso,
      src: z.string(),
    }),
  ),
});

/**
 * A kept file, for the doc pane (`…/api/doc/<ref>`, ADR 0065): what it is, and its words to show.
 * Markdown comes as GitHub's rendering, cleaned; a CSV as rows; other text as text; a PDF or a
 * picture shows from the file itself. `cut`: only its start is here (Download has it all).
 */
export const Doc = z.object({
  v: z.literal(1),
  ref: z.string(),
  name: z.string(),
  type: z.string(),
  size: z.number(),
  kind: z.enum(DOC_KINDS),
  html: z.string().optional(),
  text: z.string().optional(),
  rows: z.array(z.array(z.string())).optional(),
  cut: z.literal(true).optional(),
});

/**
 * A device kept for notifications, for people: a short id (its address's SHA-256, 8 hex
 * characters), its push service ("Google"), and since when.
 */
const DeviceSeen = z.object({ id: z.string(), service: z.string(), since: iso });

export const Setup = z.object({
  v: z.literal(1),
  door: z.object({
    closed: z.boolean(),
    version: z.string(),
    commit: z.string(),
    repo: z.string(),
  }),
  boxes: z.array(
    Box.extend({
      tasks: z.array(z.number()),
      /** What its health says needs a look ("disk: 91% full"), from the status task's record. */
      look: z.array(z.string()),
      /** When its health was last read. */
      at: iso.optional(),
      /** Its web console (Cockpit), reachable from your own devices only. */
      console: url.optional(),
    }),
  ),
  /** Where runs go while no box is online (`Backup`). */
  backup: Backup.optional(),
  /** The watch: when it last looked, when the next repeat is due, and the newest events. */
  watch: z.object({
    last: iso.optional(),
    next: iso.optional(),
    events: z.array(z.object({ at: iso, text: z.string() })),
  }),
  chats: z.array(
    z.object({ id: z.string(), name: z.string(), ready: z.boolean(), people: z.number() }),
  ),
  agents: Menu.shape.agents,
  models: Menu.shape.models,
  /** Each gateway, and since when its key is set (`ship add <gateway>`); none: not set up. */
  gateways: z.array(z.object({ id: z.string(), about: z.string(), since: z.string().optional() })),
  auto: Menu.shape.auto,
  apps: z.array(z.object({ id: z.string(), url, failing: z.boolean(), paused: z.boolean() })),
  tools: z.array(
    z.object({
      id: z.string(),
      about: z.string(),
      look: z.array(z.string()),
      act: z.array(z.string()),
      pre: z.array(z.string()),
    }),
  ),
  keyDates: z.array(z.object({ name: z.string(), date: z.string() })),
  links: z.object({ variables: url, actions: url, issues: url }),
  /** The devices the web chat notifies (ADR 0050), when notify answers (ADR 0082). */
  devices: z.array(DeviceSeen).optional(),
  /**
   * Setup → Guests (ADR 0071): on once the guests' Access audience is saved; the link to send; each
   * guest with their chats, their files' size and when they were last in. None: no file store.
   */
  guests: z
    .object({
      on: z.boolean(),
      link: z.string(),
      list: z.array(
        z.object({
          id: z.string(),
          email: z.string(),
          name: z.string(),
          added: iso,
          seen: iso.optional(),
          chats: z.number(),
          bytes: z.number(),
        }),
      ),
    })
    .optional(),
  /**
   * Setup → Personality (ADR 0078): the presets, your page's words now (none: the Default), which
   * preset they are (`custom`: your own words), and the page's link.
   */
  personality: z
    .object({
      presets: z.array(z.object({ id: z.string(), name: z.string(), words: z.string() })),
      preset: z.string(),
      words: z.string(),
      url: z.string().optional(),
    })
    .optional(),
});

/** A change to Setup → Guests (`…/api/guests`): a guest added or removed. */
export const GuestsBody = z.union([
  z.object({ do: z.literal("add"), email: z.string().max(254), name: z.string().max(80) }).strict(),
  z.object({ do: z.literal("remove"), id: z.string().max(40) }).strict(),
]);

/** The devices kept, after notifications are turned on or off (`…/api/push`). */
export const Devices = z.object({ v: z.literal(1), devices: z.array(DeviceSeen) });

export const Sent = z.object({
  v: z.literal(1),
  /** The door's words: "Got it · #190", or /ping's answer. */
  text: z.string(),
  /** The task your words were written onto; none for an answer at once. */
  task: z.number().optional(),
  /**
   * The door's line after its "Got it" on a task, while no box is online: where your words run
   * (ADR 0083). The page shows it in the thread; the "Got it" itself it says as "Sent · #190".
   */
  note: z.string().optional(),
});

export const Uploaded = z.object({
  v: z.literal(1),
  ref: z.string(),
  name: z.string(),
  type: z.string(),
  size: z.number(),
});

export const Problem = z.object({ error: z.string(), fix: z.string() });

export type List = z.infer<typeof List>;
export type Row = z.infer<typeof Row>;
export type Part = z.infer<typeof Part>;
export type Running = z.infer<typeof Running>;
export type Thread = z.infer<typeof Thread>;
export type Msg = z.infer<typeof Msg>;
export type FileSeen = z.infer<typeof FileSeen>;
export type Menu = z.infer<typeof Menu>;
export type Repeats = z.infer<typeof Repeats>;
export type Notebook = z.infer<typeof Notebook>;
export type Found = z.infer<typeof Found>;
export type Files = z.infer<typeof Files>;
export type Doc = z.infer<typeof Doc>;
export type Setup = z.infer<typeof Setup>;
export type Devices = z.infer<typeof Devices>;
export type Sent = z.infer<typeof Sent>;
export type Uploaded = z.infer<typeof Uploaded>;
export type State = (typeof STATES)[number];
export type Origin = string;

/** The most characters a message from the page may have: well inside GitHub's 65,536 a comment. */
export const MOST_CHARS = 16_000;

/** A send: what the page posts to `…/api/send`. */
/**
 * Notifications on this device, or off (`…/api/push`): the browser's subscription to keep, or the
 * address of one to drop (notify checks each, ADR 0082).
 */
export const PushBody = z.union([
  z.object({ on: z.unknown() }).strict(),
  z.object({ off: z.string().max(2_000) }).strict(),
]);

export const SendBody = z.object({
  /** Made once by the page for this message: a retry or a second tab is written once. */
  id: z.string().regex(/^[\w-]{8,64}$/),
  task: z.number().int().positive().optional(),
  words: z.string().max(MOST_CHARS),
  /** A pick, as a `use` line says it (contracts' PICK). */
  use: z.string().max(140).regex(PICK).optional(),
  /** Sent by a button (Close, Reopen, Stop the run, Stop repeating): no message in the thread (ADR 0069). */
  button: z.literal(true).optional(),
  /** A new chat in this project (ADR 0069, **New chat here**): the project's issue number. */
  under: z.number().int().positive().optional(),
  files: z
    .array(
      z.object({
        // Yours, or a run's (the doc pane's Ask about this): any the store keeps.
        ref: z.string().regex(FILE_REF),
        name: z.string().min(1).max(200),
        type: z.string().max(120),
        size: z.number().int().nonnegative(),
      }),
    )
    .max(5)
    .default([]),
});
export type SendBody = z.infer<typeof SendBody>;

/**
 * A doc's Edit (ADR 0071, `…/api/edit`): its number, your words, and when it changed as you read
 * it (its thread's `doc.updated`). Words past 60,000 characters are refused, and said (edit.ts).
 */
export const EditBody = z
  .object({
    n: z.number().int().positive(),
    words: z.string().max(200_000),
    updated: iso,
  })
  .strict();
/** A doc saved: its new time, for the next save. */
export const Edited = z.object({ v: z.literal(1), n: z.number(), updated: iso });

/** **Move to project** (ADR 0069): a chat, and the project it goes in (`…/api/move`). */
export const MoveBody = z
  .object({ task: z.number().int().positive(), project: z.number().int().positive() })
  .strict();
