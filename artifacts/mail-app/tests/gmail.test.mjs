import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  gmailClient,
  LinkEnded,
  outgoing,
  reportedOpen,
} from "../src/gmail/client.ts";
import { answerTo, who } from "../src/gmail/people.ts";
import { blocks, linked, readable, size } from "../src/gmail/readable.ts";
import { fakeGmail } from "./fake-gmail.mjs";

globalThis.document = new JSDOM().window.document;

function mailbox(t, { mode = "modify", count = 1, keys = "good" } = {}) {
  const gmail = fakeGmail();
  for (let i = 0; i < count; i++) gmail.add({ id: "m" + i, date: 9000 - i });
  t.mock.method(globalThis, "fetch", (input, init) => {
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    if (init.signal.aborted) throw init.signal.reason;
    return gmail.fetch(input, init);
  });
  let ended = 0;
  const api = gmailClient(keys, mode, () => ended++);
  const paths = () => gmail.asked.map((r) => r.path.split("?")[0]);
  return { gmail, api, paths, ended: () => ended };
}
const ids = (rows) => rows.map((m) => m.id);
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Lets mocked time pass in small steps, with the work in between. */
async function pass(t, ms) {
  for (let i = 0; i < ms; i += 100) {
    await settle();
    t.mock.timers.tick(100);
  }
  await settle();
}
const stopClock = (t) =>
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });

test("paging, preview, trash and search query", async (t) => {
  const { gmail, api } = mailbox(t, { mode: "readonly" });
  for (let i = 0; i < 70; i++)
    gmail.add({ id: "t" + i, labels: ["TRASH"], text: "a+b isn't", date: -i });
  const first = await api.list("in:trash a+b");
  assert.equal(first.rows.length, 30);
  assert.equal(first.rows[0].from, "Sender <sender@example.invalid>");
  assert.equal(first.rows[0].subject, "Subject t0");
  assert.equal(first.rows[0].reference, "<t0@example.invalid>");
  assert.equal(first.rows[0].snippet, "a+b isn't");
  assert.equal(first.rows[0].thread, "t-t0");
  assert.deepEqual(first.rows[0].labels, ["TRASH"]);
  const older = await api.list("in:trash a+b", first.next);
  assert.equal(older.rows[0].id, "t30");
  assert.equal(older.rows.length, 40);
  assert.equal(older.next, undefined);
  const q = gmail.asked.filter((r) => r.path === "messages").at(-1)
    .url.searchParams;
  assert.equal(q.get("q"), "in:trash a+b");
  assert.equal(q.get("pageToken"), "30");
  assert.equal(q.get("includeSpamTrash"), "true");
  assert.equal(gmail.asked.at(-1).url.searchParams.get("format"), "metadata");
});

test("prefetch and open share one read without modifying mail", async (t) => {
  const { gmail, api } = mailbox(t);
  assert.deepEqual(await Promise.all([api.read("m0", true), api.read("m0")]), [
    "Text of m0",
    "Text of m0",
  ]);
  assert.equal(gmail.asked.length, 1);
  assert.equal(gmail.asked[0].method, "GET");
  assert.deepEqual(gmail.box.get("m0").labels, ["INBOX", "UNREAD"]);
  await assert.rejects(api.read("gone"), /no longer in Gmail/);
  api.close();
  await assert.rejects(api.read("m0"), /closed/);
});

test("read only denies writes before network access", async (t) => {
  const { gmail, api } = mailbox(t, { mode: "readonly" });
  await assert.rejects(api.labels("m0", [], ["INBOX"]), /Read-only/);
  await assert.rejects(
    api.send("test@example.invalid", "Subject", "Hello"),
    /Read-only/,
  );
  assert.equal(gmail.trips, 0);
});

test("archive and reply use expected endpoints and MIME", async (t) => {
  const { gmail, api } = mailbox(t);
  const { rows } = await api.list("in:inbox");
  await api.labels("m0", [], ["INBOX"]);
  const archive = gmail.asked.at(-1);
  assert.equal(archive.path, "messages/m0/modify");
  assert.deepEqual(archive.body, {
    addLabelIds: [],
    removeLabelIds: ["INBOX"],
  });
  assert.deepEqual(gmail.box.get("m0").labels, ["UNREAD"]);
  await api.send("test@example.invalid", "Re: Tëst", "Hello 世界", rows[0]);
  const sent = gmail.asked.at(-1);
  assert.equal(sent.path, "messages/send");
  assert.equal(sent.body.threadId, "t-m0");
  const mime = Buffer.from(sent.body.raw, "base64url").toString();
  assert.match(mime, /^To: test@example.invalid\r\n/);
  assert.match(mime, /In-Reply-To: <m0@example.invalid>/);
  const text = mime.split("\r\n\r\n")[1];
  assert.equal(Buffer.from(text, "base64").toString(), "Hello 世界");
  assert.throws(() =>
    outgoing("test@example.invalid", "subject\nnext", "Hello"),
  );
});

