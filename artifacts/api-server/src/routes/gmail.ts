import { Router, type IRouter, type Request, type Response } from "express";
import { ChangeGmailBody } from "@workspace/api-zod";
import {
  arrive,
  attemptMs,
  callback,
  finish,
  start,
  state,
  unlink,
} from "../lib/gmail";
import { MailError } from "../lib/provider";
import { reserve } from "../lib/quota";
import { handle } from "./assist";

// The browser sends this cookie back only to this address, over HTTPS.
const secure = process.env.NODE_ENV === "production";
const name = (secure ? "__Host-" : "") + "gmail-link";
const options = { httpOnly: true, secure, sameSite: "lax", path: "/" } as const;
const held = (req: Request) =>
  req.headers.cookie
    ?.split("; ")
    .find((c) => c.startsWith(name + "="))
    ?.slice(name.length + 1) ?? "";
const hold = (res: Response, attempt: string) =>
  res.cookie(name, attempt, { ...options, maxAge: attemptMs });

/** Google returns people here, before the page has renewed their session. */
export const arrival: IRouter = Router();
arrival.get(callback, (req, res) => {
  const { result, attempt } = arrive(held(req), req.query);
  if (attempt) hold(res, attempt);
  res.set("Cache-Control", "no-store").redirect(303, "/gmail?link=" + result);
});

const router: IRouter = Router();
router.get(
  "/gmail",
  handle((owner) => state(owner)),
);
router.post(
  "/gmail",
  handle(async (owner, raw, req, res) => {
    const { action, access = "readonly" } = ChangeGmailBody.parse(raw);
    if (action === "start") {
      const { url, attempt } = await start(owner, access);
      hold(res, attempt);
      return { available: true, linked: false, url };
    }
    if (action === "finish") {
      const attempt = held(req);
      res.clearCookie(name, options);
      return finish(owner, attempt);
    }
    if (action === "unlink") return unlink(owner);
    // Gmail refused a key that should still work.
    if (!(await reserve("gmail-renew:" + owner, 20, 600)))
      throw new MailError(429, "Please wait a few minutes.");
    return state(owner, true);
  }),
);
export default router;
