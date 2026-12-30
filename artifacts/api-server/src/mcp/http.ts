import { Router, type IRouter } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { pool } from "@workspace/db";
import { z } from "zod";
import {
  oauth,
  metadata,
  authenticate,
  resource,
  consent,
  logEvent,
} from "./oauth";
import { pending, decide } from "./actions";
import { decideGmail, gmailPending } from "./gmail";
import { profile, patch } from "./profile";
import { tools } from "./tools";
import { reserve } from "../lib/quota";
import {
  agentBoxes,
  agentsOn,
  closeAgent,
  startAgent,
} from "../lib/gmail-agent";
import { hold } from "../routes/sign-in";
import { MailError } from "../lib/mail-error";
import { origin } from "../lib/origin";

export const remote: IRouter = Router();
remote.use(oauth);
remote.all("/api/mcp", async (req, res) => {
  res.set({
    "Cache-Control": "no-store",
    Vary: "Origin",
    "Access-Control-Expose-Headers": "WWW-Authenticate",
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID",
    "Access-Control-Allow-Methods": "POST,GET,OPTIONS",
  });
  if (req.method !== "POST" && req.method !== "OPTIONS") {
    res.set("Allow", "POST, OPTIONS").status(405).json({ error: "Use POST." });
    return;
  }
  if (!origin) {
    res.sendStatus(503);
    return;
  }
  const site = req.get("origin");
  if (site) {
    if (![origin, "https://chatgpt.com", "https://claude.ai"].includes(site)) {
      res.sendStatus(403);
      return;
    }
    res.set("Access-Control-Allow-Origin", site);
  }
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  const token = /^Bearer ([\w-]{43})$/i.exec(
    req.get("authorization") ?? "",
  )?.[1];
  const g = token ? await authenticate(token).catch(() => null) : null;
  if (!g) {
    res.set(
      "WWW-Authenticate",
      `Bearer resource_metadata="${metadata}"${token ? ', error="invalid_token"' : ""}`,
    );
    res.status(401).json({ error: "Mailbox authorization required" });
    return;
  }
  if (!(await reserve("transport:" + g.owner, 180, 60))) {
    res.sendStatus(429);
    return;
  }
  const server = tools(g);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
async function state(owner: string) {
  const [grants, events, requests, settings, inboxes, mail] = await Promise.all([
    pool.query(
      `select id,name,scopes,expires from mcp_grants where owner=$1 and resource=$2 and expires>now() order by expires desc`,
      [owner, resource],
    ),
    pool.query(
      `select name,action,result,at from mcp_events where owner=$1 order by at desc limit 15`,
      [owner],
    ),
    pending(owner),
    profile(owner),
    agentBoxes(owner),
    gmailPending(owner),
  ]);
  return {
    url: resource,
    preview: process.env.NODE_ENV !== "production",
    grants: grants.rows,
    events: events.rows,
    requests,
    profile: settings,
    gmail: { available: agentsOn(), inboxes, requests: mail },
  };
}
export const assistants: IRouter = Router();
assistants.get("/assistants", async (_, res) =>
  res.json(await state(res.locals.owner)),
);
assistants.post(
  ["/assistants/test", "/assistants/consent", "/assistants/change"],
  async (req, res) => {
    const owner: string = res.locals.owner;
    try {
      if (!(await reserve("manage:" + owner, 60, 60)))
        throw new MailError(429, "Please wait a minute.");
      if (req.path.endsWith("/consent")) {
        if (!origin || req.get("origin") !== origin)
          throw new MailError(403, "Use the configured HTTPS address.");
        res.json(await consent(owner, req.body, req));
        return;
      }
      if (req.path.endsWith("/test")) {
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
        const client = new Client({
          name: "ShreeMail local test",
          version: "1",
        });
        const server = tools({
          id: "local",
          owner,
          name: "Local check",
          scopes: ["mail.read"],
        });
        try {
          await server.connect(serverSide);
          await client.connect(clientSide);
          const list = await client.listTools();
          const check = await client.callTool({
            name: "mailbox_counts",
            arguments: {},
          });
          if (check.isError) throw new MailError(503, "Check failed");
          res.json({ protocol: "MCP", tools: list.tools.length });
        } finally {
          await client.close();
          await server.close();
        }
        return;
      }
      const action = z
        .enum([
          "revoke",
          "approve",
          "cancel",
          "profile",
          "open",
          "close",
          "send",
        ])
        .parse(req.body.action);
      if (
        ["approve", "send"].includes(action) &&
        (!origin || req.get("origin") !== origin)
      )
        throw new MailError(
          403,
          "Open the canonical HTTPS address before approving.",
        );
      if (action === "open" || action === "close") {
        const mailbox = z.string().max(20).parse(req.body.mailbox);
        if (action === "open") {
          const { url, held } = await startAgent(owner, mailbox);
          hold(res, held);
          res.json({ ...(await state(owner)), link: url });
          return;
        }
        await closeAgent(owner, mailbox);
      } else if (action === "send")
        await decideGmail(
          owner,
          z.uuid().parse(req.body.id),
          z.string().max(100).parse(req.body.choice),
        );
      else if (action === "profile")
        await patch(owner, {
          version: req.body.version,
          vip: req.body.vip,
          reading: req.body.reading,
        });
      else {
        const id = z.uuid().parse(req.body.id);
        if (action === "revoke") {
          const [g] = (
            await pool.query(
              "delete from mcp_grants where id=$1 and owner=$2 returning name,owner",
              [id, owner],
            )
          ).rows;
          if (g) await logEvent(g, "Revoked");
        } else {
          const result = await decide(owner, id, action);
          if (result.status === "failed")
            throw new MailError(409, "Draft changed. Request a new approval.");
        }
      }
      res.json(await state(owner));
    } catch (e) {
      const status =
        e instanceof MailError ? e.status : e instanceof z.ZodError ? 400 : 500;
      res
        .status(status)
        .json({
          error:
            e instanceof MailError
              ? e.message
              : "Could not complete the request. Refresh and retry.",
        });
    }
  },
);
