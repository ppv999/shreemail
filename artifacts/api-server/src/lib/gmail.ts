import { createHash } from "node:crypto";
import {
  db,
  gmailAccounts as accounts,
  gmailAgents,
  gmailRequests,
  gmailMore as more,
  mailTrays,
  people,
} from "@workspace/db";
import { and, eq, getTableColumns, isNotNull, sql } from "drizzle-orm";
import {
  app,
  depart,
  google,
  Halt,
  scope,
  setup,
  type Access,
  type Grant,
} from "./google";
import { MailError } from "./mail-error";
import { open, seal } from "./vault";
import { reserve } from "./quota";

// The server keeps one thing about each linked Gmail account: Google's long-lived
// key, sealed. The browser gets a key that works for an hour and talks to Gmail
// itself. A message passes through here only when AI is asked about it
// (mail-ai.ts), and none is ever stored.

/** How many mailboxes one person can link. */
export const most = 5;
type Row = typeof accounts.$inferSelect & { first: boolean };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The table a row is in. Both have the same columns. */
const home = (first: boolean) =>
  first ? accounts : (more as unknown as typeof accounts);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Names a mailbox without its address, so none shows up in a web address. */
export const nameOf = ({ owner, address }: Pick<Row, "owner" | "address">) =>
  createHash("sha256")
    .update(owner + " " + address.toLowerCase())
    .digest("base64url")
    .slice(0, 16);

/**
 * The person's mailboxes, in the order their tabs have. Both tables are read at
 * one moment: one can move up from the second to the first in between.
 */
export async function linksOf(
  owner: string,
  tx: Tx | typeof db = db,
): Promise<Row[]> {
  const read = (first: boolean) => {
    const table = home(first);
    return tx
      .select({
        ...getTableColumns(table),
        first: sql<boolean>`${sql.raw(String(first))}`.as("first"),
      })
      .from(table)
      .where(eq(table.owner, owner));
  };
  return read(true)
    .unionAll(read(false))
    .orderBy(sql`"first" desc, "linked", "address"`);
}
/** Changes of one person's mailboxes happen one after the other. */
export const inTurn = <T>(owner: string, change: (tx: Tx) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx
      .select({ id: people.id })
      .from(people)
      .where(eq(people.id, owner))
      .for("no key update");
    return change(tx);
  });
/** What is kept of a mailbox beside its link goes with the link. */
async function forgetRest(tx: Tx, { owner, address }: Row) {
  for (const table of [mailTrays, gmailAgents, gmailRequests])
    await tx
      .delete(table)
      .where(
        and(eq(table.owner, owner), eq(table.address, address.toLowerCase())),
      );
}
const list = (rows: Row[]) =>
  rows.map((row) => ({
    id: nameOf(row),
    address: row.address,
    access: row.access as Access,
    linked: !!row.token,
  }));

/**
 * Sends somebody signed in to Google, to link the mailbox they choose there:
 * another one, or again the one named by `mailbox`.
 */
export async function start(owner: string, ask: Access, mailbox?: string) {
  app();
  if (!(await reserve("gmail-link:" + owner, 10, 600)))
    throw new MailError(429, "Too many attempts. Try again in ten minutes.");
  const rows = await linksOf(owner);
  const row = mailbox
    ? rows.find((one) => nameOf(one) === mailbox)
    : rows.length === 1 && !rows[0].token
      ? rows[0]
      : undefined;
  if (!row && rows.length >= most)
    throw new MailError(409, `You can link up to ${most} inboxes.`);
  return depart(
    { ask, owner, ...(row ? { mailbox: nameOf(row) } : {}) },
    {
      // Google sends a long-lived key only when asked this way every time.
      prompt: "select_account consent",
      ...(row ? { login_hint: row.address } : {}),
    },
  );
}

/** Whether they let the app into Gmail. The box on Google's page can be empty. */
export const allows = (grant: Grant, access: Access) =>
  !!grant.scope?.split(" ").includes(scope(access));

/**
 * Keeps the mailbox Google has just opened, beside the others. It takes the
 * place of the one named by `mailbox` when Google had ended that link.
 */
export async function link(
  owner: string,
  access: Access,
  grant: Grant,
  mailbox?: string,
) {
  // Its key is dropped, not revoked: that would also end a link already in use.
  if (!allows(grant, access)) throw new Halt("refused");
  if (!grant.access_token || !grant.refresh_token) throw new Halt("expired");
  const values = {
    address: await address(grant.access_token),
    access,
    token: seal(owner, "gmail", grant.refresh_token),
  };
  const { old, row, count } = await inTurn(owner, async (tx) => {
    const rows = await linksOf(owner, tx);
    const old =
      rows.find((one) => same(one.address, values.address)) ??
      rows.find((one) => !one.token && nameOf(one) === mailbox);
    if (!old && rows.length >= most) throw new Halt("full");
    const first = old ? old.first : !rows.some((one) => one.first);
    if (old && !same(old.address, values.address)) await forgetRest(tx, old);
    const table = home(first);
    const [row] = old
      ? await tx
          .update(table)
          .set(values)
          .where(and(eq(table.owner, owner), eq(table.address, old.address)))
          .returning()
      : await tx
          .insert(table)
          .values({ owner, ...values })
          .returning();
    return { old, row: { ...row, first }, count: rows.length + (old ? 0 : 1) };
  });
  if (old) await release(old);
  remember(row, grant);
  // Only somebody with several has to be told which one to show.
  return count > 1 ? nameOf(row) : undefined;
}

