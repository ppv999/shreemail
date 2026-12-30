// What the sign-in tests share: Google played by this file, and a browser that
// keeps cookies. No account is used.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

export const site = "https://shreemail.example";
const back = "/api/gmail/oauth/callback";
const real = global.fetch;
const api = "https://www.googleapis.com/auth/";
export const gmailScope = (access) => api + "gmail." + access;

/** The app's two clients: its own, and the one for AI agents. */
const clients = { id: "secret", "agent-id": "agent-secret" };

/** Google's answers, as its documentation describes them. */
export function fakeGoogle() {
  // Codes waiting to be used, long-lived keys that work, the hour-long keys
  // made from them, and what each account has agreed to so far.
  const codes = new Map(),
    keys = new Map(),
    hours = new Map(),
    agreed = new Map();
  const google = {
    keys,
    /** Every key the app gave back. */
    revoked: [],
    exchanges: 0,
    renewals: 0,
    /** Google cannot be reached. */
    down: false,
    /** Google's Gmail MCP server: gets the account, the client and the call. */
    mcp: () => new Response(null, { status: 404 }),
    /** Changes what a sign-in says about the person. */
    claims: (claims) => claims,
    /** Gmail's answer when asked whose mailbox it is. */
    profile: (account) => Response.json({ emailAddress: account.email }),
    /**
     * The person agrees on Google's pages. Gives the address they come back
     * to. `box` is the one to tick for Gmail.
     */
    agree(url, account, { box = true } = {}) {
      const asked = Object.fromEntries(new URL(url).searchParams);
      const scopes = asked.scope
        .split(" ")
        .filter((scope) => box || !scope.includes("/gmail."));
      const before = agreed.get(account.sub) ?? new Set();
      const code = randomUUID();
      codes.set(code, {
        account,
        client: asked.client_id,
        scope: scopes.join(" "),
        nonce: asked.nonce,
        challenge: asked.code_challenge,
        // A long-lived key comes only when Google has asked for consent.
        lasting:
          asked.prompt.includes("consent") ||
          scopes.some((scope) => !before.has(scope)),
      });
      agreed.set(account.sub, new Set([...before, ...scopes]));
      return `${back}?${new URLSearchParams({ code, state: asked.state, scope: scopes.join(" ") })}`;
    },
  };
  function hour(entry) {
    const access_token = "hour-" + randomUUID();
    hours.set(access_token, entry);
    return { access_token, expires_in: 3599, scope: entry.scope };
  }
  const refuse = (error, status = 400) => Response.json({ error }, { status });
  global.fetch = async (input, init) => {
    const url = new URL(input);
    if (url.hostname === "127.0.0.1") return real(input, init);
    assert.equal(init.redirect, "error");
    if (google.down) throw Error("offline " + init.body);
    if (url.hostname === "gmail.googleapis.com") {
      assert.equal(url.pathname, "/gmail/v1/users/me/profile");
      return google.profile(
        hours.get(init.headers.Authorization.replace("Bearer ", "")).account,
      );
    }
    if (url.hostname === "gmailmcp.googleapis.com") {
      const entry = hours.get(
        init.headers.Authorization.replace("Bearer ", ""),
      );
      // Google turns away keys of a client that is not one for AI agents.
      if (entry?.client !== "agent-id")
        return new Response(null, { status: 403 });
      return google.mcp(entry.account, JSON.parse(init.body), init.headers);
    }
    assert.equal(url.hostname, "oauth2.googleapis.com");
    const form = Object.fromEntries(new URLSearchParams(init.body));
    if (url.pathname === "/revoke") {
      google.revoked.push(form.token);
      const entry = keys.get(form.token);
      if (!entry) return refuse("invalid_token");
      // Google ends every key of that account together.
      for (const [key, { account }] of keys)
        if (account.sub === entry.account.sub) keys.delete(key);
      agreed.delete(entry.account.sub);
      return Response.json({});
    }
    assert.equal(url.pathname, "/token");
    if (clients[form.client_id] !== form.client_secret)
      return refuse("invalid_client", 401);
    if (form.grant_type === "refresh_token") {
      google.renewals++;
      await new Promise((done) => setTimeout(done, 200));
      const entry = keys.get(form.refresh_token);
      return entry?.client === form.client_id
        ? Response.json(hour(entry))
        : refuse("invalid_grant");
    }
    google.exchanges++;
    assert.equal(form.redirect_uri, site + back);
    const entry = codes.get(form.code);
    codes.delete(form.code);
    const proof = createHash("sha256")
      .update(form.code_verifier)
      .digest("base64url");
    if (!entry || entry.challenge !== proof || entry.client !== form.client_id)
      return refuse("invalid_grant");
    const { account, nonce } = entry;
    const claims = google.claims({
      iss: "https://accounts.google.com",
      aud: form.client_id,
      exp: Math.floor(Date.now() / 1000) + 3600,
      nonce,
      email_verified: true,
      ...account,
    });
    const part = (value) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const refresh_token = "long-" + randomUUID();
    if (entry.lasting) keys.set(refresh_token, entry);
    return Response.json({
      ...hour(entry),
      ...(entry.lasting ? { refresh_token } : {}),
      ...(claims ? { id_token: `${part({})}.${part(claims)}.signature` } : {}),
    });
  };
  return google;
}

const full = "__Host-";
let visitors = 0;
/** A browser at its own address, as the server sees it behind the proxies. */
export function browser(base) {
  let from;
  /** Goes on from another address, as a phone does. */
  const move = () => (from = `192.0.2.${++visitors % 250}, 104.23.227.115`);
  move();
  const jar = new Map();
  async function visit(path, { method = "GET", body, headers } = {}) {
    const response = await real(base + path, {
      method,
      redirect: "manual",
      body: body && JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": from,
        cookie: [...jar].map((pair) => full + pair.join("=")).join("; "),
        ...headers,
      },
    });
    for (const line of response.headers.getSetCookie()) {
      // Only names and flags that let no other site set the same cookie.
      const [, name, value] = /^__Host-([^=]+)=([^;]*)/.exec(line);
      assert.match(line, /; Secure(;|$)/);
      assert.match(line, /; Path=\/(;|$)/);
      assert.match(line, /; SameSite=Lax/);
      if (/Expires=Thu, 01 Jan 1970/.test(line)) jar.delete(name);
      else {
        // The page may read who is signed in, and nothing else.
        assert.equal(/; HttpOnly/.test(line), name !== "person", name);
        jar.set(name, value);
      }
    }
    return response;
  }
  /** Asks the API, and gives the answer it must have with that status. */
  async function ask(path, { status = 200, ...init } = {}) {
    const response = await visit("/api" + path, init);
    const text = await response.text();
    assert.equal(response.status, status, path + " " + text);
    assert(!text.includes("long-"), "a long-lived key left the server");
    return text.startsWith("{") ? JSON.parse(text) : text;
  }
  /** Opens an address and gives the one it leads to. */
  async function follow(path) {
    const response = await visit(path);
    assert.equal(response.status, 303, path);
    return response.headers.get("location");
  }
  return { jar, visit, ask, follow, move };
}
