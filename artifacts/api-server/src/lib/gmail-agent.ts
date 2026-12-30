import { db, gmailAgents, gmailRequests } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { address, allows, inTurn, linksOf, nameOf } from "./gmail";
import { app, depart, google, Halt, setup, type Grant } from "./google";
import { MailError } from "./mail-error";
import { reserve } from "./quota";
import { open, seal } from "./vault";

// Google lets AI agents reach Gmail only through its own MCP server. This file
// keeps the key for it, one for each mailbox its owner opened for assistants,
// and carries calls there. Assistants never get the key.

const endpoint = "https://gmailmcp.googleapis.com/mcp/v1";
const version = "2026-07-28";
/** Requests a day that Google allows this app, all people together. */
const day = 5000;
/** What one person can use of them, so that nobody uses up everybody's. */
const share = 500;

export const agentsOn = () => !!setup(true);
const of = (owner: string, address: string) =>
  and(
    eq(gmailAgents.owner, owner),
    eq(gmailAgents.address, address.toLowerCase()),
  );
type Tx = Pick<typeof db, "delete" | "update">;
/**
 * Takes away the key, or only `token` if it is still that one, and what waits to
 * be sent from there. A mail already on its way settles by itself.
 */
async function drop(tx: Tx, owner: string, address: string, token?: string) {
  const { rowCount } = await tx
    .delete(gmailAgents)
    .where(
      and(of(owner, address), token ? eq(gmailAgents.token, token) : undefined),
    );
  if (!rowCount) return;
  await tx
    .update(gmailRequests)
    .set({ status: "cancelled", sealed: "" })
    .where(
      and(
        eq(gmailRequests.owner, owner),
        eq(gmailRequests.address, address.toLowerCase()),
        inArray(gmailRequests.status, ["review", "asking"]),
      ),
    );
}
async function linkOf(owner: string, mailbox: string) {
  const row = (await linksOf(owner)).find((one) => nameOf(one) === mailbox);
  if (!row) throw new MailError(404, "This inbox is not linked.");
  return row;
}

/** Whether assistants may still use this mailbox. Closing it waits for `tx`. */
export const isOpen = async (
  tx: Pick<typeof db, "select">,
  owner: string,
  address: string,
) =>
  !!(
    await tx
      .select({ address: gmailAgents.address })
      .from(gmailAgents)
      .where(of(owner, address))
      .for("key share")
  ).length;

/** This person's mailboxes, and which of them assistants may use. */
export async function agentBoxes(owner: string) {
  if (!agentsOn()) return [];
  const [rows, open] = await Promise.all([
    linksOf(owner),
    db
      .select({ address: gmailAgents.address })
      .from(gmailAgents)
      .where(eq(gmailAgents.owner, owner)),
  ]);
  return rows.map((row) => ({
    id: nameOf(row),
    address: row.address,
    open: open.some((one) => one.address === row.address.toLowerCase()),
  }));
}

/** Sends the person to Google, to open a linked mailbox for assistants. */
export async function startAgent(owner: string, mailbox: string) {
  app(true);
  if (!(await reserve("gmail-link:" + owner, 10, 600)))
    throw new MailError(429, "Too many attempts. Try again in ten minutes.");
  const row = await linkOf(owner, mailbox);
  return depart(
    { ask: "modify", owner, mailbox, agent: true },
    { prompt: "consent", login_hint: row.address },
  );
}
export async function linkAgent(
  owner: string,
  grant: Grant,
  mailbox: string | undefined,
) {
  if (!allows(grant, "modify")) throw new Halt("refused");
  if (!grant.access_token || !grant.refresh_token) throw new Halt("expired");
  const chosen = await address(grant.access_token);
  const token = seal(owner, "gmail-agent", grant.refresh_token);
  return inTurn(owner, async (tx) => {
    // Another account chosen on Google's page opens nothing here.
    const row = (await linksOf(owner, tx)).find(
      (one) => nameOf(one) === mailbox,
    );
    if (row?.address.toLowerCase() !== chosen.toLowerCase())
      throw new Halt("other");
    await tx
      .insert(gmailAgents)
      .values({ owner, address: chosen.toLowerCase(), token })
      .onConflictDoUpdate({
        target: [gmailAgents.owner, gmailAgents.address],
        set: { token },
      });
    return nameOf(row);
  });
}
/**
 * Closes a mailbox for assistants. The key is only forgotten: giving it back
 * would make Google end the link of the mailbox itself too.
 */
export async function closeAgent(owner: string, mailbox: string) {
  const row = await linkOf(owner, mailbox);
  await db.transaction((tx) => drop(tx, owner, row.address));
}

/** The mailbox a tool works on, the first open one unless one is named. */
export async function agentBox(owner: string, asked?: string) {
  if (!agentsOn())
    throw new MailError(503, "Gmail for assistants is not set up here.");
  const boxes = await agentBoxes(owner);
  const box = asked
    ? boxes.find((one) => one.address.toLowerCase() === asked.toLowerCase())
    : boxes.find((one) => one.open);
  if (!box?.open)
    throw new MailError(
      403,
      "This inbox is not open for assistants. The person can open it in ShreeMail: Settings, Assistants.",
    );
  return box.address.toLowerCase();
}

