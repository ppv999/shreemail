import { pool } from "@workspace/db";
import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/healthz", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    // A release without its tables must not replace a working one. This checks
    // the schema as well as the connection, and reads no user data.
    await pool.query(
      "select owner_id, calls, a.address, m.address, proven, expires, seconds from emails, trial_usage, gmail_accounts a, gmail_more m, people, sessions, visits limit 0",
    );
  } catch {
    res.status(503).json({status:"unavailable"});
    return;
  }
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

export default router;
