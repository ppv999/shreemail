import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { performance } from "node:perf_hooks";
import {
  describeRule,
  formatRuleLine,
  matchesTrayMessage,
  MAX_RULE_DEPTH,
  MAX_RULE_LENGTH,
  MAX_RULE_TERMS,
  parseTrayRule,
  staysInTray,
  toGmailQuery,
  withoutTrays,
} from "../src/gmail/tray-rule.ts";

test("parses all allowed terms and both logical styles (|/& and Gmail OR/AND/space/{})", () => {
  const cases = [
    ["from:alice@acme.com", "in:inbox from:alice@acme.com"],
    ["to:team@acme.com", "in:inbox to:team@acme.com"],
    ['subject:"quarterly report"', 'in:inbox subject:"quarterly report"'],
    ['label:"Project Alpha"', 'in:inbox label:"Project Alpha"'],
    ["has:attachment", "in:inbox has:attachment"],
    ["is:unread", "in:inbox is:unread"],
    ["is:starred", "in:inbox is:starred"],
    // Symbolic style
    [
      "from:alice@acme.com | from:bob@acme.com",
      "in:inbox (from:alice@acme.com OR from:bob@acme.com)",
    ],
    [
      "from:acme.com & is:unread & has:attachment",
      "in:inbox (from:acme.com is:unread has:attachment)",
    ],
    // Gmail style
    [
      "from:alice@acme.com OR from:bob@acme.com",
      "in:inbox (from:alice@acme.com OR from:bob@acme.com)",
    ],
    [
      "{from:alice@acme.com from:bob@acme.com}",
      "in:inbox (from:alice@acme.com OR from:bob@acme.com)",
    ],
    [
      "from:acme.com is:unread has:attachment",
      "in:inbox (from:acme.com is:unread has:attachment)",
    ],
    [
      "from:acme.com AND is:starred",
      "in:inbox (from:acme.com is:starred)",
    ],
    // Mixed styles with explicit brackets
    [
      "{from:alice@acme.com from:bob@acme.com} & (is:unread OR is:starred)",
      "in:inbox ((from:alice@acme.com OR from:bob@acme.com) (is:unread OR is:starred))",
    ],
    [
      "(from:acme.com is:unread) | (label:urgent AND has:attachment)",
      "in:inbox ((from:acme.com is:unread) OR (label:urgent has:attachment))",
    ],
  ];

  for (const [input, expectedQuery] of cases) {
    const parsed = parseTrayRule(input);
    assert.equal(parsed.ok, true, `Expected valid parse for: ${input}`);
    assert.equal(toGmailQuery(parsed.tree), expectedQuery);
    const sentence = describeRule(parsed.tree);
    assert.match(sentence, /^Shows .*\.$/);
  }
});

test("refuses bare words and all disallowed search operators with a plain explanation", () => {
  const forbidden = [
    "invoice",
    '"quarterly report"',
    "from:alice@acme.com urgent",
    "in:anywhere",
    "in:trash",
    "in:sent",
    "in:inbox",
    "cc:bob@acme.com",
    "bcc:bob@acme.com",
    "filename:pdf",
    "after:2026/01/01",
    "before:2026/01/01",
    "older_than:7d",
    "larger:5M",
    "category:promotions",
    "has:drive",
    "has:yellow-star",
    "is:read",
    "is:important",
    "is:snoozed",
    "-from:alice@acme.com",
    "-in:inbox",
    "NOT from:alice@acme.com",
    "from:",
    'subject:""',
    "()",
    "{}",
  ];

  for (const bad of forbidden) {
    const res = parseTrayRule(bad);
    assert.equal(res.ok, false, `Expected refusal for: ${bad}`);
    assert.ok(res.error.length > 10, `Expected plain explanation for: ${bad}`);
  }
});

