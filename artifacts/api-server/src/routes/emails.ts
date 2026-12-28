import { mcpRequests, mailProfiles } from "@workspace/db";
import { reserve } from "../lib/quota";
import { Router, type IRouter } from "express";
import {
  and,
  sql,
  getTableColumns,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lte,
  ne,
  or,
  type SQL,
} from "drizzle-orm";
import { draftFilter } from "../lib/drafts";
import {
  db,
  savedDrafts,
  draftAttempts,
  emailsTable as t,
} from "@workspace/db";
import {
  GetMailPageQueryParams,
  GetMailPageResponse,
  GetMailboxSummaryResponse,
  GetEmailParams,
  GetEmailResponse,
  ListEmailsQueryParams,
  ListEmailsResponse,
  SendEmailBody,
  SendEmailResponse,
  UpdateEmailBody,
  UpdateEmailParams,
  UpdateEmailResponse,
} from "@workspace/api-zod";
import { ME, seedIfEmpty } from "../lib/seed";

const router: IRouter = Router();
router.delete("/trial", async (_req, res) => {
  const owner: string = res.locals.owner;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
    await tx.delete(mcpRequests).where(eq(mcpRequests.owner, owner));
    await tx
      .update(mailProfiles)
      .set({ vip: [], version: sql`${mailProfiles.version}+1` })
      .where(eq(mailProfiles.owner, owner));
    await tx.delete(savedDrafts).where(eq(savedDrafts.owner, owner));
    await tx.delete(draftAttempts).where(eq(draftAttempts.owner, owner));
    await tx.delete(t).where(eq(t.ownerId, owner));
  });
  res.sendStatus(204);
});

// Snoozed mail returns to the inbox on read, so no timers are needed.
const awake = () => or(isNull(t.snoozedUntil), lte(t.snoozedUntil, sql`now()`));
const snoozed = () =>
  and(ne(t.folder, "trash"), gt(t.snoozedUntil, sql`now()`));

function viewFilters(params: ReturnType<typeof ListEmailsQueryParams.parse>) {
  const { view, category, q } = params;
  const filters: (SQL | undefined)[] = [];
  if (view === "inbox") {
    filters.push(eq(t.folder, "inbox"), awake());
    if (category) filters.push(eq(t.category, category));
  } else if (view === "starred") {
    filters.push(eq(t.starred, true), ne(t.folder, "trash"));
  } else if (view === "snoozed") {
    filters.push(snoozed());
  } else if (view === "all") {
    filters.push(ne(t.folder, "trash"));
  } else {
    filters.push(eq(t.folder, view));
  }
  if (q?.trim()) {
    const like = `%${q.trim().replace(/[\\%_]/g, "\\$&")}%`;
    filters.push(
      or(
        ilike(t.fromName, like),
        ilike(t.fromEmail, like),
        ilike(t.toEmail, like),
        ilike(t.subject, like),
        ilike(t.body, like),
      ),
    );
  }
  return filters;
}

router.get("/emails", async (req, res) => {
  const query = ListEmailsQueryParams.safeParse(req.query);
  if (!query.success) {
    res.status(400).json({ error: "Invalid query" });
    return;
  }
  await seedIfEmpty(res.locals.owner);
  const filters = [eq(t.ownerId, res.locals.owner), ...viewFilters(query.data)];
  // Keep the highlighted message immediately available; bound all other previews.
  const limit = sql`case when row_number() over (partition by ${t.folder},${t.category} order by ${t.receivedAt} desc,${t.id} desc)=1 then 1024 else 140 end`;
  const columns =
    query.data.format === "compact"
      ? {
          ...getTableColumns(t),
          body: sql<string>`left(${t.body},${limit})`,
          truncated: sql<boolean>`length(${t.body}) > ${limit}`,
        }
      : getTableColumns(t);
  const rows = await db
    .select(columns)
    .from(t)
    .where(and(...filters))
    .orderBy(desc(t.receivedAt), desc(t.id));
  res.json(ListEmailsResponse.parse(rows));
});

// Count in PostgreSQL, never transferring bodies to build badges.
const countWhere = (filter: SQL | undefined) =>
  sql<number>`count(*) filter (where ${filter})::int`;
