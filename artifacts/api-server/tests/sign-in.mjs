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
    contents: `export {default as app} from './src/app';export {logger} from './src/lib/logger';export {pool} from '@workspace/db';`,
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
const { app, logger, pool } = createRequire(import.meta.url)(file);
await rm(file);
const logged = [];
logger.error = (...words) => logged.push(JSON.stringify(words));
const listener = app.listen(0, "127.0.0.1");
await new Promise((done) => listener.once("listening", done));
const base = "http://127.0.0.1:" + listener.address().port;

const google = fakeGoogle();
const digits = () => String(BigInt("0x" + randomBytes(8).toString("hex")));
// New ones each time, so a run that was cut short does not disturb the next.
const run = randomBytes(4).toString("hex");
const ana = { sub: digits(), email: `ana.${run}@gmail.com`, name: "Ana" };
const ben = {
  sub: digits(),
  email: `ben.${run}@fixture.example`,
  name: "Ben",
  hd: "fixture.example",
};
const eve = {
  sub: digits(),
  email: `eve.${run}@fixture.example`,
  name: "Eve",
};
const all = [ana, ben, eve];
const rows = async (table, owner, column = "owner") =>
  (await pool.query(`select * from ${table} where ${column}=$1`, [owner.sub]))
    .rows;
/** One press of the button, up to the page it ends on. */
async function signIn(who, account, options = {}) {
  who.move();
  const url = await who.follow("/api/sign-in" + (options.query ?? ""));
  return who.follow(google.agree(url, account, options));
}

