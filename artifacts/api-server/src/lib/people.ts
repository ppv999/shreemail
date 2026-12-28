import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import {
  db,
  draftAttempts,
  emailsTable,
  mailProfiles,
  mcpCodes,
  mcpEvents,
  mcpGrants,
  mcpRequests,
  people,
  personalAI,
  pool,
  savedDrafts,
  sessions,
  visits,
} from "@workspace/db";
import { and, eq, gt, sql } from "drizzle-orm";
import { clearCookie, readCookie, setCookie } from "./cookies";
import { unlink } from "./gmail";

// Who is signed in. A session is a random value in a cookie no script can read.
// The database holds only its hash, so its rows sign nobody in. A second cookie
// tells the page whose screens to draw first. It opens nothing.
export type Person = Omit<typeof people.$inferInsert, "joined">;
const day = 86_400_000;
const lasting = 30 * day;
const hash = (token: string) =>
  createHash("sha256").update(token).digest("base64url");

function hold(res: Response, token: string, owner: string) {
  setCookie(res, "session", token, lasting);
  setCookie(res, "person", owner, lasting, { open: true });
}
function forget(res: Response) {
  clearCookie(res, "session");
  clearCookie(res, "person");
}

/** Signs a person in on this browser, in place of whoever was before. */
export async function signIn(req: Request, res: Response, person: Person) {
  const { id: owner, ...details } = person;
  await db
    .insert(people)
    .values(person)
    .onConflictDoUpdate({ target: people.id, set: details });
  const token = randomBytes(32).toString("base64url");
  await db.insert(sessions).values({
    id: hash(token),
    owner,
    expires: new Date(Date.now() + lasting),
  });
  await db
    .delete(sessions)
    .where(eq(sessions.id, hash(readCookie(req, "session"))));
  hold(res, token, owner);
}

/** The person this browser is signed in as, and nothing once that has ended. */
export async function signedIn(req: Request, res: Response) {
  const token = readCookie(req, "session");
  const [session] = token
    ? await db
        .select()
        .from(sessions)
        .where(
          and(eq(sessions.id, hash(token)), gt(sessions.expires, new Date())),
        )
    : [];
  if (!session) {
    if (token || readCookie(req, "person")) forget(res);
    return undefined;
  }
  const { id, owner } = session;
  // Thirty days without a visit end it. Every day of use starts them again.
  if (session.expires.getTime() < Date.now() + lasting - day) {
    const expires = new Date(Date.now() + lasting);
    await db.update(sessions).set({ expires }).where(eq(sessions.id, id));
    hold(res, token, owner);
  }
  return owner;
}

export async function signOut(
  req: Request,
  res: Response,
  owner: string,
  everywhere: boolean,
) {
  await db
    .delete(sessions)
    .where(
      everywhere
        ? eq(sessions.owner, owner)
        : eq(sessions.id, hash(readCookie(req, "session"))),
    );
  forget(res);
}

/** Admins are named in ADMIN_EMAILS, on the server only. */
const isAdmin = ({ email, proven }: Pick<Person, "email" | "proven">) =>
  proven &&
  (process.env.ADMIN_EMAILS ?? "")
    .toLowerCase()
    .split(/[\s,]+/)
    .includes(email.toLowerCase());

export async function account(owner: string) {
  const [{ id: _, proven, ...person }] = await db
    .select()
    .from(people)
    .where(eq(people.id, owner));
  return { ...person, admin: isAdmin({ email: person.email, proven }) };
}

/** Removes the person and everything kept for them, here and at Google. */
export async function remove(res: Response, owner: string) {
  await unlink(owner);
  await db.transaction(async (tx) => {
    // Nothing else may write for them meanwhile.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
    for (const table of [
      savedDrafts,
      draftAttempts,
      personalAI,
      mailProfiles,
      mcpRequests,
      mcpGrants,
      mcpEvents,
      mcpCodes,
    ])
      await tx.delete(table).where(eq(table.owner, owner));
    await tx.delete(emailsTable).where(eq(emailsTable.ownerId, owner));
    // Their sessions and visits go with this row.
    await tx.delete(people).where(eq(people.id, owner));
  });
  forget(res);
}

/**
 * Adds time in the app to the visit under way, or begins one. Several tabs
 * report at once, so what counts is never more than the time that has passed.
 */
export async function addTime(owner: string, seconds: number) {
  await db.transaction(async (tx) => {
    // One report at a time for each person, or two could begin two visits.
    await tx
      .select({ id: people.id })
      .from(people)
      .where(eq(people.id, owner))
      .for("update");
    const { rowCount } = await tx.execute(sql`
      update visits set
        seconds = seconds + least(${seconds}, extract(epoch from now() - seen))::int,
        seen = now()
      where id = (
        select id from visits
        where owner = ${owner} and seen > now() - interval '30 minutes'
        order by seen desc limit 1
      )`);
    if (!rowCount)
      await tx.execute(sql`
        insert into visits (owner, began, seconds)
        values (${owner}, now() - make_interval(secs => ${seconds}), ${seconds})`);
  });
}

/** Everything the admin page shows, or nothing for everybody else. */
export async function report(owner: string) {
  if (!(await account(owner)).admin) return undefined;
  const [totals, list, latest] = await Promise.all([
    pool.query(`
      select
        (select count(*)::int from people) as people,
        (select count(*)::int from people where joined > now() - interval '7 days') as joined,
        count(distinct owner)::int as active,
        coalesce(sum(seconds), 0)::int as seconds
      from visits where seen > now() - interval '7 days'`),
    pool.query(`
      select p.id, p.email, p.name, p.joined,
        coalesce(max(v.seen), p.joined) as seen,
        count(v.id)::int as visits,
        coalesce(sum(v.seconds), 0)::int as seconds,
        coalesce(sum(v.seconds) filter (where v.seen > now() - interval '7 days'), 0)::int as recent
      from people p left join visits v on v.owner = p.id
      group by p.id
      order by seen desc
      limit 1000`),
    pool.query(`
      select v.id, p.email, p.name, v.began, v.seconds
      from visits v join people p on p.id = v.owner
      order by v.began desc
      limit 50`),
  ]);
  return { ...totals.rows[0], list: list.rows, visits: latest.rows };
}
