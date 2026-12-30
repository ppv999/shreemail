import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Reserve a slot before contacting a paid provider. One atomic counter per scope.
export async function reserve(
  key: string,
  limit: number,
  windowSeconds: number,
  count = 1,
) {
  const { rowCount } = await db.execute(sql`
   INSERT INTO trial_usage (key,interval_start,calls) VALUES (${key},now(),${count})
   ON CONFLICT (key) DO UPDATE SET
    calls = CASE WHEN trial_usage.interval_start <= now() - make_interval(secs => ${windowSeconds}) THEN ${count} ELSE trial_usage.calls+${count} END,
    interval_start = CASE WHEN trial_usage.interval_start <= now() - make_interval(secs => ${windowSeconds}) THEN now() ELSE trial_usage.interval_start END
   WHERE trial_usage.calls + ${count} <= ${limit} OR trial_usage.interval_start <= now() - make_interval(secs => ${windowSeconds})
   RETURNING calls`);
  return rowCount === 1;
}