test("a refused key is replaced once, and a second refusal ends the session", async (t) => {
  const asked = [];
  const given = ["old", "good", "newer"];
  const { gmail, api, ended } = mailbox(t, {
    keys: (refused) => {
      asked.push(refused);
      return refused === undefined ? given[0] : (given.shift(), given[0]);
    },
  });
  // Google refuses inside the bundle, or the whole request when it stands alone.
  assert.equal((await api.list("in:inbox")).rows.length, 1);
  assert.deepEqual(asked.slice(0, 2), [undefined, "old"]);
  gmail.keys = new Set(["newer"]);
  await api.labels("m0", [], ["UNREAD"]);
  assert.equal(asked.at(-1), "good");
  assert.ok(!gmail.box.get("m0").labels.includes("UNREAD"));
  assert.equal(ended(), 0);
  gmail.keys.clear();
  await assert.rejects(api.read("m0"), /expired/);
  assert.equal(ended(), 1);
});

test("a link that ended at Google ends the session without another try", async (t) => {
  const { gmail, api, ended } = mailbox(t, {
    keys: () => Promise.reject(new LinkEnded("Gmail is no longer linked.")),
  });
  await assert.rejects(api.list("in:inbox"), /expired/);
  assert.equal(ended(), 1);
  assert.equal(gmail.trips, 0);
});

test("a problem with the key or the connection is explained and keeps the session", async (t) => {
  let problem = Error("Swift Mail did not answer.");
  const { api, ended } = mailbox(t, {
    keys: () => (problem ? Promise.reject(problem) : "good"),
  });
  await assert.rejects(api.list("in:inbox"), /Swift Mail did not answer/);
  problem = undefined;
  globalThis.fetch.mock.mockImplementationOnce(() =>
    Promise.reject(new TypeError("Failed to fetch")),
  );
  await assert.rejects(api.list("in:inbox"), /Could not reach Gmail/);
  assert.equal((await api.list("in:inbox")).rows.length, 1);
  assert.equal(ended(), 0);
});

test("held-back answers are asked again, only those, and guesses are not", async (t) => {
  stopClock(t);
  const { gmail, api } = mailbox(t, { count: 20 });
  const held = new Set(["m3", "m17"]);
  gmail.refuse = ({ path }) =>
    held.delete(path.split("/")[1]?.split("?")[0]) ? 429 : undefined;
  const seen = [];
  const listing = api.list("in:inbox", "", (rows) => seen.push(...ids(rows)));
  await settle();
  await settle();
  // Everything above the first missing row is already there.
  assert.deepEqual(seen, ["m0", "m1", "m2"]);
  await pass(t, 600);
  assert.equal((await listing).rows.length, 20);
  assert.deepEqual(seen, ids((await listing).rows));
  const reads = gmail.asked.filter((r) => r.path.startsWith("messages/"));
  assert.equal(reads.length, 22);

  gmail.refuse = () => 403;
  await assert.rejects(api.read("m1", true), /limit/);
  const before = gmail.asked.length;
  const opening = api.read("m1");
  opening.catch(() => {});
  await pass(t, 17_000);
  await assert.rejects(opening, /limit/);
  assert.equal(gmail.asked.length - before, 6);
  gmail.refuse = () => undefined;
  assert.equal(await api.read("m1"), "Text of m1");
});

test("opening a message while it is being guessed keeps trying", async (t) => {
  stopClock(t);
  const { gmail, api } = mailbox(t);
  let left = 2;
  gmail.refuse = () => (left-- > 0 ? 503 : undefined);
  const guess = api.read("m0", true);
  const opened = api.read("m0");
  await pass(t, 2000);
  assert.equal(await opened, "Text of m0");
  assert.equal(await guess, "Text of m0");
});

