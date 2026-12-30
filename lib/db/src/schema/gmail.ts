import {
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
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
// A mailbox its owner has opened for connected assistants. They reach Gmail
// through Google's MCP server, with a key of their own, sealed.
export const gmailAgents = pgTable(
  "gmail_agents",
  {
    owner: person().notNull(),
    address: text("address").notNull(),
    token: text("token").notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.address] })],
);
// Names and rules of the Custom Trays of each linked Gmail account, so that they
// are the same in every browser and an assistant can change them. No mail.
export const mailTrays = pgTable(
  "mail_trays",
  {
    owner: person().notNull(),
    address: text("address").notNull(),
    version: integer("version").notNull().default(1),
    trays: jsonb("trays").notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.address] })],
);
