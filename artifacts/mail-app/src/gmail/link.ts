import {
  changeGmail,
  getGmail,
  type GmailState,
} from "@workspace/api-client-react";
import { LinkEnded, type Keys } from "./client.ts";

/** What the server said went wrong, in words for the person. */
export const explain = (error: unknown) =>
  (error as { data?: { error?: string } }).data?.error ??
  "Swift Mail did not answer. Check your connection and try again.";

/**
 * Hour-long keys from the link kept on the server. Asks for the next one a
 * minute early, so no request meets a key that has just ended.
 */
export function linkKeys(first: Promise<GmailState>): Keys {
  let key = "",
    until = 0,
    asking: Promise<string> | undefined;
  function take(state: Promise<GmailState>) {
    asking = state
      .then(
        ({ token, seconds = 0 }) => {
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
      ? take(changeGmail({ action: "renew" }))
      : Date.now() < until
        ? key
        : take(getGmail()));
}
