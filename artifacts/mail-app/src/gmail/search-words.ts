import type { Message } from "./message";

/** Letters and digits in small print, with one space before each word. */
export const plain = (text: string) =>
  " " +
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const texts = new WeakMap<Message, string>();

/**
 * The words to look for in messages already here. There are none when the
 * search has anything only Gmail understands, such as `from:` or quotes.
 */
export function searchWords(query: string): string[] {
  if (/["(){}:]|(^|\s)([-+]|(OR|AND|AROUND)(\s|$))/.test(query)) return [];
  return query
    .split(/\s+/)
    .map(plain)
    .filter((word) => word !== " ");
}

/** Whether every word starts one in the message, as far as the list knows it. */
export function matchesWords(words: string[], m: Message): boolean {
  if (m.labels.includes("TRASH") || m.labels.includes("SPAM")) return false;
  let text = texts.get(m);
  if (text === undefined) {
    text = plain([m.from, m.to, m.cc, m.subject, m.snippet].join(" "));
    texts.set(m, text);
  }
  return words.every((word) => text.includes(word));
}
