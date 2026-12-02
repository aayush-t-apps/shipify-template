// An alert on the status task: a reply the door copies to your default channels. The watch's runs
// (commands/watch.ts) and the status task's github job (leftovers.ts) say what you'd want to know
// with it.
import { replyLine } from "../../contracts/index.ts";
import { tellDoor } from "../../kernel/door.ts";
import { hash8 } from "../../kernel/keys.ts";
import { replyTo } from "../../kernel/route.ts";
import { defaultChannels } from "../../lib/channels.ts";
import { readPeople } from "../../lib/people.ts";

/**
 * Something you'd want to know on the status task, as a reply the door copies to your default
 * channels (an alert: SHIPIFY_SEND), keyed by its words and the hour so a repeat is written once.
 */
export function alertReply(text: string): string {
  const key = `alert:${hash8(text)}:${new Date().toISOString().slice(0, 13)}`;
  const people = readPeople().people[0];
  const to = replyTo({
    kind: "alert",
    asked: [],
    defaults: defaultChannels(),
    ...(people ? { owner: people } : {}),
  });
  const line = replyLine({
    v: 1,
    kind: "alert",
    state: "Alert",
    title: "Shipify status",
    links: [],
    to,
    key,
  });
  return [line, text].join("\n\n");
}

/** The door told of an alert just posted, so it reaches your chat now (else the watch's notice). */
export async function toYourChats(posted: { issue?: number; comment?: number }) {
  if (posted.issue && posted.comment)
    await tellDoor(posted.issue, posted.comment, []).catch(() => {});
}
