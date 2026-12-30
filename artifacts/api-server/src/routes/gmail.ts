import { Router, type IRouter } from "express";
import {
  ChangeGmailBody,
  GetGmailQueryParams,
  SyncTraysBody,
} from "@workspace/api-zod";
import { start, state, unlink } from "../lib/gmail";
import { MailError } from "../lib/mail-error";
import { reserve } from "../lib/quota";
import { syncTrays } from "../lib/trays";
import { handle } from "./assist";
import { hold } from "./sign-in";

const router: IRouter = Router();
router.get(
  "/gmail",
  handle((owner, _raw, req) =>
    state(owner, false, GetGmailQueryParams.parse(req.query).mailbox),
  ),
);
router.post(
  "/gmail",
  handle(async (owner, raw, _req, res) => {
    const { action, access = "readonly", mailbox } = ChangeGmailBody.parse(raw);
    if (action === "start") {
      const { url, held } = await start(owner, access, mailbox);
      hold(res, held);
      return { available: true, linked: false, url };
    }
    if (action === "unlink") return unlink(owner, mailbox);
    // Gmail refused a key that should still work.
    if (!(await reserve("gmail-renew:" + owner, 60, 600)))
      throw new MailError(429, "Please wait a few minutes.");
    return state(owner, true, mailbox);
  }),
);
router.post(
  "/gmail/trays",
  handle(async (owner, raw) => {
    const { address, saved, version } = SyncTraysBody.parse(raw);
    if (saved && !(await reserve("trays:" + owner, 60, 60)))
      throw new MailError(429, "Please wait a minute.");
    return syncTrays(owner, address, saved, version);
  }),
);
export default router;
