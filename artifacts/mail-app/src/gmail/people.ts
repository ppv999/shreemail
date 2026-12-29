import type { Message } from "./message.ts";

export function person(text: string) {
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
  (header.match(/(?:"(?:\\.|[^"\\])*"|[^",])+/g) ?? []).map(person);

/** The person wrote it, and it isn't a note to themselves in the inbox. */
export const written = (m: Pick<Message, "labels">) =>
  m.labels.includes("SENT") && !m.labels.includes("INBOX");

export const sender = (m: Pick<Message, "from">) => person(m.from).name;

export const senderAddress = (m: Pick<Message, "from">) => {
  const found = people(m.from).find((one) => one.address.includes("@"));
  return found?.address ?? "";
};

/** Who a row is about: the sender, or whoever the person wrote to. */
export const who = (m: Pick<Message, "labels" | "from" | "to">) =>
  m.labels.includes("DRAFT")
    ? m.to
      ? `To: ${people(m.to)
          .map((one) => one.name)
          .join(", ")}`
      : "Draft"
    : written(m)
      ? `To: ${people(m.to)
          .map((one) => one.name)
          .join(", ")}`
      : sender(m);

/** Where an answer goes. After a sent message, on to the same person. */
export const answerTo = (m: Pick<Message, "labels" | "to" | "reply">) =>
  people(written(m) ? m.to : m.reply).find((one) => one.address.includes("@"))
    ?.address ?? "";

/**
 * Recipients for Reply all: From (or Reply-To) in To; the other To and Cc
 * addresses in Cc, without the person's own address and duplicates.
 */
export function replyAllTo(
  m: Pick<Message, "labels" | "to" | "cc" | "reply">,
  self = "",
) {
  const mine = self.trim().toLowerCase();
  const valid = (header: string) =>
    people(header)
      .map((one) => one.address)
      .filter((addr) => addr.includes("@"));
  const seen = new Set<string>();
  const toList: string[] = [];
  const primary = valid(written(m) ? m.to : m.reply);
  for (const addr of primary) {
    const key = addr.toLowerCase();
    if (seen.has(key)) continue;
    // For a sent message with multiple To recipients, drop self if others exist.
    if (written(m) && mine && key === mine && primary.some((a) => a.toLowerCase() !== mine))
      continue;
    seen.add(key);
    toList.push(addr);
  }
  if (mine) seen.add(mine);
  const ccList: string[] = [];
  for (const addr of [...valid(m.to), ...valid(m.cc)]) {
    const key = addr.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ccList.push(addr);
  }
  return { to: toList.join(", "), cc: ccList.join(", ") };
}
