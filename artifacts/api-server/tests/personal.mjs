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
const dir = await mkdtemp(join(tmpdir(), "ink-test-"));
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
  assert(!JSON.stringify(result.data).includes("sk-"));
  return result.data;
};
const setup = (provider, secret) =>
  request(a, "/ai/settings", { provider, action: "connect", secret });
const open = "sk-" + randomUUID(),
  anth = "sk-ant-" + randomUUID();
let calls = 0,
  reply = "OK",
  endpoint = "",
  reject = false;
global.fetch = async (url, init) => {
  calls++;
  endpoint = new URL(url).hostname;
  assert.equal(init.redirect, "error");
  assert(!init.body.includes("sk-"));
  const headers = new Headers(init.headers);
  if (reject)
    return Response.json({ error: { message: open } }, { status: 401 });
  if (endpoint === "api.openai.com") {
    assert.equal(headers.get("authorization"), "Bearer " + open);
    return Response.json({ choices: [{ message: { content: reply } }] });
  }
  assert.equal(endpoint, "api.anthropic.com");
  assert.equal(headers.get("authorization"), "Bearer " + anth);
  return Response.json({ content: [{ type: "text", text: reply }] });
};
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
  await request(a, "/ai/mail", writing, 409);
  assert.equal((await setup("openai", open)).active, "openai");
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
  reject = true;
  await request(
    a,
    "/ai/settings",
    { action: "connect", provider: "openai", secret: "sk-" + randomUUID() },
    403,
  );
  reject = false;
  await request(a, "/ai/mail", writing);
  assert.equal(endpoint, "api.openai.com");
  await setup("anthropic", anth);
  await request(a, "/ai/mail", { mode: "summary", text: "abc" });
  assert.equal(endpoint, "api.anthropic.com");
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
  await request(a, "/ai/mail", writing, 429);
  await pool.query(`delete from trial_usage where key=$1`, ["ai:" + a]);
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
  assert.equal(calls, before + 3);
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

  // The app's own key serves people without one, and nobody else.
  const automate = { provider: "openai", action: "automate", followups: true };
  await request(c, "/ai/settings", automate, 409);
  process.env.OPENAI_API_KEY = open;
  reply = "OK";
  const ready = await request(c, "/ai/settings");
  assert.deepEqual(
    [ready.active, ready.shared, ready.openai],
    ["openai", true, false],
  );
  assert.equal((await request(c, "/ai/mail", writing)).text, "OK");
  assert.equal(endpoint, "api.openai.com");
  // B has a key of their own that cannot be opened. It is not passed over.
  await request(b, "/ai/mail", writing, 409);
  assert.equal((await request(b, "/ai/settings")).shared, false);
  assert.equal((await request(c, "/ai/settings", automate)).followups, true);
  await pool.query(
    `insert into emails(owner_id,folder,from_name,from_email,to_email,subject,body,received_at) values($1,'sent','C','c@example.org','d@example.org','Plan','Is this fine?',now()-interval '3 days')`,
    [c],
  );
  await request(c, "/ai/automatic", {});
  assert.equal((await request(c, "/drafts")).length, 1);
  await request(c, "/ai/settings", { ...automate, provider: "anthropic" }, 409);
  reject = true;
  const refused = await call(c, "post", "/ai/mail", {}, writing);
  assert.equal(refused.code, 403);
  assert.match(refused.data.error, /Swift Mail's own AI key/);
  reject = false;
  // A person's own provider takes over, with automatic drafts off again.
  const mine = await request(c, "/ai/settings", {
    provider: "anthropic",
    action: "connect",
    secret: anth,
  });
  assert.deepEqual(
    [mine.active, mine.shared, mine.followups],
    ["anthropic", false, false],
  );
  await request(c, "/ai/mail", writing);
  assert.equal(endpoint, "api.anthropic.com");
  // A key of one's own that is saved but switched off means AI is off. Mail
  // never moves to the app's key unasked.
  await request(c, "/ai/settings", {
    provider: "openai",
    action: "connect",
    secret: open,
  });
  const off = await request(c, "/ai/settings", {
    provider: "openai",
    action: "disconnect",
  });
  assert.deepEqual(
    [off.active, off.shared, off.anthropic],
    ["none", false, true],
  );
  const unasked = calls;
  await request(c, "/ai/mail", writing, 409);
  await request(c, "/ai/settings", automate, 409);
  assert.equal(calls, unasked);
  // Without the app's key, saved choices wait quietly.
  await request(c, "/ai/settings", {
    provider: "anthropic",
    action: "disconnect",
  });
  assert.equal((await request(c, "/ai/settings")).shared, true);
  // The app's key has a ceiling for everybody together.
  const [ours] = (
    await pool.query("select calls from trial_usage where key='ai-app-day'")
  ).rows;
  await pool.query("update trial_usage set calls=500 where key='ai-app-day'");
  const full = await call(c, "post", "/ai/mail", {}, writing);
  assert.equal(full.code, 429);
  assert.match(full.data.error, /own AI key has reached its limit/);
  await pool.query("update trial_usage set calls=$1 where key='ai-app-day'", [
    ours.calls,
  ]);
  await request(c, "/ai/settings", automate);
  delete process.env.OPENAI_API_KEY;
  const quiet = calls;
  await request(c, "/ai/automatic", {});
  assert.equal(calls, quiet);
  assert.equal((await request(c, "/ai/settings")).active, "none");
  console.log(
    "Personal AI, mock SDKs, citations, limits, owner isolation, drafts and send checks passed.",
  );
} finally {
  for (const table of [
    "personal_ai",
    "mail_drafts",
    "draft_attempts",
    "emails",
  ])
    await pool.query(
      `delete from ${table} where ${table === "emails" ? "owner_id" : "owner"} in ($1,$2,$3)`,
      [a, b, c],
    );
  await pool.query("delete from trial_usage where key like any($1)", [
    [a, b, c].map((owner) => "%:" + owner),
  ]);
  await pool.end();
  await rm(dir, { recursive: true, force: true });
}