test("guesses stop well before Gmail's own limit and return a minute later", async (t) => {
  stopClock(t);
  const { api } = mailbox(t, { count: 80 });
  assert.ok(api.room());
  for (let i = 0; i < 59; i++) await api.read("m" + i);
  assert.ok(!api.room());
  assert.equal(await api.read("m70"), "Text of m70");
  t.mock.timers.tick(61_000);
  assert.ok(api.room());
});

test("only displayed disposition reports count, not ordinary messages or deletions", async (t) => {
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
  const { gmail, api } = mailbox(t);
  gmail.add({ id: "r", opened: "reader@example.invalid", date: 1 });
  const { rows } = await api.list("in:inbox");
  assert.deepEqual(
    rows.map((m) => m.report),
    [false, true],
  );
  assert.equal(await api.openReport("r"), "reader@example.invalid");
  assert.equal(await api.openReport("m0"), undefined);
});

test("Gmail reveals ordered rows before the last headers finish, in three trips", async (t) => {
  const { gmail, api } = mailbox(t, { count: 30 });
  const slow = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path.startsWith("messages/m29") ? slow.promise : undefined;
  const batches = [];
  const listing = api.list("in:inbox", "", (rows) => batches.push(ids(rows)));
  while (!batches.length) await settle();
  assert.equal(batches[0].length, 15);
  slow.resolve();
  const { rows } = await listing;
  assert.deepEqual(batches.flat(), ids(rows));
  assert.equal(rows.length, 30);
  assert.equal(gmail.trips, 3);
});

test("Gmail has a synchronous bounded body cache, cleared on sign out", async (t) => {
  const { gmail, api } = mailbox(t, { count: 201 });
  for (let i = 0; i < 200; i++) await api.read("m" + i);
  assert.equal(api.peek("m0"), "Text of m0");
  await api.read("m0");
  await api.read("m200");
  assert.equal(api.peek("m1"), undefined);
  assert.ok(!api.has("m1"));
  assert.equal(api.peek("m0"), "Text of m0");
  assert.equal(gmail.asked.length, 201);
  api.close();
  assert.equal(api.peek("m0"), undefined);
});

test("repeat Gmail searches reuse a warm page, but not after writes, refresh, expiry or sign-out", async (t) => {
  const { gmail, api } = mailbox(t);
  let now = 100_000;
  t.mock.method(Date, "now", () => now);
  const trips = async () => {
    const before = gmail.trips;
    await api.list("sender");
    return gmail.trips - before;
  };
  assert.equal(await trips(), 2);
  assert.equal(await trips(), 0);
  api.invalidateLists();
  // Headers never change, so only the list itself is asked for again.
  assert.equal(await trips(), 1);
  now += 16_000;
  assert.equal(await trips(), 1);
  await api.labels("m0", [], ["UNREAD"]);
  assert.equal(await trips(), 1);
  assert.equal(await trips(), 0);
  api.close();
  await assert.rejects(api.list("sender"), /closed/);
});

test("a folder seen before can be shown at once, with the latest labels", async (t) => {
  const { gmail, api } = mailbox(t, { count: 40 });
  assert.equal(api.recall("in:inbox"), undefined);
  const { next } = await api.list("in:inbox");
  await api.labels("m1", ["STARRED"], []);
  const trips = gmail.trips;
  const shown = api.recall("in:inbox");
  assert.equal(shown.rows.length, 30);
  assert.equal(shown.next, next);
  assert.ok(shown.rows[1].labels.includes("STARRED"));
  assert.equal(gmail.trips, trips);
});

test("Gmail's history brings changes made elsewhere without reading mail again", async (t) => {
  const { gmail, api, paths } = mailbox(t, { count: 3 });
  const { rows } = await api.list("in:inbox");
  assert.equal(await api.sync(), false);
  gmail.relabel("m1", ["STARRED"], ["UNREAD"]);
  gmail.add({ id: "new", date: 9999 });
  assert.equal(await api.sync(), true);
  assert.deepEqual(api.current(rows[1]).labels, ["INBOX", "STARRED"]);
  const from = paths().length;
  assert.deepEqual(ids((await api.list("in:inbox")).rows), [
    "new",
    "m0",
    "m1",
    "m2",
  ]);
  // One list and the one message that was not known yet.
  assert.deepEqual(paths().slice(from), ["messages", "messages/new"]);
  assert.equal(await api.sync(), false);
});

