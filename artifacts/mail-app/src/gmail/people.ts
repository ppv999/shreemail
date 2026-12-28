import type { Message } from "./client.ts";

function person(text: string) {
  const at = text.lastIndexOf("<");
  const address = text
    .slice(at + 1)
    .replace(/>.*/, "")
    .trim();
  const name = text
    .slice(0, Math.max(0, at))
    .trim()
    .replace(/^"|"$/g, "")
    .replace(/\\(.)/g, "$1");
  return { name: name || address, address };
}

/** Everyone in a header like `"Rao, Asha" <asha@example.com>, v@example.com`. */
const people = (header: string) =>
  (header.slice(0, 2000).match(/(?:"(?:\\.|[^"\\])*"|[^",])+/g) ?? []).map(
    person,
  );

/** The person wrote it, and it isn't a note to themselves in the inbox. */
export const written = (m: Pick<Message, "labels">) =>
  m.labels.includes("SENT") && !m.labels.includes("INBOX");

export const sender = (m: Pick<Message, "from">) => person(m.from).name;

/** Who a row is about: the sender, or whoever the person wrote to. */
export const who = (m: Pick<Message, "labels" | "from" | "to">) =>
  written(m)
    ? `To: ${people(m.to)
        .map((one) => one.name)
        .join(", ")}`
    : sender(m);

/** Where an answer goes. After a sent message, on to the same person. */
export const answerTo = (m: Pick<Message, "labels" | "to" | "reply">) =>
  people(written(m) ? m.to : m.reply).find((one) => one.address.includes("@"))
    ?.address ?? "";
