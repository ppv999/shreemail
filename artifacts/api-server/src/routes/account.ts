import { Router, type IRouter } from "express";
import { AddTimeBody, SignOutBody } from "@workspace/api-zod";
import { account, addTime, remove, report, signOut } from "../lib/people";

const router: IRouter = Router();
router.get("/account", async (_req, res) => {
  const found = await account(res.locals.owner);
  if (found) res.json(found);
  else res.status(401).json({ error: "Sign in required" });
});
router.delete("/account", async (_req, res) => {
  await remove(res, res.locals.owner);
  res.sendStatus(204);
});
router.post("/account/time", async (req, res) => {
  const spent = AddTimeBody.safeParse(req.body);
  if (!spent.success) {
    res.status(400).json({ error: "Invalid request." });
    return;
  }
  await addTime(res.locals.owner, spent.data.seconds);
  res.sendStatus(204);
});
router.post("/sign-out", async (req, res) => {
  const { data } = SignOutBody.safeParse(req.body);
  await signOut(req, res, res.locals.owner, data?.everywhere ?? false);
  res.sendStatus(204);
});
router.get("/admin", async (_req, res) => {
  const found = await report(res.locals.owner);
  if (found) res.json(found);
  else res.status(403).json({ error: "This page is for admins." });
});
export default router;