test("long and forgotten histories are followed or started again", async (t) => {
  const { gmail, api, paths } = mailbox(t, { count: 2 });
  const { rows } = await api.list("in:inbox");
  for (let i = 0; i < 600; i++) gmail.relabel("m0", ["X" + i], []);
  gmail.relabel("m0", [], ["UNREAD"]);
  assert.equal(await api.sync(), true);
  assert.equal(paths().filter((p) => p === "history").length, 2);
  assert.ok(!api.current(rows[0]).labels.includes("UNREAD"));

  gmail.relabel("m1", [], ["UNREAD"]);
  gmail.forget();
  gmail.add({ id: "later", date: 1 });
  assert.equal(await api.sync(), "all");
  const again = await api.list("in:inbox");
  assert.deepEqual(ids(again.rows), ["m0", "m1", "later"]);
  assert.deepEqual(again.rows[1].labels, ["INBOX"]);
  assert.equal(await api.sync(), false);
});

test("after a forgotten history no old folder shows, and rows still on screen react", async (t) => {
  const { gmail, api } = mailbox(t, { count: 40 });
  const first = await api.list("in:inbox");
  const older = await api.list("in:inbox", first.next);
  assert.ok(api.fresh("in:inbox"));
  gmail.forget();
  gmail.relabel("m0", ["STARRED"], []);
  gmail.forget();
  assert.equal(await api.sync(), "all");
  assert.equal(api.recall("in:inbox"), undefined);
  assert.ok(!api.fresh("in:inbox"));
  // On screen since before, and no longer kept here.
  const row = older.rows[5];
  const starred = api.labels(row.id, ["STARRED"], [], row);
  assert.ok(api.current(row).labels.includes("STARRED"));
  await starred;
  assert.ok(gmail.box.get(row.id).labels.includes("STARRED"));
});

test("a change shows at once and is undone when Gmail refuses", async (t) => {
  stopClock(t);
  const { gmail, api } = mailbox(t);
  const [m] = (await api.list("in:inbox")).rows;
  const labels = () => api.current(m).labels;
  gmail.refuse = ({ method }) => (method === "POST" ? 400 : undefined);
  const refused = api.labels("m0", ["STARRED"], ["INBOX"]);
  assert.deepEqual(labels(), ["UNREAD", "STARRED"]);
  await assert.rejects(refused, /Check permissions/);
  assert.deepEqual([...labels()].sort(), ["INBOX", "UNREAD"]);

  // Asking too often passes, so it is tried again before giving up.
  let left = 2;
  gmail.refuse = ({ method }) =>
    method === "POST" && left-- > 0 ? 429 : undefined;
  const starred = api.labels("m0", ["STARRED"], []);
  await pass(t, 4000);
  await starred;
  assert.ok(gmail.box.get("m0").labels.includes("STARRED"));
});

test("several changes to one message leave what Gmail has, whichever are refused", async (t) => {
  // Star on and off again, then archive. Each of the three may be refused.
  for (let refused = 0; refused < 8; refused++) {
    const { gmail, api } = mailbox(t);
    const [m] = (await api.list("in:inbox")).rows;
    let sent = 0;
    gmail.refuse = ({ method }) =>
      method === "POST" && refused & (1 << sent++) ? 400 : undefined;
    const done = [
      api.labels("m0", ["STARRED"], []),
      api.labels("m0", [], ["STARRED"]),
      api.labels("m0", [], ["INBOX"]),
    ];
    assert.deepEqual(api.current(m).labels, ["UNREAD"]);
    await Promise.allSettled(done);
    assert.equal(sent, 3);
    assert.deepEqual(
      [...api.current(m).labels].sort(),
      [...gmail.box.get("m0").labels].sort(),
      `refused: ${refused.toString(2)}`,
    );
    t.mock.restoreAll();
  }
});

test("changes to one message arrive in order, and history never undoes them", async (t) => {
  // One label the message has, and one it lacks.
  for (const label of ["UNREAD", "STARRED"]) {
    const { gmail, api } = mailbox(t);
    const [m] = (await api.list("in:inbox")).rows;
    const before = m.labels.includes(label);
    const here = () => api.current(m).labels.includes(label);
    const there = () => gmail.box.get("m0").labels.includes(label);
    const set = (on) =>
      on ? api.labels("m0", [label], []) : api.labels("m0", [], [label]);
    const held = Promise.withResolvers();
    let changes = 0;
    gmail.refuse = ({ method }) =>
      method === "POST" && !changes++ ? held.promise : undefined;
    const first = set(!before);
    const second = set(before);
    assert.equal(here(), before);
    for (let i = 0; i < 5; i++) await settle();
    assert.equal(changes, 1, "the second waits for the first");
    held.resolve();
    await first;
    assert.equal(there(), !before);
    // Gmail's history knows about the first change only.
    await Promise.all([api.sync(), second]);
    assert.equal(here(), before);
    assert.equal(there(), before);
    await api.sync();
    assert.equal(here(), before);
    t.mock.restoreAll();
  }
});