// Hour-long keys, in memory only, by their owner and the sealed key they came
// from.
const live = new Map<string, { token: string; until: number }>();
async function keyOf(owner: string, address: string) {
  const [row] = await db.select().from(gmailAgents).where(of(owner, address));
  const closed = new MailError(
    403,
    "Google ended this access. Open the inbox for assistants again in ShreeMail: Settings, Assistants.",
  );
  if (!row) throw closed;
  const place = owner + " " + row.token;
  const held = live.get(place);
  if (held && held.until > Date.now() + 60_000) return held.token;
  let refresh_token;
  try {
    refresh_token = open(owner, "gmail-agent", row.token);
  } catch {
    throw closed;
  }
  const grant = await google("token", {
    ...app(true),
    grant_type: "refresh_token",
    refresh_token,
  });
  live.delete(place);
  if (grant.error === "invalid_grant") {
    await db.transaction((tx) => drop(tx, owner, address, row.token));
    throw closed;
  }
  if (!grant.access_token)
    throw new MailError(502, "Google did not renew access. Try again.");
  if (live.size >= 1000) live.delete(live.keys().next().value!);
  live.set(place, {
    token: grant.access_token,
    until: Date.now() + (grant.expires_in ?? 3600) * 1000,
  });
  return grant.access_token;
}

/** Google's question before it does something, and what it needs to go on. */
export type Question = {
  message: string;
  title: string;
  choices: { id: string; label: string }[];
  state: string;
};
type Answer =
  | { question: Question }
  | { question?: undefined; refused?: string; data: Record<string, unknown> };
/** No answer came, so nobody can say whether Google did it. */
export class Unsure extends MailError {
  constructor() {
    super(502, "Google did not answer.");
  }
}

/** Not a call, unknown, wrong fields, or it needs a way to ask the person. */
const refusals = [-32600, -32601, -32602, -32021];

/** Calls one tool of Google's server. `reply` answers its question. */
export async function callGmail(
  owner: string,
  address: string,
  name: string,
  args: Record<string, unknown>,
  reply?: { state: string; choice: string },
): Promise<Answer> {
  const token = await keyOf(owner, address);
  // Google counts a search and a list of drafts as ten.
  const cost = /^(search_threads|list_drafts)$/.test(name) ? 10 : 1;
  if (!(await reserve("gmail-mcp:" + owner, share, 86_400, cost)))
    throw new MailError(429, "Today's limit for assistants is reached.");
  if (!(await reserve("gmail-mcp", day, 86_400, cost))) {
    console.warn("Google's daily limit for assistants is reached.");
    throw new MailError(429, "ShreeMail's limit for today is reached.");
  }
  let body;
  let status = 0;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": version,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name,
          arguments: args,
          ...(reply
            ? {
                requestState: reply.state,
                inputResponses: {
                  approval_choice: {
                    action: "accept",
                    content: { approval_choice: reply.choice },
                  },
                },
              }
            : {}),
          _meta: {
            "io.modelcontextprotocol/protocolVersion": version,
            "io.modelcontextprotocol/clientInfo": {
              name: "ShreeMail",
              version: "1.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {
              elicitation: { form: {} },
            },
          },
        },
      }),
    });
    status = response.status;
    body = parse(await response.text());
  } catch {
    // Never pass on the cause: the request holds the key and mail.
  }
  if (status === 401 || status === 403) {
    for (const [from, one] of live) if (one.token === token) live.delete(from);
    throw new MailError(403, "Google refused access to this inbox.");
  }
  if (status === 429)
    throw new MailError(429, "Google's limit is reached. Try again later.");
  // Only these say for certain that nothing was done.
  if (
    (status >= 400 && status < 500) ||
    (status < 400 && refusals.includes(body?.error?.code))
  )
    throw new MailError(400, "Google did not accept this request.");
  const result = body?.result;
  if (!result || status >= 400) throw new Unsure();
  if (result.resultType === "input_required") {
    const form = result.inputRequests?.approval_choice?.params;
    const field = form?.requestedSchema?.properties?.approval_choice;
    if (!Array.isArray(field?.enum) || typeof result.requestState !== "string")
      throw new MailError(502, "Google asked something ShreeMail cannot show.");
    return {
      question: {
        message: String(form.message ?? ""),
        title: String(field.title ?? "Allow this?"),
        choices: field.enum.map((id: unknown, i: number) => ({
          id: String(id),
          label: String(field.enumNames?.[i] ?? id),
        })),
        state: result.requestState,
      },
    };
  }
  const words = (result.content ?? [])
    .map((part: { text?: unknown }) => part.text)
    .filter((text: unknown) => typeof text === "string")
    .join("\n");
  if (result.isError)
    return { refused: words.slice(0, 500) || "Google refused.", data: {} };
  let data = result.structuredContent;
  if (!data)
    try {
      data = JSON.parse(words);
    } catch {
      data = { text: words };
    }
  return { data };
}
/** JSON, or the same as an event stream. The last message has the result. */
function parse(text: string) {
  if (/^\s*\{/.test(text)) return JSON.parse(text);
  const found = text.split(/\r?\n\r?\n/).flatMap((event) => {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    try {
      return [JSON.parse(data)];
    } catch {
      // Google may keep the line open with empty events.
      return [];
    }
  });
  return found.reverse().find((one) => one.result || one.error);
}
