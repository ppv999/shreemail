// Run only against the development DB. Mount the business routes in an isolated test
// process with fixture identities, not the live app or its authentication middleware.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (process.env.NODE_ENV === "production")
  throw new Error("Development test only");
const dir = await mkdtemp(join(tmpdir(), "shreemail-test-"));
const appFile = join(dir, "fixtures.cjs");
await build({
  stdin: {
    contents: `export {default as router} from './src/routes/emails';export {default as tools} from './src/routes/assist';export {reserve} from './src/lib/quota'; export {pool} from '@workspace/db';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: appFile,
  external: ["pg-native"],
});
const { router, tools, pool } = createRequire(import.meta.url)(appFile);
const a = "fixture-" + randomUUID(),
  b = "fixture-" + randomUUID(),
  c = "fixture-" + randomUUID();
for (const id of [a, b, c])
  await pool.query(
    "insert into people(id,email,name,proven) values($1,$1,'',false)",
    [id],
  );
delete process.env.OPENAI_API_KEY;
async function call(owner, method, path, params = {}, body = {}, query = {}) {
  const layer = [...router.stack, ...tools.stack].find(
    (l) => l.route?.path === path && l.route.methods[method],
  );
  const res = {
    locals: { owner },
    code: 200,
    json(data) {
      this.data = data;
    },
    status(n) {
      this.code = n;
      return this;
    },
    sendStatus(n) {
      this.code = n;
    },
  };
  await layer.route.stack[0].handle({ params, body, query }, res);
  return res;
}
const request = async (owner, path, body, code = 200) => {
  const result = await call(owner, body ? "post" : "get", path, {}, body);
  assert.equal(
    result.code,
    code,
    `${path} expected ${code}, got ${result.code}: ${result.data?.error ?? ""}`,
  );
  for (const key of [open, anth])
    assert(!JSON.stringify(result.data).includes(key));
  return result.data;
};
const setup = (provider, secret, code) =>
  request(a, "/ai/settings", { provider, action: "connect", secret }, code);
const open = "sk-" + randomUUID(),
  anth = "sk-ant-" + randomUUID();
let calls = 0,
  reply = "OK",
  endpoint = "",
  /** The models asked, and everything of the last request. */
  models = [],
  asked = {},
  /** An answer to play instead, for the models it wants to refuse. */
  refuse = () => undefined;
const no = (status, error, headers) =>
  Response.json({ type: "error", error, request_id: "r" }, { status, headers });
global.fetch = async (url, init) => {
  calls++;
  endpoint = new URL(url).hostname;
  assert.equal(init.redirect, "error");
  assert(!init.body.includes("sk-"));
  asked = JSON.parse(init.body);
  models.push(asked.model);
  const headers = new Headers(init.headers);
  const refusal = refuse(asked.model);
  if (refusal) return refusal;
  if (endpoint === "api.openai.com") {
    assert.equal(headers.get("authorization"), "Bearer " + open);
    assert.equal(asked.store, false);
    return Response.json({ choices: [{ message: { content: reply } }] });
  }
  assert.equal(endpoint, "api.anthropic.com");
  assert.equal(headers.get("authorization"), "Bearer " + anth);
  return Response.json({ content: [{ type: "text", text: reply }] });
};
/** Forgets what person A has used up, but for the automatic drafts. */
const rest = () =>
  pool.query("delete from trial_usage where key=any($1)", [
    ["ai:" + a, "ai-day:" + a, "test:" + a],
  ]);
try {
  delete process.env.MAIL_VAULT_KEY;
  assert.equal((await request(a, "/ai/settings")).available, false);
  await request(
    a,
    "/ai/settings",
    { action: "connect", provider: "openai", secret: open },
    503,
  );
  assert.equal(calls, 0);
  process.env.MAIL_VAULT_KEY =
    randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
  const writing = { mode: "write", instruction: "shorter", text: "draft" };
  const reading = { mode: "summary", text: "abc" };
  await request(a, "/ai/mail", writing, 409);
  // A key that cannot be right is refused without asking anybody.
  for (const [provider, secret, words] of [
    ["openai", "hello", /whole key.*start with sk-\./],
    ["anthropic", "sk-short", /whole key.*start with sk-ant-/],
    ["openai", anth, /a key from Anthropic/],
    ["anthropic", open, /a key from OpenAI/],
  ]) {
    const wrong = await setup(provider, secret, 400);
    assert.match(wrong.error, words);
  }
  assert.equal(calls, 0);
  // "Accepted" means that every model answered.
  const mine = await setup("openai", open);
  assert.equal(mine.active, "openai");
  assert.deepEqual(models.sort(), ["gpt-6-luna", "gpt-6.2-sol"]);
  assert.deepEqual(
    mine.models.filter((m) => m.provider === "openai").map((m) => m.name),
    ["gpt-6-luna", "gpt-6.2-sol"],
  );
  const cipher = (
    await pool.query("select openai from personal_ai where owner=$1", [a])
  ).rows[0].openai;
  assert(!cipher.includes(open));
  assert.equal((await request(b, "/ai/settings")).openai, false);
  await pool.query(
    `insert into personal_ai(owner,active,openai) values($1,'openai',$2)`,
    [b, cipher],
  );
  await request(b, "/ai/mail", writing, 409);
  // One refused model is enough to refuse the key. The saved one stays.
  refuse = (model) =>
    model === "gpt-6.2-sol" &&
    no(404, { code: "model_not_found", message: open });
  const blocked = await setup("openai", open, 403);
  assert.match(blocked.error, /can’t use gpt-6\.2-sol/);
  assert.match(blocked.fix.href, /^https:\/\/platform\.openai\.com\//);
  refuse = () => undefined;
  assert.equal(
    (await pool.query("select openai from personal_ai where owner=$1", [a]))
      .rows[0].openai,
    cipher,
  );
  // A small model reads, the stronger one writes.
  await request(a, "/ai/mail", writing);
  assert.deepEqual([endpoint, asked.model], ["api.openai.com", "gpt-6.2-sol"]);
  await request(a, "/ai/mail", reading);
  assert.equal(asked.model, "gpt-6-luna");
  await setup("anthropic", anth);
  await request(a, "/ai/mail", reading);
  assert.deepEqual(
    [endpoint, asked.model],
    ["api.anthropic.com", "claude-haiku-5-5"],
  );
  await request(a, "/ai/mail", writing);
  assert.equal(asked.model, "claude-sonnet-5-6");
  await rest();

  // Every reason a provider gives is told in words the person can act on, and
  // nothing the provider wrote is passed on.
  const reasons = [
    [
      "openai",
      401,
      { code: "invalid_api_key" },
      403,
      /doesn’t accept this key/,
    ],
    [
      "openai",
      403,
      { code: "missing_scope" },
      403,
      /isn’t allowed to use gpt-6-luna/,
    ],
    [
      "openai",
      404,
      { code: "model_not_found" },
      403,
      /can’t use gpt-6-luna.*for summaries/,
    ],
    [
      "openai",
      403,
      { code: "unsupported_country_region_territory" },
      403,
      /doesn’t serve the country/,
    ],
    [
      "openai",
      429,
      { code: "credit_balance_exhausted", type: "insufficient_quota" },
      402,
      /OpenAI credit is used up/,
    ],
    ["openai", 429, { type: "insufficient_quota" }, 402, /credit is used up/],
    [
      "openai",
      429,
      { code: "credit_balance_exhausted" },
      402,
      /OpenAI credit is used up/,
    ],
    [
      "openai",
      429,
      { code: "billing_not_active" },
      402,
      /problem with the payment/,
    ],
    [
      "openai",
      429,
      { code: "project_spend_limit_exceeded" },
      402,
      /The OpenAI project of this key has reached its spending limit/,
    ],
    [
      "openai",
      429,
      { code: "rate_limit_exceeded" },
      429,
      /too many requests.*in 20 seconds/,
      { "retry-after": "20" },
    ],
    [
      "openai",
      400,
      { code: "context_length_exceeded" },
      413,
      /too long for gpt-6-luna/,
    ],
    [
      "openai",
      503,
      { code: "server_is_overloaded" },
      502,
      /gpt-6-luna is overloaded/,
    ],
    ["openai", 500, {}, 502, /problem on its side/],
    [
      "openai",
      418,
      { code: "made_up_reason" },
      502,
      /error 418, made_up_reason/,
    ],
    ["openai", 418, { code: `no ${open}` }, 502, /\(error 418\)/],
    [
      "anthropic",
      401,
      { type: "authentication_error" },
      403,
      /Anthropic doesn’t accept this key/,
    ],
    [
      "anthropic",
      402,
      { type: "billing_error" },
      402,
      /problem with the payment/,
    ],
    [
      "anthropic",
      403,
      { type: "permission_error" },
      403,
      /isn’t allowed to use claude-haiku-5-5/,
    ],
    [
      "anthropic",
      404,
      { type: "not_found_error" },
      403,
      /can’t use claude-haiku-5-5/,
    ],
    [
      "anthropic",
      400,
      {
        type: "invalid_request_error",
        message: "Your credit balance is too low to access the Anthropic API.",
      },
      402,
      /Anthropic credit is used up/,
    ],
    [
      "anthropic",
      400,
      {
        type: "invalid_request_error",
        message: "You have reached your specified API usage limits.",
      },
      402,
      /reached its spending limit/,
    ],
    [
      "anthropic",
      400,
      { type: "invalid_request_error", message: "something else " },
      502,
      /error 400, invalid_request_error/,
    ],
    [
      "anthropic",
      429,
      { type: "rate_limit_error" },
      429,
      /too many requests.*in 2 minutes/,
      { "retry-after": "110" },
    ],
    [
      "anthropic",
      529,
      { type: "overloaded_error" },
      502,
      /claude-haiku-5-5 is overloaded/,
    ],
  ];
  let now = "anthropic";
  for (const [provider, status, error, code, words, headers] of reasons) {
    if (provider !== now)
      await request(a, "/ai/settings", { provider, action: "switch" });
    now = provider;
    refuse = () => no(status, { message: open + anth, ...error }, headers);
    const told = await request(a, "/ai/mail", reading, code);
    assert.match(told.error, words);
    await rest();
  }
  refuse = () => {
    throw new TypeError("fetch failed");
  };
  assert.match(
    (await request(a, "/ai/mail", reading, 502)).error,
    /couldn’t reach Anthropic/,
  );
  // A saved key can be tested again, and says the same.
  refuse = (model) =>
    model === "claude-sonnet-5-6" && no(403, { type: "permission_error" });
  const check = { provider: "anthropic", action: "check" };
  assert.match(
    (await request(a, "/ai/settings", check, 403)).error,
    /claude-sonnet-5-6/,
  );
  refuse = () => undefined;
  await request(a, "/ai/settings", check);
  await request(b, "/ai/settings", check, 409);
  await rest();

  // Text from Gmail goes out only after the person agreed, and to nobody but
  // the provider they agreed to.
  const gmail = { ...reading, gmail: true };
  const agree = (provider, yes, code) =>
    request(a, "/ai/settings", { provider, action: "gmail", gmail: yes }, code);
  const asking = calls;
  assert.match(
    (await request(a, "/ai/mail", gmail, 403)).error,
    /Allow AI on your Gmail/,
  );
  assert.equal(calls, asking);
  await agree("openai", true, 409);
  assert.equal((await agree("anthropic", true)).gmail, true);
  await request(a, "/ai/mail", {
    ...gmail,
    text: "Hi\n\n\n\n  see https://example.com/a/very/long?id=me@example.org or www.example.net/b?key=1. Not https://example.org or www.example.org/ Bye",
  });
  assert.match(
    asked.messages[0].content,
    /Hi\\n\\nsee https:\/\/example\.com\/… or www\.example\.net\/… Not https:\/\/example\.org or www\.example\.org\/ Bye/,
  );
  reply = JSON.stringify({ choices: ["Yes."] });
  const picks = await request(a, "/ai/mail", { ...gmail, mode: "replies" });
  assert.deepEqual(picks.choices, ["Yes."]);
  assert.match(asked.messages[0].content, /abc/);
  reply = "OK";
  await request(a, "/ai/mail", { ...gmail, mode: "ask" }, 400);
  await request(a, "/ai/mail", { ...writing, gmail: true });
  assert.equal(asked.model, "claude-sonnet-5-6");
  const other = await request(a, "/ai/settings", {
    provider: "openai",
    action: "switch",
  });
  assert.equal(other.gmail, false);
  await request(a, "/ai/mail", gmail, 403);
  // Coming back asks again: an agreement nobody sees could not be taken back.
  const back = { provider: "anthropic", action: "switch" };
  assert.equal((await request(a, "/ai/settings", back)).gmail, false);
  await request(a, "/ai/mail", gmail, 403);
  await agree("anthropic", true);
  assert.equal((await request(a, "/ai/settings", back)).gmail, true);
  assert.equal((await agree("anthropic", false)).gmail, false);
  await request(a, "/ai/mail", gmail, 403);
  await agree("anthropic", true);
  await rest();
  const rows = (
    await pool.query(
      `insert into emails(owner_id,from_name,from_email,to_email,subject,body) values ($1,'Jane','j@example.org','a@example.org','Lemon','Are you free tomorrow?'),($2,'J','else@example.org','b@example.org','Lemon','private') returning id`,
      [a, b],
    )
  ).rows;
  const id = rows[0].id;
  await request(
    a,
    "/ai/mail",
    { mode: "replies", text: String(rows[1].id) },
    404,
  );
  reply = JSON.stringify({ choices: ["Thanks!", "Tomorrow works."] });
  assert.equal(
    (await request(a, "/ai/mail", { mode: "replies", text: String(id) }))
      .choices.length,
    2,
  );
  const ask = { mode: "ask", text: "What about Lemon?" };
  reply = JSON.stringify({ answer: "Tomorrow", sources: [id] });
  assert.equal((await request(a, "/ai/mail", ask)).sources[0].id, id);
  reply = JSON.stringify({ answer: "bad", sources: [rows[1].id] });
  assert.deepEqual((await request(a, "/ai/mail", ask)).sources, []);
  const before = calls;
  await request(a, "/ai/mail", { mode: "ask", text: "xyzabcdefgh" });
  await request(a, "/ai/automatic", {});
  assert.equal(calls, before);
  await request(a, "/ai/settings", { provider: "openai", action: "switch" });
  await request(a, "/ai/settings", {
    provider: "openai",
    action: "automate",
    responses: true,
  });
  reply = "I can do tomorrow.";
  await request(a, "/ai/automatic", {});
  assert.equal(endpoint, "api.openai.com");
  assert.equal(calls, before + 1);
  const [draft] = await request(a, "/drafts");
  assert(draft.generated && draft.quote.includes("tomorrow"));
  const ref = { id: draft.id, version: draft.version };
  const update = { ...draft, previous: ref, body: "My version" };
  assert.deepEqual(await request(b, "/drafts"), []);
  await request(b, "/drafts/discard", ref, 409);
  const edited = await request(a, "/drafts", update);
  assert.equal(edited.version, 2);
  await request(a, "/drafts", update, 409);
  const send = {
    toEmail: draft.toEmail,
    subject: "Re: Lemon",
    body: edited.body,
    draft: ref,
  };
  await request(a, "/emails", send, 409);
  assert.equal((await request(a, "/drafts"))[0].body, edited.body);
  await request(a, "/emails", { ...send, draft: { ...ref, version: 2 } }, 201);
  assert.deepEqual(await request(a, "/drafts"), []);
  await request(a, "/ai/automatic", {});
  assert.equal(calls, before + 1);
  // Six a minute and thirty a day, whatever they are for.
  await rest();
  for (let i = 0; i < 6; i++) await request(a, "/ai/mail", reading);
  assert.match((await request(a, "/ai/mail", reading, 429)).error, /a minute/);
  await pool.query("delete from trial_usage where key=$1", ["ai:" + a]);
  await pool.query("update trial_usage set calls=30 where key=$1", [
    "ai-day:" + a,
  ]);
  const enough = await request(a, "/ai/mail", reading, 429);
  assert.match(enough.error, /30 times in a day/);
  await rest();
  const later = calls;
  await pool.query(
    `insert into emails(owner_id,folder,from_name,from_email,to_email,subject,body,received_at) select $1,'sent','A','a@example.org','b@example.org','Follow '||n,'Did it work?',now()-interval '3 days' from generate_series(1,3)n`,
    [a],
  );
  await request(a, "/ai/settings", {
    provider: "openai",
    action: "automate",
    followups: true,
  });
  for (let i = 0; i < 4; i++) await request(a, "/ai/automatic", {});
  const drafts = await request(a, "/drafts");
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].toEmail, "b@example.org");
  assert.equal(calls, later + 2);
  await request(a, "/drafts/discard", drafts[0]);
  assert.equal(
    (
      await request(a, "/ai/settings", {
        provider: "openai",
        action: "disconnect",
      })
    ).active,
    "none",
  );
  await request(a, "/ai/mail", writing, 409);
  assert.equal(
    (await pool.query("select openai from personal_ai where owner=$1", [a]))
      .rows[0].openai,
    null,
  );
  await call(a, "delete", "/trial");
  assert.deepEqual(await request(a, "/drafts"), []);

  // Without a key there is no AI. The app has none that could step in.
  process.env.OPENAI_API_KEY = open;
  const quiet = calls;
  const none = await request(c, "/ai/settings");
  assert.deepEqual([none.active, none.openai], ["none", false]);
  await request(c, "/ai/mail", writing, 409);
  await request(c, "/ai/automatic", {});
  const automate = { provider: "openai", action: "automate", followups: true };
  await request(c, "/ai/settings", automate, 409);
  delete process.env.OPENAI_API_KEY;
  // B has a key that cannot be opened. That is said, too.
  await request(b, "/ai/mail", writing, 409);
  assert.equal(calls, quiet);
  // Removing a key takes back what was allowed with it.
  await request(c, "/ai/settings", {
    provider: "openai",
    action: "connect",
    secret: open,
  });
  const allow = { provider: "openai", action: "gmail", gmail: true };
  await request(c, "/ai/settings", allow);
  // Another key of the same provider changes nothing about it. Another
  // provider does.
  const connect = (provider, secret) =>
    request(c, "/ai/settings", { provider, action: "connect", secret });
  assert.equal((await connect("openai", open)).gmail, true);
  assert.equal((await connect("anthropic", anth)).gmail, false);
  assert.equal((await connect("openai", open)).gmail, false);
  await request(c, "/ai/settings", allow);
  const gone = await request(c, "/ai/settings", {
    provider: "openai",
    action: "disconnect",
  });
  assert.deepEqual([gone.active, gone.gmail], ["none", false]);
  await request(c, "/ai/settings", {
    provider: "openai",
    action: "connect",
    secret: open,
  });
  assert.equal((await request(c, "/ai/settings")).gmail, false);
  console.log(
    "Personal AI, mock SDKs, citations, limits, owner isolation, drafts and send checks passed.",
  );
} finally {
  await pool.query("delete from people where id in ($1,$2,$3)", [a, b, c]);
  await pool.query("delete from trial_usage where key like any($1)", [
    [a, b, c].map((owner) => "%:" + owner),
  ]);
  await pool.end();
  await rm(dir, { recursive: true, force: true });
}