const inbox = and(eq(t.folder, "inbox"), awake());
const counts = {
  inboxUnread: countWhere(and(inbox, eq(t.read, false))),
  importantCount: countWhere(and(inbox, eq(t.category, "important"))),
  otherCount: countWhere(and(inbox, eq(t.category, "other"))),
  starredCount: countWhere(and(ne(t.folder, "trash"), eq(t.starred, true))),
  snoozedCount: countWhere(snoozed()),
};
router.get("/emails/summary", async (_req, res) => {
  await seedIfEmpty(res.locals.owner);
  const [summary] = await db
    .select(counts)
    .from(t)
    .where(eq(t.ownerId, res.locals.owner));
  res.json(GetMailboxSummaryResponse.parse(summary));
});

const pageSize = 100;
const millis = (column: typeof t.receivedAt | typeof t.snoozedUntil) =>
  sql<number>`coalesce(floor(extract(epoch from ${column}) * 1000)::bigint,0)`.mapWith(
    Number,
  );

router.get("/emails/snapshot", async (req, res): Promise<void> => {
  const parsed = GetMailPageQueryParams.safeParse(req.query);
  const invalid = () => {
    res.status(400).json({ error: "Invalid snapshot query" });
  };
  if (!parsed.success) return invalid();
  const params = parsed.data;
  const { cursor, since, afterId, view } = params;
  const owned = eq(t.ownerId, res.locals.owner);
  const filters = viewFilters(params);
  try {
    if (params.senders !== undefined) {
      const addresses = JSON.parse(params.senders);
      if (
        !Array.isArray(addresses) ||
        !addresses.every((a) => typeof a === "string")
      )
        return invalid();
      filters.push(inArray(t.fromEmail, addresses));
    }
    if (params.context !== undefined) {
      const { address, ids, fromOnly } = JSON.parse(params.context);
      if (
        typeof address !== "string" ||
        !Array.isArray(ids) ||
        ids.length > 30 ||
        !ids.every(Number.isSafeInteger)
      )
        return invalid();
      // Bound each sidebar section separately so frequent contacts cannot crowd out visits.
      const recent = db
        .select({ id: t.id })
        .from(t)
        .where(
          and(
            owned,
            ne(t.folder, "trash"),
            fromOnly
              ? sql`lower(${t.fromEmail})=lower(${address})`
              : or(eq(t.fromEmail, address), eq(t.toEmail, address)),
          ),
        )
        .orderBy(desc(t.receivedAt), desc(t.id))
        .limit(fromOnly ? 6 : 5);
      const incoming = db
        .select({ id: t.id })
        .from(t)
        .where(
          and(
            owned,
            ne(t.folder, "trash"),
            ne(t.folder, "sent"),
            ne(t.fromEmail, ME.email),
          ),
        )
        .orderBy(desc(t.receivedAt), desc(t.id))
        .limit(6);
      const receipts = db
        .select({ id: t.id })
        .from(t)
        .where(
          and(owned, ne(t.folder, "trash"), sql`${t.confirmedAt} is not null`),
        )
        .orderBy(desc(t.confirmedAt))
        .limit(50);
      filters.push(
        fromOnly
          ? inArray(t.id, recent)
          : or(
              inArray(t.id, ids),
              inArray(t.id, recent),
              inArray(t.id, receipts),
              inArray(t.id, incoming),
            ),
      );
    }
  } catch {
    return invalid();
  }
  if (cursor !== undefined && !/^-?\d{1,16}:\d{1,16}:\d{1,10}$/.test(cursor))
    return invalid();
  if (since !== undefined && !/^\d{1,19}:\d{1,16}$/.test(since))
    return invalid();
  if (afterId !== undefined && !since) return invalid();
  await seedIfEmpty(res.locals.owner);
  const match = and(...filters)!;
  // Descending lexicographic key, identical to the client's reminder order.
  const priority =
    view === "inbox"
      ? millis(t.snoozedUntil)
      : view === "snoozed"
        ? sql<number>`-${millis(t.snoozedUntil)}`.mapWith(Number)
        : sql<number>`0::bigint`;
  const received = millis(t.receivedAt);
  const [p, r, id] = cursor?.split(":") ?? [];
  const older = cursor
    ? sql`(${priority},${received},${t.id}) < (${p}::bigint,${r}::bigint,${id}::bigint)`
    : undefined;
  const result = await db.transaction(
    async (tx) => {
      // The oldest in-flight transaction is a conservative watermark. Replaying
      // its peers is safe; using max(xmin) would miss out-of-order commits.
      // age(xid) compares modulo the Postgres XID epoch. Include timer-only wakes.
      const [{ sync }] = (
        await tx.execute<{ sync: string }>(
          sql`select pg_snapshot_xmin(pg_current_snapshot())::text || ':' || floor(extract(epoch from now())*1000)::text as sync`,
        )
      ).rows;
      const [xid, at] = since?.split(":") ?? [];
      const changed = since
        ? or(
            sql`age(emails.xmin) <= age((mod(${xid}::numeric,4294967296)::text)::xid)`,
            sql`${t.snoozedUntil} between to_timestamp(${at}::double precision/1000) and now()`,
          )
        : undefined;
      const within = older ? sql`not (${older})` : undefined;
      const keys = await tx
        .select({
          id: t.id,
          priority,
          received,
          keep: since
            ? sql<boolean>`(${and(match, within)})`
            : sql<boolean>`true`,
        })
        .from(t)
        .where(
          and(
            owned,
            since ? and(changed, gt(t.id, afterId ?? 0)) : and(match, older),
          ),
        )
        .orderBy(
          ...(since ? [t.id] : [desc(priority), desc(received), desc(t.id)]),
        )
        .limit(pageSize + 1);
      const more = keys.length > pageSize;
      if (more) keys.pop();
      const last = keys.at(-1);
      const ids = keys.filter((k) => k.keep).map((k) => k.id);
      const limit = sql`case when ${t.id}=${ids[0] ?? -1} then 1024 else 140 end`;
      const previews = ids.length
        ? await tx
            .select({
              ...getTableColumns(t),
              body: sql<string>`left(${t.body},${limit})`,
              truncated: sql<boolean>`length(${t.body})>${limit}`,
            })
            .from(t)
            .where(and(owned, inArray(t.id, ids)))
        : [];
      const byId = new Map(previews.map((e) => [e.id, e]));
      const [{ total, ...summary }] = await tx
        .select({ ...counts, total: countWhere(match) })
        .from(t)
        .where(owned);
      return {
        rows: ids.map((i) => byId.get(i)),
        removed: keys.filter((k) => !k.keep).map((k) => k.id),
        cursor: since
          ? cursor
          : more && last
            ? `${last.priority}:${last.received}:${last.id}`
            : undefined,
        moreChanges: since && more ? last?.id : undefined,
        sync,
        total,
        summary,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  res.json(GetMailPageResponse.parse(result));
});

router.get("/emails/:id", async (req, res) => {
  const params = GetEmailParams.safeParse(req.params);
  if (!params.success) {
    res.sendStatus(404);
    return;
  }
  const [mail] = await db
    .select()
    .from(t)
    .where(and(eq(t.id, params.data.id), eq(t.ownerId, res.locals.owner)));
  if (!mail) {
    res.sendStatus(404);
    return;
  }
  res.json(GetEmailResponse.parse(mail));
});
router.post("/emails", async (req, res) => {
  const body = SendEmailBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "Enter a valid recipient and a message" });
    return;
  }
  if (!(await reserve("send:" + res.locals.owner, 30, 60))) {
    res.sendStatus(429);
    return;
  }
  // Sample mailbox: the message is stored in Sent and never delivered.
  const { toEmail, subject, body: text } = body.data;
  const [row] = await db.transaction(async (tx) => {
    if (body.data.draft) {
      const [deleted] = await tx
        .delete(savedDrafts)
        .where(draftFilter(res.locals.owner, body.data.draft))
        .returning({ id: savedDrafts.id });
      if (!deleted) return [];
    }
    return tx
      .insert(t)
      .values({
        ownerId: res.locals.owner,
        toEmail,
        subject,
        body: text,
        folder: "sent",
        read: true,
        fromName: ME.name,
        fromEmail: ME.email,
      })
      .returning();
  });
  if (!row) {
    res.status(409).json({ error: "Draft changed elsewhere." });
    return;
  }
  res.status(201).json(SendEmailResponse.parse(row));
});

router.patch("/emails/:id", async (req, res) => {
  const params = UpdateEmailParams.safeParse(req.params);
  const body = UpdateEmailBody.safeParse(req.body);
  if (!params.success || !body.success || Object.keys(body.data).length === 0) {
    res.status(400).json({ error: "Invalid update" });
    return;
  }
  const [row] = await db
    .update(t)
    .set(body.data)
    .where(and(eq(t.id, params.data.id), eq(t.ownerId, res.locals.owner)))
    .returning();
  if (!row) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json(UpdateEmailResponse.parse(row));
});

export default router;
