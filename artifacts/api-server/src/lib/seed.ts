import { sql, eq } from "drizzle-orm";
import { db, emailsTable } from "@workspace/db";

export const ME = { name: "You", email: "you@shreemail.example" };

type Sample = [
  name: string,
  email: string,
  category: "important" | "other",
  hoursAgo: number,
  subject: string,
  body: string,
];

const samples: Sample[] = [
  [
    "Priya Raman",
    "priya@northwind.example",
    "important",
    1,
    "Q1 roadmap: need your call by Tuesday",
    "Hi,\n\nWe have room for two of the three bets next quarter: the mobile redesign, the billing rebuild, or the partner API.\n\nMy vote is billing plus the API. Can you confirm by Tuesday so I can brief the team?\n\nPriya",
  ],
  [
    "Daniel Okafor",
    "daniel@lumen.example",
    "important",
    3,
    "Contract redlines attached to the shared folder",
    "Hello,\n\nLegal is fine with everything except the renewal clause. I suggested a 60 day notice period instead of 30.\n\nLet me know if that works and I will send the final copy for signature.\n\nDaniel",
  ],
  [
    "Mei Tanaka",
    "mei@studio.example",
    "important",
    7,
    "Homepage concepts are ready",
    "Two directions for you to look at. The first is calm and editorial, the second is bolder and product led.\n\nCould we take 20 minutes this week to pick one?\n\nMei",
  ],
  [
    "Arjun Mehta",
    "arjun@northwind.example",
    "important",
    26,
    "Re: Offsite dates",
    "The second week of February works for everyone except Sam. Shall I book it anyway and have Sam join remotely?\n\nArjun",
  ],
  [
    "Sofia Alvarez",
    "sofia@harbor.example",
    "important",
    50,
    "Intro: meet our new head of data",
    "Wanted to connect you with Noor, who joins us in January. You two will be working together on the reporting project.",
  ],
  [
    "The Weekly Brief",
    "news@weeklybrief.example",
    "other",
    5,
    "Five ideas worth your Sunday",
    "This week: why small teams ship faster, a case for fewer meetings, and the quiet return of the personal website.",
  ],
  [
    "Cloudline Billing",
    "billing@cloudline.example",
    "other",
    30,
    "Your December receipt",
    "Thanks for your payment. Your receipt for December is available in your account.",
  ],
  [
    "Trailhead Air",
    "trips@trailhead.example",
    "other",
    74,
    "Check in opens soon",
    "Your flight departs in three days. Online check in opens 48 hours before departure.",
  ],
];

export async function seedIfEmpty(ownerId: string): Promise<void> {
  const first = await db
    .select({ id: emailsTable.id })
    .from(emailsTable)
    .where(eq(emailsTable.ownerId, ownerId))
    .limit(1);
  if (first.length) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ownerId}))`);
    const existing = await tx
      .select({ id: emailsTable.id })
      .from(emailsTable)
      .where(eq(emailsTable.ownerId, ownerId))
      .limit(1);
    if (existing.length > 0) return;
    await tx.insert(emailsTable).values(
      samples.map(
        ([fromName, fromEmail, category, hoursAgo, subject, body]) => ({
          ownerId,
          fromName,
          fromEmail,
          category,
          subject,
          body,
          toEmail: ME.email,
          receivedAt: new Date(Date.now() - hoursAgo * 3_600_000),
        }),
      ),
    );
  });
}
