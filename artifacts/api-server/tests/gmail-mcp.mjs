// Development-only fixture. Assistants in real Gmail: Google and its MCP server
// are played by this file and google.mjs; no account is used.
import { build } from "esbuild";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import { browser, fakeGoogle, site } from "./google.mjs";
if (process.env.NODE_ENV === "production") throw Error("Development only");
process.env.LOG_LEVEL = "silent";
Object.assign(process.env, {
  GMAIL_OAUTH_CLIENT_ID: "id",
  GMAIL_OAUTH_CLIENT_SECRET: "secret",
  MAIL_VAULT_KEY: randomBytes(32).toString("hex"),
});
const file = process.cwd() + "/.fixture-" + randomUUID() + ".cjs";
await build({
  stdin: {
    contents: `export {default as app} from './src/app';export {pool} from '@workspace/db';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  define: {
    "process.env.MCP_PUBLIC_ORIGIN": JSON.stringify(site),
    "import.meta.dirname": JSON.stringify(process.cwd() + "/src"),
  },
  bundle: true,
  platform: "node",
  outfile: file,
  external: ["pg-native", "pino", "pino-http"],
});
const { app, pool } = createRequire(import.meta.url)(file);
await rm(file);
const listener = app.listen(0, "127.0.0.1");
await new Promise((done) => listener.once("listening", done));
const base = "http://127.0.0.1:" + listener.address().port;

const google = fakeGoogle();
const run = randomBytes(4).toString("hex");
const account = (name) => ({
  sub: String(BigInt("0x" + randomBytes(8).toString("hex"))),
  email: `${name}.${run}@fixture.example`,
});
const a = account("Ann"),
  b = account("bob");
const [ann, bob] = [browser(base), browser(base)];

// Google's MCP server for Gmail, as its documentation describes it.
const gmail = { drafts: new Map(), sent: [], calls: [], states: new Map() };
let events = false;
const answer = (result) => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, result });
  return events
    ? new Response(`event: message\ndata: ${body}\n\n`)
    : new Response(body);
};
const done = (data) =>
  answer({
    resultType: "complete",
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
  });
const refusal = (text) =>
  answer({
    resultType: "complete",
    isError: true,
    content: [{ type: "text", text }],
  });
const save = (id, account, fields) => {
  const draft = {
    ...fields,
    id,
    account: account.sub,
    messageId: "m-" + randomUUID(),
  };
  gmail.drafts.set(id, draft);
  return draft;
};
google.mcp = async (account, { method, params }, headers) => {
  assert.equal(method, "tools/call");
  assert.equal(headers["MCP-Protocol-Version"], "2026-07-28");
  const meta = params._meta;
  assert(meta["io.modelcontextprotocol/clientCapabilities"].elicitation.form);
  const { name, arguments: args } = params;
  gmail.calls.push({ name, args, account: account.sub });
  if (gmail.before) await gmail.before(name);
  const mine = [...gmail.drafts.values()].filter(
    (d) => d.account === account.sub,
  );
  const found = mine.find((d) => d.id === args.draftId);
  switch (name) {
    case "search_threads":
      return done({ threads: [{ id: "t1" }], nextPageToken: "more" });
    case "get_thread":
      return done({
        id: args.threadId,
        messages: [{ plaintextBody: "Hello" }],
      });
    case "create_draft":
      return done({ id: save("d-" + randomUUID(), account, args).id });
    case "update_draft":
      return done({ id: save(found.id, account, { ...found, ...args }).id });
    case "get_draft":
      if (!found) return refusal("Not found");
      return done({
        id: found.id,
        messageId: found.messageId,
        toRecipients: found.to,
        ccRecipients: found.cc,
        subject: found.subject,
        plaintextBody: found.body,
      });
    case "get_message": {
      const draft = mine.find((d) => d.messageId === args.messageId);
      return done({ id: args.messageId, attachments: draft.attachments });
    }
    case "send_message": {
      const send = () => {
        gmail.drafts.delete(found.id);
        gmail.sent.push(found);
        return done({ id: "sent" });
      };
      if (gmail.silent === "offline") throw Error("offline");
      // Errors that leave open whether the mail went out.
      if (gmail.silent) return gmail.silent();
      // To oneself runs without a question.
      if (found.to.every((to) => to === account.email)) return send();
      if (!params.requestState) {
        const state = randomUUID();
        gmail.states.set(state, JSON.stringify(args));
        return answer({
          resultType: "input_required",
          requestState: state,
          inputRequests: {
            approval_choice: {
              method: "elicitation/create",
              params: {
                mode: "form",
                message: "**ShreeMail** wants to send",
                requestedSchema: {
                  properties: {
                    approval_choice: {
                      title: "Send this email?",
                      enum: ["ALLOW_ONCE", "DENY_ONCE"],
                      enumNames: ["Allow once", "Deny"],
                    },
                  },
                },
              },
            },
          },
        });
      }
      const known = gmail.states.get(params.requestState);
      gmail.states.delete(params.requestState);
      if (known !== JSON.stringify(args))
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602 } }),
        );
      const { action, content } = params.inputResponses.approval_choice;
      assert.equal(action, "accept");
      return content.approval_choice === "ALLOW_ONCE"
        ? send()
        : refusal("Action canceled. The user declined.");
    }
  }
  assert.fail(name);
};

/** A connected assistant, as after its consent page. */
async function assistant(owner, scopes) {
  const id = randomUUID(),
    token = randomBytes(32).toString("base64url");
  await pool.query("insert into mcp_clients(id,meta) values($1,'{}')", [id]);
  registrations.push(id);
  await pool.query(
    `insert into mcp_grants(client,owner,name,resource,scopes,access,until,expires) values($1,$2,'Claude',$3,$4,$5,now()+interval '15 minutes',now()+interval '1 day')`,
    [
      id,
      owner.sub,
      site + "/api/mcp",
      ["mail.read", ...scopes],
      createHash("sha256").update(token).digest("base64url"),
    ],
  );
  const rpc = async (method, params) => {
    const r = await fetch(base + "/api/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + token,
        "X-Forwarded-For": "192.0.2.9, 104.23.227.115",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const text = await r.text();
    assert.equal(r.status, 200, text);
    return JSON.parse(text).result;
  };
  const call = async (name, args = {}, ok = true) => {
    const result = await rpc("tools/call", { name, arguments: args });
    const { text } = result.content[0];
    assert.equal(!result.isError, ok, name + ": " + text);
    assert(!/hour-|long-/.test(text), "a key left the server");
    return ok ? JSON.parse(text) : text;
  };
  const names = (await rpc("tools/list", {})).tools.map((t) => t.name);
  return { call, names: names.filter((n) => n.startsWith("gmail_")) };
}
const registrations = [];
const state = (who) => who.ask("/assistants");
const change = (who, body, status) =>
  who.ask("/assistants/change", {
    method: "POST",
    body,
    status,
    headers: { Origin: site },
  });
const status = async (who, id) =>
  (await who.call("gmail_send_status")).find((one) => one.id === id).status;

try {
  for (const [who, person] of [
    [ann, a],
    [bob, b],
  ])
    assert.equal(
      await who.follow(google.agree(await who.follow("/api/sign-in"), person)),
      "/gmail",
    );
  const scopes = async () =>
    (await ann.ask("/../.well-known/oauth-protected-resource"))
      .scopes_supported;
  const every = ["gmail.read", "gmail.drafts", "gmail.send"];
  const claude = await assistant(a, every);

  // Off until Google's client for agents is set up.
  assert(!(await scopes()).some((s) => s.startsWith("gmail.")));
  assert.equal((await state(ann)).gmail.available, false);
  assert.match(await claude.call("gmail_search", {}, false), /not set up/);
  process.env.GMAIL_MCP_OAUTH_CLIENT_ID = "agent-id";
  process.env.GMAIL_MCP_OAUTH_CLIENT_SECRET = "agent-secret";
  assert((await scopes()).includes("gmail.send"));

  // Linking Gmail does not open it for assistants. Its owner has to.
  assert.match(await claude.call("gmail_search", {}, false), /not open/);
  let [box] = (await state(ann)).gmail.inboxes;
  assert.deepEqual(box, { ...box, address: a.email, open: false });
  const open = async (who, id) =>
    (await change(who, { action: "open", mailbox: id })).link;
  await change(bob, { action: "open", mailbox: box.id }, 404);
  const url = await open(ann, box.id);
  assert.equal(new URL(url).searchParams.get("client_id"), "agent-id");
  assert.equal(new URL(url).searchParams.get("prompt"), "consent");
  // Another account chosen on Google's page, or the box not ticked.
  assert.equal(
    await ann.follow(google.agree(url, b)),
    "/gmail?settings=assistants&trouble=other",
  );
  assert.match(
    await ann.follow(google.agree(await open(ann, box.id), a, { box: false })),
    /trouble=refused/,
  );
  assert.equal((await state(ann)).gmail.inboxes[0].open, false);
  assert.equal(
    await ann.follow(google.agree(await open(ann, box.id), a)),
    `/gmail?mailbox=${box.id}&settings=assistants`,
  );
  assert.equal((await state(ann)).gmail.inboxes[0].open, true);
  const [kept] = (
    await pool.query("select * from gmail_agents where owner=$1", [a.sub])
  ).rows;
  assert(!kept.token.includes("long-"));
  assert.equal(kept.address, a.email.toLowerCase());

  // Each permission by itself, and nobody else's mailbox.
  assert.deepEqual((await assistant(a, [])).names, []);
  assert.deepEqual((await assistant(a, ["gmail.read"])).names, [
    "gmail_search",
    "gmail_read_thread",
  ]);
  const stranger = await assistant(b, every);
  await stranger.call("gmail_search", { inbox: a.email }, false);

  const mail = await claude.call("gmail_search", { query: "is:unread" });
  assert.equal(mail.nextPageToken, "more");
  events = true;
  assert.equal(
    (await claude.call("gmail_read_thread", { id: "t1" })).messages[0]
      .plaintextBody,
    "Hello",
  );
  events = false;
  assert.equal(google.renewals, 1, "one key for the hour");

  const write = async (to = ["dana@acme.example"]) =>
    (
      await claude.call("gmail_create_draft", {
        to,
        subject: "Hi",
        body: "One",
      })
    ).id;
  const ask = (id) => claude.call("gmail_request_send", { id });
  const decide = (id, choice, status) =>
    change(ann, { action: "send", id, choice }, status);

  // A send: the person's yes, then Google's question, then it goes out once.
  let draft = await write();
  let request = await ask(draft);
  assert.equal(request.status, "review");
  assert.equal(gmail.sent.length, 0);
  const again = await ask(draft);
  assert.equal(await status(claude, request.id), "cancelled");
  request = again;
  let [shown, ...others] = (await state(ann)).gmail.requests;
  assert.equal(others.length, 0);
  assert.deepEqual(
    [shown.from, shown.to, shown.subject, shown.body, shown.name],
    [a.email.toLowerCase(), ["dana@acme.example"], "Hi", "One", "Claude"],
  );
  const [stored] = (
    await pool.query("select * from gmail_requests where id=$1", [request.id])
  ).rows;
  assert(!JSON.stringify(stored).includes("dana"), "the draft is sealed");
  await change(bob, { action: "send", id: request.id, choice: "send" }, 409);
  await ann.ask("/assistants/change", {
    method: "POST",
    body: { action: "send", id: request.id, choice: "send" },
    headers: { Origin: "https://else.example" },
    status: 403,
  });
  await decide(request.id, "ALLOW_ONCE", 400);
  const two = await Promise.all(
    [1, 2].map(() =>
      ann.visit("/api/assistants/change", {
        method: "POST",
        body: { action: "send", id: request.id, choice: "send" },
        headers: { Origin: site },
      }),
    ),
  );
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  assert.equal(gmail.sent.length, 0);
  [shown] = (await state(ann)).gmail.requests;
  assert.equal(shown.question.title, "Send this email?");
  assert.deepEqual(shown.question.choices[0], {
    id: "ALLOW_ONCE",
    label: "Allow once",
  });
  assert(!JSON.stringify(shown).includes("state"));
  await decide(request.id, "ALLOW_TOOL_ALWAYS", 400);
  await decide(request.id, "ALLOW_ONCE");
  assert.equal(gmail.sent.length, 1);
  await decide(request.id, "ALLOW_ONCE", 409);
  assert.equal(await status(claude, request.id), "sent");
  assert.equal((await state(ann)).gmail.requests.length, 0);

  // A no, here or to Google, sends nothing.
  draft = await write();
  request = await ask(draft);
  await decide(request.id, "cancel");
  assert.equal(await status(claude, request.id), "cancelled");
  request = await ask(draft);
  await decide(request.id, "send");
  await decide(request.id, "DENY_ONCE");
  assert.equal(await status(claude, request.id), "refused");
  // Also when the draft is gone and Google cannot be reached.
  const lost = await write();
  request = await ask(lost);
  await decide(request.id, "send");
  gmail.drafts.delete(lost);
  google.down = true;
  await decide(request.id, "DENY_ONCE");
  google.down = false;
  assert.equal(await status(claude, request.id), "refused");
  // Google no longer knows its question: it asks a new one.
  request = await ask(draft);
  await decide(request.id, "send");
  gmail.states.clear();
  await decide(request.id, "ALLOW_ONCE", 400);
  assert.equal((await state(ann)).gmail.requests[0].status, "review");

  // A draft changed after the person saw it does not go out.
  await claude.call("gmail_edit_draft", { id: draft, body: "Two" });
  await decide(request.id, "send", 409);
  assert.equal(await status(claude, request.id), "changed");
  // Nor one that is changed while it is being sent.
  request = await ask(draft);
  let edit;
  gmail.before = async (name) => {
    if (name !== "get_message" || edit) return;
    edit = claude.call("gmail_edit_draft", { id: draft, body: "Three" });
    await new Promise((r) => setTimeout(r, 200));
  };
  await decide(request.id, "send");
  gmail.before = undefined;
  await edit;
  await decide(request.id, "ALLOW_ONCE", 409);
  assert.equal(gmail.sent.length, 1);

  // Files would be lost by a change. They are named before sending.
  gmail.drafts.get(draft).attachments = [{ filename: "plan.pdf" }];
  assert.match(
    await claude.call("gmail_edit_draft", { id: draft, body: "x" }, false),
    /files/,
  );
  request = await ask(draft);
  assert.deepEqual((await state(ann)).gmail.requests[0].files, ["plan.pdf"]);

  // To oneself Google asks nothing, so the yes here is the only one.
  const own = await ask(await write([a.email]));
  assert.equal(gmail.sent.length, 1);
  gmail.silent = "offline";
  await decide(own.id, "send", 502);
  assert.equal(await status(claude, own.id), "unknown");
  await decide(own.id, "send", 409);
  const failure = (code, status) => () =>
    Response.json({ error: { code } }, { status });
  for (const silent of [failure(503, 503), failure(-32603, 200)]) {
    gmail.silent = silent;
    const { id } = await ask(await write([a.email]));
    await decide(id, "send", 502);
    assert.equal(await status(claude, id), "unknown");
  }
  // This one says nothing was done, so it can be tried again.
  gmail.silent = failure(-32602, 200);
  const again2 = await ask(await write([a.email]));
  await decide(again2.id, "send", 400);
  gmail.silent = undefined;
  await decide(again2.id, "cancel");
  // Asked again while it is on its way: there is never a second request.
  const under = await write([a.email]);
  const way = await ask(under);
  let second;
  gmail.before = async (name) => {
    if (name !== "send_message") return;
    gmail.before = undefined;
    second = await claude.call("gmail_request_send", { id: under }, false);
  };
  await decide(way.id, "send");
  assert.match(second, /being sent/);
  gmail.sent.pop();
  const note = await ask(await write([a.email]));
  await decide(note.id, "send");
  assert.equal(gmail.sent.length, 2);
  await claude.call("gmail_request_send", { id: "none" }, false);

  // Too late, and an ended connection.
  await pool.query(
    "update gmail_requests set deadline=now()-interval '1 second' where id=$1",
    [request.id],
  );
  assert.equal(await status(claude, request.id), "expired");
  await decide(request.id, "send", 409);
  request = await ask(draft);
  const { grants } = await state(ann);
  for (const { id } of grants) await change(ann, { action: "revoke", id });
  await decide(request.id, "send", 409);
  assert.equal((await state(ann)).gmail.requests.length, 0);

  // The day's share of one person.
  const next = await assistant(a, every);
  await pool.query("update trial_usage set calls=495 where key=$1", [
    "gmail-mcp:" + a.sub,
  ]);
  assert.match(await next.call("gmail_search", {}, false), /limit/);
  await next.call("gmail_read_thread", { id: "t1" });
  await pool.query("delete from trial_usage where key=$1", [
    "gmail-mcp:" + a.sub,
  ]);

  // Closed by its owner, by Google, and by unlinking.
  const reopen = async () => {
    [box] = (await state(ann)).gmail.inboxes;
    await ann.follow(google.agree(await open(ann, box.id), a));
    await next.call("gmail_search");
  };
  // What waits goes with the key, also when its draft is gone meanwhile.
  const pending = await next.call("gmail_request_send", { id: draft });
  await change(ann, { action: "close", mailbox: box.id });
  assert.equal((await state(ann)).gmail.requests.length, 0);
  assert.equal(await status(next, pending.id), "cancelled");
  assert.match(await next.call("gmail_search", {}, false), /not open/);
  await reopen();
  // Closed while Google is being asked: its question finds nobody any more.
  const late = await next.call("gmail_request_send", { id: draft });
  gmail.before = async (name) => {
    if (name !== "send_message") return;
    gmail.before = undefined;
    await change(ann, { action: "close", mailbox: box.id });
  };
  await decide(late.id, "send");
  assert.equal(await status(next, late.id), "cancelled");
  await reopen();
  // Asking again for the same draft takes no further place among the 20.
  const full = [];
  await pool.query("delete from trial_usage where key in ($1,$2,$3)", [
    "mcp:" + a.sub,
    "transport:" + a.sub,
    "gmail-mcp:" + a.sub,
  ]);
  for (let i = 0; i < 20; i++) {
    const { id } = await next.call("gmail_create_draft", {
      to: ["dana@acme.example"],
      subject: `Mail ${i}`,
      body: "Hello",
    });
    await next.call("gmail_request_send", { id });
    full.push(id);
  }
  assert.match(
    await next.call("gmail_request_send", { id: draft }, false),
    /Too many/,
  );
  await next.call("gmail_request_send", { id: full[0] });
  await change(ann, { action: "close", mailbox: box.id });
  await reopen();
  await ann.ask("/gmail", { method: "POST", body: { action: "unlink" } });
  assert.deepEqual((await state(ann)).gmail.inboxes, []);
  assert.equal(
    (await pool.query("select 1 from gmail_agents where owner=$1", [a.sub]))
      .rowCount,
    0,
  );
  await next.call("gmail_search", {}, false);
  console.log(
    "PASS Gmail for assistants: own client, opening, permissions, isolation, sealed drafts, two approvals, one send, changed drafts, lost answers, limits, closing.",
  );
} finally {
  const ids = [a.sub, b.sub];
  await pool.query("delete from people where id=any($1)", [ids]);
  await pool.query("delete from mcp_clients where id=any($1::uuid[])", [
    registrations,
  ]);
  await pool.query(
    "delete from trial_usage where split_part(key,':',2)=any($1)",
    [ids],
  );
  listener.close();
  await pool.end();
}
