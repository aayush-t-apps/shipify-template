// @ts-check
// Shipify chat: a split task's Plan card (ADR 0066), loaded the first time a task with parts opens.
// Its parts in order under the thread's header, each with its state, project, PR and what it waits
// for, and a joined split's Join last (ADR 0085). It keeps nothing: the plan comes with the thread
// (one read at the edge, kept 60 s).
import { h, icon } from "./compose.js";

/** What the page lends it (app.js `lazy`): its state and a few of its helpers. @type {any} */
let A;
const WORD = {
  "needs-you": "Needs you",
  working: "Working",
  stuck: "Stopped",
  waiting: "Waiting",
  open: "Open",
  closed: "Closed",
};

/** Takes what the page lends, and loads its stylesheet; ready once it has. */
export function init(a) {
  A = a;
  return new Promise((r) =>
    document.head.append(h("link", { rel: "stylesheet", href: "plan.css", onload: r, onerror: r })),
  );
}

/**
 * The card, under the thread's header: Start sends `go #n` on a ready part, Start all ready `go`,
 * Stop `stop`, your words as a reply's buttons send them. Open on a PC, folded on a phone; drawn
 * again only when it changed.
 */
export function plan(v, t) {
  const T = t.task;
  const k = JSON.stringify([T.plan, T.started, T.open, T.join, T.state, t.writable]);
  if (v.pk === k) return;
  v.pk = k;
  const was = v.box.querySelector(".plan");
  const can = T.open && t.writable;
  const send = (w) => (e) => {
    e.currentTarget.disabled = true;
    A.say(T.n, w);
  };
  // A PR opens on GitHub, where its changes and its merge are: the door App reads issues only.
  const pr = (p) => A.ext(p.url, `PR #${p.n}`, ".chip");
  const part = (x) => {
    const P = A.projOf(x);
    const st = x.dropped ? "Dropped" : WORD[x.state];
    const after = x.after && `waits for ${x.after.map((n) => `#${n}`).join(", ")}`;
    return h(
      `li${x.ready ? ".ready" : ""}`,
      h(`i.mark.${x.state}`, { title: st }),
      h("span.pt", A.to(x.n, A.bare(x.title)), A.meta(`#${x.n}`, P && A.named(P), st, after)),
      x.pr && pr(x.pr),
      can && x.ready && A.btn("Start", send(`go #${x.n}`), ".btn.answer"),
    );
  };
  const l = T.plan;
  const closed = l.filter((x) => x.state === "closed").length;
  const fill = h("i");
  fill.style.width = `${(100 * closed) / (l.length || 1)}%`;
  // A joined split (ADR 0085): its join waits for every part, then shows the task's own state.
  const js = T.open ? T.state : "closed";
  const join =
    T.join &&
    h(
      "li",
      h(`i.mark.${closed < l.length ? "waiting" : js}`),
      h(
        "span.pt",
        h("span", "Join"),
        A.meta(closed < l.length ? "waits for every part" : WORD[js]),
      ),
    );
  const stop = (e) => confirm("Start no more parts? The ones that run finish.") && send("stop")(e);
  const acts = h(
    "p.links",
    can && l.some((x) => x.ready) && A.btn("Start all ready", send("go"), ".btn.answer"),
    can && T.started && A.btn("Stop", stop, ".btn"),
  );
  const d = h(
    "details.plan",
    { open: was ? was.open : matchMedia("(min-width: 800px)").matches },
    h(
      "summary",
      icon("down"),
      "Plan",
      h("span.bar", fill),
      h("small", `${closed}/${l.length} closed`),
    ),
    T.join && h("p.hint", "The parts run at the same time, then join into one PR or one answer."),
    acts.children.length > 0 && acts,
    h("ol", l.map(part), join),
  );
  if (was) was.replaceWith(d);
  else v.head.after(d);
}
