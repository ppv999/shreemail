import {
  changeGmail,
  getGmail,
  type GmailState,
} from "@workspace/api-client-react";
import { LinkEnded, type Keys } from "./client.ts";

/** What the server said went wrong, in words for the person. */
export const explain = (error: unknown) =>
  (error as { data?: { error?: string } }).data?.error ??
  "ShreeMail did not answer. Check your connection and try again.";

/** What the server says about one mailbox, or about the first one. */
export const askGmail = (mailbox?: string) =>
  mailbox ? getGmail({ mailbox }) : getGmail();

/**
 * Hour-long keys from the link kept on the server. Asks for the next one a
 * minute early, so no request meets a key that has just ended. `heard` gets
 * what the server says about the link, except that it has ended while mail is
 * open: then the client says so, and what is on screen can still be copied.
 */
export function linkKeys(
  first: Promise<GmailState>,
  heard: (state: GmailState) => void,
  /** Which mailbox, once known. Without it the server gives the first one. */
  mailbox?: string,
): Keys {
  let key = "",
    until = 0,
    owner: string | undefined,
    asking: Promise<string> | undefined;
  function take(answer: Promise<GmailState>) {
    asking = answer
      .then(
        (state) => {
          const { linked, address, token, seconds = 0 } = state;
          mailbox ??= state.mailbox;
          // Another tab may have linked another address. Its mail must not
          // mix with this one's, or be answered in its place.
          if (linked && address !== (owner ??= address))
            throw new LinkEnded("Another Gmail address is linked now.");
          if (token || !until) heard(state);
          if (!token) throw new LinkEnded("Gmail is no longer linked.");
          until = Date.now() + (seconds - 60) * 1000;
          return (key = token);
        },
        (error) => {
          throw Error(explain(error));
        },
      )
      .finally(() => (asking = undefined));
    // Whoever needs the key hears about a problem.
    asking.catch(() => {});
    return asking;
  }
  void take(first);
  return (refused) =>
    asking ??
    (refused !== undefined && refused === key
      ? take(changeGmail({ action: "renew", ...(mailbox && { mailbox }) }))
      : Date.now() < until
        ? key
        : take(askGmail(mailbox)));
}
