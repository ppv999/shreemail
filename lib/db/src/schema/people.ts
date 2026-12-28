import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
const date = (key: string) => timestamp(key, { withTimezone: true }).notNull();
const person = () =>
  text("owner")
    .notNull()
    .references(() => people.id, { onDelete: "cascade" });
// Everybody who has signed in. The ID is the one Google gives an account, which
// stays the same when its address changes.
export const people = pgTable("people", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  // Google runs this address itself, so nobody else can sign in with it.
  proven: boolean("proven").notNull(),
  joined: date("joined").defaultNow(),
});
// A browser somebody is signed in on. The ID is a hash of what its cookie holds.
export const sessions = pgTable(
  "sessions",
  { id: text("id").primaryKey(), owner: person(), expires: date("expires") },
  (t) => [index("session_owner").on(t.owner)],
);
// One stay in the app. It ends after half an hour without use.
export const visits = pgTable(
  "visits",
  {
    id: serial("id").primaryKey(),
    owner: person(),
    began: date("began").defaultNow(),
    seen: date("seen").defaultNow(),
    seconds: integer("seconds").notNull().default(0),
  },
  (t) => [index("visit_owner").on(t.owner, t.seen)],
);
