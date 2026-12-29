import { db, savedDrafts as d, emailsTable as mail } from "@workspace/db";
import { and, eq, desc, sql } from "drizzle-orm";
import { SaveDraftBody, DiscardDraftBody } from "@workspace/api-zod";
import { MailError } from "./mail-error";
export function draftFilter(
  owner: string,
  ref: ReturnType<typeof DiscardDraftBody.parse>,
) {
  return and(eq(d.owner, owner), eq(d.id, ref.id), eq(d.version, ref.version));
}
function present({ owner, sourceId, ...rest }: typeof d.$inferSelect) {
  return { ...rest, sourceId: sourceId ?? undefined };
}
export async function listDrafts(owner: string) {
  return (
    await db.select().from(d).where(eq(d.owner, owner)).orderBy(desc(d.updated))
  ).map(present);
}
export async function saveDraft(owner: string, raw: unknown) {
  const { previous, ...item } = SaveDraftBody.parse(raw);
  if (item.sourceId) {
    const [source] = await db
      .select({ id: mail.id })
      .from(mail)
      .where(and(eq(mail.ownerId, owner), eq(mail.id, item.sourceId)));
    if (!source) throw new MailError(404, "Source unavailable.");
  }
  const [row] = previous
    ? await db
        .update(d)
        .set({ ...item, updated: new Date(), version: sql`${d.version}+1` })
        .where(draftFilter(owner, previous))
        .returning()
    : await db
        .insert(d)
        .values({ ...item, owner })
        .returning();
  if (!row)
    throw new MailError(
      409,
      "This draft changed elsewhere. Save a separate copy.",
    );
  return present(row);
}
export async function discardDraft(owner: string, raw: unknown) {
  const [row] = await db
    .delete(d)
    .where(draftFilter(owner, DiscardDraftBody.parse(raw)))
    .returning({ id: d.id });
  if (!row)
    throw new MailError(409, "Draft changed. Reopen Drafts before discarding.");
  return { text: "Discarded" };
}
