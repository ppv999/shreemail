import { pool } from "@workspace/db";
import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/healthz", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    // Validate the schema as well as connectivity without fetching user data.
    await pool.query("select owner_id, calls from emails, trial_usage limit 0");
  } catch {
    res.status(503).json({status:"unavailable"});
    return;
  }
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

export default router;
