import { assistants } from "../mcp/http";
import account from "./account";
import assist from "./assist";
import { Router, type IRouter } from "express";
import healthRouter from "./health";
import emailsRouter from "./emails";
import gmail from "./gmail";
import { signedIn } from "../lib/people";

const router: IRouter = Router();

router.use(healthRouter);
router.use(async (req, res, next) => {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const owner = await signedIn(req, res);
  if (!owner) {
    res.status(401).json({ error: "Sign in required" });
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    const site = req.get("sec-fetch-site");
    if (
      (site && site !== "same-origin") ||
      (req.method !== "DELETE" && !req.is("application/json"))
    ) {
      res.sendStatus(403);
      return;
    }
  }
  res.locals.owner = owner;
  next();
});
router.use(account);
router.use(assistants);
router.use(assist);
router.use(gmail);
router.use(emailsRouter);

export default router;
