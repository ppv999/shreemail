import { Router, type IRouter, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { clearCookie, readCookie, setCookie } from "../lib/cookies";
import { allows, link, linkOf } from "../lib/gmail";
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
import { MailError } from "../lib/provider";

/** Holds the trip in the person's browser until Google sends them back. */
export const hold = (res: Response, held: string) =>
  setCookie(res, "google", held, tripMs);
const send = (res: Response, { url, held }: ReturnType<typeof depart>) => {
  hold(res, held);
  res.redirect(303, url);
};
/** The page finds the words for the reason. `to` is still there to go on to. */
const stop = (res: Response, page: string, reason: string, to?: string) =>
  res.redirect(303, `${page}?problem=${reason}${to ? "&to=" + to : ""}`);

// People come here by opening an address, not from code in the page, so every
// answer leads to a page.
export const arrival: IRouter = Router();
arrival.use(
  ["/api/sign-in", callback],
  (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  rateLimit({
    windowMs: 60_000,
    limit: 30,
    validate: false,
    handler: (_req, res) => stop(res, "/sign-in", "busy"),
  }),
);

arrival.get("/api/sign-in", (req, res) => {
  const to = String(req.query.to);
  try {
    send(
      res,
      depart(
        {
          ask: "modify",
          to: /^\/connect\/[a-f0-9-]{36}$/.test(to) ? to : undefined,
        },
        { prompt: "select_account" },
      ),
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
  // Anybody can open this address. Only a real return ends the trip.
  if (!trip) return stop(res, page, "expired");
  clearCookie(res, "google");
  if (typeof code !== "string" || code.length > 1024)
    return stop(res, page, "cancelled", trip.to);
  const { ask, owner, to = "/gmail" } = trip;
  try {
    const { grant, person } = await exchange(trip, code);
    if (owner) {
      if ((await signedIn(req, res)) !== owner) throw new Halt("expired");
      await link(owner, ask, grant);
      return res.redirect(303, to);
    }
    await signIn(req, res, person);
    page = "/gmail";
    const kept = await linkOf(person.id);
    const open = !!kept?.token;
    if (allows(grant, ask) && grant.refresh_token) {
      // Google has just opened this person's own mailbox. If they linked
      // another one here by choice, that one stays.
      if (!open || kept.address.toLowerCase() === person.email.toLowerCase())
        await link(person.id, ask, grant);
    } else if (!open && allows(grant, ask))
      // Nothing is linked, and Google gave no long-lived key: it does so only
      // when it asks for consent. This trip does.
      return send(
        res,
        depart(
          { ask, owner: person.id, to: trip.to },
          { prompt: "consent", login_hint: person.id },
        ),
      );
    // An assistant can be connected without Gmail.
    else if (!open && !trip.to) throw new Halt("refused");
    res.redirect(303, to);
  } catch (error) {
    const known = error instanceof Halt || error instanceof MailError;
    if (!known) logger.error({ err: error }, "Sign-in failed");
    stop(res, page, error instanceof Halt ? error.reason : "silent", trip.to);
  }
});