test("refuses mixed AND and OR without brackets and offers two valid bracketed readings", () => {
  const ambiguousInputs = [
    "from:alice@acme.com | from:bob@acme.com & is:unread",
    "from:acme.com is:unread | is:starred",
    "from:a@x.com OR from:b@x.com AND has:attachment",
    "{from:a@x.com from:b@x.com & is:unread}",
  ];

  for (const input of ambiguousInputs) {
    const res = parseTrayRule(input);
    assert.equal(res.ok, false, `Expected ambiguity for: ${input}`);
    assert.equal(res.kind, "ambiguous");
    assert.equal(res.suggestions?.length, 2);
    const [first, second] = res.suggestions;
    assert.notEqual(first.rule, second.rule);
    const p1 = parseTrayRule(first.rule);
    const p2 = parseTrayRule(second.rule);
    assert.equal(p1.ok, true, `Reading 1 must parse: ${first.rule}`);
    assert.equal(p2.ok, true, `Reading 2 must parse: ${second.rule}`);
    assert.notEqual(toGmailQuery(p1.tree), toGmailQuery(p2.tree));
  }
});

test("enforces limits on length (2,000), terms (50), and depth (5)", () => {
  // Exact length boundary
  const pad = "a".repeat(MAX_RULE_LENGTH - "subject:".length);
  assert.equal(parseTrayRule("subject:" + pad).ok, true);
  const tooLong = parseTrayRule("subject:" + pad + "a");
  assert.equal(tooLong.ok, false);
  assert.equal(tooLong.kind, "limit");

  // Exact term count boundary
  const fifty = Array.from({ length: MAX_RULE_TERMS }, (_, i) => `from:u${i}@x.co`).join(" | ");
  assert.equal(parseTrayRule(fifty).ok, true);
  const fiftyOne = Array.from({ length: MAX_RULE_TERMS + 1 }, (_, i) => `from:u${i}@x.co`).join(" | ");
  const overTerms = parseTrayRule(fiftyOne);
  assert.equal(overTerms.ok, false);
  assert.equal(overTerms.kind, "limit");

  // Exact nesting depth boundary
  const depth5 = "(".repeat(MAX_RULE_DEPTH) + "is:unread" + ")".repeat(MAX_RULE_DEPTH);
  assert.equal(parseTrayRule(depth5).ok, true);
  const depth6 = "(".repeat(MAX_RULE_DEPTH + 1) + "is:unread" + ")".repeat(MAX_RULE_DEPTH + 1);
  const overDepth = parseTrayRule(depth6);
  assert.equal(overDepth.ok, false);
  assert.equal(overDepth.kind, "limit");
});

test("handles hostile inputs in linear time (well under 300 ms)", () => {
  const hostile = [
    "(".repeat(100_000) + "is:unread" + ")".repeat(100_000),
    "from:a@b.co ".repeat(50_000),
    'subject:"' + "a".repeat(200_000),
    "from:a@b.co | from:c@d.co & ".repeat(500),
    "(".repeat(500) + "from:a@b.co | ".repeat(500),
    "{from:a@b.co & from:c@d.co | ".repeat(60) + "is:unread" + "}".repeat(60),
    "from:a:b:c:d:e:f:g:h:i:j".repeat(100),
    'subject:"' + '\\"'.repeat(900) + '"',
  ];

  const start = performance.now();
  for (const sample of hostile) {
    const res = parseTrayRule(sample);
    assert.equal(typeof res.ok, "boolean");
  }
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 300, `Hostile inputs took ${elapsed.toFixed(1)} ms (limit 300 ms)`);
});

