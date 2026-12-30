// Development-only isolated OAuth/MCP fixture. No live server and no account.
import { build } from "esbuild";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import challenge from "pkce-challenge";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
if (process.env.NODE_ENV === "production") throw Error("Development only");
const file = process.cwd() + "/.fixture-" + randomUUID() + ".cjs";
await build({
  stdin: {
    contents: `export * from './src/mcp/http';export * from './src/mcp/actions';export {pool} from '@workspace/db';export {default as mail} from './src/routes/emails';export {default as drafts} from './src/routes/assist';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  define: { "process.env.MCP_PUBLIC_ORIGIN": '"https://shreemail.example"' },
  bundle: true,
  platform: "node",
  outfile: file,
  external: ["pg-native", "pino", "pino-http"],
});
const { remote, assistants, mail, drafts, pool, settle, mailbox } =
  createRequire(import.meta.url)(file);
await rm(file);
const app = express();
const a = "test-" + randomUUID(),
  b = "test-" + randomUUID();
for (const id of [a, b])
  await pool.query(
    "insert into people(id,email,name,proven) values($1,$1,'',false)",
    [id],
  );
let current = a;
app.use(express.json(), remote);
app.use(
  "/api",
  (req, res, next) => {
    res.locals.owner = current;
    next();
  },
  assistants,
  mail,
  drafts,
);
const listener = app.listen(0, "127.0.0.1");
await new Promise((done) => listener.once("listening", done));
const base = "http://127.0.0.1:" + listener.address().port;
const origin = "https://shreemail.example",
  resource = origin + "/api/mcp";
const clients = [],
  registrations = [];
const fetchLocal = (path, opts = {}) =>
  fetch(base + path, { redirect: "manual", ...opts });
const json = async (path, data, headers = {}, status = 200) => {
  const r = await fetchLocal(path, {
    method: data ? "POST" : "GET",
    headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    body: JSON.stringify(data),
  });
  assert.equal(r.status, status, path + " returned " + r.status);
  return r.json();
};
const change = (action, id, status) =>
  json("/api/assistants/change", { action, id }, {}, status);
const inspect = () => json("/api/assistants");
async function link(callback, scopes) {
  const { client_id } = await json(
    "/api/oauth/register",
    {
      redirect_uris: [callback],
      token_endpoint_auth_method: "none",
      client_name: "Fixture",
    },
    {},
    201,
  );
  registrations.push(client_id);
  const pkce = await challenge();
  const state = randomUUID();
  const auth = await fetchLocal(
    "/api/oauth/authorize?" +
      new URLSearchParams({
        response_type: "code",
        redirect_uri: callback,
        state,
        resource,
        client_id,
        code_challenge_method: "S256",
        code_challenge: pkce.code_challenge,
      }),
  );
  assert.equal(auth.status, 303);
  const id = auth.headers.get("location").split("/").pop();
  const cookie = auth.headers.get("set-cookie").split(";")[0];
  const consent = (decision, status) =>
    json(
      "/api/assistants/consent",
      { id, decision, scopes },
      { cookie },
      status,
    );
  const info = await consent("inspect");
  assert.equal(info.redirect, callback);
  const result = await consent("allow");
  await consent("allow", 410);
  const url = new URL(result.callback);
  assert.equal(url.searchParams.get("state"), state);
  const token = async (body, status = 200) => {
    const r = await fetchLocal("/api/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ client_id, resource, ...body }),
    });
    assert.equal(r.status, status, "token");
    return r.json();
  };
  const params = {
    code: url.searchParams.get("code"),
    code_verifier: pkce.code_verifier,
    grant_type: "authorization_code",
    redirect_uri: callback,
  };
  await token(
    { ...params, code_verifier: (await challenge()).code_verifier },
    400,
  );
  await token({ ...params, resource: "https://else.example" }, 400);
  const grant = await token(params);
  await token(params, 400);
  const refresh = {
    grant_type: "refresh_token",
    refresh_token: grant.refresh_token,
  };
  const fresh = await token(refresh);
  await token(refresh, 400);
  const headers = { authorization: "Bearer " + fresh.access_token };
  const client = new Client({ name: "Synthetic", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(base + "/api/mcp"), {
      requestInit: { headers },
    }),
  );
  clients.push(client);
  const list = await client.listTools();
  const call = async (name, args = {}, ok = true) => {
    const res = await client.callTool({ name, arguments: args });
    assert.equal(
      !res.isError,
      ok,
      name + " unexpected result " + (res.isError ? res.content[0].text : ""),
    );
    if (ok) return JSON.parse(res.content[0].text);
  };
  return { call, names: list.tools.map((t) => t.name), headers };
}
try {
  const stream = await fetchLocal("/api/mcp");
  assert.equal(stream.status, 405);
  assert.equal(stream.headers.get("allow"), "POST, OPTIONS");
  assert.match(stream.headers.get("content-type"), /^application\/json/);
  const unauth = await fetchLocal("/api/mcp", { method: "POST" });
  assert.equal(unauth.status, 401);
  assert(unauth.headers.has("WWW-Authenticate"));
  const meta = await json("/.well-known/oauth-protected-resource/api/mcp");
  assert.equal(meta.resource, resource);
  assert.equal(
    (await json("/api/assistants/test", { check: true })).protocol,
    "MCP",
  );
  const claude = await link(
    "https://claude.ai/api/mcp/auth_callback",
    meta.scopes_supported,
  );
  const { call } = claude;
  assert(claude.names.includes("send_draft"));
  const messages = await call("list_messages", { limit: 1 });
  assert.equal(messages.nextOffset, 1);
  const id = messages.items[0].id;
  const s = await call("search", { query: messages.items[0].subject });
  assert.equal(
    (await call("fetch", { id: s.results[0].id })).text.length > 0,
    true,
  );
  assert((await call("read_thread", { id })).items.length);
  await call("mail_activity", { type: "incoming" });
  await call("organize_message", { id, action: "star" });
  assert.equal((await json("/api/emails/" + id)).starred, true);
  const trash = await call("organize_message", { id, action: "trash" });
  assert.notEqual((await json("/api/emails/" + id)).folder, "trash");
  await change("approve", trash.id);
  assert.equal((await json("/api/emails/" + id)).folder, "trash");
  await call("organize_message", { id, action: "restore" });
  const d = await call("reply_or_forward", {
    kind: "reply",
    id,
    body: "Reply fixture",
  });
  assert.equal((await json("/api/drafts"))[0].body, d.body);
  const ref = { id: d.id, version: 1 };
  const updated = await call("edit_draft", { ...ref, body: "Updated" });
  await call("edit_draft", { ...ref, body: "Stale" }, false);
  ref.version = updated.version;
  const request = await call("send_draft", ref);
  assert.equal((await call("send_draft", ref)).id, request.id);
  current = b;
  const chat = await link("https://chatgpt.com/connector/oauth/test_01", [
    "mail.read",
    "offline_access",
  ]);
  assert(!chat.names.includes("send_draft"));
  await chat.call("send_draft", ref, false);
  await chat.call("fetch", { id: String(id) }, false);
  await chat.call("read_draft", { id: d.id }, false);
  await change("approve", request.id, 409);
  current = a;
  assert((await inspect()).requests[0].body.includes("Updated"));
  await change("approve", request.id);
  assert.equal((await inspect()).requests[0].status, "waiting");
  await call("cancel_send", { id: request.id });
  assert.equal((await inspect()).requests.length, 0);
  const newRequest = await call("send_draft", ref);
  assert.notEqual(newRequest.id, request.id);
  await change("approve", newRequest.id);
  await change("cancel", newRequest.id);
  const last = await call("send_draft", ref);
  const before = (await call("mailbox_counts")).sent;
  await change("approve", last.id);
  await change("approve", last.id);
  await settle();
  assert.equal((await call("mailbox_counts")).sent, before);
  await pool.query(
    `update mcp_requests set deadline=now()-interval '1 second' where owner=$1 and id=$2`,
    [a, last.id],
  );
  await Promise.all([settle(), settle()]);
  assert.equal((await call("mailbox_counts")).sent, before + 1);
  assert.equal((await json("/api/drafts")).length, 0);
  assert.equal((await call("send_draft", ref)).status, "saved");
  const old = await call("create_draft", {
    toEmail: "test@example.org",
    subject: "before",
    body: "before",
  });
  const outdated = await call("send_draft", { id: old.id, version: 1 });
  const updatedOld = await call("edit_draft", {
    id: old.id,
    version: 1,
    toEmail: "changed@example.org",
    body: "after",
  });
  await change("approve", outdated.id, 409);
  assert.equal((await call("mailbox_counts")).sent, before + 1);
  await json("/api/drafts/discard", {
    id: old.id,
    version: updatedOld.version,
  });
  const manual = await json("/api/drafts", {
    kind: "new",
    toEmail: "test@example.org",
    subject: "test",
    quote: "",
    body: "sample",
  });
  assert.equal((await call("list_drafts")).items[0].id, manual.id);
  const discard = await call("discard_draft", { id: manual.id, version: 1 });
  await change("approve", discard.id);
  assert.equal((await json("/api/drafts")).length, 0);
  const pref = await call("change_preferences", {
    version: 0,
    reading: { theme: "dark" },
    vip: { address: "test@example.org", enabled: true },
  });
  await call("add_snippet", {
    version: pref.version,
    name: "Example",
    text: "Hello",
  });
  assert.equal((await inspect()).profile.snippets.length, 1);
  // Custom Trays of Gmail: only with their own permission, and only one's own.
  assert(!chat.names.includes("list_trays"));
  await call("create_tray", { name: "Bank", rule: "from:@bank.example" }, false);
  for (const [who, address] of [
    [a, "First@fixture.example"],
    [b, "other@fixture.example"],
  ])
    await pool.query(
      "insert into gmail_accounts(owner,address,access) values($1,$2,'modify')",
      [who, address],
    );
  await pool.query(
    "insert into gmail_more(owner,address,access) values($1,'second@fixture.example','readonly')",
    [a],
  );
  const bank = await call("create_tray", {
    name: "Bank",
    rule: "from:@bank.example",
  });
  assert.equal(bank.inbox, "First@fixture.example");
  assert.equal(bank.trays[0].shows, "Shows inbox mail from @bank.example.");
  const two = await call("create_tray", {
    name: "Ana",
    rule: "from:ana@acme.example & is:unread",
    position: 1,
  });
  assert.deepEqual(
    two.trays.map((t) => [t.position, t.name, t.displayed]),
    [
      [1, "Ana", true],
      [2, "Bank", true],
    ],
  );
  const [ana] = two.trays;
  const third = await call("update_tray", {
    id: ana.id,
    name: "Ana B",
    displayed: false,
    position: 9,
  });
  assert.deepEqual(
    third.trays.map((t) => [t.name, t.displayed]),
    [
      ["Bank", true],
      ["Ana B", false],
    ],
  );
  // Plain words, mixed AND and OR, an unknown tray, a foreign inbox.
  await call("create_tray", { name: "Bad", rule: "invoice" }, false);
  await call("create_tray", { name: "Bad", rule: "from:a & from:b | from:c" }, false);
  await call("update_tray", { id: "tray-none", name: "Bad" }, false);
  await call("delete_tray", { id: "tray-none" }, false);
  await call(
    "create_tray",
    { inbox: "other@fixture.example", name: "Bad", rule: "is:unread" },
    false,
  );
  await call("create_tray", {
    inbox: "SECOND@fixture.example",
    name: "Second",
    rule: "is:starred",
  });
  // Ten at once: none gets lost, and there are never more than five tabs.
  await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      call("create_tray", { name: "T" + i, rule: "subject:t" + i }),
    ),
  );
  const { inboxes } = await call("list_trays");
  assert.deepEqual(
    inboxes.map((one) => [
      one.inbox,
      one.trays.length,
      one.trays.filter((t) => t.displayed).length,
    ]),
    [
      ["First@fixture.example", 12, 5],
      ["second@fixture.example", 1, 1],
    ],
  );
  const after = await call("delete_tray", { id: ana.id });
  assert.equal(after.trays.length, 11);
  const grant = (await inspect()).grants[0];
  await change("revoke", grant.id);
  assert.equal(
    (await fetchLocal("/api/mcp", { method: "POST", headers: claude.headers })).status,
    401,
  );
  assert.throws(() => mailbox("gmail"));
  const synthetic = mailbox("gmail", {
    kind: "gmail",
    read: async () => ({ sample: true }),
    send: async () => "synthetic",
  });
  assert((await synthetic.read(a, 1)).sample);
  assert.equal(await synthetic.send({}, a, {}, "local"), "synthetic");
  console.log(
    "PASS OAuth, PKCE, refresh, two clients, consent, isolation, drafts, approvals, cancellation, single trial send, profile, Custom Trays, revocation, synthetic Gmail.",
    claude.names.length,
    "tools",
  );
} finally {
  for (const c of clients) await c.close();
  listener.close();
  await pool.query("delete from people where id in ($1,$2)", [a, b]);
  await pool.query("delete from mcp_codes where client=any($1::uuid[])", [
    registrations,
  ]);
  await pool.query("delete from mcp_clients where id=any($1::uuid[])", [
    registrations,
  ]);
  await pool.query("delete from trial_usage where key like $1 or key like $2", [
    "%:" + a,
    "%:" + b,
  ]);
  await pool.end();
}