test("a message deleted elsewhere leaves the list without an error", async (t) => {
  const { gmail, api } = mailbox(t, { count: 3 });
  const asked = Promise.withResolvers();
  gmail.refuse = async ({ path }) => {
    if (path.startsWith("messages/")) await asked.promise;
  };
  const listing = api.list("in:inbox");
  while (!gmail.asked.some((r) => r.path.startsWith("messages/")))
    await settle();
  gmail.remove("m1");
  asked.resolve();
  assert.deepEqual(ids((await listing).rows), ["m0", "m2"]);
});

test("plain text wins, unless it only stands in for a formatted message", async (t) => {
  const { gmail, api } = mailbox(t, { count: 0 });
  const html = `<style>p{color:red}</style><p>${"Real words. ".repeat(20)}</p>`;
  gmail.add({ id: "both", text: "The whole story. ".repeat(30), html });
  gmail.add({ id: "short", text: "Hello 世界", html: "<p>Hello 世界</p>" });
  gmail.add({ id: "stand-in", text: "View this in your browser", html });
  gmail.add({ id: "html", text: "", html: "<b>Only</b> this" });
  gmail.add({ id: "none", text: "" });
  assert.match(await api.read("both"), /^The whole story/);
  assert.equal(await api.read("short"), "Hello 世界");
  assert.match(await api.read("stand-in"), /^Real words/);
  assert.equal(await api.read("html"), "Only this");
  assert.equal(await api.read("none"), "");
});

test("formatted mail is read as words and links, with nothing hidden or loaded", () => {
  assert.equal(
    readable(`<html><head><title>No</title></head><body>
      <div style="display:none">Preview padding &zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
      <h1>Invoice   42</h1><p>Dear Ana,<br>thanks &amp; see you.</p>
      <ul><li>One</li><li>Two</li></ul>
      <table><tr><td>Total</td><td>₹500</td></tr></table>
      <script>alert(1)</script><img src="https://track.example/x.gif" alt="">
      </body></html>`),
    "Invoice 42\n\nDear Ana,\nthanks & see you.\n\n• One\n\n• Two\n\nTotal ₹500",
  );
  assert.deepEqual(
    readable(
      `<p>Read <a href="https://a.example/x?y=1"> the report </a>or <a href="javascript:alert(1)">this</a>.</p>`,
    ),
    [
      "Read ",
      { text: "the report", href: "https://a.example/x?y=1" },
      " or this.",
    ],
  );
  assert.deepEqual(linked("See https://a.example/b, (https://c.example)."), [
    "See ",
    { text: "https://a.example/b", href: "https://a.example/b" },
    ", (",
    { text: "https://c.example", href: "https://c.example" },
    ").",
  ]);
  assert.equal(linked("No address here"), "No address here");
});

const flat = (body) =>
  typeof body === "string"
    ? body
    : body
        .map((p) => (typeof p === "string" ? p : `[${p.text}](${p.href})`))
        .join("");

