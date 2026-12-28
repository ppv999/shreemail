import {
  index,
  uniqueIndex,
  boolean,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { person } from "./people";

export const emailsTable = pgTable(
  "emails",
  {
    ownerId: person("owner_id"), // Null only for unassigned historical sample data.
    id: serial("id").primaryKey(),
    folder: text("folder", { enum: ["inbox", "sent", "done", "trash"] })
      .notNull()
      .default("inbox"),
    category: text("category", { enum: ["important", "other"] })
      .notNull()
      .default("important"),
    fromName: text("from_name").notNull(),
    fromEmail: text("from_email").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    receiptCode: text("receipt_code"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    read: boolean("read").notNull().default(false),
    starred: boolean("starred").notNull().default(false),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
  },
  (t) => [
    index("emails_owner_time_idx").on(t.ownerId, t.receivedAt),
    uniqueIndex("receipt_code_idx").on(t.receiptCode),
  ],
);
