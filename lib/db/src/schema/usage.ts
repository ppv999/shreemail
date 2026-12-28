import { pgTable, text, integer, timestamp } from "drizzle-orm/pg-core";
// A fixed number of counters per account, independent of instance count.
export const usageTable = pgTable("trial_usage", {
  key: text("key").primaryKey(),
  intervalStart: timestamp("interval_start", { withTimezone: true }).notNull(),
  calls: integer("calls").notNull(),
});
