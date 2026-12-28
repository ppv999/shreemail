// Development-only fixture. Google is played by google.mjs; no account is used.
import { build } from "esbuild";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
import { browser, fakeGoogle, gmailScope, site } from "./google.mjs";
if (process.env.NODE_ENV === "production") throw Error("Development only");
process.env.LOG_LEVEL = "silent";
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
const { keys, revoked } = google;
// New addresses each time, so a run that was cut short does not disturb the next.
const run = randomBytes(4).toString("hex");
const account = (name) => ({
  sub: String(BigInt("0x" + randomBytes(8).toString("hex"))),
  email: `${name}.${run}@fixture.example`,
});
// Two people of the app, and mailboxes either of them may link.
const a = account("a"),
  b = account("b"),
  someone = account("Someone"),
  other = account("other"),
  third = account("third");
const [ann, bob] = [browser(base), browser(base)];

const change = (who, body, status) =>
  who.ask("/gmail", { method: "POST", body, status });
const begin = async (who, access) =>
  new URL((await change(who, { action: "start", access })).url);
async function link(who, access, mailbox) {
  const page = await who.follow(
    google.agree(await begin(who, access), mailbox),
  );
  assert.equal(page, "/gmail");
  return who.ask("/gmail");
}
const row = async (owner) =>
  (await pool.query("select * from gmail_accounts where owner=$1", [owner.sub]))
    .rows[0];
const again = (owner) =>
  pool.query("delete from trial_usage where key=$1", [
    "gmail-link:" + owner.sub,
  ]);

