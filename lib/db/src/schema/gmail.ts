import { pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";
import { person } from "./people";
const columns = () => ({
  address: text("address").notNull(),
  access: text("access").notNull(),
  // Google's long-lived key, sealed. Empty once Google has ended the link.
  token: text("token"),
  linked: timestamp("linked", { withTimezone: true }).notNull().defaultNow(),
});
// The first linked Gmail account of a person. No message is ever stored.
export const gmailAccounts = pgTable("gmail_accounts", {
  owner: person().primaryKey(),
  ...columns(),
});
// Their other ones. When the first is unlinked, the oldest of these moves up.
export const gmailMore = pgTable(
  "gmail_more",
  { owner: person().notNull(), ...columns() },
  (t) => [primaryKey({ columns: [t.owner, t.address] })],
);
