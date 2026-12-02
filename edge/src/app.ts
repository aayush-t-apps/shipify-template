// The edge's routes (ADR 0031, ADR 0032): each proving its caller, and nothing else.
//   POST /door/<channel>     your messages from a chat (its adapter's proof: channels/)
//   POST /door/replied       a run's reply to copy to your chats (the run's GitHub OIDC token)
//   GET  /door/file/<ref>    a file you sent the bot, for a run (its OIDC token)
//   GET  /door/guest/<id>    a guest's email and name, for the box's job that makes their drop
//                            (task.yml's OIDC token only, ADR 0073)
//   POST /door/files/forget  closed chats' files deleted, by the weekly clean-up (watch.yml's
//                            OIDC token only, ADR 0069)
//   *    /admin/…            what's private, behind one Cloudflare Access application (path
//                            admin/*), whose token each route checks too (ADR 0036):
//     GET  /admin/status     the status page: read-only (page.ts)
//     *    /admin/chat[/…]   the web chat (web/routes.ts): what you send goes through doorIn as the
//                            `web` channel
//     GET  /admin            sends you to the chat
//   *    /guest[/…]           the guests' door (ADR 0071): the same chat, behind a second Access
//                            application (path guest/*) and your guest list, each route kept to
//                            what is the guest's (the contract's `GUEST_RULES`)
//   GET  /                   the bare address, for everyone: Access's sign-in cookie sends you to
//                            your chat or a guest to theirs, else a page with both ways in (web/home.ts)
//   GET  /draw               the chat's diagram frame: a static page with no data, outside the
//                            sign-in so the chat's sandboxed frame can load it (web/routes.ts)
//   GET  /note/icon.png, /note/badge.png   a notification's pictures, outside the sign-in so a
//                            phone can fetch them after its Access session ends (web/routes.ts)
//   GET  /health             the version and commit deployed, for ci.yml and `ship door check`,
//                            the door App's install as GitHub says it (its reach and
//                            permissions, nothing secret), so the PC can check it without its key,
//                            and whether notify answers (ADR 0082)
// No sign-in in front of the door: each route proves who's calling. Access guards /admin and
// /guest, each with its own application.
// An error never shows its insides.

import { maskSecrets, useTimeZone } from "../../cli/contracts/index.ts";
import pkg from "../../package.json" with { type: "json" };
import { cached } from "./cache.ts";
import { channelOf } from "./channels/index.ts";
import { doorIn } from "./door-in.ts";
import { replied } from "./door-out.ts";
import type { Deps, Env } from "./env.ts";
import { GITHUB_NEEDS, json, logOf, missing, notifyOf, obj } from "./env.ts";
import { fileOut, forgetFiles } from "./files.ts";
import { appJwt, DoorKeyRefused, github } from "./github.ts";
import { guestOut } from "./guests.ts";
import { statusPage } from "./page.ts";
import { zoneOf } from "./settings.ts";
import { home } from "./web/home.ts";
import {
  BASE,
  drawFrame,
  GUEST_BASE,
  NOTE_PICTURES,
  notePicture,
  pdfFrame,
  webChat,
} from "./web/routes.ts";

/** Where /admin sends you: the chat. The bare address `/` is everyone's (web/home.ts). */
export function moved(path: string): string | undefined {
  return path === "/admin" || path === "/admin/" ? `${BASE}/` : undefined;
}

