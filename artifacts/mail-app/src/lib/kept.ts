import type { Kept } from "@/gmail/client";
import type { Message } from "@/gmail/message";

// The top of the inbox as it was last on this device, so it is there at once
// next time. Only in this browser, only while its person is signed in, and
// only the list: never the messages themselves, attachments or a key.
const place = "shreemail.inbox";
const week = 7 * 24 * 60 * 60 * 1000;
type Stored = Kept & { owner: string; address: string; at: number };

const isRow = (row: Message) =>
  typeof row?.id === "string" &&
  typeof row.thread === "string" &&
  typeof row.date === "number" &&
  [
    row.from,
    row.to,
    row.cc,
    row.reply,
    row.reference,
    row.references,
    row.subject,
    row.snippet,
  ].every((text) => typeof text === "string") &&
  Array.isArray(row.labels);

export function dropInbox() {
  try {
    localStorage.removeItem(place);
  } catch {
    /* Storage may be blocked. */
  }
}
/** The kept list. What is another person's, too old or damaged is removed. */
export function keptInbox(owner: string | undefined): Stored | undefined {
  try {
    const text = localStorage.getItem(place);
    if (!text) return;
    const found = JSON.parse(text) as Stored;
    const age = Date.now() - found.at;
    if (
      found.owner === owner &&
      age >= 0 &&
      age < week &&
      typeof found.address === "string" &&
      typeof found.history === "string" &&
      Array.isArray(found.rows) &&
      found.rows.every(isRow)
    )
      return found;
  } catch {
    /* Storage may be blocked, or the entry damaged. */
  }
  dropInbox();
  return;
}
export function keepInbox(owner: string, address: string, inbox: Kept) {
  try {
    localStorage.setItem(
      place,
      JSON.stringify({ ...inbox, owner, address, at: Date.now() }),
    );
  } catch {
    // Blocked or full. An older list is no use either.
    dropInbox();
  }
}
