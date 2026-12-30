import {
  db,
  pool,
  mcpRequests as requests,
  mcpGrants as grants,
  savedDrafts,
  emailsTable as mail,
  mcpEvents as events,
} from "@workspace/db";
import { and, eq, sql, gt } from "drizzle-orm";
import { SendEmailBody } from "@workspace/api-zod";
import { ME } from "../lib/seed";
import { MailError } from "../lib/mail-error";
import { draftFilter } from "../lib/drafts";
import type { Grant } from "./oauth";
import { resource } from "./oauth";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Outgoing = { toEmail: string; subject: string; body: string };
export interface MailAdapter {
  kind: "trial" | "gmail";
  read(owner: string, id: number): Promise<unknown>;
  send(
    tx: Tx,
    owner: string,
    message: Outgoing,
    requestId: string,
  ): Promise<string>;
}
const trial: MailAdapter = {
  kind: "trial",
  async read(owner, id) {
    const [row] = await db
      .select()
      .from(mail)
      .where(and(eq(mail.id, id), eq(mail.ownerId, owner)));
    return row;
  },
  async send(tx, owner, message) {
    await tx
      .insert(mail)
      .values({
        ...message,
        ownerId: owner,
        folder: "sent",
        read: true,
        fromName: ME.name,
        fromEmail: ME.email,
      });
    return "saved";
  },
};
export function mailbox(
  kind: "trial" | "gmail" = "trial",
  adapter?: MailAdapter,
) {
  if (kind === "trial") return trial;
  if (adapter?.kind === "gmail") return adapter;
  throw new MailError(
    403,
    "Gmail is disconnected. Separate server authorization required.",
  );
}
export function required(action: string) {
  return action === "send"
    ? "mail.send"
    : action === "discard"
      ? "mail.drafts"
      : "mail.organize";
}
const stale = () =>
  new MailError(
    409,
    "Request expired, cancelled or changed. Refresh and try again.",
  );
const joined = (body: string, quote: string) =>
  [body.trimEnd(), quote].filter(Boolean).join("\n\n");