test("badly made mail reads as it would in a browser", () => {
  const cases = {
    // Closing tags are often left out. What was hidden ends all the same.
    '<p style="display:none">Preview<p>Hello<p>there': "Hello\n\nthere",
    '<table><tr><td style="display:none">a<td>b<td>c<tr><td>d</table>e':
      "b c\n\nd\n\ne",
    "<ul><li>One<li>Two<ul><li>Three</ul><li>Four</ul>":
      "• One\n\n• Two\n\n• Three\n\n• Four",
    "<ul><li><p>One</p></li><li></li></ul>Two": "• One\n\nTwo",
    // Bold words end inside a paragraph, and the paragraph goes on.
    "<b><p>One</b> two</p>": "One two",
    "<table><tr><td><font>a</td></font><td>b</td></tr></table>": "a b",
    // A link goes on past the paragraph it began in, until it is closed.
    '<p><a href="https://a.example/">One<p>two</a> three':
      "[One\n\ntwo](https://a.example/) three",
    '<a href="https://a.example/"><div>One</a> two</div>':
      "[One](https://a.example/) two",
    '<a href="https://a.example/">One <a href="https://b.example/">two':
      "[One](https://a.example/) [two](https://b.example/)",
    // Hidden from everybody, or only from some programs.
    "a<!-- <p>b --> --><!--[if mso]>c<![endif]--><!--[if !mso]><!-->d<!--<![endif]-->":
      "a -->d",
    "<style>a{content:'</p>'}</style>x<script>if (a</b/) y()</script>z": "xz",
    "<title>No</title><noscript>no</noscript><template>no</template>yes": "yes",
    "a<img alt='two words'><img alt='' src=x>b": "atwo wordsb",
    "1 < 2 &amp;&amp; 3 > 2 &lt;b&gt; &#8377;5&nbsp;&nbsp;only":
      "1 < 2 && 3 > 2 <b> ₹5 only",
    "a \u200c \u200c \u200c\u200c\u200c b\u200dc": "a b\u200dc",
    "<pre>one\n  two\n\nthree</pre>": "one\ntwo\n\nthree",
    "<div style='white-space:pre-wrap'>one\ntwo<p style='white-space: normal'>three\nfour</p></div>":
      "one\ntwo\n\nthree four",
    "<a title='>' href=https://a.example/?a=1&copy=2&amp;b=3>x</a>":
      "[x](https://a.example/?a=1&copy=2&b=3)",
    "<a href=' https://a.example/\n'>x</a><a href='//b.example'>y</a>":
      "[x]( https://a.example/\n)y",
    '<a href="https://a.example/?a=1&#38;b=2&#38c">x</a>':
      "[x](https://a.example/?a=1&b=2&c)",
    // What was hidden ends with its own tag. Without one it is shown, or the
    // rest of the message would be gone.
    "<div hidden><p>No</p></div>Yes": "Yes",
    '<div style="display:none"><div>One</div><p>Two': "One\n\nTwo",
    '<div>a<span style="display:none">b</div>c': "ab\nc",
    '<table style="display:none"><tr><td>No</table>Yes': "Yes",
    '<table style="display:none"><tr><td>No</td></tr><table><tr><td>Yes</table>':
      "Yes",
    '<p style="display:none">No<main>Yes</main>': "Yes",
    "<xml>One <b>two</b>": "One two",
    // Only what the sender hid is hidden.
    '<div style="backface-visibility:hidden">Yes</div>': "Yes",
    '<div style="display:none;display:block">Yes</div>': "Yes",
    '<div style="color:red; DISPLAY : None !important">No</div>Yes': "Yes",
    "<svg><title/><path/></svg>Yes": "Yes",
    "<title>One<p>two": "One\n\ntwo",
    // Words stay apart, and stay whole.
    "Total:<b> 500</b>": "Total: 500",
    "Total:<b>\u200b 500</b>": "Total: 500",
    "<b>Total: \u200b</b>500": "Total: 500",
    "pass\uFEFFword": "password",
    "<pre>one\r\ntwo\rthree</pre>": "one\ntwo\nthree",
    "<p": "",
    "a<b": "a",
    "": "",
  };
  for (const [html, text] of Object.entries(cases))
    assert.equal(flat(readable(html)), text, html);
});

