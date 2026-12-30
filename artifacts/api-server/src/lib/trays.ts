import { db, mailTrays, people } from "@workspace/db";
import {
  cleanTrays,
  NO_TRAYS,
  normalizeAccount,
  saveable,
  type TrayState,
} from "@workspace/trays";
import { and, eq } from "drizzle-orm";
import { linksOf, nameOf } from "./gmail";
import { MailError } from "./mail-error";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const of = (owner: string, address: string) =>
  and(eq(mailTrays.owner, owner), eq(mailTrays.address, address));

/** A mailbox this person linked, the first one unless `address` names another. */
async function linked(owner: string, address: string | undefined, tx: Tx) {
  const rows = await linksOf(owner, tx);
  const asked = address && normalizeAccount(address);
  const row = asked
    ? rows.find((one) => normalizeAccount(one.address) === asked)
    : rows[0];
  if (!row)
    throw new MailError(
      404,
      asked ? "This inbox is not linked." : "No Gmail inbox is linked.",
    );
  return row;
}

/**
 * The trays of one mailbox. `change` gets what is saved and answers with what
 * to save instead, or with nothing to leave it. Changes of one person happen
 * one after the other.
 */
export async function trays(
  owner: string,
  address?: string,
  change?: (state: TrayState, version: number) => TrayState | undefined,
) {
  return db.transaction(async (tx) => {
    if (change)
      await tx
        .select({ id: people.id })
        .from(people)
        .where(eq(people.id, owner))
        .for("no key update");
    const box = await linked(owner, address, tx);
    const key = normalizeAccount(box.address);
    const [row] = await tx.select().from(mailTrays).where(of(owner, key));
    let state = row ? cleanTrays(row.trays) : NO_TRAYS;
    let version = row?.version ?? 0;
    const next = change?.(state, version);
    if (next) {
      state = next;
      version++;
      const values = { version, trays: saveable(state) };
      if (row) await tx.update(mailTrays).set(values).where(of(owner, key));
      else
        await tx.insert(mailTrays).values({ owner, address: key, ...values });
    }
    return { address: box.address, mailbox: nameOf(box), version, state };
  });
}

/** What a browser asks for: the trays as saved, or with its own changes. */
export async function syncTrays(
  owner: string,
  address: string,
  saved?: unknown,
  since?: number,
) {
  const { mailbox, version, state } = await trays(
    owner,
    address,
    saved === undefined
      ? undefined
      : (_, version) => {
          if (version !== since)
            throw new MailError(409, "The trays changed elsewhere.");
          return cleanTrays(saved);
        },
  );
  return { mailbox, version, saved: saveable(state) };
}
