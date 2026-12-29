import type { GmailState } from "@workspace/api-client-react";
import { dropInbox } from "./kept";
import { forgetMailboxes } from "./mailboxes";

// What this device last knew, so the app opens on the right screen at once.
// It names the account and the access, never the mailbox or a key.
const place = "shreemail.gmail";
export type Linked = "readonly" | "modify" | "none";
export function remembered(owner: string): Linked | undefined {
  try {
    const [who, linked] = (localStorage.getItem(place) ?? "").split(" ");
    if (who !== owner) return;
    if (linked === "readonly" || linked === "modify" || linked === "none")
      return linked;
  } catch {
    /* Storage may be blocked. */
  }
  return;
}
/** Also forgets the mailboxes and the list kept of one. */
export function forget() {
  dropInbox();
  forgetMailboxes();
  try {
    localStorage.removeItem(place);
  } catch {
    /* Storage may be blocked. */
  }
}
export function remember(
  owner: string,
  { linked, access, mailboxes = [] }: GmailState,
) {
  if (!linked) dropInbox();
  // One mailbox can have ended while another still opens.
  const other = linked ? undefined : mailboxes.find((one) => one.linked);
  if (other) ({ linked, access } = other);
  try {
    localStorage.setItem(
      place,
      `${owner} ${linked ? (access ?? "readonly") : "none"}`,
    );
  } catch {
    /* Storage may be blocked. */
  }
}
