import { Router, type IRouter, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { clearCookie, readCookie, setCookie } from "../lib/cookies";
import { allows, link, linksOf, nameOf, most } from "../lib/gmail";
import { linkAgent } from "../lib/gmail-agent";
import {
  callback,
  depart,
  exchange,
  Halt,
  returned,
  tripMs,
} from "../lib/google";
import { logger } from "../lib/logger";
import { signedIn, signIn } from "../lib/people";
import { MailError } from "../lib/mail-error";

/** Holds the trip in the person's browser until Google sends them back. */
export const hold = (res: Response, held: string) =>
  setCookie(res, "google", held, tripMs);
const send = (res: Response, { url, held }: ReturnType<typeof depart>) => {
  hold(res, held);
  res.redirect(303, url);
};
/**
 * The page finds the words for the reason. An assistant's request needs no
 * Gmail, so somebody signed in goes on to it all the same.
 */
const stop = (res: Response, page: string, reason: string, to?: string) =>
  res.redirect(
    303,
    to && page === "/gmail"
      ? to
      : `${page}?problem=${reason}${to ? "&to=" + to : ""}`,
  );
/** An assistant's request to go on to afterwards, and no other address. */
const wish = ({ query }: Request) => {
  const to = String(query.to);
  return /^\/connect\/[a-f0-9-]{36}$/.test(to) ? to : undefined;
};

// People come here by opening an address, not from code in the page, so every
// answer leads to a page.
export const arrival: IRouter = Router();
arrival.use(
  ["/api/sign-in", callback],
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    // Another site could ask for this as a picture, and use up the visitor's
    // tries or replace the trip they are on.
    const kind = req.get("sec-fetch-dest");
    if (kind && kind !== "document") res.sendStatus(403);
    else next();
  },
  rateLimit({
    windowMs: 60_000,
    limit: 30,
    validate: false,
    handler: (req, res) =>
      stop(
        res,
        readCookie(req, "person") ? "/gmail" : "/sign-in",
        "busy",
        wish(req),
      ),
  }),
);

arrival.get("/api/sign-in", (req, res) => {
  try {
    send(
      res,
      depart({ ask: "modify", to: wish(req) }, { prompt: "select_account" }),
    );
  } catch {
    stop(res, "/sign-in", "off");
  }
});

arrival.get(callback, async (req, res) => {
  const { code, state } = req.query;
  const trip = returned(readCookie(req, "google"), state);
  const linking = trip ? trip.owner : readCookie(req, "person");
  let page = linking ? "/gmail" : "/sign-in";
  // Those who open an inbox for assistants come back to that window.
  const problem = (reason: string) =>
    trip?.agent && page === "/gmail"
      ? res.redirect(303, `/gmail?settings=assistants&trouble=${reason}`)
      : stop(res, page, reason, trip?.to);
  // Anybody can open this address. Only a real return ends the trip.
  if (!trip) return stop(res, page, "expired");
  clearCookie(res, "google");
  if (typeof code !== "string" || code.length > 1024)
    return problem("cancelled");
  const { ask, owner, mailbox, to = "/gmail" } = trip;
  try {
    const { grant, person } = await exchange(trip, code);
    if (owner) {
      const now = await signedIn(req, res);
      // Signed out meanwhile: only the sign-in page can say so.
      if (!now) page = "/sign-in";
      if (now !== owner) throw new Halt("expired");
      if (trip.agent) {
        const shown = await linkAgent(owner, grant, mailbox);
        return res.redirect(303, `/gmail?mailbox=${shown}&settings=assistants`);
      }
      const shown = await link(owner, ask, grant, mailbox);
      return res.redirect(
        303,
        shown && !trip.to ? `/gmail?mailbox=${shown}` : to,
      );
    }
    await signIn(req, res, person);
    page = "/gmail";
    const kept = await linksOf(person.id);
    const open = kept.some((one) => one.token);
    const own = kept.some(
      (one) => one.address.toLowerCase() === person.email.toLowerCase(),
    );
    const full = !own && kept.length >= most;
    // The only one there is, and its link has ended: this one takes its place.
    const ended = kept.length === 1 ? nameOf(kept[0]) : undefined;
    if (allows(grant, ask) && grant.refresh_token) {
      // Google has just opened this person's own mailbox. If they linked
      // others here by choice, those stay as they are.
      if (own || (!open && !full)) await link(person.id, ask, grant, ended);
    } else if (!open && !full && allows(grant, ask))
      // Nothing is linked, and Google gave no long-lived key: it does so only
      // when it asks for consent. This trip does.
      return send(
        res,
        depart(
          { ask, owner: person.id, to: trip.to, mailbox: ended },
          { prompt: "consent", login_hint: person.id },
        ),
      );
    else if (!open && !full) throw new Halt("refused");
    res.redirect(303, to);
  } catch (error) {
    if (!(error instanceof Halt || error instanceof MailError)) {
      // Only what kind of fault: its words can hold what was being saved.
      const { name, cause } = error as Error & { cause?: { code?: string } };
      logger.error({ kind: name, code: cause?.code }, "Sign-in failed");
    }
    problem(error instanceof Halt ? error.reason : "silent");
  }
});
