import {
  Router,
  type IRouter,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { ConfigureAIBody } from "@workspace/api-zod";
import { ZodError } from "zod";
import { MailError } from "../lib/mail-error";
import { configure, status } from "../lib/provider";
import { listDrafts, saveDraft, discardDraft } from "../lib/drafts";
import { assist, automatic } from "../lib/mail-ai";
const router: IRouter = Router();
// Never forward provider payloads, request bodies or validation details.
export function handle(
  action: (
    owner: string,
    input: unknown,
    req: Request,
    res: Response,
  ) => Promise<unknown>,
): RequestHandler {
  return async (req, res) => {
    try {
      res.json(await action(res.locals.owner, req.body, req, res));
    } catch (error) {
      if (error instanceof ZodError)
        res
          .status(400)
          .json({ error: "Invalid request. Check the field lengths." });
      else if (error instanceof MailError)
        res.status(error.status).json({ error: error.message, fix: error.fix });
      else res.status(500).json({ error: "Unable to complete request." });
    }
  };
}
router.get("/ai/settings", handle(status));
router.post(
  "/ai/settings",
  handle((owner, raw) => configure(owner, ConfigureAIBody.parse(raw))),
);
router.post("/ai/mail", handle(assist));
router.post("/ai/automatic", handle(automatic));
router.get("/drafts", handle(listDrafts));
router.post("/drafts", handle(saveDraft));
router.post("/drafts/discard", handle(discardDraft));
export default router;
