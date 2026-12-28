import test from "node:test";
import assert from "node:assert/strict";
import { gmailClient, outgoing, scopeFor } from "../src/gmail/client.ts";
const msg = {
  id: "m1",
  threadId: "t1",
  internalDate: "1000",
  labelIds: ["INBOX", "UNREAD"],
  payload: {
    headers: [
      { name: "From", value: "test@example.invalid" },
      { name: "Message-ID", value: "<msg@example.invalid>" },
    ],
    parts: [
      { mimeType: "text/html", body: { data: btoa("hidden") } },
      {
        mimeType: "text/plain",
        body: { data: Buffer.from("Hello 世界").toString("base64url") },
      },
    ],
  },
};
function fixture(t, mode = "readonly", status = 200) {
  const calls = [];
  let expired = false;
  t.mock.method(globalThis, "fetch", async (input, opts) => {
    const url = new URL(input);
    assert.equal(url.origin, "https://gmail.googleapis.com");
    assert.equal(opts.cache, "no-store");
    calls.push({ url, opts });
    if (status !== 200) return new Response(null, { status });
    return Response.json(
      url.pathname.endsWith("/messages")
        ? { messages: [{ id: "m1" }], nextPageToken: "more" }
        : msg,
    );
  });
  return {
    api: gmailClient("", mode, () => {
      expired = true;
    }),
    calls,
    expired: () => expired,
  };
}
test("paging, preview, trash and search query", async (t) => {
  const { calls, api } = fixture(t);
  const page = await api.list("in:trash a+b", "previous");
  assert.equal(page.rows[0].from, "test@example.invalid");
  assert.equal(page.next, "more");
  const q = calls[0].url.searchParams;
  assert.equal(q.get("q"), "in:trash a+b");
  assert.equal(q.get("pageToken"), "previous");
  assert.equal(q.get("includeSpamTrash"), "true");
  assert.equal(calls[1].url.searchParams.get("format"), "metadata");
});
test("prefetch and open share one read without modifying mail", async (t) => {
  const { api, calls } = fixture(t);
  assert.deepEqual(await Promise.all([api.read("m1"), api.read("m1")]), [
    "Hello 世界",
    "Hello 世界",
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.method, "GET");
  api.close();
  await assert.rejects(api.read("m1"), /closed/);
});
test("read only denies writes before network access", async (t) => {
  const { api, calls } = fixture(t);
  await assert.rejects(api.labels("m1", [], ["INBOX"]));
  await assert.rejects(api.send("test@example.invalid", "Subject", "Hello"));
  assert.equal(calls.length, 0);
  assert.equal(
    scopeFor("readonly"),
    "https://www.googleapis.com/auth/gmail.readonly",
  );
});
test("archive and reply use expected endpoints and MIME", async (t) => {
  const { api, calls } = fixture(t, "modify");
  const { rows } = await api.list("in:inbox");
  await api.labels("m1", [], ["INBOX"]);
  assert.deepEqual(JSON.parse(calls[2].opts.body).removeLabelIds, ["INBOX"]);
  await api.send("test@example.invalid", "Re: Test", "Hello", rows[0]);
  const last = calls.at(-1);
  assert.ok(last.url.pathname.endsWith("/messages/send"));
  const sent = JSON.parse(last.opts.body);
  assert.equal(sent.threadId, "t1");
  assert.match(
    Buffer.from(sent.raw, "base64url").toString(),
    /In-Reply-To: <msg@example.invalid>/,
  );
  assert.throws(() =>
    outgoing("test@example.invalid", "subject\nnext", "Hello"),
  );
});
test("expired session and quota errors are explicit", async (t) => {
  const { api, expired } = fixture(t, "readonly", 401);
  await assert.rejects(api.profile(), /expired/);
  assert.ok(expired());
  t.mock.restoreAll();
  await assert.rejects(
    fixture(t, "readonly", 429).api.list("in:inbox"),
    /limit/,
  );
});

test("only displayed disposition reports count, not ordinary messages or deletions", async () => {
  const { reportedOpen } = await import("../src/gmail/client.ts");
  const report = (disposition) => ({
    parts: [
      {
        mimeType: "message/disposition-notification",
        body: {
          data: btoa(
            `Final-Recipient: rfc822; reader@example.invalid\r\nDisposition: automatic-action/MDN-sent-automatically; ${disposition}\r\n`,
          ),
        },
      },
    ],
  });
  assert.equal(reportedOpen(report("displayed")), "reader@example.invalid");
  assert.equal(reportedOpen(report("deleted")), undefined);
  assert.equal(reportedOpen(msg.payload), undefined);
});

test("Gmail reveals ordered rows before the last headers finish and bounds concurrency", async (t) => {
  const ids = Array.from({ length: 25 }, (_, i) => ({ id: String(i) }));
  let active = 0,
    peak = 0,
    completed = 0;
  const batches = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const path = new URL(input).pathname;
    if (path.endsWith("/messages")) return Response.json({ messages: ids });
    const id = path.split("/").at(-1);
    ++active;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, id === "1" ? 4 : 2));
    --active;
    ++completed;
    return Response.json({ ...msg, id });
  });
  const api = gmailClient("", "readonly", () => {});
  const { rows } = await api.list("in:inbox", "", (r) =>
    batches.push({ r, completed }),
  );
  assert.ok(batches[0].completed < 25);
  assert.equal(peak, 5);
  assert.deepEqual(
    batches.flatMap((b) => b.r.map((m) => m.id)),
    ids.map((m) => m.id),
  );
  assert.equal(rows.length, 25);
  console.log(
    `Gmail first batch visible at ${batches[0].completed}/25 responses, peak ${peak} requests`,
  );
});

test("Gmail has a synchronous bounded body cache, cleared on sign out", async (t) => {
  const { api, calls } = fixture(t);
  for (let i = 0; i < 32; i++) await api.read(String(i));
  assert.equal(api.peek("0"), "Hello 世界");
  await api.read("0");
  await api.read("32");
  assert.equal(api.peek("1"), undefined);
  assert.equal(api.peek("0"), "Hello 世界");
  assert.equal(calls.length, 33);
  api.close();
  assert.equal(api.peek("0"), undefined);
});

test("repeat Gmail searches reuse a warm page, but not after writes, refresh, expiry or sign-out", async (t) => {
  const { api, calls } = fixture(t, "modify");
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const search = () => api.list("from:friend");
  await search();
  await search();
  assert.equal(calls.length, 2);
  api.invalidateLists();
  await search();
  assert.equal(calls.length, 4);
  now += 16000;
  await search();
  assert.equal(calls.length, 6);
  await api.labels("m1", [], ["UNREAD"]);
  await search();
  assert.equal(calls.length, 9);
  api.close();
  await assert.rejects(search(), /closed/);
});