export async function address(token: string) {
  let response: Response | undefined;
  try {
    response = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/profile",
      {
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      },
    );
    const data = await response.text();
    if (response.ok) return String(JSON.parse(data).emailAddress);
    if (/SERVICE_DISABLED|accessNotConfigured/.test(data)) {
      console.error("Switch on the Gmail API in the app's Google project.");
      throw new Halt("off");
    }
  } catch (error) {
    if (error instanceof Halt) throw error;
  }
  throw new Halt(response?.status === 400 ? "empty" : "silent");
}

// Hour-long keys, held in memory only and tied to the sealed key they came from.
type Key = { from: string; token: string; until: number };
const live = new Map<string, Key>();
const renewing = new Map<string, Promise<Key | undefined>>();
function remember(row: Row, grant: Grant) {
  const key = {
    from: row.token!,
    token: grant.access_token!,
    until: Date.now() + (grant.expires_in ?? 3600) * 1000,
  };
  live.delete(nameOf(row));
  if (live.size >= 1000) live.delete(live.keys().next().value!);
  live.set(nameOf(row), key);
  return key;
}
/** Nothing when Google, or a changed vault key, has ended the link. */
async function renew(row: Row) {
  let refresh_token;
  try {
    refresh_token = open(row.owner, "gmail", row.token!);
  } catch {
    return undefined;
  }
  const grant = await google("token", {
    ...app(),
    grant_type: "refresh_token",
    refresh_token,
  });
  if (grant.error === "invalid_grant") {
    live.delete(nameOf(row));
    // It can have moved up meanwhile.
    await inTurn(row.owner, async (tx) => {
      for (const table of [home(true), home(false)])
        await tx
          .update(table)
          .set({ token: null })
          .where(and(eq(table.owner, row.owner), eq(table.token, row.token!)));
    });
    return undefined;
  }
  if (!grant.access_token)
    throw new MailError(502, "Google did not renew access. Try again.");
  return remember(row, grant);
}

/** One mailbox with its key, the first one unless `mailbox` names another. */
export async function state(owner: string, fresh = false, mailbox?: string) {
  if (!setup()) return { available: false, linked: false };
  const rows = await linksOf(owner);
  const row = mailbox ? rows.find((one) => nameOf(one) === mailbox) : rows[0];
  let key: Key | undefined;
  if (row?.token) {
    const held = live.get(nameOf(row));
    if (!fresh && held?.from === row.token && held.until > Date.now() + 300_000)
      key = held;
    else {
      // Several tabs can ask at once; Google is asked once.
      const which = nameOf(row) + row.token;
      let job = renewing.get(which);
      if (!job) {
        job = renew(row).finally(() => renewing.delete(which));
        renewing.set(which, job);
      }
      key = await job;
    }
  }
  return {
    available: true,
    linked: !!key,
    address: row?.address,
    ...(row ? { mailbox: nameOf(row) } : {}),
    ...(rows.length
      ? {
          mailboxes: list(
            rows.map((one) =>
              one === row && !key ? { ...one, token: null } : one,
            ),
          ),
        }
      : {}),
    ...(key
      ? {
          access: row!.access as Access,
          token: key.token,
          seconds: Math.floor((key.until - Date.now()) / 1000),
        }
      : {}),
  };
}

/**
 * Ends the access of a link that is no longer kept here, and says whether
 * Google confirmed it.
 */
export async function release(row: Omit<Row, "first">) {
  live.delete(nameOf(row));
  if (!row.token) return { revoked: true };
  // Google ends every link to an address together. While one is still kept,
  // by somebody else or made anew, only this key is forgotten.
  const kept = (first: boolean) => {
    const table = home(first);
    return db
      .select({ owner: table.owner })
      .from(table)
      .where(
        and(
          eq(sql`lower(${table.address})`, row.address.toLowerCase()),
          isNotNull(table.token),
        ),
      );
  };
  const others = await kept(true).unionAll(kept(false)).limit(1);
  if (others.length) return { revoked: false, shared: true };
  try {
    const { error } = await google("revoke", {
      token: open(row.owner, "gmail", row.token),
    });
    return { revoked: !error || error === "invalid_token" };
  } catch {
    return { revoked: false };
  }
}
export async function unlink(owner: string, mailbox?: string) {
  const { row, left } = await inTurn(owner, async (tx) => {
    const rows = await linksOf(owner, tx);
    const row = mailbox ? rows.find((one) => nameOf(one) === mailbox) : rows[0];
    const left = rows.filter((one) => one !== row);
    const drop = ({ first, address }: Row) =>
      tx
        .delete(home(first))
        .where(
          and(eq(home(first).owner, owner), eq(home(first).address, address)),
        );
    if (row) {
      await drop(row);
      await forgetRest(tx, row);
    }
    if (row?.first && left[0]) {
      const { first: _, ...next } = left[0];
      await drop(left[0]);
      await tx.insert(accounts).values(next);
      left[0] = { ...next, first: true };
    }
    return { row, left };
  });
  return {
    available: !!setup(),
    linked: false,
    ...(row ? await release(row) : { revoked: true }),
    ...(left.length ? { mailboxes: list(left) } : {}),
  };
}