test("a link that names another site shows where it really leads", () => {
  const read = (text, href) =>
    flat(readable(`<a href="${href}">${text}</a>`)).match(/^\[(.*)\]/)[1];
  const real = "https://login.evil.example/a";
  assert.equal(read("bank.example", real), "bank.example (login.evil.example)");
  assert.equal(
    read("https://www.bank.example/pay", real),
    "https://www.bank.example/pay (login.evil.example)",
  );
  assert.equal(read("Your bank", real), "Your bank");
  assert.equal(read("evil.example", real), "evil.example");
  assert.equal(read("www.evil.example/a", real), "www.evil.example/a");
  assert.equal(
    read("Now to https://bank.example/login", real),
    "Now to https://bank.example/login (login.evil.example)",
  );
  // Characters nobody sees, or that only look like a dot or a letter.
  for (const words of [
    "https://bank\u00AD.example/",
    "https://bank\uFF0Eexample/",
    "b\u0430nk.example",
  ])
    assert.equal(read(words, real), `${words} (login.evil.example)`);
  assert.equal(
    read("b\u0430nk.example", "https://b\u0430nk.example/"),
    "b\u0430nk.example (xn--bnk-6cd.example)",
  );
  // An address for a letter names its place too.
  const mail = "mailto:thief@evil.example?subject=Hello";
  for (const words of [
    "https://bank.example/login",
    "help@bank.example",
    "mailto:help@bank.example",
  ])
    assert.equal(read(words, mail), `${words} (thief@evil.example)`);
  assert.equal(
    read("<b> help@bank.example\n</b>", mail),
    "help@bank.example (thief@evil.example)",
  );
  // Everyone the letter would go to counts, and each by the whole address.
  for (const [to, shown] of Object.entries({
    "?to=thief@evil.example": "thief@evil.example",
    "help@bank.example?BCC=thief@evil.example": "thief@evil.example",
    "help@bank.example?subject=a&cc=x%40evil.example": "x@evil.example",
    "thief@evil.example,help@bank.example": "thief@evil.example",
    "help%40bank.example%2Cthief%40evil.example": "thief@evil.example",
    "a@evil.example;b@evil.example": "a@evil.example, …",
    "helps@bank.example": "helps@bank.example",
    "help+me@bank.example": "help+me@bank.example",
    "&thief@evil.example": "&thief@evil.example",
    "help@bank.example%0ABcc:thief@evil.example":
      "help@bank.example%0abcc:thief@evil.example",
    "h\u0435lp@bank.example": "h%d0%b5lp@bank.example",
  }))
    assert.equal(
      read("help@bank.example", "mailto:" + to),
      `help@bank.example (${shown})`,
      to,
    );
  for (const to of [
    "help@bank.example",
    "Help%40Bank.example?subject=Hello&body=to=thief@evil.example",
    "?to=help@bank.example",
    "?subject=Hello",
  ])
    for (const words of ["help@bank.example", "mailto:Help@Bank.example"])
      assert.equal(read(words, "mailto:" + to), words, to);
  assert.equal(read("Write to us", mail), "Write to us");
  assert.equal(read("evil.example", mail), "evil.example");
  assert.equal(
    read("first.last@bank.example", "mailto:first.last@bank.example"),
    "first.last@bank.example",
  );
  assert.equal(
    read("bank.example", `https://${"a".repeat(90)}.evil.example/`),
    `bank.example (…${"a".repeat(51)}.evil.example)`,
  );
  assert.equal(
    flat(linked("Pay at https://bank.example@evil.example/")),
    "Pay at [https://bank.example@evil.example/ (evil.example)](https://bank.example@evil.example/)",
  );
});

test("a message made to keep the browser busy opens like any other", async (t) => {
  const many = 200_000;
  const nasty = {
    nested: "<div>a".repeat(many),
    fonts: "<p>" + "<font size=1>".repeat(5000) + "<p>x".repeat(5000),
    bold: "<b><p>x".repeat(many) + "</b>".repeat(many),
    stray: "<i>".repeat(many) + "</u>".repeat(many),
    tables: "<table><tr><td><a href=https://a.example>".repeat(many),
    quotes: "<a b='".repeat(many) + '<a b="'.repeat(many),
    attributes: "<a" + " b=c".repeat(many),
    spaces: "<a" + " ".repeat(5 * many) + "= " + " ".repeat(5 * many),
    comments: "<!--".repeat(many),
    styles: "<style></style<".repeat(many),
    less: "<".repeat(5 * many),
    blanks: "x" + " ".repeat(5 * many) + "x\u200c ".repeat(many),
    style: "<p style='" + "display ".repeat(many) + "'>x",
    codes: `<a href='https://a.example/?${"&amp;x".repeat(many)}'>x</a>`,
    names: `<a href=https://a.example>${"a.".repeat(many)}</a>`,
  };
  for (const [name, html] of Object.entries(nasty)) {
    const from = performance.now();
    readable(html);
    const took = performance.now() - from;
    assert(took < 500, `${name} took ${Math.round(took)} ms`);
  }
  const from = performance.now();
  linked("https://a.example" + ".".repeat(5 * many) + "x");
  const { gmail, api } = mailbox(t, { count: 0 });
  gmail.add({ id: "long", type: "multipart/report ".repeat(many) });
  assert.equal((await api.list("in:inbox")).rows[0].report, false);
  assert(performance.now() - from < 500);
});

