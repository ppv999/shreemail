import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { person } from "./people";
// One linked Gmail account per person. No message is ever stored.
export const gmailAccounts = pgTable("gmail_accounts", {
  owner: person().primaryKey(),
  address: text("address").notNull(),
  access: text("access").notNull(),
  // Google's long-lived key, sealed. Empty once Google has ended the link.
  token: text("token"),
  linked: timestamp("linked", { withTimezone: true }).notNull().defaultNow(),
});
