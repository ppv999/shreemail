import { db, gmailAccounts as accounts } from "@workspace/db";
import { and, eq, isNotNull, sql } from "drizzle-orm";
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
import { MailError, open, seal } from "./provider";
import { reserve } from "./quota";

// The server keeps one thing about a linked Gmail account: Google's long-lived
// key, sealed. The browser gets a key that works for an hour and talks to Gmail
// itself. A message passes through here only when AI is asked about it
// (mail-ai.ts), and none is ever stored.

type Row = typeof accounts.$inferSelect;

export async function linkOf(owner: string) {
  const [row] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.owner, owner));
  return row as Row | undefined;
}

/** Sends somebody signed in to Google, to link the mailbox they choose there. */
export async function start(owner: string, ask: Access) {
  app();
  if (!(await reserve("gmail-link:" + owner, 10, 600)))
    throw new MailError(429, "Too many attempts. Try again in ten minutes.");
  const row = await linkOf(owner);
  return depart(
    { ask, owner },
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

/** Keeps the mailbox Google has just opened, in place of any linked before. */
export async function link(owner: string, access: Access, grant: Grant) {
  // Its key is dropped, not revoked: that would also end a link already in use.
  if (!allows(grant, access)) throw new Halt("refused");
  if (!grant.access_token || !grant.refresh_token) throw new Halt("expired");
  const values = {
    address: await address(grant.access_token),
    access,
    token: seal(owner, "gmail", grant.refresh_token),
    linked: new Date(),
  };
  const old = await linkOf(owner);
  const [row] = await db
    .insert(accounts)
    .values({ owner, ...values })
    .onConflictDoUpdate({ target: accounts.owner, set: values })
    .returning();
  if (old) await release(old);
  remember(row, grant);
}

async function address(token: string) {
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
  live.delete(row.owner);
  if (live.size >= 1000) live.delete(live.keys().next().value!);
  live.set(row.owner, key);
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
    await db
      .update(accounts)
      .set({ token: null })
      .where(
        and(eq(accounts.owner, row.owner), eq(accounts.token, row.token!)),
      );
    return undefined;
  }
  if (!grant.access_token)
    throw new MailError(502, "Google did not renew access. Try again.");
  return remember(row, grant);
}

export async function state(owner: string, fresh = false) {
  if (!setup()) return { available: false, linked: false };
  const row = await linkOf(owner);
  let key: Key | undefined;
  if (row?.token) {
    const held = live.get(owner);
    if (!fresh && held?.from === row.token && held.until > Date.now() + 300_000)
      key = held;
    else {
      // Several tabs can ask at once; Google is asked once.
      let job = renewing.get(row.token);
      if (!job) {
        const from = row.token;
        job = renew(row).finally(() => renewing.delete(from));
        renewing.set(from, job);
      }
      key = await job;
    }
  }
  return {
    available: true,
    linked: !!key,
    address: row?.address,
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
export async function release(row: Row) {
  live.delete(row.owner);
  if (!row.token) return { revoked: true };
  // Google ends every link to an address together. While one is still kept,
  // by somebody else or made anew, only this key is forgotten.
  const [other] = await db
    .select({ owner: accounts.owner })
    .from(accounts)
    .where(
      and(
        eq(sql`lower(${accounts.address})`, row.address.toLowerCase()),
        isNotNull(accounts.token),
      ),
    )
    .limit(1);
  if (other) return { revoked: false, shared: true };
  try {
    const { error } = await google("revoke", {
      token: open(row.owner, "gmail", row.token),
    });
    return { revoked: !error || error === "invalid_token" };
  } catch {
    return { revoked: false };
  }
}
export async function unlink(owner: string) {
  const [row] = await db
    .delete(accounts)
    .where(eq(accounts.owner, owner))
    .returning();
  return {
    available: !!setup(),
    linked: false,
    ...(row ? await release(row) : { revoked: true }),
  };
}
