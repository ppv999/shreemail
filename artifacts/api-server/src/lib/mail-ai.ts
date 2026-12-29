import {
  db,
  emailsTable as t,
  draftAttempts,
  savedDrafts,
  personalAI,
} from "@workspace/db";
import { and, eq, ne, sql, desc, getTableColumns } from "drizzle-orm";
import { AssistMailBody, GetEmailResponse } from "@workspace/api-zod";
import { z } from "zod";
import { MailError } from "./mail-error";
import { model, settings, using } from "./provider";
import { reserve } from "./quota";

function json(raw: string) {
  try {
    return JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}
const insufficient = {
  text: "I couldn’t find enough evidence in your mail. Try a sender or subject.",
  sources: [],
};
const answer = z.object({
  answer: z.string().trim().min(1),
  sources: z.array(z.number().int()).min(1).max(6),
});
const choices = z.object({
  choices: z.array(z.string().trim().min(1).max(500)).min(1).max(3),
});
/**
 * The part of a mail that says something. Web addresses lose all but their
 * site, since the rest is long, costs the person money and often names them.
 */
const gist = (text: string) =>
  text
    .replace(
      /\b((?:https?:\/\/|www\.)[^\s/?#<>"')\]]+)[/?#][^\s<>"')\]]+/gi,
      "$1/…",
    )
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n(?: ?\n)+ ?/g, "\n\n")
    .trim()
    .slice(0, 14000);
export async function assist(owner: string, input: unknown) {
  const { mode, text, instruction, gmail } = AssistMailBody.parse(input);
  if (!text.trim() || (mode === "write" && !instruction?.trim()))
    throw new MailError(400, "Enter a request.");
  if (gmail && mode === "ask")
    throw new MailError(400, "Questions work in the trial inbox only.");
  const run = await model(owner, { gmail });
  if (mode === "summary")
    return {
      text: await run(
        "read",
        "Summarize the message briefly with decisions, deadlines and actions. Use the language of the mail.",
        { mail: gist(text) },
      ),
    };
  if (mode === "write")
    return {
      text: await run(
        "write",
        "Write or edit the plain text email body according to instruction. If editOnly exists return only its replacement. Never include subject, quotation or explanation.",
        { instruction, context: text },
      ),
    };
  if (mode === "replies") {
    // A trial message is named by its number. Gmail is not kept here, so its
    // text comes along.
    const [row] = gmail
      ? [{ subject: undefined, body: text }]
      : await db
          .select()
          .from(t)
          .where(
            and(
              eq(t.ownerId, owner),
              eq(t.id, z.coerce.number().int().positive().parse(text)),
              ne(t.folder, "trash"),
            ),
          );
    if (!row) throw new MailError(404, "Message unavailable.");
    const result = choices.safeParse(
      json(
        await run(
          "read",
          'Suggest three different short replies for review in the language of this mail. JSON only: {"choices":["..."]}',
          { subject: row.subject, body: gist(row.body) },
        ),
      ),
    );
    if (!result.success)
      throw new MailError(502, "No usable suggestions. Try again.");
    return { text: "", ...result.data };
  }
  const question = text.slice(0, 1000);
  const terms = [...new Set(question.toLowerCase().match(/[\p{L}\d]{2,}/gu))]
    .filter(
      (word) =>
        ![
          "what",
          "did",
          "does",
          "when",
          "where",
          "who",
          "how",
          "my",
          "is",
          "the",
          "about",
          "from",
          "and",
          "was",
          "you",
          "for",
          "any",
          "that",
          "are",
          "me",
          "to",
          "with",
          "in",
          "of",
          "on",
          "an",
          "do",
          "can",
          "have",
          "email",
          "mail",
          "say",
          "latest",
        ].includes(word),
    )
    .slice(0, 12);
  if (!terms.length) return insufficient;
  const corpus = sql`lower(concat_ws(' ',${t.subject},${t.fromName},${t.fromEmail},${t.toEmail},${t.body}))`;
  const score = sql.join(
    terms.map((term) => sql`(strpos(${corpus},${term})>0)::int`),
    sql` + `,
  );
  const rows = await db
    .select(getTableColumns(t))
    .from(t)
    .where(and(eq(t.ownerId, owner), ne(t.folder, "trash"), sql`(${score})>0`))
    .orderBy(desc(score), desc(t.receivedAt))
    .limit(6);
  if (!rows.length) return insufficient;
  const messages = rows.map(
    ({ id, subject, fromName, fromEmail, toEmail, body, receivedAt }) => ({
      id,
      subject,
      fromName,
      fromEmail,
      toEmail,
      receivedAt,
      body: body.slice(0, 3000),
    }),
  );
  const result = answer.safeParse(
    json(
      await run(
        "read",
        'Answer the question concisely using only evidence from messages. JSON only: {"answer":"...","sources":[numeric message ids supporting answer]}. If uncertain or unsupported use empty sources. No inline links or references.',
        { question, messages },
      ),
    ),
  );
  if (
    !result.success ||
    result.data.sources.some((id) => !rows.some((r) => r.id === id))
  )
    return insufficient;
  return {
    text: result.data.answer,
    sources: rows
      .filter((r) => result.data.sources.includes(r.id))
      .map((r) => GetEmailResponse.parse(r)),
  };
}

// Only unambiguous, recent candidates. A durable claim prevents retries on
// provider failures and repeated charges across tabs or after discarding.
export async function automatic(owner: string) {
  const prefs = await settings(owner);
  const empty = { text: "" };
  if (!using(prefs) || !(prefs?.responses || prefs?.followups)) return empty;
  const eligible = sql`${t.ownerId}=${owner} and ${t.receivedAt}>now()-interval '14 days' and
 ((${prefs.responses} and ${t.folder}='inbox' and ${t.category}='important' and ${t.snoozedUntil} is null and ${t.fromEmail} !~* 'no-?reply') or
 (${prefs.followups} and ${t.folder}='sent' and ${t.receivedAt}<now()-interval '48 hours'))
 and not exists(select 1 from mail_drafts d where d.owner=${owner} and d.source_id=${t.id})
 and not exists(select 1 from emails newer where newer.owner_id=${owner} and newer.received_at>${t.receivedAt} and lower(regexp_replace(newer.subject,'^(re: *)+','','i'))=lower(regexp_replace(${t.subject},'^(re: *)+','','i')) and lower(case when newer.folder='sent' then newer.to_email else newer.from_email end)=lower(case when ${t.folder}='sent' then ${t.toEmail} else ${t.fromEmail} end))`;
  const [mail] = await db
    .select()
    .from(t)
    .where(
      and(
        eligible,
        sql`not exists(select 1 from draft_attempts a where a.owner=${owner} and a.source_id=${t.id})`,
      ),
    )
    .orderBy(desc(t.receivedAt))
    .limit(1);
  if (!mail) return empty;
  const run = await model(owner, { expected: prefs });
  if (!(await reserve("auto:" + owner, 3, 86400))) return empty;
  const [claim] = await db
    .insert(draftAttempts)
    .values({ owner, sourceId: mail.id })
    .onConflictDoNothing()
    .returning();
  if (!claim) return empty;
  const sent = mail.folder === "sent";
  const body = await run(
    "write",
    (sent
      ? "Write a brief follow-up to my unanswered request."
      : "Write a concise response to this incoming request.") +
      " Return only plain text body, without quote. Return exactly SKIP if informational, automated, marketing or no action is needed.",
    { subject: mail.subject, body: mail.body.slice(0, 6000) },
  );
  if (/^SKIP\b/i.test(body) || body.length > 5000) return empty;
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${owner}))`);
    const [current] = await tx
      .select()
      .from(personalAI)
      .where(eq(personalAI.owner, owner))
      .for("update");
    if (
      !current ||
      current.active !== prefs.active ||
      current.openai !== prefs.openai ||
      current.anthropic !== prefs.anthropic ||
      !(sent ? current.followups : current.responses)
    )
      return false;
    const [still] = await tx
      .select()
      .from(t)
      .where(and(eligible, eq(t.id, mail.id), eq(t.folder, mail.folder)));
    if (!still) return false;
    await tx
      .insert(savedDrafts)
      .values({
        owner,
        sourceId: mail.id,
        kind: "reply",
        generated: true,
        toEmail: sent ? mail.toEmail : mail.fromEmail,
        subject: (/^re:/i.test(mail.subject)
          ? mail.subject
          : "Re: " + mail.subject
        ).slice(0, 300),
        body,
        quote: `${mail.fromName} wrote:\n${mail.body.slice(0, 14000)}`,
      });
    return true;
  });
  return { text: created ? "AI draft ready in Drafts." : "" };
}
