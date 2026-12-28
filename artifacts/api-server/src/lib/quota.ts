import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

// Reserve a slot before contacting a paid provider. One atomic counter per scope.
export async function reserve(
  key: string,
  limit: number,
  windowSeconds: number,
) {
  const { rowCount } = await db.execute(sql`
   INSERT INTO trial_usage (key,interval_start,calls) VALUES (${key},now(),1)
   ON CONFLICT (key) DO UPDATE SET
    calls = CASE WHEN trial_usage.interval_start <= now() - make_interval(secs => ${windowSeconds}) THEN 1 ELSE trial_usage.calls+1 END,
    interval_start = CASE WHEN trial_usage.interval_start <= now() - make_interval(secs => ${windowSeconds}) THEN now() ELSE trial_usage.interval_start END
   WHERE trial_usage.calls < ${limit} OR trial_usage.interval_start <= now() - make_interval(secs => ${windowSeconds})
   RETURNING calls`);
  return rowCount === 1;
}