try {
  // Nobody is signed in, whatever a cookie claims.
  const a = browser(base);
  a.jar.set("person", ana.sub).set("session", "made-up");
  await a.ask("/account", { status: 401 });
  assert.equal(a.jar.size, 0);
  for (const path of ["/gmail", "/admin", "/emails", "/gone"])
    await a.ask(path, { status: 401 });

  // Off until the app has a client, a secret and a vault key.
  for (const [name, value] of [
    ["GMAIL_OAUTH_CLIENT_ID", "id"],
    ["GMAIL_OAUTH_CLIENT_SECRET", "secret"],
    ["MAIL_VAULT_KEY", randomBytes(32).toString("hex")],
  ]) {
    delete process.env[name];
    assert.equal(await a.follow("/api/sign-in"), "/sign-in?problem=off");
    process.env[name] = value;
  }

  // The address asks for the person and for Gmail in one go.
  const url = new URL(await a.follow("/api/sign-in"));
  assert.equal(url.origin, "https://accounts.google.com");
  const asked = Object.fromEntries(url.searchParams);
  assert.equal(asked.scope, "openid email profile " + gmailScope("modify"));
  assert.equal(asked.redirect_uri, site + "/api/gmail/oauth/callback");
  assert.equal(asked.access_type, "offline");
  assert.equal(asked.prompt, "select_account");
  assert.equal(asked.code_challenge_method, "S256");
  assert.equal(asked.client_secret, undefined);
  const sealed = a.jar.get("google");
  for (const secret of [asked.state, asked.nonce])
    assert(secret.length > 40 && !sealed.includes(secret));

  // A forged return signs nobody in, and leaves the real attempt alone.
  const callback = "/api/gmail/oauth/callback";
  for (const query of ["", "?code=x", "?code=x&state=other"])
    assert.equal(await a.follow(callback + query), "/sign-in?problem=expired");
  assert.equal(a.jar.get("google"), sealed);
  const stranger = browser(base);
  assert.equal(
    await stranger.follow(google.agree(url, ana)),
    "/sign-in?problem=expired",
  );
  stranger.jar.set("google", "nonsense");
  assert.equal(
    await stranger.follow(google.agree(url, ana)),
    "/sign-in?problem=expired",
  );
  assert.equal(google.exchanges, 0);
  // Whoever comes back after more than ten minutes starts again.
  const { now } = Date;
  Date.now = () => now() + 601_000;
  assert.equal(
    await a.follow(google.agree(url, ana)),
    "/sign-in?problem=expired",
  );
  Date.now = now;
  // The person turned back on Google's page.
  assert.equal(
    await a.follow(`${callback}?error=access_denied&state=${asked.state}`),
    "/sign-in?problem=cancelled",
  );
  assert.equal(a.jar.size, 0);

  // Google's word on who it is must be for this app, this trip and now.
  for (const wrong of [
    { iss: "https://accounts.example" },
    { aud: "another-app" },
    { nonce: "another-trip" },
    { exp: Math.floor(Date.now() / 1000) - 5 },
    { sub: "1; drop" },
    { sub: undefined },
    { email: undefined },
  ]) {
    google.claims = (claims) => ({ ...claims, ...wrong });
    assert.equal(await signIn(a, ana), "/sign-in?problem=expired");
  }
  google.claims = () => undefined;
  assert.equal(await signIn(a, ana), "/sign-in?problem=expired");
  google.claims = (claims) => claims;
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "wrong";
  assert.equal(await signIn(a, ana), "/sign-in?problem=off");
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "secret";
  const lost = await a.follow("/api/sign-in");
  google.down = true;
  assert.equal(
    await a.follow(google.agree(lost, ana)),
    "/sign-in?problem=silent",
  );
  google.down = false;
  assert.equal(a.jar.size, 0);
  assert.deepEqual(await rows("people", ana, "id"), []);
  // The database refuses this name. The log says so, without the name.
  assert.equal(
    await signIn(a, { ...ana, name: "Ana\0Secret" }),
    "/sign-in?problem=silent",
  );
  assert.equal(logged.length, 1);
  assert.match(logged[0], /"kind":"\w+".*Sign-in failed/);
  for (const secret of [ana.email, "Secret", ana.sub, "insert"])
    assert(!logged[0].includes(secret), logged[0]);

  // Those attempts agreed to everything and lost the long-lived key, so Google
  // sends none now. A second trip gets it without another question to answer.
  const first = await a.follow("/api/sign-in");
  const second = new URL(await a.follow(google.agree(first, ana)));
  assert.equal(second.searchParams.get("prompt"), "consent");
  assert.equal(second.searchParams.get("login_hint"), ana.sub);
  assert.equal(await a.follow(google.agree(second, ana)), "/gmail");
  assert.deepEqual([...a.jar.keys()].sort(), ["person", "session"]);
  assert.equal(a.jar.get("person"), ana.sub);
  const known = await a.ask("/account");
  assert(Date.now() - new Date(known.joined) < 60_000);
  assert.deepEqual(
    { ...known, joined: 0 },
    { email: ana.email, name: "Ana", joined: 0, admin: false },
  );
  const linked = await a.ask("/gmail");
  assert.equal(linked.address, ana.email);
  assert.equal(linked.access, "modify");
  assert.match(linked.token, /^hour-/);
  // The database cannot sign anybody in, or open a mailbox.
  const [session] = await rows("sessions", ana);
  assert(!JSON.stringify(session).includes(a.jar.get("session")));
  const [row] = await rows("gmail_accounts", ana);
  assert(![...google.keys.keys()].some((key) => row.token.includes(key)));

  // Signing in again somewhere else is one trip, and the link stays.
  const b = browser(base);
  assert.equal(await signIn(b, ana), "/gmail");
  assert.deepEqual((await rows("gmail_accounts", ana))[0], row);
  assert.equal((await b.ask("/gmail")).linked, true);
  assert.equal((await rows("sessions", ana)).length, 2);
  // On the same browser the new session takes the place of the old one.
  const old = a.jar.get("session");
  assert.equal(await signIn(a, ana), "/gmail");
  assert.equal((await rows("sessions", ana)).length, 2);
  const thief = browser(base);
  thief.jar.set("session", old);
  await thief.ask("/account", { status: 401 });

  // Signing out ends one browser, or all of them.
  await b.ask("/sign-out", { method: "POST", body: {}, status: 204 });
  assert.equal(b.jar.size, 0);
  await a.ask("/account");
  await signIn(b, ana);
  const kept = new Map(b.jar);
  await a.ask("/sign-out", {
    method: "POST",
    body: { everywhere: true },
    status: 204,
  });
  await b.ask("/account", { status: 401 });
  for (const pair of kept) b.jar.set(...pair);
  await b.ask("/account", { status: 401 });
  assert.deepEqual(await rows("sessions", ana), []);

  // A session ends after thirty days without a visit. Each day renews it.
  await signIn(a, ana);
  const expires = async () => (await rows("sessions", ana))[0].expires;
  const age = (days) =>
    pool.query(
      "update sessions set expires=now()+make_interval(days=>$2) where owner=$1",
      [ana.sub, days],
    );
  await age(3);
  await a.ask("/account");
  const renewed = await expires();
  assert(renewed - Date.now() > 29.9 * 86_400_000);
  await a.ask("/account");
  assert.deepEqual(await expires(), renewed);
  await age(-1);
  await a.ask("/account", { status: 401 });
  assert.equal(a.jar.size, 0);

  // A cookie anybody could have set beside ours counts for nothing.
  await signIn(a, ana);
  const plain = [...a.jar].map((pair) => pair.join("=")).join("; ");
  await a.ask("/account", { status: 401, headers: { cookie: plain } });
  await a.ask("/account");

  // Without the Gmail box they are signed in, and hear what is missing.
  assert.equal(await signIn(b, ben, { box: false }), "/gmail?problem=refused");
  assert.equal((await b.ask("/account")).name, "Ben");
  assert.deepEqual(await b.ask("/gmail"), { available: true, linked: false });
  // An assistant's request goes on without Gmail. Other addresses do not.
  const request = "/connect/" + randomUUID();
  assert.equal(
    await signIn(b, ben, { box: false, query: "?to=" + request }),
    request,
  );
  const again = new URL(await b.follow("/api/sign-in?to=" + request));
  assert.equal(
    await b.follow(
      `${callback}?error=access_denied&state=${again.searchParams.get("state")}`,
    ),
    "/sign-in?problem=cancelled&to=" + request,
  );
  for (const to of ["//evil.example", "/connect/../x", "https://evil.example"])
    assert.equal(
      await signIn(b, ben, { query: "?to=" + encodeURIComponent(to) }),
      "/gmail",
    );
  assert.equal((await b.ask("/gmail")).address, ben.email);
  // Nor does it wait for Gmail when Google has to ask a second time.
  await b.ask("/gmail", { method: "POST", body: { action: "unlink" } });
  const start = await b.follow("/api/sign-in?to=" + request);
  await b.follow(`${callback}?error=access_denied&state=x`);
  google.agree(start, ben);
  const twice = new URL(await b.follow(google.agree(start, ben)));
  assert.equal(twice.searchParams.get("prompt"), "consent");
  assert.equal(
    await b.follow(google.agree(twice, ben, { box: false })),
    request,
  );
  assert.equal((await b.ask("/gmail")).linked, false);
  // Or when Google has no mailbox for them, or they turn back there.
  const { profile } = google;
  google.profile = () => new Response("{}", { status: 400 });
  const fresh = await signIn(b, ben, { query: "?to=" + request });
  assert.equal(await b.follow(google.agree(fresh, ben)), request);
  google.profile = profile;
  const last = new URL(await signIn(b, ben, { query: "?to=" + request }));
  const state = last.searchParams.get("state");
  assert.equal(
    await b.follow(`${callback}?error=access_denied&state=${state}`),
    request,
  );
  // Signed out on the way: the sign-in page says so and keeps the request.
  const late = await signIn(b, ben, { query: "?to=" + request });
  await b.ask("/sign-out", { method: "POST", body: {}, status: 204 });
  assert.equal(
    await b.follow(google.agree(late, ben)),
    "/sign-in?problem=expired&to=" + request,
  );
  const third = await signIn(b, ben);
  assert.equal(await b.follow(google.agree(third, ben)), "/gmail");
  assert.equal((await b.ask("/gmail")).address, ben.email);

  // A mailbox linked by choice is not replaced by signing in.
  const { url: other } = await b.ask("/gmail", {
    method: "POST",
    body: { action: "start", access: "readonly" },
  });
  // It stands beside the first one, and the person comes back to it.
  const added = await b.follow(google.agree(other, eve));
  assert.match(added, /^\/gmail\?mailbox=[\w-]{16}$/);
  assert.equal((await b.ask(added)).address, eve.email);
  assert.equal(await signIn(b, ben), "/gmail");
  const both = await b.ask("/gmail");
  assert.equal(both.address, ben.email);
  assert.equal(both.access, "modify");
  assert.deepEqual(
    both.mailboxes.map(({ address }) => address),
    [ben.email, eve.email],
  );

  // Alone and ended, a mailbox linked by choice gives its place to the
  // person's own, also when Google has to ask a second time.
  const him = [String(ben.sub)];
  await pool.query("delete from gmail_more where owner=$1", him);
  await pool.query(
    "update gmail_accounts set address='old@x.example', token=null where owner=$1",
    him,
  );
  const consent = await signIn(b, ben);
  assert.match(consent, /prompt=consent/);
  assert.equal(await b.follow(google.agree(consent, ben)), "/gmail");
  assert.equal((await rows("gmail_accounts", ben))[0].address, ben.email);
  assert.equal((await rows("gmail_more", ben)).length, 0);
  // With no place left, they are signed in and see the ones that ended.
  await pool.query(
    "update gmail_accounts set address='old@x.example', token=null where owner=$1",
    him,
  );
  await pool.query(
    "insert into gmail_more(owner,address,access) select $1, n || '@x.example', 'modify' from generate_series(2,5) n",
    him,
  );
  assert.equal(await signIn(b, ben), "/gmail");
  assert.equal((await b.ask("/gmail")).mailboxes.length, 5);
  await pool.query("delete from gmail_more where owner=$1", him);
  const back = await signIn(b, ben);
  assert.equal(await b.follow(google.agree(back, ben)), "/gmail");

  // Whoever starts linking must still be the one signed in at the end.
  await signIn(a, ana);
  const { url: begun } = await a.ask("/gmail", {
    method: "POST",
    body: { action: "start" },
  });
  const trip = a.jar.get("google");
  await signIn(a, ben);
  a.jar.set("google", trip);
  assert.equal(
    await a.follow(google.agree(begun, eve)),
    "/gmail?problem=expired",
  );
  assert.equal((await rows("gmail_accounts", ana))[0].address, ana.email);

  // Other sites cannot act for somebody signed in.
  for (const headers of [
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
    { "Content-Type": "text/plain" },
  ])
    await a.ask("/sign-out", {
      method: "POST",
      body: {},
      status: 403,
      headers,
    });

  // Time in the app never counts more than the time that has passed.
  await signIn(a, ana);
  const spend = (seconds, status = 204) =>
    a.ask("/account/time", { method: "POST", body: { seconds }, status });
  for (const seconds of [-1, 601, 1.5, "10", null]) await spend(seconds, 400);
  await spend(40);
  await Promise.all([spend(600), spend(600), spend(600)]);
  let [visit, ...more] = await rows("visits", ana);
  assert.equal(more.length, 0);
  assert(visit.seconds >= 40 && visit.seconds < 45, String(visit.seconds));
  await pool.query(
    "update visits set seen=now()-interval '20 seconds' where owner=$1",
    [ana.sub],
  );
  await spend(60);
  [visit] = await rows("visits", ana);
  assert(visit.seconds >= 60 && visit.seconds < 66, String(visit.seconds));
  // Half an hour without use ends a visit.
  await pool.query(
    "update visits set seen=now()-interval '31 minutes' where owner=$1",
    [ana.sub],
  );
  await spend(10);
  assert.equal((await rows("visits", ana)).length, 2);

  // The admin page is for the people named on the server, and only when Google
  // itself answers for their address.
  await a.ask("/admin", { status: 403 });
  process.env.ADMIN_EMAILS = `Ana.${run}@Gmail.com, ${ben.email} ${eve.email}`;
  const report = await a.ask("/admin");
  assert((await a.ask("/account")).admin);
  const mine = report.list.find((person) => person.id === ana.sub);
  assert.equal(mine.visits, 2);
  assert(mine.seconds >= 70 && mine.recent === mine.seconds);
  assert(report.people >= 2 && report.joined >= 2 && report.active >= 1);
  assert.deepEqual(Object.keys(report.visits[0]).sort(), [
    "began",
    "email",
    "id",
    "name",
    "seconds",
  ]);
  assert(!/token|session|proven/.test(JSON.stringify(report)));
  await b.ask("/admin");
  const c = browser(base);
  await signIn(c, eve);
  await c.ask("/admin", { status: 403 });
  await signIn(c, { ...eve, hd: "fixture.example", email_verified: false });
  await c.ask("/admin", { status: 403 });
  // A Workspace can run several domains and name another one here.
  await signIn(c, { ...eve, hd: "main.example" });
  await c.ask("/admin");
  await signIn(c, { ...ana, sub: eve.sub, email_verified: false });
  await c.ask("/admin", { status: 403 });

  // Every row that names a person goes with them, and none can follow.
  const { rows: named } = await pool.query(
    `select table_name from information_schema.columns
     where table_schema='public' and column_name in ('owner','owner_id')
     except select conrelid::regclass::text from pg_constraint
     where confrelid='people'::regclass and confdeltype='c'`,
  );
  assert.deepEqual(named, []);
  // If it fails half-way, nothing is gone and Google was not told.
  const quiet = google.revoked.length;
  await pool.query(`
    create function fixture_stop() returns trigger language plpgsql as
      $$ begin raise exception 'fixture'; end $$;
    create trigger fixture_stop before delete on people for each row
      when (old.id = '${ana.sub}') execute function fixture_stop()`);
  try {
    await a.ask("/account", { method: "DELETE", status: 500 });
  } finally {
    await pool.query("drop function fixture_stop cascade");
  }
  assert.equal(google.revoked.length, quiet);
  assert.equal((await a.ask("/gmail")).linked, true);

  // Deleting the account removes everything kept for one person only.
  await a.ask("/emails?view=inbox");
  await pool.query(
    "insert into mail_profiles(owner,snippets) values($1,'[]') on conflict do nothing",
    [ana.sub],
  );
  assert((await rows("emails", ana, "owner_id")).length > 0);
  const before = google.revoked.length;
  // An assistant's draft is on its way at that very moment. It locks the draft
  // first and the person after, so the two wait for each other.
  await pool.query(
    "insert into mail_drafts(owner,to_email,subject,body,kind) values($1,'','','','new')",
    [ana.sub],
  );
  const sending = await pool.connect();
  await sending.query("begin");
  await sending.query("delete from mail_drafts where owner=$1", [ana.sub]);
  const { rows: me } = await sending.query("select pg_backend_pid() pid");
  const leaving = a.ask("/account", { method: "DELETE", status: 204 });
  for (let waits = 0; !waits;)
    waits = (
      await pool.query(
        "select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))",
        [me[0].pid],
      )
    ).rowCount;
  await sending
    .query(
      "insert into emails(owner_id,from_name,from_email,to_email,subject,body) values($1,'','','','','')",
      [ana.sub],
    )
    .then(() => sending.query("commit"))
    // Which of the two Postgres stops is its own choice.
    .catch(() => sending.query("rollback"));
  await leaving;
  sending.release();
  assert.equal(google.revoked.length, before + 1);
  assert.equal(a.jar.size, 0);
  const { rows: tables } = await pool.query(
    `select table_name, column_name from information_schema.columns
     where table_schema='public' and column_name in ('owner','owner_id')`,
  );
  assert(tables.length > 10);
  for (const { table_name, column_name } of tables)
    assert.deepEqual(await rows(table_name, ana, column_name), [], table_name);
  assert.deepEqual(await rows("people", ana, "id"), []);
  assert.deepEqual(await rows("trial_usage", ana, "split_part(key,':',2)"), []);
  assert.equal((await b.ask("/gmail")).linked, true);
  // Coming back is a new start.
  assert.equal(await signIn(a, ana), "/gmail");
  assert.equal((await a.ask("/account")).email, ana.email);

  // Thirty tries a minute from one address. Another site cannot use them up,
  // or put another trip in place of the one the visitor is on.
  const busy = browser(base);
  await busy.follow("/api/sign-in");
  const held = busy.jar.get("google");
  for (let i = 0; i < 31; i++) {
    const picture = { headers: { "sec-fetch-dest": "image" } };
    assert.equal((await busy.visit("/api/sign-in", picture)).status, 403);
  }
  assert.equal(busy.jar.get("google"), held);
  for (let i = 0; i < 29; i++) await busy.follow("/api/sign-in");
  assert.equal(
    await busy.follow("/api/sign-in?to=" + request),
    "/sign-in?problem=busy&to=" + request,
  );
  // Somebody signed in is told where they are, not where nobody sees it.
  busy.jar.set("person", ana.sub);
  assert.equal(await busy.follow(callback), "/gmail?problem=busy");
  await a.follow("/api/sign-in");
  console.log(
    "PASS Sign-in: one trip, forged returns, Google's word, sessions, sign-out, time, admins, removal, limits.",
  );
} finally {
  const ids = all.map((person) => person.sub);
  await pool.query("delete from people where id=any($1)", [ids]);
  await pool.query(
    "delete from trial_usage where split_part(key,':',2)=any($1)",
    [ids],
  );
  listener.close();
  await pool.end();
}
