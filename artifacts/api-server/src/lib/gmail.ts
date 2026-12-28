import { createHash, randomBytes } from "node:crypto";
import { db, gmailAccounts as accounts } from "@workspace/db";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { origin } from "../mcp/oauth";
import { MailError, open, seal, vault } from "./provider";
import { reserve } from "./quota";

// The server keeps one thing about a linked Gmail account: Google's long-lived
// key, sealed. The browser gets a key that works for an hour and talks to Gmail
// itself, so no message passes through this server or is stored on it.

export type Access = "readonly" | "modify";
type Row = typeof accounts.$inferSelect;
type Attempt = {
  owner: string;
  access: Access;
  state: string;
  verifier: string;
  until: number;
  code?: string;
};
type Grant = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
};

export const callback = "/api/gmail/oauth/callback";
/** Long enough to choose an account and read Google's pages. */
export const attemptMs = 600_000;
const scope = (access: Access) =>
  `https://www.googleapis.com/auth/gmail.${access}`;
const random = () => randomBytes(32).toString("base64url");

function setup() {
  const client_id = process.env.GMAIL_OAUTH_CLIENT_ID?.trim();
  const client_secret = process.env.GMAIL_OAUTH_CLIENT_SECRET?.trim();
  return client_id && client_secret && origin && vault()
    ? { client_id, client_secret }
    : undefined;
}
function app() {
  const found = setup();
  if (!found) throw new MailError(503, "Gmail linking is not switched on yet.");
  return found;
}

/** Google's answer, agreed or refused. Throws when there is no answer. */
async function google(path: "token" | "revoke", body: Record<string, string>) {
  try {
    const response = await fetch("https://oauth2.googleapis.com/" + path, {
      method: "POST",
      body: new URLSearchParams(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status < 500) return (await response.json()) as Grant;
  } catch {
    // Never pass on the cause: the request holds keys.
  }
  throw new MailError(502, "Google did not answer. Try again.");
}

// An attempt travels sealed in the person's own browser, so only that browser
// can finish it, and only while the same person is signed in.
const pack = (attempt: Attempt) =>
  Buffer.from(
    seal("", "gmail-link", JSON.stringify(attempt)),
    "base64",
  ).toString("base64url");
function unpack(raw: string) {
  try {
    const attempt = JSON.parse(open("", "gmail-link", raw)) as Attempt;
    return attempt.until > Date.now() ? attempt : undefined;
  } catch {
    return undefined;
  }
}

/** Step 1: where to send the person, and what their browser holds meanwhile. */
export async function start(owner: string, access: Access) {
  const { client_id } = app();
  if (!(await reserve("gmail-link:" + owner, 10, 600)))
    throw new MailError(429, "Too many attempts. Try again in ten minutes.");
  const state = random(),
    verifier = random();
  const [row] = await db
    .select({ address: accounts.address })
    .from(accounts)
    .where(eq(accounts.owner, owner));
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id,
    redirect_uri: origin + callback,
    response_type: "code",
    scope: scope(access),
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    // Google sends a long-lived key only when asked this way every time.
    access_type: "offline",
    prompt: "select_account consent",
    ...(row ? { login_hint: row.address } : {}),
  }).toString();
  return {
    url: url.href,
    attempt: pack({
      owner,
      access,
      state,
      verifier,
      until: Date.now() + attemptMs,
    }),
  };
}

/** Step 2: the person returns from Google. Nothing is linked yet. */
export function arrive(raw: string, query: Record<string, unknown>) {
  const attempt = unpack(raw);
  if (!attempt || query.state !== attempt.state)
    return { result: "expired" as const };
  if (typeof query.code !== "string" || query.code.length > 1024)
    return { result: "cancelled" as const };
  return {
    result: "finish" as const,
    attempt: pack({ ...attempt, code: query.code }),
  };
}

/** Step 3: the page, signed in as the person who started, completes the link. */
export async function finish(owner: string, raw: string) {
  const keys = app();
  const attempt = unpack(raw);
  if (!attempt?.code || attempt.owner !== owner)
    throw new MailError(409, "This attempt has ended. Start again.");
  const grant = await google("token", {
    ...keys,
    grant_type: "authorization_code",
    code: attempt.code,
    code_verifier: attempt.verifier,
    redirect_uri: origin + callback,
  });
  if (grant.error === "invalid_client")
    throw new MailError(503, "The app's Google client ID or secret is wrong.");
  if (!grant.access_token || !grant.refresh_token)
    throw new MailError(409, "Google did not complete the link. Start again.");
  // Its key is dropped, not revoked: that would also end a link already in use.
  if (!grant.scope?.split(" ").includes(scope(attempt.access)))
    throw new MailError(
      409,
      "Google was not allowed to share Gmail. Start again and tick the Gmail box on Google's page.",
    );
  const values = {
    address: await address(grant.access_token),
    access: attempt.access,
    token: seal(owner, "gmail", grant.refresh_token),
    linked: new Date(),
  };
  const [old] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.owner, owner));
  const [row] = await db
    .insert(accounts)
    .values({ owner, ...values })
    .onConflictDoUpdate({ target: accounts.owner, set: values })
    .returning();
  // Ending the old key of the same address would end the new one with it.
  if (old && old.address !== row.address) await release(old);
  remember(row, grant);
  return state(owner);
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
    if (/SERVICE_DISABLED|accessNotConfigured/.test(data))
      throw new MailError(
        503,
        "The Gmail API is not switched on in the app's Google project.",
      );
  } catch (error) {
    if (error instanceof MailError) throw error;
  }
  throw response?.status === 400
    ? new MailError(409, "This Google account has no Gmail mailbox.")
    : new MailError(502, "Gmail did not answer. Try again.");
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
  const [row] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.owner, owner));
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

/** Ends access at Google, and says whether Google confirmed it. */
async function release(row: Row) {
  if (!row.token) return { revoked: true };
  // Google ends every link to an address together. While somebody else here
  // has linked it too, only this person's key is forgotten.
  const [other] = await db
    .select({ owner: accounts.owner })
    .from(accounts)
    .where(
      and(
        eq(accounts.address, row.address),
        ne(accounts.owner, row.owner),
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
  live.delete(owner);
  return {
    available: !!setup(),
    linked: false,
    ...(row ? await release(row) : { revoked: true }),
  };
}
