import { createHash, randomBytes } from "node:crypto";
import { origin } from "./origin";
import type { Person } from "./people";
import { MailError } from "./mail-error";
import { open, seal, vault } from "./vault";

// One trip to Google's own pages signs a person in and opens their Gmail. They
// come back with a code only this server can use.

export type Access = "readonly" | "modify";
/** What a trip is for. */
export type Trip = {
  /** The access to Gmail to ask for on the way. */
  ask: Access;
  /** Somebody signed in already, who only links a mailbox. */
  owner?: string;
  /** The mailbox this trip links again, by its name here. */
  mailbox?: string;
  /** Opens `mailbox` for connected assistants, with the client Google wants for
   * those. */
  agent?: boolean;
  /** A page of the app to go on to. */
  to?: string;
};
type Sealed = Trip & {
  state: string;
  verifier: string;
  nonce: string;
  until: number;
};
export type Grant = {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
};
/** Something the person has to know about. The page has the words for it. */
export class Halt extends Error {
  constructor(
    public reason:
      | "expired"
      | "cancelled"
      | "refused"
      | "empty"
      | "full"
      | "other"
      | "off"
      | "silent",
  ) {
    super(reason);
  }
}

export const callback = "/api/gmail/oauth/callback";
/** Long enough to choose an account and read Google's pages. */
export const tripMs = 600_000;
export const scope = (access: Access) =>
  `https://www.googleapis.com/auth/gmail.${access}`;
const random = () => randomBytes(32).toString("base64url");

/**
 * The app's client at Google. Google keeps AI agents apart: what assistants do
 * runs over a client of its own, and is off where there is none.
 */
export function setup(agent = false) {
  const [id, secret] = agent
    ? [
        process.env.GMAIL_MCP_OAUTH_CLIENT_ID,
        process.env.GMAIL_MCP_OAUTH_CLIENT_SECRET,
      ]
    : [
        process.env.GMAIL_OAUTH_CLIENT_ID,
        process.env.GMAIL_OAUTH_CLIENT_SECRET,
      ];
  const client_id = id?.trim();
  const client_secret = secret?.trim();
  return client_id && client_secret && origin && vault()
    ? { client_id, client_secret }
    : undefined;
}
export function app(agent = false) {
  const found = setup(agent);
  if (!found) throw new MailError(503, "Google is not set up here yet.");
  return found;
}

/** Google's answer, agreed or refused. Throws when there is no answer. */
export async function google(
  path: "token" | "revoke",
  body: Record<string, string>,
) {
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

/**
 * Where to send the person, and what their browser holds meanwhile. It travels
 * sealed, so only that browser can finish the trip.
 */
export function depart(trip: Trip, extra: Record<string, string>) {
  const { client_id } = app(trip.agent);
  const state = random(),
    verifier = random(),
    nonce = random();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id,
    redirect_uri: origin + callback,
    response_type: "code",
    // Asked together with who they are, Gmail gets its own box to tick there.
    scope: "openid email profile " + scope(trip.ask),
    state,
    nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    ...extra,
  }).toString();
  const sealed: Sealed = {
    ...trip,
    state,
    verifier,
    nonce,
    until: Date.now() + tripMs,
  };
  return {
    url: url.href,
    held: Buffer.from(
      seal("", "google-trip", JSON.stringify(sealed)),
      "base64",
    ).toString("base64url"),
  };
}

/** The trip this browser is on, if `state` shows that Google sent it back. */
export function returned(held: string, state: unknown) {
  try {
    const trip = JSON.parse(open("", "google-trip", held)) as Sealed;
    return trip.state === state && trip.until > Date.now() ? trip : undefined;
  } catch {
    return undefined;
  }
}

/** Turns the code into keys, and says whose they are. */
export async function exchange(trip: Sealed, code: string) {
  const keys = app(trip.agent);
  const grant = await google("token", {
    ...keys,
    grant_type: "authorization_code",
    code,
    code_verifier: trip.verifier,
    redirect_uri: origin + callback,
  });
  if (grant.error === "invalid_client") {
    console.error(
      `Google refused ${trip.agent ? "GMAIL_MCP" : "GMAIL"}_OAUTH_CLIENT_ID and its secret.`,
    );
    throw new Halt("off");
  }
  const person = identify(grant.id_token, trip.nonce, keys.client_id);
  if (!grant.access_token || !person) throw new Halt("expired");
  return { grant: { ...grant, access_token: grant.access_token }, person };
}

/**
 * Reads who signed in. The token comes straight from Google over TLS, so its
 * signature needs no check (OpenID Connect Core 1.0, section 3.1.3.7).
 */
function identify(
  token: string | undefined,
  nonce: string,
  client: string,
): Person | undefined {
  let claims;
  try {
    claims = JSON.parse(
      Buffer.from(token!.split(".")[1], "base64url").toString(),
    );
  } catch {
    return undefined;
  }
  const { iss, aud, exp, sub, email, name, hd } = claims;
  if (
    !["https://accounts.google.com", "accounts.google.com"].includes(iss) ||
    aud !== client ||
    claims.nonce !== nonce ||
    !(exp * 1000 > Date.now()) ||
    !/^\d{1,255}$/.test(sub) ||
    typeof email !== "string"
  )
    return undefined;
  return {
    id: sub,
    email,
    name: typeof name === "string" ? name : "",
    // The two kinds of address Google answers for itself. The others belong to
    // whoever runs them, and can change hands.
    proven:
      String(claims.email_verified) === "true" &&
      (/@gmail\.com$/i.test(email) || !!hd),
  };
}
