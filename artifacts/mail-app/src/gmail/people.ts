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
export const people = (header: string) =>
  (header.match(/(?:"(?:\\.|[^"\\])*"|[^",])+/g) ?? []).map(person);

/** The person wrote it, and it isn't a note to themselves in the inbox. */
export const written = (m: Pick<Message, "labels">) =>
  m.labels.includes("SENT") && !m.labels.includes("INBOX");

export const sender = (m: Pick<Message, "from">) => person(m.from).name;

export const senderAddress = (m: Pick<Message, "from">) => {
  const found = people(m.from).find((one) => one.address.includes("@"));
  return found?.address ?? "";
};

type Person = ReturnType<typeof person>;
type NameOf = (address: string) => string | undefined;
/** Whether it came with a name of its own, and not the address once more. */
export const named = ({ name, address }: Person) =>
  name !== address && !name.includes("@");

const shared =
  /^(accounts?|admin|billing|care|contact|enquir(y|ies)|hello|help|hi|hr|info|mail|no-?reply|office|sales|support|team)$/i;
/** The best guess at a name: lisa@ is Lisa, support@emailit.com is Emailit. */
export function guessName(address: string) {
  const at = address.lastIndexOf("@");
  if (at < 1) return address;
  let local = address.slice(0, at).replace(/\+.*/, "");
  if (shared.test(local)) {
    const parts = address.slice(at + 1).split(".");
    // The part before .com, and also before .co.in.
    const short =
      parts.length > 2 &&
      parts.at(-1)!.length === 2 &&
      /^(ac|co|com|edu|gov|net|org)$/i.test(parts.at(-2)!);
    local = parts.at(short ? -3 : -2) ?? local;
  }
  return (
    local
      .split(/[._-]+/)
      .filter(Boolean)
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ") || address
  );
}
const outgoing = (m: Pick<Message, "labels">) =>
  m.labels.includes("DRAFT") || written(m);

/** Who a row is about: the sender, or whoever the person wrote to. */
export const who = (
  m: Pick<Message, "labels" | "from" | "to">,
  nameOf?: NameOf,
) =>
  !outgoing(m)
    ? sender(m)
    : !m.to && m.labels.includes("DRAFT")
      ? "Draft"
      : `To: ${people(m.to)
          .map((one) =>
            named(one)
              ? one.name
              : (nameOf?.(one.address) ?? guessName(one.address)),
          )
          .join(", ")}`;

/** Whom a row is to, with addresses. Nothing for mail from others. */
export const toWhom = (m: Pick<Message, "labels" | "to">) =>
  outgoing(m) ? m.to || undefined : undefined;

/** Addresses the person wrote to that no name is known for. */
export const unnamed = (
  m: Pick<Message, "labels" | "to">,
  nameOf: NameOf,
): string[] =>
  outgoing(m)
    ? people(m.to)
        .filter((one) => !named(one) && !nameOf(one.address))
        .map((one) => one.address.toLowerCase())
        .filter((address) => /^[\w.+-]+@[\w.-]+$/.test(address))
    : [];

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
    if (
      written(m) &&
      mine &&
      key === mine &&
      primary.some((a) => a.toLowerCase() !== mine)
    )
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

/** Where the message is in Gmail itself. */
export function gmailMessageUrl(address: string, message: Message) {
  const hash = message.labels.includes("DRAFT")
    ? `drafts/${encodeURIComponent(message.id)}`
    : `all/${encodeURIComponent(message.thread)}`;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#${hash}`;
}
