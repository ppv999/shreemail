import type { GmailMailbox } from "@workspace/api-client-react";

// Which mailboxes the tabs show, in the order this person gave them, so they are
// there before the server has answered. The first one opens when the app does.
// Only kept by somebody who linked several.
const place = "shreemail.gmail.mailboxes";
type Known = { owner: string; list: GmailMailbox[] };
const name = /^[\w-]{16}$/;

/** What is kept. Another person's, or a damaged one, is removed. */
export function knownMailboxes(owner: string | undefined): Known | undefined {
  try {
    const text = localStorage.getItem(place);
    if (!text) return;
    const found = JSON.parse(text) as Known;
    if (
      found?.owner === owner &&
      found.list.length > 0 &&
      found.list.every(
        ({ id, address, access }) =>
          typeof id === "string" &&
          name.test(id) &&
          typeof address === "string" &&
          (access === "readonly" || access === "modify"),
      )
    )
      return found;
  } catch {
    /* Storage may be blocked, or the entry damaged. */
  }
  forgetMailboxes();
  return;
}
export function knowMailboxes(owner: string, list: GmailMailbox[]) {
  try {
    // Somebody left with one of several stays here: other tabs have to notice.
    if (list.length > 1 || (list.length && knownMailboxes(owner)))
      localStorage.setItem(place, JSON.stringify({ owner, list }));
    else if (!list.length) localStorage.removeItem(place);
  } catch {
    /* Storage may be blocked. */
  }
}
export function forgetMailboxes() {
  try {
    localStorage.removeItem(place);
  } catch {
    /* Storage may be blocked. */
  }
}
/** The mailbox Google's page came back with, taken out of the address. */
export function takeMailbox() {
  const address = new URL(window.location.href);
  const found = address.searchParams.get("mailbox");
  if (found === null) return;
  address.searchParams.delete("mailbox");
  window.history.replaceState(null, "", address);
  return name.test(found) ? found : undefined;
}
