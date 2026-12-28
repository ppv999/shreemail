import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  uuid,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { person } from "./people";
export const personalAI = pgTable("personal_ai", {
  owner: person().primaryKey(),
  openai: text("openai"),
  anthropic: text("anthropic"),
  active: text("active"),
  /** The provider this person lets ShreeMail send Gmail text to, on request. */
  gmail: text("gmail"),
  responses: boolean("responses").notNull().default(false),
  followups: boolean("followups").notNull().default(false),
});
export const savedDrafts = pgTable(
  "mail_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    owner: person().notNull(),
    version: integer("version").notNull().default(1),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    quote: text("quote").notNull().default(""),
    kind: text("kind").notNull(),
    sourceId: integer("source_id"),
    generated: boolean("generated").notNull().default(false),
    updated: timestamp("updated", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("draft_owner_idx").on(t.owner, t.updated)],
);
export const draftAttempts = pgTable(
  "draft_attempts",
  { owner: person().notNull(), sourceId: integer("source_id").notNull() },
  (t) => [primaryKey({ columns: [t.owner, t.sourceId] })],
);
