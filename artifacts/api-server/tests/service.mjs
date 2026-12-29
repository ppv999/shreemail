// Starts the built service the way production does and checks what every visit
// relies on. Needs `pnpm run build` first and a development DATABASE_URL. No
// account is used and nothing is stored.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
if (process.env.NODE_ENV === "production") throw Error("Development only");
const spare = createServer().listen(0, "127.0.0.1");
await once(spare, "listening");
const { port } = spare.address();
spare.close();
const base = "http://127.0.0.1:" + port;
const service = spawn(process.execPath, ["dist/index.mjs"], {
  stdio: "inherit",
  env: {
    PATH: process.env.PATH,
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: "production",
    LOG_LEVEL: "silent",
    PORT: String(port),
    MCP_PUBLIC_ORIGIN: "https://shreemail.example",
    GOOGLE_SITE_VERIFICATION: "google0123456789abcdef.html",
    GMAIL_OAUTH_CLIENT_ID: "id",
    GMAIL_OAUTH_CLIENT_SECRET: "secret",
    MAIL_VAULT_KEY: "0".repeat(64),
  },
});
const ended = once(service, "exit");
const get = async (path, headers = {}, init = {}) => {
  const response = await fetch(base + path, {
    redirect: "manual",
    headers,
    ...init,
  });
  const body = await response.text();
  const seen = (name) => response.headers.get(name) ?? "";
  return { status: response.status, seen, body };
};
try {
  let health;
  for (let i = 0; i < 40 && !health; i++) {
    await new Promise((done) => setTimeout(done, 250));
    health = await get("/api/healthz").catch(() => undefined);
  }
  assert.equal(health?.status, 200, "the service did not start");
  assert.equal(health.seen("cache-control"), "no-store");

  // Every address of the app is the same page, checked again on every visit.
  let page;
  for (const path of ["/", "/inbox", "/gmail", "/index.html"]) {
    page = await get(path, { Accept: "text/html" });
    assert.equal(page.status, 200, path);
    assert.match(page.seen("content-type"), /^text\/html/);
    assert.equal(page.seen("cache-control"), "no-cache", path);
    assert.match(page.seen("content-security-policy"), /object-src 'none'/);
    assert.equal(page.seen("x-frame-options"), "DENY");
  }
  // Search engines list the pages for everybody, and nobody's inbox.
  for (const path of ["/", "/demo", "/sign-in"])
    assert.equal((await get(path)).seen("x-robots-tag"), "", path);
  for (const path of ["/gmail", "/inbox", "/account", "/admin", "/nothing"])
    assert.equal((await get(path)).seen("x-robots-tag"), "noindex", path);
  assert.doesNotMatch(page.body, /name="robots"/);
  // Built files are kept for good. An error in their place is not kept at all.
  const [script] = page.body.match(/\/assets\/[^"]+\.js/);
  const built = await get(script);
  assert.equal(built.status, 200);
  assert.match(built.seen("cache-control"), /immutable/);
  const beyond = await get(script, { Range: "bytes=999999999-" });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.seen("cache-control"), "no-store");

  // What does not exist says so, and never answers with the page.
  for (const [path, status, type] of [
    ["/assets/gone.js", 404, /^text\/plain/],
    ["/.env", 404, /^text\/plain/],
    ["/googlefedcba9876543210.html", 404, /^text\/plain/],
    ["/.well-known/gone", 404, /^application\/json/],
    ["/api/emails", 401, /^application\/json/],
    ["/api/gone", 401, /^application\/json/],
    ["/api/mcp", 405, /^application\/json/],
  ]) {
    const answer = await get(path, { Accept: "text/event-stream" });
    assert.equal(answer.status, status, path);
    assert.match(answer.seen("content-type"), type, path);
    assert.doesNotMatch(answer.seen("cache-control"), /public/, path);
  }

  // Signing in starts at Google. Browsers keep these cookies only over HTTPS,
  // and only from this very address.
  const trip = await get("/api/sign-in");
  assert.equal(trip.status, 303);
  assert.match(trip.seen("location"), /^https:\/\/accounts\.google\.com\//);
  assert.equal(trip.seen("cache-control"), "no-store");
  const cookie = trip.seen("set-cookie");
  assert.match(cookie, /^__Host-google=[\w-]+; /);
  for (const rule of ["Path=/", "HttpOnly", "Secure", "SameSite=Lax"])
    assert(cookie.includes("; " + rule), rule);
  const forged = await get("/api/account", { cookie: "session=x; person=1" });
  assert.equal(forged.status, 401);
  assert.equal(forged.seen("set-cookie"), "", "a plain cookie counts");

  // The privacy policy can be read without any script of the app.
  const policy = await get("/notices");
  assert.equal(policy.status, 200);
  assert.match(policy.seen("content-type"), /^text\/html/);
  assert.equal(policy.seen("cache-control"), "no-cache");
  assert.match(policy.seen("content-security-policy"), /object-src 'none'/);
  assert.match(policy.body, /<title>Privacy policy/);
  assert.match(policy.body, /<h2>Google user data that ShreeMail accesses/);
  assert.doesNotMatch(policy.body, /<script [^>]|modulepreload|%BASE_URL%/);

  const proof = await get("/google0123456789abcdef.html");
  assert.equal(proof.status, 200);
  assert.match(proof.seen("content-type"), /^text\/html/);
  assert.equal(
    proof.body,
    "google-site-verification: google0123456789abcdef.html",
  );

  // Limits count the visitor, not the proxies in front, whatever they claim.
  const register = async (from) =>
    (
      await get(
        "/api/oauth/register",
        { "Content-Type": "application/json", "X-Forwarded-For": from },
        { method: "POST", body: '{"redirect_uris":["https://other.example"]}' },
      )
    ).status;
  const edge = "104.23.227.115";
  for (let i = 0; i < 20; i++)
    assert.equal(await register(`192.0.2.${i}, 198.51.100.1, ${edge}`), 400);
  assert.equal(await register(`198.51.100.1, ${edge}, 10.1.2.3`), 429);
  assert.equal(await register(`198.51.100.2, ${edge}`), 400);

  // A release asks the running copy to stop. It leaves without an error.
  service.kill("SIGTERM");
  assert.deepEqual(await ended, [0, null]);
  console.log(
    "PASS Service: health, pages, files, errors, unknown addresses, sign-in cookies, limits per visitor, stopping.",
  );
} finally {
  service.kill();
}
