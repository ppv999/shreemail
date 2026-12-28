import { Router, type IRouter } from "express";
import { ChangeGmailBody } from "@workspace/api-zod";
import { start, state, unlink } from "../lib/gmail";
import { MailError } from "../lib/provider";
import { reserve } from "../lib/quota";
import { handle } from "./assist";
import { hold } from "./sign-in";

const router: IRouter = Router();
router.get(
  "/gmail",
  handle((owner) => state(owner)),
);
router.post(
  "/gmail",
  handle(async (owner, raw, _req, res) => {
    const { action, access = "readonly" } = ChangeGmailBody.parse(raw);
    if (action === "start") {
      const { url, held } = await start(owner, access);
      hold(res, held);
      return { available: true, linked: false, url };
    }
    if (action === "unlink") return unlink(owner);
    // Gmail refused a key that should still work.
    if (!(await reserve("gmail-renew:" + owner, 20, 600)))
      throw new MailError(429, "Please wait a few minutes.");
    return state(owner, true);
  }),
);
export default router;
