import {
  pgTable,
  text,
  integer,
  uuid,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { person } from "./people";
const id = () => uuid("id").primaryKey().defaultRandom();
const date = (key: string) => timestamp(key, { withTimezone: true }).notNull();
export const mcpClients = pgTable("mcp_clients", {
  id: id(),
  meta: jsonb("meta").notNull(),
  created: date("created").defaultNow(),
});
export const mcpCodes = pgTable("mcp_codes", {
  id: id(),
  client: uuid("client").notNull(),
  owner: person(),
  callback: text("callback").notNull(),
  state: text("state"),
  challenge: text("challenge").notNull(),
  resource: text("resource").notNull(),
  scopes: text("scopes").array().notNull(),
  code: text("code").unique(),
  expires: date("expires"),
});
export const mcpGrants = pgTable(
  "mcp_grants",
  {
    id: id(),
    client: uuid("client").notNull(),
    owner: person().notNull(),
    name: text("name").notNull(),
    resource: text("resource").notNull(),
    scopes: text("scopes").array().notNull(),
    access: text("access").notNull().unique(),
    refresh: text("refresh").unique(),
    until: date("until"),
    expires: date("expires"),
  },
  (t) => [index("grant_owner").on(t.owner)],
);
export const mcpEvents = pgTable(
  "mcp_events",
  {
    id: id(),
    owner: person().notNull(),
    name: text("name").notNull(),
    action: text("action").notNull(),
    result: text("result").notNull(),
    at: date("at").defaultNow(),
  },
  (t) => [index("event_owner").on(t.owner, t.at)],
);
export const mcpRequests = pgTable(
  "mcp_requests",
  {
    id: id(),
    owner: person().notNull(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => mcpGrants.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    target: text("target").notNull(),
    version: integer("version").notNull(),
    status: text("status").notNull().default("review"),
    deadline: date("deadline").notNull(),
    created: date("created").defaultNow(),
  },
  (t) => [
    index("request_owner").on(t.owner),
    uniqueIndex("request_key").on(t.grantId, t.action, t.target, t.version),
  ],
);
// Mail an assistant asks to send from Gmail. `sealed` holds the draft as the
// person sees it and Google's question; it is emptied once that is settled.
export const gmailRequests = pgTable(
  "gmail_requests",
  {
    id: id(),
    owner: person().notNull(),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => mcpGrants.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    draft: text("draft").notNull(),
    sealed: text("sealed").notNull(),
    status: text("status").notNull().default("review"),
    deadline: date("deadline").notNull(),
    created: date("created").defaultNow(),
  },
  (t) => [index("gmail_request_owner").on(t.owner)],
);
export const mailProfiles = pgTable("mail_profiles", {
  owner: person().primaryKey(),
  version: integer("version").notNull().default(1),
  vip: text("vip").array().notNull().default([]),
  reading: jsonb("reading").notNull().default({}),
  snippets: jsonb("snippets").notNull().default([]),
});