try {
  for (const [name, value] of [
    ["GMAIL_OAUTH_CLIENT_ID", "id"],
    ["GMAIL_OAUTH_CLIENT_SECRET", "secret"],
    ["MAIL_VAULT_KEY", randomBytes(32).toString("hex")],
  ])
    process.env[name] = value;
  // Signed in without a mailbox.
  for (const [who, person] of [
    [ann, a],
    [bob, b],
  ])
    assert.equal(
      await who.follow(
        google.agree(await who.follow("/api/sign-in"), person, { box: false }),
      ),
      "/gmail?problem=refused",
    );
  const signIns = google.exchanges;

  // Off until the app has a client, a secret and a vault key.
  for (const name of [
    "GMAIL_OAUTH_CLIENT_ID",
    "GMAIL_OAUTH_CLIENT_SECRET",
    "MAIL_VAULT_KEY",
  ]) {
    const value = process.env[name];
    delete process.env[name];
    assert.deepEqual(await ann.ask("/gmail"), {
      available: false,
      linked: false,
    });
    await change(ann, { action: "start", access: "modify" }, 503);
    process.env[name] = value;
  }
  assert.deepEqual(await ann.ask("/gmail"), { available: true, linked: false });
  await change(ann, { action: "something" }, 400);

  // The address asks for one permission in Gmail and a long-lived key.
  const url = await begin(ann, "modify");
  assert.equal(url.origin, "https://accounts.google.com");
  const asked = Object.fromEntries(url.searchParams);
  assert.equal(asked.scope, "openid email profile " + gmailScope("modify"));
  assert.equal(asked.redirect_uri, site + "/api/gmail/oauth/callback");
  assert.equal(asked.access_type, "offline");
  assert.match(asked.prompt, /consent/);
  assert.equal(asked.code_challenge_method, "S256");
  assert((await begin(ann)).href.includes("gmail.readonly"));
  const sealed = ann.jar.get("google");
  assert(!sealed.includes(a.sub) && !sealed.includes(asked.state));

  // A forged return changes nothing, and does not disturb the real attempt.
  for (const query of ["", "?code=x", "?code=x&state=other"]) {
    assert.equal(
      await ann.follow("/api/gmail/oauth/callback" + query),
      "/gmail?problem=expired",
    );
    assert.equal(ann.jar.get("google"), sealed);
  }
  ann.jar.delete("google");
  assert.equal(
    await ann.follow(google.agree(url, someone)),
    "/gmail?problem=expired",
  );
  ann.jar.set("google", "nonsense");
  assert.equal(
    await ann.follow(google.agree(url, someone)),
    "/gmail?problem=expired",
  );
  const no = await begin(ann, "modify");
  assert.equal(
    await ann.follow(
      "/api/gmail/oauth/callback?error=access_denied&state=" +
        no.searchParams.get("state"),
    ),
    "/gmail?problem=cancelled",
  );
  assert.equal(google.exchanges, signIns);

  // Only the person who started can finish, even in the same browser.
  const mine = await begin(ann, "modify");
  bob.jar.set("google", ann.jar.get("google"));
  assert.equal(
    await bob.follow(google.agree(mine, someone)),
    "/gmail?problem=expired",
  );
  assert.equal(await row(a), undefined);
  assert.equal(await row(b), undefined);

  // The box on Google's page was left empty.
  assert.equal(
    await ann.follow(
      google.agree(await begin(ann, "modify"), someone, { box: false }),
    ),
    "/gmail?problem=refused",
  );
  // Each problem of the mailbox or the app's Google project has its own words.
  const { profile } = google;
  for (const [reason, status, body] of [
    ["off", 403, { error: { status: "SERVICE_DISABLED" } }],
    ["empty", 400, { error: { status: "FAILED_PRECONDITION" } }],
    ["silent", 500, {}],
  ]) {
    google.profile = () => Response.json(body, { status });
    assert.equal(
      await ann.follow(google.agree(await begin(ann, "modify"), someone)),
      "/gmail?problem=" + reason,
    );
  }
  google.profile = profile;
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "wrong";
  assert.equal(
    await ann.follow(google.agree(await begin(ann, "modify"), someone)),
    "/gmail?problem=off",
  );
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "secret";
  assert.equal(await row(a), undefined);
  await again(a);

  // Linked: the browser gets an hour-long key, the database a sealed one.
  keys.clear();
  const linked = await link(ann, "modify", someone);
  assert.equal(linked.address, someone.email);
  assert.equal(linked.access, "modify");
  assert.match(linked.token, /^hour-/);
  assert(linked.seconds > 3500);
  assert(!ann.jar.has("google"));
  const [long] = keys.keys();
  const saved = await row(a);
  assert(!JSON.stringify(saved).includes(long));
  assert.equal(google.renewals, 0);
  assert.equal((await ann.ask("/gmail")).token, linked.token);

  // Another person never sees it, even with the sealed key copied over.
  assert.deepEqual(await bob.ask("/gmail"), { available: true, linked: false });
  await pool.query(
    "insert into gmail_accounts(owner,address,access,token) values($1,'x','modify',$2)",
    [b.sub, saved.token],
  );
  assert.equal((await bob.ask("/gmail")).linked, false);

  // Several tabs renewing at once ask Google once.
  const renew = () => change(ann, { action: "renew" });
  const renewed = await Promise.all(Array.from({ length: 4 }, renew));
  assert.equal(google.renewals, 1);
  assert.notEqual(renewed[0].token, linked.token);
  assert(renewed.every((r) => r.token === renewed[0].token));

  // Google unreachable: an error without details, and the link survives.
  google.down = true;
  const offline = await change(ann, { action: "renew" }, 502);
  assert.deepEqual(Object.keys(offline), ["error"]);
  google.down = false;
  assert.equal((await renew()).linked, true);

  // Linking the same address again keeps the newer key and revokes nothing.
  assert.equal((await link(ann, "readonly", someone)).access, "readonly");
  assert.deepEqual(revoked, []);
  // A different address ends access to the first one.
  const before = [...keys.keys()].at(-1);
  assert.equal((await link(ann, "modify", other)).address, other.email);
  assert.deepEqual(revoked, [before]);
  // The same one, spelled another way, does not.
  const loud = { ...other, email: other.email.toUpperCase() };
  assert.equal((await link(ann, "modify", loud)).address, loud.email);
  assert.deepEqual(revoked, [before]);

  // Two people share a mailbox. One leaving does not end the other's link.
  await link(bob, "readonly", other);
  const count = revoked.length;
  assert.deepEqual(await change(ann, { action: "unlink" }), {
    available: true,
    linked: false,
    revoked: false,
    shared: true,
  });
  await link(ann, "modify", other);
  await link(ann, "modify", third);
  assert.equal(revoked.length, count);
  assert.equal((await change(bob, { action: "renew" })).linked, true);
  // The last one to leave ends access at Google.
  assert.equal((await change(bob, { action: "unlink" })).revoked, true);
  assert.equal(revoked.length, count + 1);
  await link(ann, "modify", other);
  await again(a);

  // Access ended at Google: the app says which address to link again.
  keys.clear();
  assert.deepEqual(await renew(), {
    available: true,
    linked: false,
    address: other.email,
  });
  assert.equal((await row(a)).token, null);
  assert.equal((await begin(ann)).searchParams.get("login_hint"), other.email);

  // Unlinking removes the row and ends access at Google.
  await link(ann, "modify", other);
  const last = [...keys.keys()].at(-1);
  assert.deepEqual(await change(ann, { action: "unlink" }), {
    available: true,
    linked: false,
    revoked: true,
  });
  assert.equal(revoked.at(-1), last);
  assert.equal(await row(a), undefined);
  await link(ann, "modify", other);
  google.down = true;
  assert.equal((await change(ann, { action: "unlink" })).revoked, false);
  assert.equal(await row(a), undefined);
  google.down = false;
  assert.equal((await change(ann, { action: "unlink" })).revoked, true);

  // Ten attempts in ten minutes.
  for (let i = 0; i < 12; i++)
    await ann.visit("/api/gmail", {
      method: "POST",
      body: { action: "start" },
    });
  await change(ann, { action: "start" }, 429);
  console.log(
    "PASS Gmail linking: sealed attempt, forged return, one permission, sealed key, isolation, renewal, ended access, unlinking, limits.",
  );
} finally {
  const ids = [a.sub, b.sub];
  await pool.query("delete from people where id=any($1)", [ids]);
  await pool.query(
    "delete from trial_usage where split_part(key,':',2)=any($1)",
    [ids],
  );
  listener.close();
  await pool.end();
}