test("a message as long as a book shows its beginning and says so", () => {
  const book = "word ".repeat(100_000);
  const log = `<pre>${"word word\n".repeat(50_000)}</pre>`;
  for (const body of [
    linked(book),
    readable("<p>" + book),
    readable(book),
    readable(log),
  ]) {
    assert.ok(body.length < 201_000);
    assert.match(
      body,
      /^word word\s[^]*\w\s?\n\n…\n\nThe rest of this long message is in Gmail\.$/,
    );
  }
  assert.doesNotMatch(linked("word ".repeat(30_000)), /The rest/);
});

test("a long message is drawn in blocks that nobody sees", () => {
  const link = { text: "a link of some words", href: "https://a.example/" };
  const lines = ("word ".repeat(19).trim() + "\n").repeat(500);
  const read = (block) => size(block);
  const whole = (body) =>
    blocks(body)
      .flat()
      .map((piece) => (typeof piece === "string" ? piece : piece.text))
      .join("");
  for (const body of [
    "",
    "Short.",
    lines,
    [lines, link, lines, link],
    Array(2000).fill(link),
    "word ".repeat(10_000),
    [{ ...link, text: "x".repeat(20_000) }, "\n", "😀".repeat(10_000)],
  ]) {
    assert.equal(whole(body), whole([body].flat()));
    for (const block of blocks(body)) {
      assert.ok(read(block) <= 8000);
      assert.ok(whole(block).isWellFormed());
    }
  }
  // They end where a line does, or else between two words.
  for (const [body, end] of [
    [lines, "\n"],
    [Array(1000).fill(["See ", link, " now.\n"]).flat(), "\n"],
    ["word ".repeat(10_000), " "],
  ]) {
    const all = blocks(body).map((block) => block.at(-1));
    assert.ok(all.length > 3);
    assert.ok(all.every((last) => last.endsWith(end)));
  }
  assert.equal(blocks("x\n".repeat(2000)).length, 1);
});

test("rows name people, and answers go to an address", async (t) => {
  const got = (from, reply = from) => ({ labels: ["INBOX"], from, reply });
  const names = [
    ["Asha Rao <asha@example.invalid>", "Asha Rao"],
    ['"Rao, Asha" <asha@example.invalid>', "Rao, Asha"],
    ['"The \\"A\\" team" <a@example.invalid>', 'The "A" team'],
    ['"a <b>" <c@example.invalid>', "a <b>"],
    ["asha@example.invalid", "asha@example.invalid"],
    ["<asha@example.invalid>", "asha@example.invalid"],
    ["", ""],
  ];
  for (const [from, name] of names) assert.equal(who(got(from)), name);
  assert.equal(answerTo(got(names[1][0])), "asha@example.invalid");
  assert.equal(answerTo(got(names[3][0])), "c@example.invalid");
  // Some programs forget the quotes around a comma.
  assert.equal(
    answerTo(got("Rao, Asha <a@example.invalid>")),
    "a@example.invalid",
  );
  assert.equal(answerTo(got("", "")), "");

  const sent = {
    labels: ["SENT"],
    from: "Me <me@example.invalid>",
    reply: "Me <me@example.invalid>",
    to: '"Rao, Asha" <asha@example.invalid>, v@example.invalid',
  };
  assert.equal(who(sent), "To: Rao, Asha, v@example.invalid");
  assert.equal(answerTo(sent), "asha@example.invalid");
  const note = { ...sent, labels: ["SENT", "INBOX"] };
  assert.equal(who(note), "Me");
  assert.equal(answerTo(note), "me@example.invalid");

  // Whatever a sender puts in a header, it is read at once and stays short.
  const { gmail, api } = mailbox(t, { count: 0 });
  [
    '"'.repeat(1e5),
    '"' + '\\"'.repeat(1e5),
    " ".repeat(1e5),
    ",".repeat(1e5),
    "\u05d0a ".repeat(1e5),
  ].forEach((nasty, i) =>
    gmail.add({
      id: "n" + i,
      labels: ["INBOX", "SENT"],
      from: nasty,
      to: nasty,
      subject: nasty,
    }),
  );
  const { rows } = await api.list("in:inbox");
  assert.equal(rows.length, 5);
  const from = performance.now();
  for (const row of rows)
    for (const labels of [["INBOX"], ["SENT"]])
      assert.ok(who({ ...row, labels }).length < 5000);
  assert(performance.now() - from < 200);
  assert.ok(rows.every((row) => row.subject.length === 2001));
});
