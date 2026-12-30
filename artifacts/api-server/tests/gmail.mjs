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
const begin = async (who, access, mailbox) =>
  new URL((await change(who, { action: "start", access, mailbox })).url);
/** Links a mailbox, or again the one named by `instead`. */
async function link(who, access, mailbox, instead) {
  const page = await who.follow(
    google.agree(await begin(who, access, instead), mailbox),
  );
  // Somebody with several comes back to the one just linked.
  const shown = /^\/gmail(?:\?mailbox=([\w-]{16}))?$/.exec(page);
  assert(shown, page);
  return who.ask("/gmail" + (shown[1] ? page.slice(6) : ""));
}
const more = async (owner) =>
  (
    await pool.query(
      "select * from gmail_more where owner=$1 order by linked",
      [owner.sub],
    )
  ).rows;
const row = async (owner) =>
  (await pool.query("select * from gmail_accounts where owner=$1", [owner.sub]))
    .rows[0];
/** Starts the counts of tries again. */
const again = (owner) => {
  ann.move();
  return pool.query("delete from trial_usage where key=$1", [
    "gmail-link:" + owner.sub,
  ]);
};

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

  // Nor while the owner's key is being renewed.
  const [hers, his] = await Promise.all([
    change(ann, { action: "renew" }),
    change(bob, { action: "renew" }),
  ]);
  assert.equal(hers.linked, true);
  assert.equal(his.linked, false);
  assert.equal(his.token, undefined);
  google.renewals = 0;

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
  // A different address is added beside the first one, which stays.
  const both = await link(ann, "modify", other);
  assert.equal(both.address, other.email);
  assert.deepEqual(
    both.mailboxes.map(({ address, access, linked }) => [
      address,
      access,
      linked,
    ]),
    [
      [someone.email, "readonly", true],
      [other.email, "modify", true],
    ],
  );
  assert.deepEqual(revoked, []);
  const [one, two] = both.mailboxes.map(({ id }) => id);
  assert.equal(both.mailbox, two);
  // Without a name it is the first one. Each has a key of its own.
  const plain = await ann.ask("/gmail");
  assert.equal(plain.mailbox, one);
  assert.notEqual(plain.token, both.token);
  assert.equal((await ann.ask("/gmail?mailbox=" + two)).token, both.token);
  const fresh = await change(ann, { action: "renew", mailbox: two });
  assert.equal(fresh.address, other.email);
  assert.notEqual(fresh.token, both.token);
  assert.equal((await ann.ask("/gmail")).token, plain.token);
  // The name of somebody else's mailbox opens nothing.
  const strange = await bob.ask("/gmail?mailbox=" + two);
  assert.equal(strange.linked, false);
  assert.equal(strange.token, undefined);
  assert.equal(strange.address, undefined);
  await bob.ask("/gmail?mailbox=" + "x".repeat(17), { status: 400 });
  assert(!JSON.stringify(await more(a)).includes([...keys.keys()].at(-1)));
  // The same one, spelled another way, is not a third.
  const loud = { ...other, email: other.email.toUpperCase() };
  assert.equal((await link(ann, "modify", loud)).mailboxes.length, 2);
  assert.deepEqual(revoked, []);
  // Signing in changes nothing about mailboxes linked by choice.
  assert.equal(
    await ann.follow(google.agree(await ann.follow("/api/sign-in"), a)),
    "/gmail",
  );
  assert.equal((await ann.ask("/gmail")).mailboxes.length, 2);

  // Without the first one, the next moves up.
  const last = [...keys.keys()];
  const left = await change(ann, { action: "unlink", mailbox: one });
  assert.equal(left.revoked, true);
  assert.equal(revoked.length, 1);
  assert(last.includes(revoked[0]));
  assert.deepEqual(
    left.mailboxes.map(({ id }) => id),
    [two],
  );
  assert.equal((await row(a)).address, loud.email);
  assert.deepEqual(await more(a), []);
  assert.equal((await ann.ask("/gmail")).address, loud.email);
  // Naming one that is gone ends nothing else.
  assert.equal(
    (await change(ann, { action: "unlink", mailbox: one })).mailboxes.length,
    1,
  );
  await again(a);

  // Five at most, also when two trips end at the same moment.
  for (const name of ["c", "d", "e"])
    await link(ann, "readonly", account(name));
  const trips = [await begin(ann, "readonly"), await begin(ann, "readonly")];
  assert.match(
    await ann.follow(google.agree(trips[1], account("f"))),
    /^\/gmail\?mailbox=/,
  );
  assert.equal((await ann.ask("/gmail")).mailboxes.length, 5);
  await change(ann, { action: "start" }, 409);
  const full = (await ann.ask("/gmail")).mailboxes;
  await again(a);
  // One that is linked already can be linked again.
  await link(ann, "modify", loud, two);
  await Promise.all(
    full
      .slice(1)
      .map(({ id }) => change(ann, { action: "unlink", mailbox: id })),
  );
  assert.equal((await ann.ask("/gmail")).mailboxes.length, 1);
  await change(ann, { action: "unlink" });
  await again(a);

  // Two people share a mailbox. One leaving does not end the other's link,
  // whether it is their first one or not.
  await change(bob, { action: "unlink" });
  await link(ann, "modify", third);
  await link(ann, "modify", other);
  await link(bob, "readonly", other);
  const count = revoked.length;
  const shared = await change(bob, { action: "unlink" });
  assert.deepEqual(shared, {
    available: true,
    linked: false,
    revoked: false,
    shared: true,
  });
  await link(bob, "readonly", other);
  await change(ann, {
    action: "unlink",
    mailbox: (await ann.ask("/gmail")).mailboxes[1].id,
  });
  assert.equal(revoked.length, count);
  assert.equal((await change(bob, { action: "renew" })).linked, true);
  // The last one to leave ends access at Google.
  assert.equal((await change(bob, { action: "unlink" })).revoked, true);
  assert.equal(revoked.length, count + 1);
  await change(ann, { action: "unlink" });
  await again(a);

  // Access ended at Google: the app says which address to link again.
  await link(ann, "modify", other);
  const { mailbox } = await link(ann, "modify", third);
  await pool.query("update gmail_more set token=null where owner=$1", [a.sub]);
  assert.equal((await ann.ask("/gmail?mailbox=" + mailbox)).linked, false);
  assert.equal((await ann.ask("/gmail")).linked, true);
  // Another mailbox takes the place of one that has ended, when asked to.
  assert.equal(
    (await link(ann, "modify", someone, mailbox)).mailboxes.length,
    2,
  );
  await change(ann, {
    action: "unlink",
    mailbox:
      (await more(a)).length && (await ann.ask("/gmail")).mailboxes[1].id,
  });
  keys.clear();
  const ended = await renew();
  assert.equal(ended.linked, false);
  assert.equal(ended.address, other.email);
  assert.equal(ended.token, undefined);
  assert.equal((await row(a)).token, null);
  assert.equal((await begin(ann)).searchParams.get("login_hint"), other.email);

  // Unlinking removes the row and ends access at Google.
  await link(ann, "modify", other);
  const latest = [...keys.keys()].at(-1);
  assert.deepEqual(await change(ann, { action: "unlink" }), {
    available: true,
    linked: false,
    revoked: true,
  });
  assert.equal(revoked.at(-1), latest);
  assert.equal(await row(a), undefined);
  await link(ann, "modify", other);
  google.down = true;
  assert.equal((await change(ann, { action: "unlink" })).revoked, false);
  assert.equal(await row(a), undefined);
  google.down = false;
  assert.equal((await change(ann, { action: "unlink" })).revoked, true);

  // Custom Trays stay with their mailbox and their person, and go with the link.
  await link(ann, "modify", other);
  {
    const trays = (who, body, status) =>
      who.ask("/gmail/trays", { method: "POST", body, status });
    const address = other.email;
    const none = await trays(ann, { address });
    assert.deepEqual(
      [none.version, none.saved],
      [0, { showIcon: true, trays: [] }],
    );
    const mine = {
      showIcon: false,
      trays: [{ id: "one", name: "Ana", rule: "from:ana", displayed: true }],
    };
    const upper = address.toUpperCase();
    const first = await trays(ann, { address: upper, version: 0, saved: mine });
    assert.deepEqual([first.version, first.saved], [1, mine]);
    assert.deepEqual(await trays(ann, { address }), first);
    await trays(ann, { address, version: 0, saved: mine }, 409);
    await trays(ann, { address: third.email }, 404);
    await trays(bob, { address }, 404);
    // Anything a browser may not make itself is left out.
    const odd = await trays(ann, {
      address,
      version: 1,
      saved: {
        showIcon: true,
        trays: [
          ...mine.trays,
          { id: "two", name: "Bad", rule: "all my words", displayed: true },
        ],
      },
    });
    assert.deepEqual(odd.saved.trays, mine.trays);
    await change(ann, { action: "unlink" });
    await trays(ann, { address }, 404);
    await link(ann, "modify", other);
    assert.equal((await trays(ann, { address })).version, 0);
  }

  // Leaving takes every mailbox along, and ends each at Google.
  await link(ann, "modify", third);
  const ends = revoked.length;
  await ann.ask("/account", { method: "DELETE", status: 204 });
  assert.equal(revoked.length, ends + 2);
  assert.deepEqual(await more(a), []);
  await ann.follow(
    google.agree(await ann.follow("/api/sign-in"), a, { box: false }),
  );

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
