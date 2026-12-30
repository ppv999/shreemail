import { createHash, randomBytes, randomUUID } from "node:crypto";
import express, { type Request } from "express";
import { pool } from "@workspace/db";
import { z } from "zod";
import type { OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidScopeError,
  InvalidRequestError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { agentsOn } from "../lib/gmail-agent";
import { MailError } from "../lib/mail-error";
import { origin } from "../lib/origin";

const scopes = [
  "mail.read",
  "mail.organize",
  "mail.drafts",
  "mail.send",
  "mail.preferences",
  "mail.ai",
  "trays",
  "gmail.read",
  "gmail.drafts",
  "gmail.send",
  "offline_access",
];
/** Those of real Gmail only where Google's client for assistants is set up. */
const offered = () =>
  agentsOn() ? scopes : scopes.filter((s) => !s.startsWith("gmail."));
export const resource = origin ? origin + "/api/mcp" : "";
export const metadata =
  origin + "/.well-known/oauth-protected-resource/api/mcp";
const prefix = "/api/oauth";
const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
const opaque = () => randomBytes(32).toString("base64url");
const clientName = (url: string) =>
  url === "https://claude.ai/api/mcp/auth_callback"
    ? "Claude"
    : /^https:\/\/chatgpt\.com\/(connector_platform_oauth_redirect|connector\/oauth\/[\w-]{1,160})$/.test(
          url,
        )
      ? "ChatGPT"
      : /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}\/[\w./-]*$/.test(
            url,
          )
        ? "Local API client"
        : null;