/** The door App's install, as GitHub says it: what it reaches and may do. Kept 10 minutes. */
async function doorFacts(env: Env, deps: Deps) {
  if (missing(env, GITHUB_NEEDS).length) return null;
  try {
    return await cached(
      "health:door",
      10 * 60_000,
      async () => {
        const jwt = await appJwt(
          env.SHIPIFY_DOOR_APP_ID ?? "",
          env.SHIPIFY_DOOR_APP_KEY ?? "",
          deps.now(),
        );
        const res = await deps.fetch(
          `https://api.github.com/app/installations/${encodeURIComponent(env.SHIPIFY_DOOR_INSTALLATION ?? "")}`,
          {
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Bearer ${jwt}`,
              "user-agent": "shipify-edge",
              "x-github-api-version": "2022-11-28",
            },
            signal: AbortSignal.timeout(5_000),
          },
        );
        if (res.status === 401 || res.status === 404) throw new DoorKeyRefused(res.status);
        const inst = obj(await res.json().catch(() => null));
        const repos = await github(env, deps).json<{ repositories?: { name: string }[] }>(
          "GET",
          "installation/repositories?per_page=10",
        );
        return {
          permissions: (obj(inst?.permissions) ?? {}) as Record<string, string>,
          selection: String(inst?.repository_selection ?? ""),
          repos: (repos.repositories ?? []).map((r) => r.name),
        };
      },
      deps.now(),
    );
  } catch (e) {
    return {
      error:
        e instanceof DoorKeyRefused ? "GitHub refused the door App's key" : "GitHub didn't answer",
    };
  }
}

/**
 * Whether notify answers (ADR 0082): `ok` when it gives Shipify's key, else why not. Kept a minute:
 * /health is public, and each check is a call to notify.
 */
async function notifyFact(env: Env, deps: Deps): Promise<string> {
  const notify = notifyOf(env);
  if (!notify) return "not bound";
  return cached(
    "health:notify",
    60_000,
    async () => {
      const r = await notify.key();
      if (!r.ok) throw new Error(r.why);
      return "ok";
    },
    deps.now(),
  ).catch(() => "not answering");
}

/**
 * What /health says: its version (shipify's), the commit deployed, that it's the edge, the App, and
 * whether notify answers (ci.yml waits for both).
 */
export const health = async (env: Env, deps: Deps) => {
  const [door, notify] = await Promise.all([doorFacts(env, deps), notifyFact(env, deps)]);
  return json({
    status: "ok",
    app: "shipify-edge",
    version: pkg.version,
    commit: env.GIT_SHA ?? "dev",
    time: new Date(deps.now()).toISOString(),
    door,
    notify,
  });
};

export async function handle(req: Request, env: Env, deps: Deps): Promise<Response> {
  useTimeZone(zoneOf(env));
  const url = new URL(req.url);
  const path = url.pathname;
  try {
    if (req.method === "GET" && path === "/health") return await health(env, deps);
    if (path === "/admin/status") return await statusPage(req, env, deps);
    if (path === BASE || path.startsWith(`${BASE}/`)) return await webChat(req, env, deps);
    if (path === GUEST_BASE || path.startsWith(`${GUEST_BASE}/`))
      return await webChat(req, env, deps);
    if (path === "/draw/" || path === "/draw/draw.js") return await drawFrame(req, env);
    if (path === "/pdf/" || path === "/pdf/pdf.js") return await pdfFrame(req, env);
    if (NOTE_PICTURES.includes(path)) return await notePicture(req, env);
    const to = moved(path);
    if (to && (req.method === "GET" || req.method === "HEAD"))
      return new Response(null, { status: 302, headers: { location: to } });
    if (path === "/" && (req.method === "GET" || req.method === "HEAD"))
      return await home(req, env, deps);
    if (req.method === "POST" && path === "/door/replied") return await replied(req, env, deps);
    if (req.method === "POST" && path === "/door/files/forget")
      return await forgetFiles(req, env, deps);
    const file = /^\/door\/file\/([^/]{1,600})$/.exec(path);
    if (req.method === "GET" && file?.[1])
      return await fileOut(req, decodeURIComponent(file[1]), env, deps);
    const guest = /^\/door\/guest\/([a-z0-9-]{1,64})$/.exec(path);
    if (req.method === "GET" && guest?.[1]) return await guestOut(req, guest[1], env, deps);
    const chat = /^\/door\/([a-z][a-z0-9-]{0,30})$/.exec(path);
    const ch = chat?.[1] ? channelOf(chat[1]) : undefined;
    if (req.method === "POST" && ch) return await doorIn(req, env, deps, ch);
    return json({ error: "not_found" }, 404);
  } catch (e) {
    logOf(deps, "edge").error("door.in.refused", {
      why: "unexpected",
      path,
      message: maskSecrets(String((e as Error)?.message ?? e)).slice(0, 200),
    });
    return json({ error: "internal_error" }, 500);
  }
}
