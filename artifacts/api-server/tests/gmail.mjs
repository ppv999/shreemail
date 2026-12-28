// Development-only fixture. Google is played by this file; no account is used.
import { build } from "esbuild";
import express from "express";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { rm } from "node:fs/promises";
if (process.env.NODE_ENV === "production") throw Error("Development only");
const file = process.cwd() + "/.fixture-" + randomUUID() + ".cjs";
await build({
  stdin: {
    contents: `export {default as router,arrival} from './src/routes/gmail';export {pool} from '@workspace/db';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  define: { "process.env.MCP_PUBLIC_ORIGIN": '"https://shreemail.example"' },
  bundle: true,
  platform: "node",
  outfile: file,
  external: ["pg-native"],
});
const { router, arrival, pool } = createRequire(import.meta.url)(file);
await rm(file);
const a = "test-" + randomUUID(),
  b = "test-" + randomUUID();
let current = a;
const app = express();
app.use(express.json(), arrival);
app.use(
  "/api",
  (_req, res, next) => {
    res.locals.owner = current;
    next();
  },
  router,
);
const listener = app.listen(0, "127.0.0.1");
await new Promise((done) => listener.once("listening", done));
const base = "http://127.0.0.1:" + listener.address().port;

const real = global.fetch;
const readonly = "https://www.googleapis.com/auth/gmail.readonly",
  modify = "https://www.googleapis.com/auth/gmail.modify";
const redirect = "https://shreemail.example/api/gmail/oauth/callback";
// What Google knows: codes waiting to be used, and long-lived keys that work.
const codes = new Map(),
  keys = new Map(),
  revoked = [];
let exchanges = 0,
  renewals = 0,
  down = false,
  profile = () => Response.json({ emailAddress: "Someone@Example.com" });
global.fetch = async (url, init) => {
  if (String(url).startsWith(base)) return real(url, init);
  assert.equal(init.redirect, "error");
  if (down) throw Error("offline " + init.body);
  const { hostname, pathname } = new URL(url);
  if (hostname === "gmail.googleapis.com") {
    assert.equal(pathname, "/gmail/v1/users/me/profile");
    assert.match(init.headers.Authorization, /^Bearer hour-/);
    return profile();
  }
  assert.equal(hostname, "oauth2.googleapis.com");
  const form = Object.fromEntries(new URLSearchParams(init.body));
  if (pathname === "/revoke") {
    revoked.push(form.token);
    return keys.delete(form.token)
      ? Response.json({})
      : Response.json({ error: "invalid_token" }, { status: 400 });
  }
  assert.equal(pathname, "/token");
  if (form.client_id !== "id" || form.client_secret !== "secret")
    return Response.json({ error: "invalid_client" }, { status: 401 });
  const hour = { access_token: "hour-" + randomUUID(), expires_in: 3599 };
  if (form.grant_type === "refresh_token") {
    renewals++;
    await new Promise((done) => setTimeout(done, 200));
    return keys.has(form.refresh_token)
      ? Response.json({ ...hour, scope: keys.get(form.refresh_token) })
      : Response.json({ error: "invalid_grant" }, { status: 400 });
  }
  exchanges++;
  assert.equal(form.redirect_uri, redirect);
  const wanted = codes.get(form.code);
  codes.delete(form.code);
  const proof = createHash("sha256")
    .update(form.code_verifier)
    .digest("base64url");
  if (!wanted || wanted.challenge !== proof)
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  const refresh_token = "long-" + randomUUID();
  keys.set(refresh_token, wanted.scope);
  return Response.json({ ...hour, refresh_token, scope: wanted.scope });
};

let jar = "";
async function visit(path, init = {}) {
  const response = await real(base + path, {
    redirect: "manual",
    ...init,
    headers: { "Content-Type": "application/json", cookie: jar },
  });
  const set = response.headers.get("set-cookie");
  if (set) {
    assert.match(set, /HttpOnly/);
    assert.match(set, /SameSite=Lax/);
    jar = /Expires=Thu, 01 Jan 1970/.test(set) ? "" : set.split(";")[0];
  }
  return response;
}
async function gmail(body, status = 200) {
  const response = await visit("/api/gmail", {
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  assert(!JSON.stringify(data).includes("long-"));
  return data;
}
/** Google's page: the person agrees, and comes back with a code. */
async function agree(url, scope = url.searchParams.get("scope")) {
  const code = randomUUID();
  codes.set(code, { scope, challenge: url.searchParams.get("code_challenge") });
  const back = await visit(
    "/api/gmail/oauth/callback?" +
      new URLSearchParams({
        code,
        scope,
        state: url.searchParams.get("state"),
      }),
  );
  assert.equal(back.status, 303);
  return back.headers.get("location");
}
const begin = async (access) =>
  new URL((await gmail({ action: "start", access })).url);
const link = async (access) => {
  assert.equal(await agree(await begin(access)), "/gmail?link=finish");
  return gmail({ action: "finish" });
};
const row = async (owner) =>
  (await pool.query("select * from gmail_accounts where owner=$1", [owner]))
    .rows[0];

try {
  // Off until the app has a client, a secret and a vault key.
  for (const name of [
    "GMAIL_OAUTH_CLIENT_ID",
    "GMAIL_OAUTH_CLIENT_SECRET",
    "MAIL_VAULT_KEY",
  ])
    delete process.env[name];
  assert.deepEqual(await gmail(), { available: false, linked: false });
  await gmail({ action: "start", access: "modify" }, 503);
  process.env.GMAIL_OAUTH_CLIENT_ID = "id";
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "secret";
  assert.equal((await gmail()).available, false);
  process.env.MAIL_VAULT_KEY = randomBytes(32).toString("hex");
  assert.deepEqual(await gmail(), { available: true, linked: false });
  await gmail({ action: "something" }, 400);

  // The address asks for one permission and a long-lived key.
  const url = await begin("modify");
  assert.equal(url.origin, "https://accounts.google.com");
  const asked = Object.fromEntries(url.searchParams);
  assert.equal(asked.scope, modify);
  assert.equal(asked.redirect_uri, redirect);
  assert.equal(asked.access_type, "offline");
  assert.match(asked.prompt, /consent/);
  assert.equal(asked.code_challenge_method, "S256");
  assert.equal((await begin()).searchParams.get("scope"), readonly);
  const sealed = jar;
  assert(!sealed.includes(a) && !sealed.includes(asked.state));

  // A forged return changes nothing, and does not disturb the real attempt.
  for (const query of ["", "?code=x", "?code=x&state=other"]) {
    const back = await visit("/api/gmail/oauth/callback" + query);
    assert.equal(back.headers.get("location"), "/gmail?link=expired");
    assert.equal(jar, sealed);
  }
  jar = "";
  assert.equal(await agree(url), "/gmail?link=expired");
  jar = "gmail-link=nonsense";
  assert.equal(await agree(url), "/gmail?link=expired");
  await gmail({ action: "finish" }, 409);
  const no = await begin("modify");
  const back = await visit(
    "/api/gmail/oauth/callback?error=access_denied&state=" +
      no.searchParams.get("state"),
  );
  assert.equal(back.headers.get("location"), "/gmail?link=cancelled");
  await gmail({ action: "finish" }, 409);

  // Only the person who started can finish, even in the same browser.
  assert.equal(await agree(await begin("modify")), "/gmail?link=finish");
  current = b;
  await gmail({ action: "finish" }, 409);
  current = a;
  assert.equal(exchanges, 0);
  assert.equal(await row(a), undefined);

  // The box on Google's page was left empty.
  assert.equal(
    await agree(await begin("modify"), "openid"),
    "/gmail?link=finish",
  );
  assert.match((await gmail({ action: "finish" }, 409)).error, /tick/);
  // Mistakes in the app's Google project are named.
  profile = () =>
    Response.json({ error: { status: "SERVICE_DISABLED" } }, { status: 403 });
  await agree(await begin("modify"));
  assert.match((await gmail({ action: "finish" }, 503)).error, /Gmail API/);
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "wrong";
  await agree(await begin("modify"));
  assert.match((await gmail({ action: "finish" }, 503)).error, /secret/);
  process.env.GMAIL_OAUTH_CLIENT_SECRET = "secret";
  assert.equal(await row(a), undefined);
  await pool.query("delete from trial_usage where key=$1", ["gmail-link:" + a]);

  // Linked: the browser gets an hour-long key, the database a sealed one.
  profile = () => Response.json({ emailAddress: "Someone@Example.com" });
  const linked = await link("modify");
  assert.equal(linked.address, "Someone@Example.com");
  assert.equal(linked.access, "modify");
  assert.match(linked.token, /^hour-/);
  assert(linked.seconds > 3500);
  assert.equal(jar, "");
  const [long] = [...keys.keys()].slice(-1);
  const saved = await row(a);
  assert(!JSON.stringify(saved).includes(long));
  assert.equal(renewals, 0);
  assert.equal((await gmail()).token, linked.token);
  await gmail({ action: "finish" }, 409);

  // Another person never sees it, even with the sealed key copied over.
  current = b;
  assert.deepEqual(await gmail(), { available: true, linked: false });
  await pool.query(
    "insert into gmail_accounts(owner,address,access,token) values($1,'x','modify',$2)",
    [b, saved.token],
  );
  assert.equal((await gmail()).linked, false);
  current = a;

  // Several tabs renewing at once ask Google once.
  const renewed = await Promise.all(
    Array.from({ length: 4 }, () => gmail({ action: "renew" })),
  );
  assert.equal(renewals, 1);
  assert.notEqual(renewed[0].token, linked.token);
  assert(renewed.every((r) => r.token === renewed[0].token));

  // Google unreachable: an error without details, and the link survives.
  down = true;
  const offline = await gmail({ action: "renew" }, 502);
  assert.deepEqual(Object.keys(offline), ["error"]);
  down = false;
  assert.equal((await gmail({ action: "renew" })).linked, true);

  // Linking the same address again keeps the newer key and revokes nothing.
  assert.equal((await link("readonly")).access, "readonly");
  assert.deepEqual(revoked, []);
  // A different address ends access to the first one.
  const before = [...keys.keys()].slice(-1)[0];
  profile = () => Response.json({ emailAddress: "other@example.com" });
  assert.equal((await link("modify")).address, "other@example.com");
  assert.deepEqual(revoked, [before]);

  // Two people share a mailbox. One leaving does not end the other's link.
  current = b;
  await link("readonly");
  current = a;
  const count = revoked.length;
  assert.deepEqual(await gmail({ action: "unlink" }), {
    available: true,
    linked: false,
    revoked: false,
    shared: true,
  });
  await link("modify");
  profile = () => Response.json({ emailAddress: "third@example.com" });
  await link("modify");
  assert.equal(revoked.length, count);
  current = b;
  assert.equal((await gmail({ action: "renew" })).linked, true);
  // The last one to leave ends access at Google.
  assert.equal((await gmail({ action: "unlink" })).revoked, true);
  assert.equal(revoked.length, count + 1);
  current = a;
  profile = () => Response.json({ emailAddress: "other@example.com" });
  await link("modify");
  await pool.query("delete from trial_usage where key=$1", ["gmail-link:" + a]);

  // Access ended at Google: the app says which address to link again.
  keys.clear();
  assert.deepEqual(await gmail({ action: "renew" }), {
    available: true,
    linked: false,
    address: "other@example.com",
  });
  assert.equal((await row(a)).token, null);
  assert.equal(
    (await begin()).searchParams.get("login_hint"),
    "other@example.com",
  );

  // Unlinking removes the row and ends access at Google.
  await link("modify");
  const last = [...keys.keys()].slice(-1)[0];
  assert.deepEqual(await gmail({ action: "unlink" }), {
    available: true,
    linked: false,
    revoked: true,
  });
  assert.equal(revoked.at(-1), last);
  assert.equal(await row(a), undefined);
  await link("modify");
  down = true;
  assert.equal((await gmail({ action: "unlink" })).revoked, false);
  assert.equal(await row(a), undefined);
  down = false;
  assert.equal((await gmail({ action: "unlink" })).revoked, true);

  // Ten attempts in ten minutes.
  for (let i = 0; i < 12; i++)
    await visit("/api/gmail", { method: "POST", body: '{"action":"start"}' });
  await gmail({ action: "start" }, 429);
  console.log(
    "PASS Gmail linking: sealed attempt, forged return, one permission, sealed key, isolation, renewal, ended access, unlinking, limits.",
  );
} finally {
  await pool.query("delete from gmail_accounts where owner in ($1,$2)", [a, b]);
  await pool.query("delete from trial_usage where key like $1 or key like $2", [
    "%:" + a,
    "%:" + b,
  ]);
  listener.close();
  await pool.end();
}