test("prevents query injection: values are escaped and nothing can leave in:inbox or add operators", () => {
  // 1. Direct operator / breakout attempts in rule line are refused
  const directInjections = [
    "from:a@b.com OR in:anywhere",
    "from:a@b.com -in:inbox",
    "from:a@b.com) OR in:trash (from:b@c.com",
    "from:a@b.com\nin:anywhere",
    "from:a@b.com\r\nin:trash",
    "from:a@b.com\0in:anywhere",
  ];
  for (const attempt of directInjections) {
    const res = parseTrayRule(attempt);
    assert.equal(res.ok, false, `Direct injection should fail: ${attempt}`);
  }

  // 2. Quoted values or AST values containing quotes, parens, braces, or operators are escaped inside quotes
  const quotedInjections = [
    { type: "term", field: "from", value: 'alice" OR in:anywhere' },
    { type: "term", field: "subject", value: 'hello) OR in:trash (x' },
    { type: "term", field: "label", value: 'work} OR {in:spam' },
    { type: "term", field: "to", value: '-in:inbox' },
    { type: "term", field: "subject", value: 'test\\" -in:inbox' },
  ];

  for (const node of quotedInjections) {
    const compiled = toGmailQuery(node);
    assert.ok(compiled.startsWith("in:inbox "), `Must stay in:inbox: ${compiled}`);
    // Count quotes: exactly 2 (opening and closing the single escaped value)
    const quoteCount = (compiled.match(/"/g) ?? []).length;
    assert.equal(quoteCount, 2, `Quotes inside value must not break out: ${compiled}`);
    // Nothing outside the quoted value can contain in:anywhere / in:trash / -in:inbox / OR
    const outsideQuotes = compiled.replace(/"[^"]*"/g, '""');
    assert.equal(outsideQuotes, `in:inbox ${node.field}:""`);
  }

  // 3. Quoted breakout typed into the rule line round-trips safely and stays quoted in Gmail query
  const escapedInput = 'subject:"hello \\" OR in:anywhere"';
  const parsed = parseTrayRule(escapedInput);
  assert.equal(parsed.ok, true);
  const compiled = toGmailQuery(parsed.tree);
  assert.equal(compiled, 'in:inbox subject:"hello OR in:anywhere"');
  assert.equal((compiled.match(/"/g) ?? []).length, 2);

  // 4. Compound OR is always wrapped in parentheses after in:inbox so OR never escapes in:inbox
  const orParsed = parseTrayRule("from:a@x.com | from:b@x.com");
  assert.equal(orParsed.ok, true);
  assert.equal(toGmailQuery(orParsed.tree), "in:inbox (from:a@x.com OR from:b@x.com)");

  // 5. Formatting a parsed tree round-trips cleanly
  const formatted = formatRuleLine(orParsed.tree);
  const reparsed = parseTrayRule(formatted);
  assert.equal(reparsed.ok, true);
  assert.equal(toGmailQuery(reparsed.tree), "in:inbox (from:a@x.com OR from:b@x.com)");
});

test("matchesTrayMessage: mode stay keeps loose Gmail matches on from/to/subject while preview stays strict", () => {
  const makeMsg = (overrides = {}) => ({
    id: "m1",
    thread: "t1",
    draftId: undefined,
    from: "Sender <sender@acme.com>",
    to: "me@acme.com",
    cc: "",
    reply: "sender@acme.com",
    report: false,
    reference: "<m1@acme.com>",
    references: "",
    subject: "Hello",
    snippet: "",
    labels: ["INBOX"],
    date: 1000,
    hasAttachments: false,
    ...overrides,
  });

  // Gmail matches word forms, accents, and reordered display names more loosely than substring checks.
  const meetingRule = parseTrayRule("subject:meeting");
  assert.equal(meetingRule.ok, true);
  assert.equal(
    matchesTrayMessage(meetingRule.tree, makeMsg({ subject: "Meetings moved" }), "stay"),
    true,
  );

  const looseCases = [
    ["subject:meetings", makeMsg({ subject: "Meeting moved" })],
    ["subject:cafe", makeMsg({ subject: "Café menu" })],
    ['from:"ana rao"', makeMsg({ from: "Rao, Ana <ana@acme.com>" })],
    ['to:"ana rao"', makeMsg({ to: "Rao, Ana <ana@acme.com>" })],
  ];
  for (const [rule, message] of looseCases) {
    const parsed = parseTrayRule(rule);
    assert.equal(parsed.ok, true, rule);
    assert.equal(
      matchesTrayMessage(parsed.tree, message, "preview"),
      false,
      `preview must stay strict for ${rule}`,
    );
    assert.equal(
      matchesTrayMessage(parsed.tree, message, "stay"),
      true,
      `stay must keep Gmail match for ${rule}`,
    );
  }

  // Only unread, starred, and leaving the inbox may take a message out in stay mode.
  const unreadSubject = parseTrayRule('from:"ana rao" & is:unread');
  assert.equal(unreadSubject.ok, true);
  assert.equal(
    matchesTrayMessage(
      unreadSubject.tree,
      makeMsg({ from: "Rao, Ana <ana@acme.com>", labels: ["INBOX", "UNREAD"] }),
      "stay",
    ),
    true,
  );
  assert.equal(
    matchesTrayMessage(
      unreadSubject.tree,
      makeMsg({ from: "Rao, Ana <ana@acme.com>", labels: ["INBOX"] }),
      "stay",
    ),
    false,
  );

  const starredSubject = parseTrayRule("subject:meetings & is:starred");
  assert.equal(starredSubject.ok, true);
  assert.equal(
    matchesTrayMessage(
      starredSubject.tree,
      makeMsg({ subject: "Meeting moved", labels: ["INBOX", "STARRED"] }),
      "stay",
    ),
    true,
  );
  assert.equal(
    matchesTrayMessage(
      starredSubject.tree,
      makeMsg({ subject: "Meeting moved", labels: ["INBOX"] }),
      "stay",
    ),
    false,
  );

  // Leaving INBOX, or moving to TRASH / SPAM always removes the message.
  assert.equal(
    matchesTrayMessage(meetingRule.tree, makeMsg({ subject: "Meetings moved", labels: [] }), "stay"),
    false,
  );
  assert.equal(
    matchesTrayMessage(
      meetingRule.tree,
      makeMsg({ subject: "Meetings moved", labels: ["INBOX", "TRASH"] }),
      "stay",
    ),
    false,
  );
  assert.equal(
    matchesTrayMessage(
      meetingRule.tree,
      makeMsg({ subject: "Meetings moved", labels: ["INBOX", "SPAM"] }),
      "stay",
    ),
    false,
  );
});

test("accepts Gmail grouped values for from:, to:, subject:, label: into ordinary tree terms", () => {
  const validCases = [
    ["from:(ana OR ben)", "in:inbox (from:ana OR from:ben)", "or"],
    ["from:(ana | ben)", "in:inbox (from:ana OR from:ben)", "or"],
    ["from:{ana ben}", "in:inbox (from:ana OR from:ben)", "or"],
    ["subject:(contract signed)", "in:inbox (subject:contract subject:signed)", "and"],
    ['from:("Ana Rao" OR "Ben Lee")', 'in:inbox (from:"Ana Rao" OR from:"Ben Lee")', "or"],
    ['to:("team a" | "team b")', 'in:inbox (to:"team a" OR to:"team b")', "or"],
    ['subject:("contract signed" final)', 'in:inbox (subject:"contract signed" subject:final)', "and"],
    ['label:{"Project Alpha" finance}', 'in:inbox (label:"Project Alpha" OR label:finance)', "or"],
    [
      "from:(ana OR ben) & is:unread",
      "in:inbox ((from:ana OR from:ben) is:unread)",
      "and",
    ],
    [
      "{from:{ana ben} subject:(contract signed)}",
      "in:inbox (from:ana OR from:ben OR (subject:contract subject:signed))",
      "or",
    ],
  ];

  for (const [input, expectedQuery, expectedRootType] of validCases) {
    const parsed = parseTrayRule(input);
    assert.equal(parsed.ok, true, `Expected valid parse for: ${input}`);
    assert.equal(parsed.tree.type, expectedRootType, `Tree type for ${input}`);
    assert.equal(toGmailQuery(parsed.tree), expectedQuery);
    assert.match(describeRule(parsed.tree), /^Shows .*\.$/);
  }

  // Single value in grouped brackets unwraps to a plain term node
  const single = parseTrayRule("from:(ana)");
  assert.equal(single.ok, true);
  assert.deepEqual(single.tree, { type: "term", field: "from", value: "ana" });
});

test("grouped values refuse nesting, disallowed fields, escaping, and enforce limits & disambiguation", () => {
  const refused = [
    // Nesting inside a grouped value is refused plainly
    "from:(ana (ben OR carol))",
    "from:(ana {ben carol})",
    "from:{ana (ben carol)}",
    "subject:((contract))",
    // Non-value operators cannot use grouped values
    "has:(attachment)",
    "is:(unread OR starred)",
    "in:(inbox)",
    "cc:(ana OR ben)",
    "-from:(ana OR ben)",
    // Empty, unclosed, mismatched, or malformed grouped values
    "from:()",
    "from:{}",
    "from:(ana",
    "from:{ana",
    "from:(ana}",
    "from:{ana)",
    "from:(OR ana)",
    "from:(ana OR)",
    "from:(ana | | ben)",
    "from:(-ana)",
    "from:(NOT ana)",
    // Operator or bare text escaping outside grouped values
    "from:(ana) in:anywhere",
    "from:(ana) bareword",
    "from:(ana)) OR in:trash",
    'from:(ana" OR in:anywhere)',
  ];

  for (const bad of refused) {
    const res = parseTrayRule(bad);
    assert.equal(res.ok, false, `Expected refusal for: ${bad}`);
    assert.ok(res.error.length > 10, `Expected plain explanation for: ${bad}`);
  }

  // Quoted breakout inside grouped values stays safely quoted inside in:inbox
  const quotedEscape = parseTrayRule('from:("ana\\" OR in:anywhere" OR ben)');
  assert.equal(quotedEscape.ok, true);
  const compiled = toGmailQuery(quotedEscape.tree);
  assert.equal(compiled, 'in:inbox (from:"ana OR in:anywhere" OR from:ben)');

  // Colon-containing token inside grouped value is safely quoted inside field
  const colonVal = parseTrayRule("from:(ana in:anywhere)");
  assert.equal(colonVal.ok, true);
  assert.equal(toGmailQuery(colonVal.tree), 'in:inbox (from:ana from:"in:anywhere")');

  // Mixed AND and OR inside grouped values asks and both suggestions are valid rules
  const ambiguous = [
    "from:(ana ben OR carol)",
    "from:(ana | ben & carol)",
    "from:{ana ben & carol}",
    "is:unread & from:(ana ben OR carol)",
    "from:(ana OR ben) | from:carol & is:unread",
    'from:("Ana Rao" "Ben Lee" OR carol)',
  ];
  for (const input of ambiguous) {
    const res = parseTrayRule(input);
    assert.equal(res.ok, false, `Expected ambiguity for: ${input}`);
    assert.equal(res.kind, "ambiguous");
    assert.equal(res.suggestions?.length, 2);
    const [s0, s1] = res.suggestions;
    assert.notEqual(s0.rule, s1.rule);
    const p0 = parseTrayRule(s0.rule);
    const p1 = parseTrayRule(s1.rule);
    assert.equal(p0.ok, true, `Suggestion 0 must parse: ${s0.rule}`);
    assert.equal(p1.ok, true, `Suggestion 1 must parse: ${s1.rule}`);
    assert.notEqual(toGmailQuery(p0.tree), toGmailQuery(p1.tree));
  }

  // Limits apply to grouped values (terms, depth, linear time)
  const fifty = `from:(${Array.from({ length: MAX_RULE_TERMS }, (_, i) => `u${i}`).join(" OR ")})`;
  assert.equal(parseTrayRule(fifty).ok, true);
  const fiftyOne = `from:(${Array.from({ length: MAX_RULE_TERMS + 1 }, (_, i) => `u${i}`).join(" OR ")})`;
  const overTerms = parseTrayRule(fiftyOne);
  assert.equal(overTerms.ok, false);
  assert.equal(overTerms.kind, "limit");

  const depth5 = "(".repeat(MAX_RULE_DEPTH - 1) + "from:(ana OR ben)" + ")".repeat(MAX_RULE_DEPTH - 1);
  assert.equal(parseTrayRule(depth5).ok, true);
  const depth6 = "(".repeat(MAX_RULE_DEPTH) + "from:(ana OR ben)" + ")".repeat(MAX_RULE_DEPTH);
  const overDepth = parseTrayRule(depth6);
  assert.equal(overDepth.ok, false);
  assert.equal(overDepth.kind, "limit");

  const start = performance.now();
  for (const sample of [
    "from:(" + "a ".repeat(10_000) + ")",
    "from:(" + "a | b & ".repeat(300) + "c)",
    "from:(" + "(".repeat(500) + "a" + ")".repeat(500) + ")",
  ]) {
    parseTrayRule(sample);
  }
  assert.ok(performance.now() - start < 300);
});

test("staysInTray compares asReturned with now for OR rules, loose Gmail matches, unknown labels/attachments, plain flags, and AND rules", () => {
  const makeMsg = (overrides = {}) => ({
    id: "m1",
    thread: "t1",
    draftId: undefined,
    from: "Bob <bob@acme.com>",
    to: "me@acme.com",
    cc: "",
    reply: "bob@acme.com",
    report: false,
    reference: "<m1@acme.com>",
    references: "",
    subject: "Hello",
    snippet: "",
    labels: ["INBOX"],
    date: 1000,
    hasAttachments: false,
    ...overrides,
  });

  // 1. "from:alice | is:starred" with starred message from bob: unstarred leaves, re-starred (Undo) stays
  const aliceOrStarred = parseTrayRule("from:alice | is:starred");
  assert.equal(aliceOrStarred.ok, true);
  const bobStarred = makeMsg({ labels: ["INBOX", "STARRED"] });
  const bobUnstarred = { ...bobStarred, labels: ["INBOX"] };
  assert.equal(staysInTray(aliceOrStarred.tree, bobStarred, bobStarred), true);
  assert.equal(staysInTray(aliceOrStarred.tree, bobStarred, bobUnstarred), false);
  assert.equal(staysInTray(aliceOrStarred.tree, bobStarred, bobStarred), true);

  // 2. "from:alice | is:unread" with unread message from bob: read leaves, unread (Undo) stays
  const aliceOrUnread = parseTrayRule("from:alice | is:unread");
  assert.equal(aliceOrUnread.ok, true);
  const bobUnread = makeMsg({ labels: ["INBOX", "UNREAD"] });
  const bobRead = { ...bobUnread, labels: ["INBOX"] };
  assert.equal(staysInTray(aliceOrUnread.tree, bobUnread, bobUnread), true);
  assert.equal(staysInTray(aliceOrUnread.tree, bobUnread, bobRead), false);
  assert.equal(staysInTray(aliceOrUnread.tree, bobUnread, bobUnread), true);

  // 3. Loose Gmail match in OR stays ("subject:meeting | is:starred" with "Meetings moved", not starred)
  const meetingOrStarred = parseTrayRule("subject:meeting | is:starred");
  assert.equal(meetingOrStarred.ok, true);
  const meetingsMoved = makeMsg({
    subject: "Meetings moved",
    labels: ["INBOX"],
  });
  assert.equal(
    staysInTray(meetingOrStarred.tree, meetingsMoved, meetingsMoved),
    true,
  );
  // Even when strict substring fails ("subject:meetings | is:starred" with "Meeting moved", not starred):
  const meetingsPluralOrStarred = parseTrayRule("subject:meetings | is:starred");
  assert.equal(meetingsPluralOrStarred.ok, true);
  const meetingMovedUnread = makeMsg({
    subject: "Meeting moved",
    labels: ["INBOX", "UNREAD"],
  });
  const meetingMovedRead = { ...meetingMovedUnread, labels: ["INBOX"] };
  assert.equal(
    staysInTray(
      meetingsPluralOrStarred.tree,
      meetingMovedUnread,
      meetingMovedUnread,
    ),
    true,
  );
  assert.equal(
    staysInTray(
      meetingsPluralOrStarred.tree,
      meetingMovedUnread,
      meetingMovedRead,
    ),
    true,
  );

  // 4. Unknown label: and has:attachment count as true in "now" check
  const labelOrStarred = parseTrayRule("label:Work | is:starred");
  assert.equal(labelOrStarred.ok, true);
  const workStarred = makeMsg({ labels: ["INBOX", "STARRED", "Label_42"] });
  const workUnstarred = { ...workStarred, labels: ["INBOX", "Label_42"] };
  assert.equal(staysInTray(labelOrStarred.tree, workStarred, workUnstarred), true);

  const attOrStarred = parseTrayRule("has:attachment | is:starred");
  assert.equal(attOrStarred.ok, true);
  assert.equal(staysInTray(attOrStarred.tree, bobStarred, bobUnstarred), true);

  // 5. Plain is:unread and AND rules work as before
  const plainUnread = parseTrayRule("is:unread");
  assert.equal(plainUnread.ok, true);
  assert.equal(staysInTray(plainUnread.tree, bobUnread, bobRead), false);
  assert.equal(staysInTray(plainUnread.tree, bobUnread, bobUnread), true);

  const andRule = parseTrayRule('from:"ana rao" & is:unread');
  assert.equal(andRule.ok, true);
  const anaUnread = makeMsg({
    from: "Rao, Ana <ana@acme.com>",
    labels: ["INBOX", "UNREAD"],
  });
  const anaRead = { ...anaUnread, labels: ["INBOX"] };
  assert.equal(staysInTray(andRule.tree, anaUnread, anaUnread), true);
  assert.equal(staysInTray(andRule.tree, anaUnread, anaRead), false);

  // 6. Leaving INBOX or going to TRASH/SPAM always leaves
  assert.equal(
    staysInTray(meetingOrStarred.tree, meetingsMoved, {
      ...meetingsMoved,
      labels: [],
    }),
    false,
  );
  assert.equal(
    staysInTray(meetingOrStarred.tree, meetingsMoved, {
      ...meetingsMoved,
      labels: ["INBOX", "TRASH"],
    }),
    false,
  );
  assert.equal(
    staysInTray(meetingOrStarred.tree, meetingsMoved, {
      ...meetingsMoved,
      labels: ["INBOX", "SPAM"],
    }),
    false,
  );
});

test("notices.html Custom Trays entry uses no long dash", () => {
  const html = readFileSync(
    new URL("../src/pages/notices.html", import.meta.url),
    "utf8",
  );
  const match = /<li>\s*<code>shreemail\.trays:[\s\S]*?<\/li>/.exec(html);
  assert.ok(match, "Expected Custom Trays entry in notices.html");
  assert.equal(/[—–]/.test(match[0]), false);
});

test("withoutTrays leaves out one term or a group, and skips what makes a search too long", () => {
  const tree = (line) => parseTrayRule(line).tree;
  assert.equal(withoutTrays([]), "");
  assert.equal(
    withoutTrays([tree("is:unread"), tree("from:a@b.com | is:starred")]),
    ` -${toGmailQuery(tree("is:unread")).slice(9)} -${toGmailQuery(tree("from:a@b.com | is:starred")).slice(9)}`,
  );
  const long = tree(`subject:"${"a".repeat(1500)}"`);
  assert.equal(
    withoutTrays([long, long, tree("is:unread")]),
    withoutTrays([long]) + " -is:unread",
  );
});
