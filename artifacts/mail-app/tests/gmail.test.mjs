import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { gmailClient, LinkEnded, price } from "../src/gmail/client.ts";
import {
  cleanFilename,
  normalizeDraftRecipients,
  outgoing,
  reportedOpen,
} from "../src/gmail/message.ts";
import { answerTo, guessName, replyAllTo, senderAddress, who } from "../src/gmail/people.ts";
import {
  blocks,
  linked,
  readable,
  size,
  textOf,
} from "../src/gmail/readable.ts";
import { isPlainDraftHtml } from "../src/gmail/saved-draft.ts";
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
    api.send({ to: "test@example.invalid", subject: "Subject", text: "Hello" }),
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
  await api.send({
    to: "test@example.invalid",
    subject: "Re: Tëst",
    text: "Hello 世界",
    reply: rows[0],
  });
  const sent = gmail.asked.at(-1);
  assert.equal(sent.path, "messages/send");
  assert.equal(sent.body.threadId, "t-m0");
  const mime = Buffer.from(sent.body.raw, "base64url").toString();
  assert.match(mime, /^To: test@example.invalid\r\n/);
  assert.match(mime, /In-Reply-To: <m0@example.invalid>/);
  const text = mime.split("\r\n\r\n")[1];
  assert.equal(Buffer.from(text, "base64").toString(), "Hello 世界");
  assert.throws(() =>
    outgoing({ to: "test@example.invalid", subject: "subject\nnext", text: "Hello" }),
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
  let problem = Error("ShreeMail did not answer.");
  const { api, ended } = mailbox(t, {
    keys: () => (problem ? Promise.reject(problem) : "good"),
  });
  await assert.rejects(api.list("in:inbox"), /ShreeMail did not answer/);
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

test("a folder seen before can be recalled as returned while current() has the latest labels", async (t) => {
  const { gmail, api } = mailbox(t, { count: 40 });
  assert.equal(api.recall("in:inbox"), undefined);
  const { next } = await api.list("in:inbox");
  await api.labels("m1", ["STARRED"], []);
  const trips = gmail.trips;
  const shown = api.recall("in:inbox");
  assert.equal(shown.rows.length, 30);
  assert.equal(shown.next, next);
  assert.ok(!shown.rows[1].labels.includes("STARRED"));
  assert.ok(api.current(shown.rows[1]).labels.includes("STARRED"));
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

test("HTML wins whenever it has usable text, falling back to plain text otherwise", async (t) => {
  const { gmail, api } = mailbox(t, { count: 0 });
  const html = `<style>p{color:red}</style><p>${"Real words. ".repeat(20)}</p>`;
  gmail.add({ id: "both", text: "The whole story. ".repeat(30), html });
  gmail.add({
    id: "short",
    text: "Hello 世界",
    html: "<p>Hello <b>世界</b></p>",
  });
  gmail.add({ id: "stand-in", text: "View this in your browser", html });
  gmail.add({ id: "html", text: "", html: "<b>Only</b> this" });
  gmail.add({
    id: "empty-html",
    text: "Plain fallback",
    html: '<style>p{}</style><img src="https://track.example/x.gif">',
  });
  gmail.add({ id: "none", text: "" });
  assert.match(textOf(await api.read("both")), /^Real words/);
  assert.deepEqual(await api.read("short"), [
    "Hello ",
    { text: "世界", bold: true },
  ]);
  assert.equal(textOf(await api.read("short")), "Hello 世界");
  assert.match(textOf(await api.read("stand-in")), /^Real words/);
  assert.deepEqual(await api.read("html"), [
    { text: "Only", bold: true },
    " this",
  ]);
  assert.equal(textOf(await api.read("html")), "Only this");
  assert.equal(await api.read("empty-html"), "Plain fallback");
  assert.equal(await api.read("none"), "");
});

test("formatted mail is read as words, formatting and links, with nothing hidden or loaded", () => {
  const rich = readable(`<html><head><title>No</title></head><body>
      <div style="display:none">Preview padding &zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
      <h1>Invoice   42</h1><p>Dear <strong>Ana</strong>,<br>thanks &amp; see <em>you</em>.</p>
      <ul><li>One</li><li>Two</li></ul>
      <ol start="3"><li>Third</li><li>Fourth</li></ol>
      <blockquote><p>Quoted text</p></blockquote>
      <table><tr><td>Total</td><td>₹500</td></tr></table>
      <script>alert(1)</script><img src="https://track.example/x.gif" alt="">
      </body></html>`);
  assert.deepEqual(rich, [
    { text: "Invoice 42", heading: 1 },
    "\n\nDear ",
    { text: "Ana", bold: true },
    ",\nthanks & see ",
    { text: "you", italic: true },
    ".\n\n",
    { text: "One", list: "ul", item: 1 },
    "\n",
    { text: "Two", list: "ul", item: 2 },
    "\n\n",
    { text: "Third", list: "ol", item: 3 },
    "\n",
    { text: "Fourth", list: "ol", item: 4 },
    "\n\n",
    { text: "Quoted text", quote: 1 },
    "\n\nTotal ₹500",
  ]);
  assert.equal(
    textOf(rich),
    "Invoice 42\n\nDear Ana,\nthanks & see you.\n\nOne\nTwo\n\nThird\nFourth\n\nQuoted text\n\nTotal ₹500",
  );
  assert.deepEqual(
    readable(
      `<p>Read <a href="https://a.example/x?y=1"> the report </a>or <a href="javascript:alert(1)">this</a>, write <a href="mailto:help@a.example">support</a> or call <a href="tel:+1-555-0199">us</a>.</p>`,
    ),
    [
      "Read ",
      { text: "the report", href: "https://a.example/x?y=1" },
      " or this, write ",
      { text: "support", href: "mailto:help@a.example" },
      " or call ",
      { text: "us", href: "tel:+1-555-0199" },
      ".",
    ],
  );
  // Inline CSS bold/italic and heading levels h1..h6
  assert.deepEqual(
    readable(
      `<h2>Sub</h2><h4>Small</h4><span style="font-weight:700">Heavy</span> <span style="font-style:italic">Lean</span>`,
    ),
    [
      { text: "Sub", heading: 2 },
      "\n\n",
      { text: "Small", heading: 3 },
      "\n\n",
      { text: "Heavy", bold: true },
      " ",
      { text: "Lean", italic: true },
    ],
  );
  assert.deepEqual(linked("See https://a.example/b, (https://c.example)."), [
    "See ",
    { text: "https://a.example/b", href: "https://a.example/b" },
    ", (",
    { text: "https://c.example", href: "https://c.example/" },
    ").",
  ]);
  assert.equal(linked("No address here"), "No address here");
});

test("plain-text mail supports conservative bold, markdown links, quotes and collapsed line breaks", () => {
  assert.deepEqual(
    linked("Check *urgent* and [the doc](https://a.example/d_(1))."),
    [
      "Check ",
      { text: "urgent", bold: true },
      " and ",
      { text: "the doc", href: "https://a.example/d_(1)" },
      ".",
    ],
  );
  assert.equal(
    textOf(linked("Check *urgent* and [the doc](https://a.example/d).")),
    "Check urgent and the doc.",
  );
  // Conservative *bold* does not misfire on math, mid-word stars, bullets or multi-line spans.
  for (const plain of [
    "2 * 3 * 4",
    "foo*bar*baz",
    "* bullet one\n* bullet two",
    "**double**",
    "*unclosed bold",
    "*across\nline*",
    "*---*",
    "[bad](javascript:alert(1))",
  ])
    assert.equal(linked(plain), plain, plain);
  // Whole-word *bold* with surrounding punctuation still works.
  assert.deepEqual(linked("(*Action required:* reply now!)"), [
    "(",
    { text: "Action required:", bold: true },
    " reply now!)",
  ]);
  // honest() applies to markdown links in plain text.
  assert.deepEqual(linked("Pay [bank.example](https://evil.example/pay)"), [
    "Pay ",
    {
      text: "bank.example (evil.example)",
      href: "https://evil.example/pay",
    },
  ]);
  // Collapse 3+ line breaks to 2 in both plain text and HTML.
  assert.equal(linked("a\n\n\n\nb\r\n\r\n\r\nc\n   \n  \nd"), "a\n\nb\n\nc\n\nd");
  assert.equal(
    textOf(readable("<p>a</p><br><br><br><br><p>b</p><pre>c\n\n\n\nd</pre>")),
    "a\n\nb\n\nc\n\nd",
  );
  // Plain-text quote lines become quoted pieces; textOf keeps plain text.
  const quoted = linked("Thanks!\n\n> Earlier note\n> Second line");
  assert.deepEqual(quoted, [
    "Thanks!\n\n",
    { text: "Earlier note\nSecond line", quote: 1 },
  ]);
  assert.equal(textOf(quoted), "Thanks!\n\nEarlier note\nSecond line");
});

const flat = (body) =>
  typeof body === "string"
    ? body
    : body
        .map((p) =>
          typeof p === "string" ? p : p.href ? `[${p.text}](${p.href})` : p.text,
        )
        .join("");

test("badly made mail reads as it would in a browser", () => {
  const cases = {
    // Closing tags are often left out. What was hidden ends all the same.
    '<p style="display:none">Preview<p>Hello<p>there': "Hello\n\nthere",
    '<table><tr><td style="display:none">a<td>b<td>c<tr><td>d</table>e':
      "b c\nd\ne",
    "<ul><li>One<li>Two<ul><li>Three</ul><li>Four</ul>":
      "One\nTwo\nThree\nFour",
    "<ul><li><p>One</p></li><li></li></ul>Two": "One\n\nTwo",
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
      "[x](https://a.example/)y",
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

test("lines stand as close or as far apart as their sender made them", () => {
  const cases = {
    // A sign-off laid out as a table, as our own campaign mails have it.
    '<ul><li>Last</li></ul><table style="margin:15px 0"><tr><td style="padding:0">Regards,</td></tr>\r\n<tr><td style="padding:0">Ana</td></tr><tr><td>Example</td></tr></table>':
      "Last\n\nRegards,\nAna\nExample",
    // Lines typed in Gmail, with and without an empty one between them.
    "<div>Regards,</div><div>Ana</div>": "Regards,\nAna",
    "<div>Hello,</div><div><br></div><div>Text</div>": "Hello,\n\nText",
    "<div>One<br></div><div>Two</div>": "One\nTwo",
    "One<br><br>Two": "One\n\nTwo",
    "<p>One</p><p>Two</p>": "One\n\nTwo",
    // Outlook says it for each paragraph, or once for all of them.
    '<p style="margin:0">One</p><p style="margin:0">Two</p>': "One\nTwo",
    '<p style="margin:0 0 10px">One</p><p style="margin:0">Two</p>':
      "One\n\nTwo",
    "<style>P {margin-top:0;margin-bottom:0;}</style><p>One</p><p>Two</p>":
      "One\nTwo",
    '<style><!-- p.MsoNormal, li.MsoNormal {margin:0in;} --></style><p class="MsoNormal">One</p><p class="MsoNormal">\u00a0</p><p class="MsoNormal">Two</p><p class="MsoNormal">Three</p>':
      "One\n\nTwo\nThree",
    "<style>.end p {margin:0}</style><p>One</p><p>Two</p>": "One\n\nTwo",
    // Newsletters leave gaps with room inside boxes and rows without words.
    '<div style="margin-bottom:16px">One</div><div>Two</div>': "One\n\nTwo",
    '<table><tr><td style="padding:0 0 1em">One</td><td>1</td></tr><tr><td>Two</td></tr></table>':
      "One 1\n\nTwo",
    '<table><tr><td>One</td></tr><tr><td height="20"></td></tr><tr><td>Two</td></tr></table>':
      "One\n\nTwo",
  };
  for (const [html, text] of Object.entries(cases))
    assert.equal(textOf(readable(html)), text, html);
});

test("what a sender says about spacing is read as mail programs read it", () => {
  const say = (html) => textOf(readable(html));
  const two = "<p>One</p><p>Two</p>";
  for (const [html, text] of [
    ['<p style="margin:16px 0 !important">One</p><p style="margin:0">Two</p>', "One\n\nTwo"],
    ['<div style="padding:16px 0 !important">One</div><div>Two</div>', "One\n\nTwo"],
    // Rules for small screens only are not for everybody.
    [`<style>@media (max-width:600px){ .x{color:red} p{margin:0} }</style>${two}`, "One\n\nTwo"],
    [`<style>@media print{a{b:c}} p{margin:0}</style>${two}`, "One\nTwo"],
    [`<style>@charset "UTF-8"; p { margin: 0; }</style>${two}`, "One\nTwo"],
    [`<style>/* @tab Body Text */ p { margin: 0; }</style>${two}`, "One\nTwo"],
    [`<style>/* { */ .x::before { content: "}{"; } p { margin: 0; }</style>${two}`, "One\nTwo"],
    ["<table><tr><td>&nbsp;</td><td><div>One</div></td></tr><tr><td>&nbsp;</td><td><div>Two</div></td></tr></table>", "One\nTwo"],
    ["<table><tr><td>One</td></tr><tr><td>&nbsp;</td></tr><tr><td>Two</td></tr></table>", "One\n\nTwo"],
    // An icon or an empty cell beside the words is no empty row.
    ['<table><tr><td height="40"><img src="i.png"></td><td>One</td></tr><tr><td height="40"><img src="i.png"></td><td>Two</td></tr></table>', "One\nTwo"],
    ['<table><tr><td>One</td></tr><tr><td height="40"></td></tr><tr><td>Two</td></tr></table>', "One\n\nTwo"],
    ["<table><tr><td><div>One</div></td><td>&nbsp;</td></tr><tr><td><div>Two</div></td><td>&nbsp;</td></tr></table>", "One\nTwo"],
    ['<table><tr><td><p style="margin:0">One</p><p style="margin:0">&nbsp;</p><p style="margin:0">Two</p></td></tr></table>', "One\n\nTwo"],
    ['<p style="margin:0">One</p><p style="margin:0">&nbsp;<span style="display:none"><br></span></p><p style="margin:0">Two</p>', "One\n\nTwo"],
  ])
    assert.equal(say(html), text, html);
  // Quotes and backslashes without an end must not take long.
  for (const odd of ['"\\', "'", "/*", "@{", '/*"'])
    for (const size of [50_000, 50_001]) {
      const from = performance.now();
      say(`<style>${odd.repeat(size / odd.length)}\\</style><p>One</p>`);
      assert(performance.now() - from < 500, odd);
    }
  const struck = (style) =>
    JSON.stringify(readable(`<span style="${style}">x</span>`)).includes("struck");
  assert(struck("text-decoration: none; text-decoration: line-through"));
  assert(!struck("text-decoration: line-through; text-decoration: none"));
});
test("crossed-out words stay crossed out", () => {
  assert.deepEqual(
    readable(
      'Now <b>750</b> <s>8,600</s> or <span style="text-decoration: line-through">900</span>',
    ),
    [
      "Now ",
      { text: "750", bold: true },
      " ",
      { text: "8,600", struck: true },
      " or ",
      { text: "900", struck: true },
    ],
  );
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
  // Split inline tags inside a link cannot fool honest().
  assert.equal(
    textOf(readable(`<a href="${real}"><b>bank</b>.example</a>`)),
    "bank.example (login.evil.example)",
  );
  // tel: links are allowed when well-formed and checked by honest().
  assert.equal(read("Call +1-555-0199", "tel:+1-555-0199"), "Call +1-555-0199");
  assert.equal(
    read("bank.example", "tel:+1-555-0199"),
    "bank.example (tel:+1-555-0199)",
  );
  assert.equal(readable('<a href="tel:not-a-number">Call</a>'), "Call");
  // Leading spaces and control characters are stripped via URL normalization
  // for http:, https:, mailto: and tel:, while keeping real-site warnings.
  assert.deepEqual(
    readable(
      `<p><a href=" https://evil.example/a ">bank.example</a> <a href="&#1;&#9;https://evil.example/b">docs</a> <a href="  mailto:thief@evil.example?subject=Hi ">help@bank.example</a> <a href="&#7; tel:+1-555-0199 ">bank.example</a></p>`,
    ),
    [
      { text: "bank.example (evil.example)", href: "https://evil.example/a" },
      " ",
      { text: "docs", href: "https://evil.example/b" },
      " ",
      {
        text: "help@bank.example (thief@evil.example)",
        href: "mailto:thief@evil.example?subject=Hi",
      },
      " ",
      { text: "bank.example (tel:+1-555-0199)", href: "tel:+1-555-0199" },
    ],
  );
});

test("a message made to keep the browser busy opens like any other", async (t) => {
  const many = 200_000;
  const nasty = {
    nested: "<div>a".repeat(many),
    deepQuotes:
      "<blockquote>".repeat(20_000) + "hi" + "</blockquote>".repeat(20_000),
    unclosedTags: "<b><i><blockquote><ul><li><h1>".repeat(8_000),
    manyPieces: "<b>a</b><i>b</i>".repeat(20_000),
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
    const out = readable(html);
    const took = performance.now() - from;
    assert(took < 500, `${name} took ${Math.round(took)} ms`);
    if (Array.isArray(out)) assert(out.length <= 10_002, `${name} pieces`);
  }
  for (const [name, plain] of Object.entries({
    dots: "https://a.example" + ".".repeat(5 * many) + "x",
    stars: "*".repeat(many),
    unclosedStars: "*a ".repeat(100_000),
    brackets: "[a](".repeat(100_000),
    unclosedLinks: "[a](https://x".repeat(20_000),
    nestedLinkParens: "[a](https://(".repeat(20_000) + ")".repeat(20_000),
    quotes: ">".repeat(many),
    breaks: "\n".repeat(many),
    spacesNoBreak: " ".repeat(100_000),
    spacesWithBreak: " ".repeat(100_000) + "\n",
    tabsNoBreak: "\t".repeat(100_000),
    tabsWithBreak: "\t".repeat(100_000) + "\n",
    spaceTabsNoBreak: " \t".repeat(50_000),
    spaceTabsWithBreak: " \t".repeat(50_000) + "\n",
    gtNoBreak: ">".repeat(100_000),
    gtWithBreak: ">".repeat(100_000) + "\n",
    gtSpaceNoBreak: "> ".repeat(50_000),
    gtSpaceWithBreak: "> ".repeat(50_000) + "\n",
    trailingParenLinks: "[a](https://".repeat(16_000) + ")",
  })) {
    const from = performance.now();
    const out = linked(plain);
    const took = performance.now() - from;
    assert(took < 300, `plain ${name} took ${Math.round(took)} ms`);
    if (Array.isArray(out)) assert(out.length <= 10_002, `plain ${name} pieces`);
  }
  const from = performance.now();
  const { gmail, api } = mailbox(t, { count: 0 });
  gmail.add({ id: "long", type: "multipart/report ".repeat(many) });
  assert.equal((await api.list("in:inbox")).rows[0].report, false);
  assert(performance.now() - from < 500);
});

test("attachments are listed, sanitized, skip inline cid images, and download only on click", async (t) => {
  assert.equal(cleanFilename("../../etc/passwd"), "etcpasswd");
  assert.equal(cleanFilename("a/b\\c\r\n\x00.pdf"), "abc.pdf");
  assert.equal(cleanFilename("photo\u202egpj.exe"), "photogpj.exe");
  assert.equal(cleanFilename("///..."), "attachment");
  assert.equal(cleanFilename("a".repeat(300)).length, 200);

  const { gmail, api } = mailbox(t, { count: 0 });
  const bin = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xfb, 0xff, 0x00, 0x42]);
  gmail.add({
    id: "att1",
    text: "See invoice",
    html: '<p>See invoice</p><img src="cid:logo@example">',
    attachments: [
      {
        id: "a-logo",
        filename: "logo.png",
        mimeType: "image/png",
        contentId: "<logo@example>",
        disposition: "inline",
        data: "png-bytes",
      },
      {
        id: "a-pdf",
        filename: "../dir/invoice\r\n.pdf",
        mimeType: "application/pdf",
        disposition: "attachment",
        data: bin,
      },
      {
        id: "a-photo",
        filename: "photo.jpg",
        mimeType: "image/jpeg",
        disposition: "inline",
        data: "jpg-bytes",
      },
    ],
  });
  // An image-only HTML email has no other place for its cid image, so keep it.
  gmail.add({
    id: "imgonly",
    text: "",
    html: '<img src="cid:scan@example">',
    attachments: [
      {
        id: "a-scan",
        filename: "scan.png",
        mimeType: "image/png",
        contentId: "<scan@example>",
        disposition: "inline",
        data: "scan-bytes",
      },
    ],
  });

  const { rows } = await api.list("in:inbox");
  // Metadata list cannot know attachments and makes no extra requests.
  assert.equal(rows.every((r) => !r.hasAttachments), true);
  await api.read("att1");
  // Nothing was fetched from /attachments/ yet.
  assert.equal(
    gmail.asked.some((r) => r.path.includes("/attachments/")),
    false,
  );
  const files = api.attachments("att1");
  assert.deepEqual(files, [
    {
      id: "a-pdf",
      name: "dirinvoice.pdf",
      type: "application/pdf",
      size: bin.length,
    },
    {
      id: "a-photo",
      name: "photo.jpg",
      type: "image/jpeg",
      size: 9,
    },
  ]);
  // After read, known row records hasAttachments without extra requests.
  const attRow = rows.find((r) => r.id === "att1");
  assert.equal(api.current(attRow).hasAttachments, true);

  // Download on demand via GET messages/{id}/attachments/{attachmentId}.
  const got = await api.attachment("att1", files[0]);
  assert.deepEqual(Buffer.from(got), bin);
  const req = gmail.asked.at(-1);
  assert.equal(req.method, "GET");
  assert.equal(req.path, "messages/att1/attachments/a-pdf");

  // Image-only HTML email keeps its cid image as an attachment.
  await api.read("imgonly");
  assert.deepEqual(api.attachments("imgonly"), [
    {
      id: "a-scan",
      name: "scan.png",
      type: "image/png",
      size: 10,
    },
  ]);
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
  // Formatted pieces keep their marks across block splits.
  const formatted = [
    { text: "Heading", heading: 1 },
    "\n\n",
    { text: "word ".repeat(2000), bold: true, quote: 1 },
    "\n",
    { text: "Item one", list: "ol", item: 1 },
  ];
  const splitBlocks = blocks(formatted);
  assert.ok(splitBlocks.length >= 2);
  assert.equal(textOf(splitBlocks.flat()), textOf(formatted));
  assert.equal(splitBlocks[0][0].heading, 1);
  assert.ok(splitBlocks.flat().some((p) => typeof p !== "string" && p.bold && p.quote === 1));
  assert.equal(splitBlocks.at(-1).at(-1).list, "ol");
  assert.equal(splitBlocks.at(-1).at(-1).item, 1);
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
  assert.equal(who(sent), "To: Rao, Asha, V");
  const known = (address) => ({ "v@example.invalid": "Vikram" })[address];
  assert.equal(who(sent, known), "To: Rao, Asha, Vikram");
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

test("read and unread changes made in Gmail arrive through history both ways", async (t) => {
  const { gmail, api } = mailbox(t, { count: 2 });
  const { rows } = await api.list("in:inbox");
  assert.ok(rows[0].labels.includes("UNREAD"));

  // Marked read in Gmail itself.
  gmail.relabel("m0", [], ["UNREAD"]);
  assert.equal(await api.sync(), true);
  assert.ok(!api.current(rows[0]).labels.includes("UNREAD"));

  // Marked unread again in Gmail itself.
  gmail.relabel("m0", ["UNREAD"], []);
  assert.equal(await api.sync(), true);
  assert.ok(api.current(rows[0]).labels.includes("UNREAD"));

  // And optimistic toggle rolls back when Gmail refuses.
  gmail.refuse = ({ method }) => (method === "POST" ? 400 : undefined);
  const failed = api.labels("m0", [], ["UNREAD"], rows[0]);
  assert.ok(!api.current(rows[0]).labels.includes("UNREAD"));
  await assert.rejects(failed);
  assert.ok(api.current(rows[0]).labels.includes("UNREAD"));
});

test("trash and untrash use Gmail endpoints, roll back on refusal, and never delete permanently", async (t) => {
  const { gmail, api } = mailbox(t, { count: 2 });
  const { rows } = await api.list("in:inbox");

  const trashing = api.trash("m0", rows[0]);
  assert.ok(api.current(rows[0]).labels.includes("TRASH"));
  assert.ok(!api.current(rows[0]).labels.includes("INBOX"));
  await trashing;
  assert.equal(gmail.asked.at(-1).method, "POST");
  assert.equal(gmail.asked.at(-1).path, "messages/m0/trash");
  assert.ok(gmail.box.get("m0").labels.includes("TRASH"));

  const untrashing = api.untrash("m0", api.current(rows[0]), true);
  assert.ok(!api.current(rows[0]).labels.includes("TRASH"));
  assert.ok(api.current(rows[0]).labels.includes("INBOX"));
  const untrashed = await untrashing;
  assert.deepEqual(
    gmail.asked.slice(-2).map((r) => [r.method, r.path]),
    [
      ["POST", "messages/m0/untrash"],
      ["POST", "messages/m0/modify"],
    ],
  );
  assert.deepEqual(gmail.asked.at(-1).body, {
    addLabelIds: ["INBOX"],
    removeLabelIds: [],
  });
  assert.ok(untrashed.labelIds.includes("INBOX"));
  assert.ok(gmail.box.get("m0").labels.includes("INBOX"));
  assert.ok(!gmail.box.get("m0").labels.includes("TRASH"));

  // Untrash without restoreInbox leaves the message out of INBOX (like Gmail).
  await api.trash("m0", api.current(rows[0]));
  const archived = await api.untrash("m0", api.current(rows[0]), false);
  assert.equal(gmail.asked.at(-1).path, "messages/m0/untrash");
  assert.ok(!archived.labelIds.includes("TRASH"));
  assert.ok(!archived.labelIds.includes("INBOX"));
  assert.ok(!api.current(rows[0]).labels.includes("INBOX"));
  assert.ok(!gmail.box.get("m0").labels.includes("INBOX"));

  // If the second step (/modify) fails after /untrash succeeds, the message is
  // NOT shown as being in INBOX and the rejection informs the caller.
  await api.trash("m0", api.current(rows[0]));
  gmail.refuse = ({ path }) => (path === "messages/m0/modify" ? 400 : undefined);
  await assert.rejects(
    api.untrash("m0", api.current(rows[0]), true),
    /Check permissions/,
  );
  assert.ok(!gmail.box.get("m0").labels.includes("TRASH"));
  assert.ok(!gmail.box.get("m0").labels.includes("INBOX"));
  assert.ok(!api.current(rows[0]).labels.includes("TRASH"));
  assert.ok(!api.current(rows[0]).labels.includes("INBOX"));
  gmail.refuse = () => undefined;

  // Refusal rolls back.
  gmail.refuse = ({ method }) => (method === "POST" ? 400 : undefined);
  const refused = api.trash("m1", rows[1]);
  assert.ok(api.current(rows[1]).labels.includes("TRASH"));
  await assert.rejects(refused);
  assert.ok(!api.current(rows[1]).labels.includes("TRASH"));
  assert.ok(api.current(rows[1]).labels.includes("INBOX"));
  assert.equal(
    gmail.asked.some((r) => r.method === "DELETE" && r.path.startsWith("messages/")),
    false,
  );
});

test("replyAllTo, Cc, threading headers and header injection checks", () => {
  const msg = {
    labels: ["INBOX"],
    from: "Alice <alice@example.invalid>",
    reply: "Support <support@example.invalid>",
    to: "Me <me@example.invalid>, Bob <bob@example.invalid>, alice@example.invalid",
    cc: "Carol <carol@example.invalid>, BOB@example.invalid, me@example.invalid",
  };
  assert.deepEqual(replyAllTo(msg, "me@example.invalid"), {
    to: "support@example.invalid",
    cc: "bob@example.invalid, alice@example.invalid, carol@example.invalid",
  });
  assert.equal(senderAddress(msg), "alice@example.invalid");

  // Without Reply-To, From goes in To and is deduplicated from Cc.
  assert.deepEqual(
    replyAllTo(
      {
        ...msg,
        reply: msg.from,
      },
      "ME@EXAMPLE.INVALID",
    ),
    {
      to: "alice@example.invalid",
      cc: "bob@example.invalid, carol@example.invalid",
    },
  );

  // outgoing() builds Cc, multiple To, and chained References.
  const built = outgoing({
    to: "alice@example.invalid, bob@example.invalid",
    cc: "carol@example.invalid, dave@example.invalid",
    bcc: "erin@example.invalid",
    subject: "Re: Plan",
    text: "Sounds good",
    reply: {
      id: "m1",
      thread: "t-conv",
      reference: "<m1@example.invalid>",
      references: "<m0@example.invalid>",
    },
  });
  assert.equal(built.threadId, "t-conv");
  const mime = Buffer.from(built.raw, "base64url").toString();
  assert.match(mime, /^To: alice@example\.invalid, bob@example\.invalid\r\n/);
  assert.match(mime, /\r\nCc: carol@example\.invalid, dave@example\.invalid\r\n/);
  assert.match(mime, /\r\nBcc: erin@example\.invalid\r\n/);
  assert.match(mime, /\r\nIn-Reply-To: <m1@example\.invalid>\r\n/);
  assert.match(
    mime,
    /\r\nReferences: <m0@example\.invalid> <m1@example\.invalid>\r\n/,
  );

  // Header injection must remain impossible in To, Cc, Bcc, Subject (both send and draft).
  for (const bad of [
    { to: "a@b.c\r\nBcc: evil@x.y" },
    { cc: "c@d.e\nBcc: evil@x.y" },
    { bcc: "c@d.e\r\nX-Evil: 1" },
    { subject: "Hi\r\nBcc: evil@x.y" },
    { subject: "Hi\nBad" },
  ]) {
    const message = { to: "a@b.c", subject: "Hi", text: "Body", ...bad };
    assert.throws(() => outgoing(message));
    assert.throws(() => outgoing(message, true));
  }
});

test("drafts lifecycle: create, list, get, update, send, delete, and rich detection", async (t) => {
  const { gmail, api } = mailbox(t, { count: 0 });
  const created = await api.createDraft({
    to: "alex@example.invalid",
    cc: "sam@example.invalid",
    bcc: "kim@example.invalid",
    subject: "Quarterly notes",
    text: "First draft",
  });
  assert.ok(created.draftId);
  assert.equal(gmail.drafts.size, 1);

  const listed = await api.list("in:drafts");
  assert.equal(listed.rows.length, 1);
  assert.equal(listed.rows[0].draftId, created.draftId);
  assert.equal(listed.rows[0].cc, "sam@example.invalid");

  const loaded = await api.getDraft(created.draftId);
  assert.equal(loaded.rich, false);
  assert.equal(loaded.to, "alex@example.invalid");
  assert.equal(loaded.cc, "sam@example.invalid");
  assert.equal(loaded.bcc, "kim@example.invalid");
  assert.equal(loaded.subject, "Quarterly notes");
  assert.equal(loaded.text, "First draft");

  // Updating updates the same draft without creating a second one.
  await api.updateDraft(created.draftId, {
    to: "alex@example.invalid",
    cc: "sam@example.invalid",
    bcc: "kim@example.invalid",
    subject: "Quarterly notes",
    text: "Updated draft",
  });
  assert.equal(gmail.drafts.size, 1);
  assert.equal((await api.getDraft(created.draftId)).text, "Updated draft");

  // Sending sends the draft and removes it from Drafts.
  await api.sendDraft(created.draftId, {
    to: "alex@example.invalid",
    cc: "sam@example.invalid",
    bcc: "kim@example.invalid",
    subject: "Quarterly notes",
    text: "Final draft",
  });
  assert.equal(gmail.drafts.size, 0);
  assert.equal((await api.list("in:drafts")).rows.length, 0);
  assert.equal((await api.list("in:sent")).rows.length, 1);

  // Rich HTML and attachment drafts are detected so they open in Gmail instead.
  const htmlDraft = gmail.addDraft({
    subject: "Formatted",
    text: "Bold",
    html: "<p><b>Bold</b></p>",
  });
  const attDraft = gmail.addDraft({
    subject: "With file",
    text: "See attached",
    attachments: [
      { id: "a1", filename: "doc.pdf", mimeType: "application/pdf", data: "x" },
    ],
  });
  assert.equal((await api.getDraft(htmlDraft.draftId)).rich, true);
  assert.equal((await api.getDraft(attDraft.draftId)).rich, true);

  // Deleting removes the draft permanently.
  await api.deleteDraft(htmlDraft.draftId, htmlDraft.id);
  assert.equal(gmail.drafts.has(htmlDraft.draftId), false);
});

test("read only denies trash and draft writes before network access", async (t) => {
  const { gmail, api } = mailbox(t, { mode: "readonly" });
  await assert.rejects(api.trash("m0"), /Read-only/);
  await assert.rejects(api.untrash("m0"), /Read-only/);
  await assert.rejects(api.createDraft({ to: "a@b.c", subject: "S", text: "T" }), /Read-only/);
  await assert.rejects(api.updateDraft("d1", { to: "a@b.c", subject: "S", text: "T" }), /Read-only/);
  await assert.rejects(api.deleteDraft("d1"), /Read-only/);
  await assert.rejects(api.sendDraft("d1", { to: "a@b.c", subject: "S", text: "T" }), /Read-only/);
  assert.equal(gmail.trips, 0);
});

test("thread() loads all messages in a thread oldest first", async (t) => {
  const { gmail, api } = mailbox(t, { count: 0 });
  gmail.add({ id: "c3", threadId: "t-1", date: 3000, text: "Third" });
  gmail.add({ id: "c1", threadId: "t-1", date: 1000, text: "First" });
  gmail.add({ id: "c2", threadId: "t-1", date: 2000, text: "Second" });
  const msgs = await api.thread("t-1");
  assert.deepEqual(
    msgs.map((m) => m.id),
    ["c1", "c2", "c3"],
  );
  const req = gmail.asked.at(-1);
  assert.equal(req.path, "threads/t-1");
  assert.equal(req.url.searchParams.get("format"), "metadata");
});

test("drafts with Bcc keep it, and only their formatting opens them in Gmail", async (t) => {
  const { gmail, api } = mailbox(t, { count: 0 });
  const plainBcc = gmail.addDraft({
    to: "alex@example.invalid",
    bcc: "secret@example.invalid",
    subject: "Confidential",
    text: "Plain text with Bcc",
  });
  const htmlBcc = gmail.addDraft({
    to: "alex@example.invalid",
    bcc: "secret@example.invalid",
    subject: "Gmail plain with Bcc",
    text: "Hello",
    html: '<div dir="ltr"><b>Hello</b></div>',
  });
  const plain = await api.getDraft(plainBcc.draftId);
  assert.equal(plain.rich, false);
  assert.equal(plain.bcc, "secret@example.invalid");
  await api.updateDraft(plainBcc.draftId, { ...plain, text: "Changed" });
  const again = await api.getDraft(plainBcc.draftId);
  assert.equal(again.text, "Changed");
  assert.equal(again.bcc, "secret@example.invalid");
  assert.equal((await api.getDraft(htmlBcc.draftId)).rich, true);
});

test("plain-paragraph HTML drafts from Gmail edit in our composer; formatted or uncertain HTML opens in Gmail", async (t) => {
  const plainCases = [
    '<div dir="ltr">Hello world</div>',
    '<div dir="ltr">First line<div>Second line</div><div><br></div><div>Third line</div></div>',
    "<p>First paragraph</p><p>Second paragraph</p>",
    '<div dir="ltr">See <a href="https://example.com/path?a=1&amp;b=2">https://example.com/path?a=1&amp;b=2</a></div>',
    '<div dir="ltr">See <a href="https://example.com/" target="_blank">https://example.com</a></div>',
    '<div dir="ltr">Write <a href="mailto:help@example.invalid">help@example.invalid</a></div>',
    '<div dir="ltr">Visit <a href="http://www.example.com">www.example.com</a></div>',
    "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body><div dir=\"auto\">Hi<br/>There</div></body></html>",
  ];
  for (const html of plainCases)
    assert.equal(isPlainDraftHtml(html), true, html);

  const richCases = [
    '<div dir="ltr"><b>Bold</b></div>',
    '<div dir="ltr"><strong>Strong</strong></div>',
    '<div dir="ltr"><i>Italic</i></div>',
    '<div dir="ltr">Check <a href="https://example.com">this link</a></div>',
    '<div dir="ltr"><a href="https://evil.example">https://bank.example</a></div>',
    '<div dir="ltr"><a href="mailto:a@b.c?subject=hi">a@b.c</a></div>',
    '<div dir="ltr"><ul><li>Item</li></ul></div>',
    '<div dir="ltr"><blockquote>Quoted</blockquote></div>',
    '<div dir="ltr"><img src="https://example.com/a.png"></div>',
    '<div dir="ltr"><table><tr><td>Cell</td></tr></table></div>',
    '<div dir="ltr"><span style="color:red">Red</span></div>',
    '<div dir="ltr"><font color="blue">Blue</font></div>',
    '<div dir="ltr">Hi<div class="gmail_signature">-- <br>Alice</div></div>',
    '<div dir="ltr">Hi<div data-smartmail="gmail_signature">Alice</div></div>',
    '<div dir="ltr">Hi</div><div class="gmail_quote">On Mon...</div>',
    '<div dir="ltr">Hi<!-- comment --></div>',
    '<div dir="ltr">Unclosed',
    '<div dir="ltr"><a href="https://example.com">https://example.com</div>',
  ];
  for (const html of richCases)
    assert.equal(isPlainDraftHtml(html), false, html);

  const { gmail, api } = mailbox(t, { count: 0 });
  const gmailPlain = gmail.addDraft({
    to: "alex@example.invalid",
    subject: "Typed in Gmail",
    text: "Hello\n\nSee https://example.com",
    html: '<div dir="ltr">Hello<div><br></div><div>See <a href="https://example.com">https://example.com</a></div></div>',
  });
  const loadedPlain = await api.getDraft(gmailPlain.draftId);
  assert.equal(loadedPlain.rich, false);
  assert.equal(loadedPlain.text, "Hello\n\nSee https://example.com");

  // HTML-only plain draft falls back to extracted text instead of blanking it.
  const htmlOnly = gmail.addDraft({
    to: "alex@example.invalid",
    subject: "HTML only",
    text: "",
    html: '<div dir="ltr">Line one<div><br></div><div>Line two</div></div>',
  });
  const loadedHtmlOnly = await api.getDraft(htmlOnly.draftId);
  assert.equal(loadedHtmlOnly.rich, false);
  assert.equal(loadedHtmlOnly.text, "Line one\n\nLine two");

  // Plain HTML with an attachment still opens in Gmail.
  const plainWithAtt = gmail.addDraft({
    subject: "Plain HTML + file",
    text: "See attached",
    html: '<div dir="ltr">See attached</div>',
    attachments: [
      { id: "a1", filename: "doc.pdf", mimeType: "application/pdf", data: "x" },
    ],
  });
  assert.equal((await api.getDraft(plainWithAtt.draftId)).rich, true);
});

test("quota prices match Google Gmail API table and govern api.room()", async (t) => {
  assert.equal(price.thread, 40);
  assert.equal(price.draftCreate, 10);
  assert.equal(price.draftUpdate, 15);
  assert.equal(price.draftDelete, 10);
  assert.equal(price.draftGet, 60);
  assert.equal(price.draftList, 5);
  assert.equal(price.send, 100);
  assert.equal(price.trash, 20);
  assert.equal(price.untrash, 5);
  assert.equal(price.attachment, 20);

  // Verify threads.get spends 40 units per call (87*40 = 3480 < 3500; 88*40 = 3520 >= 3500).
  stopClock(t);
  {
    const { gmail, api } = mailbox(t, { count: 0 });
    for (let i = 0; i < 88; i++)
      gmail.add({ id: "tm" + i, threadId: "th-" + i, date: i });
    for (let i = 0; i < 87; i++) await api.thread("th-" + i);
    assert.equal(api.room(), true);
    await api.thread("th-87");
    assert.equal(api.room(), false);
  }

  // Verify drafts.get (format=full) spends 60 units per call (58*60 = 3480 < 3500; 59*60 = 3540).
  t.mock.timers.tick(61_000);
  {
    const { gmail, api } = mailbox(t, { count: 0 });
    const d = gmail.addDraft({ subject: "D", text: "Body" });
    for (let i = 0; i < 58; i++) await api.getDraft(d.draftId);
    assert.equal(api.room(), true);
    await api.getDraft(d.draftId);
    assert.equal(api.room(), false);
  }

  // Verify trash (20), attachment (20), draftCreate (10), draftUpdate (15), draftSend (100).
  t.mock.timers.tick(61_000);
  {
    const { gmail, api } = mailbox(t, { count: 0 });
    gmail.add({
      id: "attm",
      attachments: [
        { id: "a1", filename: "f.bin", mimeType: "application/octet-stream", data: "hi" },
      ],
    });
    // 33 sendDraft calls = 3300 units; + 5 trash (100) + 4 attachment (80) = 3480 (< 3500)
    for (let i = 0; i < 33; i++) {
      const d = gmail.addDraft({ to: "a@b.c", subject: "S", text: "T" });
      await api.sendDraft(d.draftId, { to: "a@b.c", subject: "S", text: "T" });
    }
    for (let i = 0; i < 5; i++) {
      gmail.add({ id: "tr" + i });
      await api.trash("tr" + i);
    }
    for (let i = 0; i < 4; i++) await api.attachment("attm", { id: "a1" });
    assert.equal(api.room(), true);
    // + 1 draftCreate (10) = 3490 (< 3500), + 1 draftUpdate (15) = 3505 (>= 3500)
    const created = await api.createDraft({ to: "a@b.c", subject: "S", text: "v1" });
    assert.equal(api.room(), true);
    await api.updateDraft(created.draftId, { to: "a@b.c", subject: "S", text: "v2" });
    assert.equal(api.room(), false);
  }

  // Verify untrash with restoreInbox prices BOTH /untrash (5) and /modify (5) = 10 units.
  t.mock.timers.tick(61_000);
  {
    const { gmail, api } = mailbox(t, { count: 0 });
    gmail.add({ id: "u0", labels: ["TRASH"] });
    // 349 * 10 = 3490 (< 3500); + 1 more = 3500 (>= 3500).
    for (let i = 0; i < 349; i++) {
      gmail.box.get("u0").labels = ["TRASH"];
      await api.untrash("u0", undefined, true);
    }
    assert.equal(api.room(), true);
    gmail.box.get("u0").labels = ["TRASH"];
    await api.untrash("u0", undefined, true);
    assert.equal(api.room(), false);
  }
});

test("getDraft normalizes complete To/Cc entries to bare addresses, keeps unfinished text, minds quoted commas and linear time", async (t) => {
  assert.equal(
    normalizeDraftRecipients(
      'Alice Smith <alice@example.com>, "Rao, Asha" <asha@example.com>',
    ),
    "alice@example.com, asha@example.com",
  );
  assert.equal(
    normalizeDraftRecipients(
      '"The \\"A\\" team" <a@example.com>, "a <b>" <c@example.com>, bob',
    ),
    "a@example.com, c@example.com, bob",
  );
  assert.equal(
    normalizeDraftRecipients(
      '"Rao, Asha" <asha@example.com>, "Patel, Dev"',
    ),
    'asha@example.com, "Patel, Dev"',
  );
  // Malformed or unfinished angle-bracket entries never drop a recipient.
  assert.equal(
    normalizeDraftRecipients(
      "Alice <alice@example.com, Bob <bob@example.com>",
    ),
    "Alice <alice@example.com, bob@example.com",
  );
  assert.equal(
    normalizeDraftRecipients(
      "Alice <alice@example.com> Bob <bob@example.com>",
    ),
    "Alice <alice@example.com> Bob <bob@example.com>",
  );

  // Linear time on pathological inputs.
  for (const nasty of [
    '"'.repeat(100_000),
    '"' + '\\"'.repeat(100_000),
    "<".repeat(100_000),
    ",".repeat(100_000),
  ]) {
    const start = performance.now();
    normalizeDraftRecipients(nasty);
    assert.ok(performance.now() - start < 200);
  }

  // Round-trip through getDraft and updateDraft never loses a recipient.
  const { gmail, api } = mailbox(t, { count: 0 });
  const d = gmail.addDraft({
    to: 'Alice Smith <alice@example.com>, "Rao, Asha" <asha@example.com>',
    cc: '"Patel, Dev" <dev@example.com>, "Unfinished, Name"',
    subject: "Round trip",
    text: "Body",
  });
  const loaded = await api.getDraft(d.draftId);
  assert.equal(loaded.to, "alice@example.com, asha@example.com");
  assert.equal(loaded.cc, 'dev@example.com, "Unfinished, Name"');
  await api.updateDraft(
    d.draftId,
    { ...loaded, text: "Body updated" },
  );
  const reloaded = await api.getDraft(d.draftId);
  assert.equal(reloaded.to, "alice@example.com, asha@example.com");
  assert.equal(reloaded.cc, 'dev@example.com, "Unfinished, Name"');
});

/** Reads the inbox once, and gives what the browser would keep of it. */
async function keptFrom(api) {
  assert.equal(api.keep(), undefined);
  await api.list("in:inbox");
  return JSON.parse(JSON.stringify(api.keep()));
}
const headersAsked = (gmail) =>
  gmail.asked.filter((r) => /^messages\/[^/]+$/.test(r.path)).length;

test("a kept inbox is there at once, and only what changed is asked for", async (t) => {
  const { gmail, api } = mailbox(t, { count: 20 });
  const kept = await keptFrom(api);
  assert.equal(kept.rows.length, 20);
  gmail.relabel("m1", ["STARRED"], ["UNREAD"]);
  gmail.relabel("m2", [], ["INBOX"]);
  gmail.add({ id: "new", date: 9999 });
  gmail.asked.length = 0;
  const next = gmailClient("good", "modify", () => {}, kept);
  const before = next.recall("in:inbox");
  assert.equal(before.unsure, true);
  assert.deepEqual(ids(before.rows), ids(kept.rows));
  assert.equal(next.keep(), undefined);
  assert.equal(gmail.asked.length, 0);
  const { rows } = await next.list("in:inbox");
  assert.deepEqual(ids(rows).slice(0, 4), ["new", "m0", "m1", "m3"]);
  assert.deepEqual(rows[2].labels.sort(), ["INBOX", "STARRED"]);
  assert.equal(headersAsked(gmail), 1);
  assert.equal(next.recall("in:inbox").unsure, false);
  assert.equal(next.keep().rows.length, 20);
});
test("a list kept too long for Gmail to say what changed is read anew", async (t) => {
  const { gmail, api } = mailbox(t, { count: 5 });
  const kept = await keptFrom(api);
  gmail.relabel("m1", ["STARRED"], ["UNREAD"]);
  gmail.forget();
  gmail.relabel("m0", ["STARRED"], []);
  gmail.forget();
  const next = gmailClient("good", "modify", () => {}, kept);
  const { rows } = await next.list("in:inbox");
  assert.deepEqual(rows[0].labels.sort(), ["INBOX", "STARRED", "UNREAD"]);
  assert.deepEqual(rows[1].labels.sort(), ["INBOX", "STARRED"]);
  // From here on changes are followed as always.
  gmail.relabel("m2", [], ["UNREAD"]);
  assert.equal(await next.sync(), true);
  assert.deepEqual(next.current(rows[2]).labels, ["INBOX"]);
});
test("while Gmail does not answer the kept list stays unsure, and the next try catches up", async (t) => {
  const { gmail, api } = mailbox(t, { count: 3 });
  const kept = await keptFrom(api);
  gmail.relabel("m0", ["STARRED"], []);
  const next = gmailClient("good", "modify", () => {}, kept);
  gmail.refuse = () => 400;
  await assert.rejects(next.list("in:inbox"));
  assert.equal(next.recall("in:inbox").unsure, true);
  gmail.refuse = () => undefined;
  const { rows } = await next.list("in:inbox");
  assert.ok(rows[0].labels.includes("STARRED"));
});
test("a message whose change is still on its way is not kept", async (t) => {
  const { gmail, api } = mailbox(t, { count: 3 });
  await api.list("in:inbox");
  let answer;
  gmail.refuse = ({ method }) =>
    method === "POST" ? new Promise((done) => (answer = done)) : undefined;
  const change = api.labels("m1", ["STARRED"], []);
  await settle();
  assert.deepEqual(ids(api.keep().rows), ["m0", "m2"]);
  answer(undefined);
  await change;
  assert.deepEqual(ids(api.keep().rows), ["m0", "m1", "m2"]);
});
test("a first load cut short keeps the inbox marked as last time's", async (t) => {
  const { gmail, api } = mailbox(t, { count: 3 });
  const kept = await keptFrom(api);
  gmail.add({ id: "new", date: 9999 });
  const next = gmailClient("good", "modify", () => {}, kept);
  await next.list("is:starred");
  assert.equal(next.recall("in:inbox").unsure, true);
  assert.equal(next.keep(), undefined);
  await next.list("in:inbox");
  assert.equal(next.recall("in:inbox").unsure, false);
  assert.deepEqual(ids(next.keep().rows), ["new", "m0", "m1", "m2"]);
});
test("a message deleted for good since the last visit is known no more", async (t) => {
  const { gmail, api } = mailbox(t, { count: 3 });
  const kept = await keptFrom(api);
  const [draft] = [gmail.addDraft({ id: "gone", draftId: "gone-d" })];
  kept.rows.push({ ...kept.rows[0], id: draft.id });
  const next = gmailClient("good", "modify", () => {}, kept);
  await next.deleteDraft("gone-d");
  await next.sync();
  assert.ok(!ids(next.knownMatching(() => true)).includes("gone"));
});

test("the kept inbox is the Inbox itself, whatever is searched for or shown in trays", async (t) => {
  const { gmail, api } = mailbox(t, { count: 4 });
  gmail.relabel("m1", ["STARRED"], []);
  const kept = await keptFrom(api);
  const home = "in:inbox -is:starred";
  const next = gmailClient("good", "modify", () => {}, kept);
  await next.list(home, "", undefined, undefined, undefined, true);
  assert.deepEqual(ids(next.keep().rows), ["m0", "m2", "m3"]);
  // The list from last time was for other trays.
  assert.equal(next.recall("in:inbox"), undefined);
  await next.list("in:inbox -subject:m0");
  assert.deepEqual(ids(next.keep().rows), ["m0", "m2", "m3"]);
  for (let i = 0; i < 12; i++) await next.list(`subject:x${i}`);
  assert.deepEqual(ids(next.recall(home).rows), ["m0", "m2", "m3"]);
});

test("find works before any list, and a draft found that way is forgotten with its draft", async (t) => {
  const { gmail, api } = mailbox(t, { count: 0 });
  gmail.addDraft({ id: "d", subject: "Harvest", to: "a@example.invalid" });
  const [[row]] = await api.find(["in:drafts (harvest)"], 5);
  assert.equal(row.subject, "Harvest");
  assert.equal(row.draftId, undefined);
  const draftId = await api.findDraftId("d");
  await api.updateDraft(draftId, {
    to: "a@example.invalid",
    subject: "Sowing",
    text: "",
  });
  assert.equal(api.knownMatching((m) => m.subject === "Harvest").length, 0);
});

test("a name is made of an address only as well as it can be", () => {
  const named = {
    "lisa@entire.example": "Lisa",
    "ravi.k+list@example.com": "Ravi K",
    "support@emailit.com": "Emailit",
    "support@emailit.co.in": "Emailit",
    "support@mail.ibm.com": "Ibm",
    "support@app.box.io": "Box",
  };
  for (const [address, name] of Object.entries(named))
    assert.equal(guessName(address), name);
});