function outgoing(d: typeof savedDrafts.$inferSelect) {
  return SendEmailBody.parse({
    toEmail: d.toEmail,
    subject: d.subject,
    body: joined(d.body, d.quote),
  });
}
export async function propose(
  g: Grant,
  action: "send" | "discard" | "trash",
  target: string,
  version: number,
) {
  if (action === "send") {
    const [saved] = (
      await pool.query(
        `select id,status from mcp_requests where grant_id=$1 and owner=$2 and target=$3 and version=$4 and action='send' and status='saved'`,
        [g.id, g.owner, target, version],
      )
    ).rows;
    if (saved)
      return {
        ...saved,
        notice: "Already saved to trial Sent. Not delivered.",
      };
  }
  if (action === "trash") {
    const [m] = await db
      .select()
      .from(mail)
      .where(and(eq(mail.ownerId, g.owner), eq(mail.id, Number(target))));
    if (!m || m.folder === "trash") throw stale();
  } else {
    const [d] = await db
      .select()
      .from(savedDrafts)
      .where(draftFilter(g.owner, { id: target, version }));
    if (!d) throw stale();
    if (action === "send") outgoing(d);
  }
  const [req] = (
    await pool.query(
      `insert into mcp_requests (owner,grant_id,action,target,version,deadline) values($1,$2,$3,$4,$5,now()+interval '15 minutes') on conflict(grant_id,action,target,version) do update set id=case when mcp_requests.status in ('cancelled','failed','trashed') or (mcp_requests.status='review' and mcp_requests.deadline<now()) then excluded.id else mcp_requests.id end,deadline=case when mcp_requests.status in ('cancelled','failed','trashed') or (mcp_requests.status='review' and mcp_requests.deadline<now()) then excluded.deadline else mcp_requests.deadline end,status=case when mcp_requests.status in ('cancelled','failed','trashed') then 'review' else mcp_requests.status end returning id,status,deadline`,
      [g.owner, g.id, action, target, version],
    )
  ).rows;
  return {
    ...req,
    notice:
      "Review in ShreeMail → Connected assistants. Trial only; never delivered.",
  };
}
export async function pending(owner: string) {
  return (
    await pool.query(
      `select r.id,g.name,r.action,r.status,r.deadline,coalesce(d.subject,e.subject,'') subject,coalesce(d.to_email,e.from_email,'') address,coalesce(d.body,e.body) body,d.quote
 from mcp_requests r join mcp_grants g on g.id=r.grant_id and g.owner=r.owner
 left join mail_drafts d on d.owner=r.owner and d.id::text=r.target and d.version=r.version and r.action!='trash'
 left join emails e on e.owner_id=r.owner and e.id::text=r.target and r.action='trash'
 where r.owner=$1 and g.resource=$2 and g.expires>now() and (case r.action when 'send' then 'mail.send' when 'discard' then 'mail.drafts' else 'mail.organize' end)=any(g.scopes) and (d.id is not null or e.id is not null) and (r.status='waiting' or (r.status='review' and r.deadline>now())) order by r.deadline limit 25`,
      [owner, resource],
    )
  ).rows.map(({ quote, ...r }) => ({
    ...r,
    body:
      r.action === "send"
        ? joined(r.body, quote)
        : [r.body, quote].filter(Boolean).join("\n\n"),
  }));
}
export async function decide(
  owner: string,
  id: string,
  choice: "approve" | "cancel" | "commit",
  grant?: string,
) {
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
    const [item] = await tx
      .select({ r: requests, g: grants })
      .from(requests)
      .innerJoin(grants, eq(grants.id, requests.grantId))
      .where(
        and(
          eq(requests.id, id),
          eq(requests.owner, owner),
          eq(grants.owner, owner),
          eq(grants.resource, resource),
          gt(grants.expires, sql`now()`),
        ),
      )
      .for("update");
    if (!item || (grant && item.g.id !== grant)) throw stale();
    const { r, g } = item;
    if (!g.scopes.includes(required(r.action))) throw stale();
    if (!["waiting", "review"].includes(r.status)) return { status: r.status };
    let status = "cancelled";
    if (choice !== "cancel") {
      if (choice === "approve" && r.status === "waiting")
        return { status: "waiting" };
      if (
        choice === "commit" &&
        (r.status !== "waiting" || r.deadline.getTime() > Date.now())
      )
        throw stale();
      if (choice === "approve" && r.deadline.getTime() <= Date.now())
        throw stale();
      if (
        r.action === "send" &&
        choice === "approve" &&
        g.expires.getTime() - Date.now() < 15000
      )
        throw new MailError(
          409,
          "Connection expiring. Reconnect before sending.",
        );
      if (r.action === "trash") {
        const changed = await tx
          .update(mail)
          .set({ folder: "trash", snoozedUntil: null })
          .where(and(eq(mail.id, Number(r.target)), eq(mail.ownerId, owner)))
          .returning({ id: mail.id });
        status = changed.length ? "trashed" : "failed";
      } else {
        const filter = draftFilter(owner, { id: r.target, version: r.version });
        const [d] = await tx
          .select()
          .from(savedDrafts)
          .where(filter)
          .for("update");
        if (!d) status = "failed";
        else if (r.action === "discard") {
          await tx.delete(savedDrafts).where(filter);
          status = "discarded";
        } else if (choice === "approve") {
          outgoing(d);
          status = "waiting";
        } else {
          status = await mailbox().send(tx, owner, outgoing(d), id);
          await tx.delete(savedDrafts).where(filter);
        }
      }
    }
    await tx
      .update(requests)
      .set({
        status,
        ...(status === "waiting"
          ? { deadline: sql`clock_timestamp()+interval '10 seconds'` }
          : {}),
      })
      .where(eq(requests.id, id));
    await tx
      .insert(events)
      .values({ owner, name: g.name, action: r.action, result: status });
    return { status };
  });
  if (result.status === "waiting") counting = true;
  return result;
}
/** Commits what is due, and says whether anything is still waiting. */
export async function settle() {
  const waiting = (
    await pool.query(
      `select id,owner,deadline<=now() due from mcp_requests where status='waiting' order by deadline limit 25`,
    )
  ).rows;
  for (const { id, owner, due } of waiting) {
    if (!due) continue;
    try {
      await decide(owner, id, "commit");
    } catch {
      await pool.query(
        `update mcp_requests set status='failed' where id=$1 and status='waiting'`,
        [id],
      );
    }
  }
  return waiting.length > 0;
}
// Watch the clock only while a request is counting down. The look every 30
// seconds is for requests approved before a restart.
let counting = true;
export function startQueue() {
  // Nobody waits any more for what Google said before this start.
  void pool
    .query(
      "update gmail_requests set status='unknown',sealed='' where status='sending'",
    )
    .catch(() => console.warn("Mail under way could not be settled"));
  let busy = false,
    skipped = 0;
  setInterval(async () => {
    if (busy || (!counting && ++skipped < 60)) return;
    busy = true;
    skipped = 0;
    counting = false;
    try {
      if (await settle()) counting = true;
    } catch {
      counting = true;
      console.warn("Trial assistant outbox temporarily unavailable");
    } finally {
      busy = false;
    }
  }, 500).unref();
  setInterval(
    () =>
      void pool
        .query(
          `delete from mcp_codes where expires<now();delete from mcp_grants where expires<now();delete from mcp_events where at<now()-interval '30 days';delete from gmail_requests where deadline<now()-interval '1 day';update gmail_requests set sealed='' where deadline<now() and status!='sending' and sealed!='';delete from mcp_requests where status!='waiting' and deadline<now()-interval '1 day';delete from mcp_clients where created<now()-interval '90 days' and not exists(select 1 from mcp_grants where client=mcp_clients.id);delete from sessions where expires<now();delete from trial_usage where interval_start<now()-interval '2 days'`,
        )
        .catch(() => {}),
    3600000,
  ).unref();
}
