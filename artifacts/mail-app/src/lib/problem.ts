// What the server says when the trip to Google did not work out.
const words: Record<string, string> = {
  expired: "That took longer than ten minutes. Start again.",
  cancelled: "Google did not share a mailbox. Nothing was linked.",
  refused:
    "Google was not allowed to share Gmail. Start again and tick the Gmail box on Google’s page.",
  empty: "This Google account has no Gmail mailbox.",
  full: "You already have five inboxes here. Disconnect one first.",
  other:
    "You chose another Google account on Google’s page. Start again with the address of this inbox.",
  off: "ShreeMail’s Google project is not ready. Tell the person who runs this app.",
  busy: "Too many attempts. Try again in a minute.",
  silent: "Google did not answer. Try again.",
};
/** What happened, in words. */
export const wordsFor = (code: string) => words[code] ?? words.silent;
/** The problem this page was opened with, taken out of its address. */
export function takeProblem() {
  const address = new URL(window.location.href);
  const code = address.searchParams.get("problem");
  if (!code) return "";
  address.searchParams.delete("problem");
  window.history.replaceState(null, "", address);
  return wordsFor(code);
}