export type Grant = {
  id: string;
  owner: string;
  name: string;
  scopes: string[];
};
export async function logEvent(
  g: Pick<Grant, "owner" | "name">,
  action: string,
  result = "ok",
) {
  await pool.query(
    "insert into mcp_events(owner,name,action,result) values($1,$2,$3,$4)",
    [g.owner, g.name, action, result],
  );
}
function issue(allowed: string[]) {
  const access = opaque(),
    refresh = allowed.includes("offline_access") ? opaque() : undefined;
  return {
    response: {
      access_token: access,
      token_type: "Bearer",
      expires_in: 900,
      refresh_token: refresh,
      scope: allowed.join(" "),
    },
    digests: [hash(access), refresh ? hash(refresh) : null],
  };
}
function checkAudience(r?: URL) {
  if (!resource || (r && r.href !== resource))
    throw new InvalidGrantError("Wrong mailbox resource");
}
const bindName = "__Host-consent";
function bound(req: Request, id: string) {
  return req.headers.cookie?.split(/;\s*/).includes(`${bindName}=${id}`);
}
export async function consent(owner: string, raw: unknown, req: Request) {
  const {
    id,
    decision,
    scopes: selected,
  } = z
    .object({
      id: z.uuid(),
      decision: z.enum(["inspect", "allow", "deny"]),
      scopes: z.array(z.string()).max(scopes.length).default([]),
    })
    .parse(raw);
  if (!bound(req, id))
    throw new MailError(403, "Restart the connection in the same browser.");
  const [r] = (
    await pool.query(
      "select * from mcp_codes where id=$1 and resource=$2 and owner is null and expires>now()",
      [id, resource],
    )
  ).rows;
  if (!r)
    throw new MailError(410, "This connection request expired. Start again.");
  const response = {
    name: clientName(r.callback),
    redirect: r.callback,
    scopes: r.scopes,
  };
  if (decision === "inspect") return response;
  const callback = new URL(r.callback);
  if (r.state) callback.searchParams.set("state", r.state);
  callback.searchParams.set("iss", origin);
  if (decision === "deny") {
    await pool.query("delete from mcp_codes where id=$1 and owner is null", [
      id,
    ]);
    callback.searchParams.set("error", "access_denied");
  } else {
    if (
      !selected.includes("mail.read") ||
      selected.some((s) => !r.scopes.includes(s)) ||
      (selected.includes("mail.send") && !selected.includes("mail.drafts")) ||
      (selected.includes("gmail.send") && !selected.includes("gmail.drafts"))
    )
      throw new MailError(400, "Invalid permissions.");
    const code = opaque();
    const saved = await pool.query(
      `update mcp_codes set code=$2, owner=$3, scopes=$4,expires=now()+interval '90 seconds' where id=$1 and owner is null and expires>now()`,
      [id, hash(code), owner, selected],
    );
    if (!saved.rowCount) throw new MailError(410, "Request already used.");
    callback.searchParams.set("code", code);
  }
  return { ...response, callback: callback.href };
}
export async function authenticate(token: string): Promise<Grant> {
  const [g] = (
    await pool.query(
      "select id,owner,name,scopes from mcp_grants where access=$1 and resource=$2 and until>now() and expires>now()",
      [hash(token), resource],
    )
  ).rows;
  if (!g) throw new InvalidTokenError("Reconnect ShreeMail.");
  return g;
}
const provider: OAuthServerProvider = {
  clientsStore: {
    async registerClient(meta) {
      if (
        !meta.redirect_uris.length ||
        meta.redirect_uris.length > 8 ||
        meta.redirect_uris.some((u) => !clientName(u)) ||
        !["none", "client_secret_post", "client_secret_basic"].includes(
          meta.token_endpoint_auth_method ?? "client_secret_basic",
        )
      )
        throw new InvalidClientMetadataError(
          "Use the Claude, ChatGPT or local loopback callback.",
        );
      const client = {
        ...meta,
        client_id: randomUUID(),
        client_id_issued_at: Math.floor(Date.now() / 1000),
      };
      await pool.query("insert into mcp_clients(id,meta) values($1,$2)", [
        client.client_id,
        {
          ...client,
          client_secret: client.client_secret
            ? hash(client.client_secret)
            : undefined,
        },
      ]);
      return client;
    },
    async getClient(id) {
      if (!z.uuid().safeParse(id).success) return undefined;
      return (
        await pool.query("select meta from mcp_clients where id=$1", [id])
      ).rows[0]?.meta;
    },
  },
  async authorize(client, p, res) {
    if (
      !resource ||
      (p.resource && p.resource.href !== resource) ||
      !clientName(p.redirectUri) ||
      !p.state ||
      p.state.length > 2048 ||
      !/^[-\w]{43}$/.test(p.codeChallenge)
    )
      throw new InvalidRequestError(
        "Check state, resource, callback and PKCE.",
      );
    const requested = p.scopes?.filter(Boolean) ?? [];
    if (requested.some((s) => !scopes.includes(s)))
      throw new InvalidScopeError("Unknown mailbox scope");
    const allowed = offered().filter(
      (s) => !requested.length || s === "mail.read" || requested.includes(s),
    );
    const id = randomUUID();
    await pool.query(
      `insert into mcp_codes(id,client,callback,state,challenge,resource,scopes,expires) values($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes')`,
      [
        id,
        client.client_id,
        p.redirectUri,
        p.state,
        p.codeChallenge,
        resource,
        allowed,
      ],
    );
    res.cookie(bindName, id, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 600000,
    });
    res.redirect(303, origin + "/connect/" + id);
  },
  async challengeForAuthorizationCode(client, code) {
    const [row] = (
      await pool.query(
        "select challenge from mcp_codes where client=$1 and code=$2 and resource=$3 and expires>now()",
        [client.client_id, hash(code), resource],
      )
    ).rows;
    if (!row) throw new InvalidGrantError("Invalid authorization code");
    return row.challenge;
  },
  async exchangeAuthorizationCode(c, code, _verifier, redirect, r) {
    checkAudience(r);
    const [row] = (
      await pool.query(
        "delete from mcp_codes where client=$1 and code=$2 and callback=$3 and resource=$4 and expires>now() returning *",
        [c.client_id, hash(code), redirect, resource],
      )
    ).rows;
    if (!row) throw new InvalidGrantError("Invalid authorization code");
    const { response, digests } = issue(row.scopes);
    const name = clientName(row.callback)!;
    await pool.query(
      `insert into mcp_grants(client,owner,name,resource,scopes,access,refresh,until,expires) values($1,$2,$3,$4,$5,$6,$7,now()+interval '15 minutes',now()+case when $7::text is null then interval '15 minutes' else interval '30 days' end)`,
      [c.client_id, row.owner, name, resource, row.scopes, ...digests],
    );
    await logEvent({ owner: row.owner, name }, "Connected");
    return response;
  },
  async exchangeRefreshToken(c, token, requested, r) {
    checkAudience(r);
    const [row] = (
      await pool.query(
        "select scopes from mcp_grants where client=$1 and refresh=$2 and resource=$3 and expires>now()",
        [c.client_id, hash(token), resource],
      )
    ).rows;
    if (!row || requested?.some((s) => !row.scopes.includes(s)))
      throw new InvalidGrantError("Invalid refresh grant");
    const allowed = requested?.length ? requested : row.scopes;
    if (
      !allowed.includes("mail.read") ||
      (allowed.includes("mail.send") && !allowed.includes("mail.drafts")) ||
      (allowed.includes("gmail.send") && !allowed.includes("gmail.drafts"))
    )
      throw new InvalidScopeError("Read scope required");
    const { response, digests } = issue(allowed);
    const saved = await pool.query(
      `update mcp_grants set access=$2,refresh=$3,until=least(expires,now()+interval '15 minutes'),expires=case when $3::text is null then least(expires,now()+interval '15 minutes') else expires end,scopes=$4 where refresh=$1 and expires>now() returning id`,
      [hash(token), ...digests, allowed],
    );
    if (!saved.rowCount) throw new InvalidGrantError("Already refreshed");
    if (!allowed.includes("gmail.send"))
      await pool.query(
        `update gmail_requests set status='cancelled',sealed='' where grant_id=$1 and status in ('review','asking')`,
        [saved.rows[0].id],
      );
    return response;
  },
  async verifyAccessToken(token) {
    const g = await authenticate(token);
    return {
      token,
      clientId: g.id,
      scopes: g.scopes,
      resource: new URL(resource),
    };
  },
  async revokeToken(c, { token }) {
    const [g] = (
      await pool.query(
        "delete from mcp_grants where client=$1 and (refresh=$2 or access=$2) returning owner,name",
        [c.client_id, hash(token)],
      )
    ).rows;
    if (g) await logEvent(g, "Revoked");
  },
};
export const oauth = express.Router();
const methods = ["none", "client_secret_post", "client_secret_basic"];
const discovery = "/.well-known/oauth-protected-resource";
oauth.use(
  [prefix, discovery, "/.well-known/oauth-authorization-server"],
  (_req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Access-Control-Allow-Origin": "*",
    });
    if (!origin) {
      res.sendStatus(503);
      return;
    }
    next();
  },
);
oauth.get([discovery, discovery + "/api/mcp"], (_, res) =>
  res.json({
    resource,
    resource_name: "ShreeMail",
    authorization_servers: [origin],
    scopes_supported: offered(),
    bearer_methods_supported: ["header"],
  }),
);
oauth.get("/.well-known/oauth-authorization-server", (_, res) =>
  res.json({
    issuer: origin,
    authorization_endpoint: origin + prefix + "/authorize",
    registration_endpoint: origin + prefix + "/register",
    token_endpoint: origin + prefix + "/token",
    revocation_endpoint: origin + prefix + "/revoke",
    authorization_response_iss_parameter_supported: true,
    token_endpoint_auth_methods_supported: methods,
    revocation_endpoint_auth_methods_supported: methods,
    scopes_supported: offered(),
    grant_types_supported: ["authorization_code", "refresh_token"],
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
  }),
);
const rateLimit = { windowMs: 60000, limit: 120, validate: false as const };
oauth.use(
  prefix + "/register",
  clientRegistrationHandler({
    clientsStore: provider.clientsStore,
    clientSecretExpirySeconds: 0,
    rateLimit: { ...rateLimit, limit: 20 },
  }),
);
oauth.use(prefix + "/authorize", authorizationHandler({ provider, rateLimit }));
oauth.use(
  [prefix + "/token", prefix + "/revoke"],
  express.urlencoded({ extended: false, limit: "12kb" }),
  (req, res, next) => {
    if (req.method === "POST") {
      if (!req.is("application/x-www-form-urlencoded")) {
        res.sendStatus(415);
        return;
      }
      if (req.headers.authorization?.startsWith("Basic ")) {
        const [id, secret] = Buffer.from(
          req.headers.authorization.slice(6),
          "base64",
        )
          .toString()
          .split(":");
        req.body.client_id = id;
        req.body.client_secret = secret;
      }
      if (typeof req.body.client_secret === "string")
        req.body.client_secret = hash(req.body.client_secret);
      if (
        req.body.grant_type === "authorization_code" &&
        !/^[A-Za-z0-9._~-]{43,128}$/.test(req.body.code_verifier ?? "")
      ) {
        res.status(400).json({ error: "invalid_grant" });
        return;
      }
    }
    next();
  },
);
oauth.use(prefix + "/token", tokenHandler({ provider, rateLimit }));
oauth.use(prefix + "/revoke", revocationHandler({ provider, rateLimit }));
