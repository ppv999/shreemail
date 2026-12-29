import assert from "node:assert/strict";
import test from "node:test";
import {
  assertLocalDatabaseUrl,
  formatSummaryTable,
  judgeFirstPaint,
  judgeNextMessage,
  judgeSize,
  KB,
  keepPassingVerdict,
  median,
  needsSecondSet,
  percentile,
  summarizeKeydownSet,
  updateNextMessageCheck,
} from "./judge.mjs";

test("KB is 1000 bytes and bundle size limits enforce exact boundaries", () => {
  assert.equal(KB, 1000);

  const mainPass = judgeSize({
    rule: "App main file (assets/index-*.js, gzip)",
    bytes: 125_000,
    limitKB: 125,
  });
  assert.equal(mainPass.pass, true);
  assert.equal(mainPass.valid, true);
  assert.equal(mainPass.actual, "125.0 KB");

  const mainFail = judgeSize({
    rule: "App main file (assets/index-*.js, gzip)",
    bytes: 125_001,
    limitKB: 125,
  });
  assert.equal(mainFail.pass, false);
  assert.equal(mainFail.valid, true);

  const gmailPass = judgeSize({
    rule: "Gmail screen file (assets/gmail-*.js, gzip)",
    bytes: 40_000,
    limitKB: 40,
  });
  assert.equal(gmailPass.pass, true);

  const gmailFail = judgeSize({
    rule: "Gmail screen file (assets/gmail-*.js, gzip)",
    bytes: 40_001,
    limitKB: 40,
  });
  assert.equal(gmailFail.pass, false);
});

test("missing, zero, negative, or non-numeric measurements always fail", () => {
  for (const bad of [null, undefined, 0, -5, Number.NaN, Infinity, "42"]) {
    assert.equal(
      judgeSize({ rule: "size", bytes: bad, limitKB: 125 }).pass,
      false,
    );
    assert.equal(
      judgeFirstPaint({
        thisSamples: [1000, bad],
        liveSamples: [1000, 1000],
        maxSlowerPercent: 5,
      }).pass,
      false,
    );
    assert.equal(
      judgeFirstPaint({
        thisSamples: [1000, bad],
        liveSamples: [1000, 1000],
        maxSlowerPercent: 5,
      }).valid,
      false,
    );
    assert.equal(
      judgeNextMessage({
        rule: "Next message while reading (median, 4x CPU)",
        sets: [30, bad],
        limitMs: 50,
      }).pass,
      false,
    );
    assert.equal(
      judgeNextMessage({
        rule: "Next message while reading (median, 4x CPU)",
        sets: [30, bad],
        limitMs: 50,
      }).valid,
      false,
    );
  }
  assert.equal(judgeNextMessage({ sets: [], limitMs: 50 }).pass, false);
  assert.equal(
    judgeFirstPaint({ thisSamples: [], liveSamples: [1000], maxSlowerPercent: 5 })
      .pass,
    false,
  );
});

test("median handles odd, even, unsorted, and invalid lists", () => {
  assert.equal(median([30, 10, 20]), 20);
  assert.equal(median([40, 10, 30, 20]), 25);
  assert.equal(median([15]), 15);
  assert.equal(median([]), null);
  assert.equal(median([10, 0, 20]), null);
  assert.equal(median([10, Number.NaN, 20]), null);
});

test("percentile computes p95 on 40 messages matching measure.mjs", () => {
  const list = Array.from({ length: 40 }, (_, i) => i + 1);
  // floor(40 * 0.95) = 38 -> 39th smallest item = 39
  assert.equal(percentile(list, 0.95), 39);
  assert.equal(percentile([...list].reverse(), 0.95), 39);
  assert.equal(percentile([], 0.95), null);
  assert.equal(percentile([10, 0], 0.95), null);
});

test("first paint 5% rule judges medians accurately, including combined second set", () => {
  // Faster than live passes.
  const faster = judgeFirstPaint({
    thisSamples: [980, 990, 1000, 1010, 1020],
    liveSamples: [1030, 1040, 1050, 1060, 1070],
    maxSlowerPercent: 5,
  });
  assert.equal(faster.pass, true);
  assert.equal(faster.thisMedian, 1000);
  assert.equal(faster.liveMedian, 1050);

  // Exactly 5.0% slower passes.
  const exact = judgeFirstPaint({
    thisSamples: [1050, 1050, 1050],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  assert.equal(exact.pass, true);
  assert.equal(exact.valid, true);

  // Just over 5% fails.
  const over = judgeFirstPaint({
    thisSamples: [1050.1, 1050.1, 1050.1],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  assert.equal(over.pass, false);
  assert.equal(over.valid, true);

  // Second set combined with noisy first set brings median within 5%.
  const set1 = judgeFirstPaint({
    thisSamples: [1120, 1110, 1060, 1050, 1040],
    liveSamples: [1000, 1000, 1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  assert.equal(set1.pass, false);
  const combined = judgeFirstPaint({
    thisSamples: [1120, 1110, 1060, 1050, 1040, 1010, 1015, 1020, 1025, 1030],
    liveSamples: [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  assert.equal(combined.pass, true);
  assert.equal(combined.thisMedian, 1035);
});

test("judgeFirstPaint reuses the 5% median rule with a custom rule name for mail appears", () => {
  const rule = "Mail appears (slow phone, first visit, 4x CPU)";

  const exact = judgeFirstPaint({
    rule,
    thisSamples: [2100, 2100, 2100],
    liveSamples: [2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  assert.equal(exact.rule, rule);
  assert.equal(exact.pass, true);
  assert.equal(exact.valid, true);

  const over = judgeFirstPaint({
    rule,
    thisSamples: [2100.1, 2100.1, 2100.1],
    liveSamples: [2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  assert.equal(over.rule, rule);
  assert.equal(over.pass, false);
  assert.equal(over.valid, true);

  for (const bad of [null, undefined, 0, -1, Number.NaN, Infinity, "2000"]) {
    const verdict = judgeFirstPaint({
      rule,
      thisSamples: [2000, bad],
      liveSamples: [2000, 2000],
      maxSlowerPercent: 5,
    });
    assert.equal(verdict.rule, rule);
    assert.equal(verdict.pass, false);
    assert.equal(verdict.valid, false);
  }
});

test("needsSecondSet runs a second set when either first-visit rule is over limit and both are valid", () => {
  const passFp = judgeFirstPaint({
    thisSamples: [1000, 1000, 1000],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  const failFp = judgeFirstPaint({
    thisSamples: [1060, 1060, 1060],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  const invalidFp = judgeFirstPaint({
    thisSamples: [1000, 0, 1000],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  const mailRule = "Mail appears (slow phone, first visit, 4x CPU)";
  const passMail = judgeFirstPaint({
    rule: mailRule,
    thisSamples: [2000, 2000, 2000],
    liveSamples: [2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  const failMail = judgeFirstPaint({
    rule: mailRule,
    thisSamples: [2120, 2120, 2120],
    liveSamples: [2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  const invalidMail = judgeFirstPaint({
    rule: mailRule,
    thisSamples: [2000, null, 2000],
    liveSamples: [2000, 2000, 2000],
    maxSlowerPercent: 5,
  });

  assert.equal(needsSecondSet([passFp, passMail]), false);
  assert.equal(needsSecondSet([failFp, passMail]), true);
  assert.equal(needsSecondSet([passFp, failMail]), true);
  assert.equal(needsSecondSet([failFp, failMail]), true);
  assert.equal(needsSecondSet([invalidFp, failMail]), false);
  assert.equal(needsSecondSet([failFp, invalidMail]), false);
  assert.equal(needsSecondSet([invalidFp, passMail]), false);
  assert.equal(needsSecondSet([passFp, invalidMail]), false);
  assert.equal(needsSecondSet([]), false);
});

test("keepPassingVerdict locks in a set 1 pass and re-judges an over-limit rule on both sets", () => {
  const mailRule = "Mail appears (slow phone, first visit, 4x CPU)";

  // First paint passed set 1; noisy or invalid set 2 must not overturn it.
  const fpSet1Pass = judgeFirstPaint({
    thisSamples: [1000, 1020, 1030],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  const fpCombinedFail = judgeFirstPaint({
    thisSamples: [1000, 1020, 1030, 1200, 1210, 1220],
    liveSamples: [1000, 1000, 1000, 1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  const fpCombinedInvalid = judgeFirstPaint({
    thisSamples: [1000, 1020, 1030, null, 1010, 1020],
    liveSamples: [1000, 1000, 1000, 1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  assert.equal(fpSet1Pass.pass, true);
  assert.equal(fpCombinedFail.pass, false);
  assert.equal(fpCombinedInvalid.valid, false);
  assert.equal(keepPassingVerdict(fpSet1Pass, fpCombinedFail), fpSet1Pass);
  assert.equal(keepPassingVerdict(fpSet1Pass, fpCombinedInvalid), fpSet1Pass);

  // Mail appears was over in set 1; it uses the verdict judged on all rounds of both sets.
  const mailSet1Fail = judgeFirstPaint({
    rule: mailRule,
    thisSamples: [2120, 2140, 2160],
    liveSamples: [2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  const mailCombinedPass = judgeFirstPaint({
    rule: mailRule,
    thisSamples: [2120, 2140, 2160, 2010, 2020, 2030],
    liveSamples: [2000, 2000, 2000, 2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  const mailCombinedFail = judgeFirstPaint({
    rule: mailRule,
    thisSamples: [2120, 2140, 2160, 2150, 2160, 2170],
    liveSamples: [2000, 2000, 2000, 2000, 2000, 2000],
    maxSlowerPercent: 5,
  });
  assert.equal(mailSet1Fail.pass, false);
  assert.equal(mailCombinedPass.pass, true);
  assert.equal(mailCombinedFail.pass, false);
  assert.equal(keepPassingVerdict(mailSet1Fail, mailCombinedPass), mailCombinedPass);
  assert.equal(keepPassingVerdict(mailSet1Fail, mailCombinedFail), mailCombinedFail);

  // Invalid set 1 verdict is never treated as a locked pass.
  const invalidSet1 = judgeFirstPaint({
    thisSamples: [1000, null, 1000],
    liveSamples: [1000, 1000, 1000],
    maxSlowerPercent: 5,
  });
  assert.equal(keepPassingVerdict(invalidSet1, fpCombinedFail), fpCombinedFail);
});

test("nextMessage takes the best median of up to 3 sets and enforces 50 ms limit", () => {
  assert.equal(
    judgeNextMessage({
      rule: "Next message in list (median, 4x CPU)",
      sets: [32],
      limitMs: 50,
    }).pass,
    true,
  );
  assert.equal(
    judgeNextMessage({
      rule: "Next message while reading (median, 4x CPU)",
      sets: [64, 48],
      limitMs: 50,
    }).pass,
    true,
  );
  assert.equal(judgeNextMessage({ sets: [64, 58, 50], limitMs: 50 }).pass, true);
  assert.equal(judgeNextMessage({ sets: [64, 58, 50], limitMs: 50 }).best, 50);

  const fail = judgeNextMessage({ sets: [64, 55, 50.1], limitMs: 50 });
  assert.equal(fail.pass, false);
  assert.equal(fail.valid, true);
  assert.equal(fail.best, 50.1);
});

test("updateNextMessageCheck keeps a passing verdict untouched on later sets", () => {
  const rule = "Next message in list (median, 4x CPU)";
  const set1 = updateNextMessageCheck({
    rule,
    sets: [],
    verdict: null,
    nextP50: 32,
    limitMs: 50,
  });
  assert.equal(set1.verdict.pass, true);
  assert.equal(set1.verdict.best, 32);

  // Later invalid or slower sets do not re-judge or overturn a passed check.
  const afterInvalid = updateNextMessageCheck({
    rule,
    ...set1,
    nextP50: null,
    limitMs: 50,
  });
  assert.deepEqual(afterInvalid, set1);

  const afterSlow = updateNextMessageCheck({
    rule,
    ...set1,
    nextP50: 88,
    limitMs: 50,
  });
  assert.deepEqual(afterSlow, set1);

  // A failing valid check retries and locks in once a later set passes.
  const slow1 = updateNextMessageCheck({
    rule,
    sets: [],
    verdict: null,
    nextP50: 62,
    limitMs: 50,
  });
  assert.equal(slow1.verdict.pass, false);
  assert.equal(slow1.verdict.valid, true);

  const pass2 = updateNextMessageCheck({
    rule,
    ...slow1,
    nextP50: 44,
    limitMs: 50,
  });
  assert.equal(pass2.verdict.pass, true);
  assert.equal(pass2.verdict.best, 44);

  const afterPass2 = updateNextMessageCheck({
    rule,
    ...pass2,
    nextP50: null,
    limitMs: 50,
  });
  assert.deepEqual(afterPass2, pass2);

  // An invalid first set is not hidden by a later fast set.
  const bad1 = updateNextMessageCheck({
    rule,
    sets: [],
    verdict: null,
    nextP50: null,
    limitMs: 50,
  });
  const afterBad1 = updateNextMessageCheck({
    rule,
    ...bad1,
    nextP50: 20,
    limitMs: 50,
  });
  assert.equal(afterBad1.verdict.valid, false);
  assert.equal(afterBad1.verdict.pass, false);
});

test("summarizeKeydownSet requires keydowns and moves, allows zero slow events, and pads fast presses", () => {
  // Zero slow events (< 16 ms) is valid when real keydowns and selection moves cover all presses.
  assert.deepEqual(
    summarizeKeydownSet({ durations: [], steps: 40, moved: 40, keydowns: 40 }),
    { p50: 8, p95: 8, max: 8 },
  );
  assert.deepEqual(
    summarizeKeydownSet({ durations: [], steps: 120, moved: 120, keydowns: 120 }),
    { p50: 8, p95: 8, max: 8 },
  );

  // Missing or short keydown count must fail even with zero or non-empty durations.
  assert.equal(
    summarizeKeydownSet({ durations: [], steps: 40, moved: 40, keydowns: 0 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [], steps: 40, moved: 40, keydowns: 39 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [], steps: 40, moved: 40 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [24, 32], steps: 40, moved: 40, keydowns: 39 }),
    null,
  );

  // Selection must actually move for every press.
  assert.equal(
    summarizeKeydownSet({ durations: [], steps: 40, moved: 39, keydowns: 40 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [24, 32], steps: 40, moved: 0, keydowns: 40 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [24, 32], steps: 40, moved: 39, keydowns: 40 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [24, 32], steps: 120, moved: 119, keydowns: 120 }),
    null,
  );

  // Invalid durations or non-integer counts fail.
  assert.equal(
    summarizeKeydownSet({ durations: [24, 0], steps: 40, moved: 40, keydowns: 40 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: null, steps: 40, moved: 40, keydowns: 40 }),
    null,
  );
  assert.equal(
    summarizeKeydownSet({ durations: [], steps: 40, moved: 40.5, keydowns: 40 }),
    null,
  );

  // Valid set with some recorded slow keydowns pads remaining fast ones with 8 ms.
  const sparse = summarizeKeydownSet({
    durations: [24, 32, 40, 48, 56],
    steps: 40,
    moved: 40,
    keydowns: 40,
  });
  assert.deepEqual(sparse, { p50: 8, p95: 48, max: 56 });

  // Full set of 40 durations uses median (p50) rather than p95.
  const full = summarizeKeydownSet({
    durations: [...Array(20).fill(24), ...Array(18).fill(32), 48, 56],
    steps: 40,
    moved: 40,
    keydowns: 40,
  });
  assert.deepEqual(full, { p50: 28, p95: 48, max: 56 });
});

test("assertLocalDatabaseUrl accepts localhost and refuses remote databases", () => {
  assert.doesNotThrow(() =>
    assertLocalDatabaseUrl("postgresql://user:pass@localhost:5432/speed"),
  );
  assert.doesNotThrow(() =>
    assertLocalDatabaseUrl("postgres://127.0.0.1:5432/speed"),
  );
  assert.doesNotThrow(() =>
    assertLocalDatabaseUrl("postgresql://user@[::1]:5432/speed"),
  );

  for (const bad of [
    "",
    "not-a-url",
    "http://localhost:5432/speed",
    "postgresql://user:pass@dpg-example.singapore-postgres.render.com/shreemail",
    "postgresql://user:pass@10.0.0.5:5432/speed",
    "postgresql://user:pass@example.com:5432/speed",
    "postgresql://user:pass@localhost:5432/speed?host=remote.example.com",
  ]) {
    assert.throws(() => assertLocalDatabaseUrl(bad));
  }
});

test("formatSummaryTable produces a readable Markdown table with PASS and FAIL", () => {
  const table = formatSummaryTable([
    judgeFirstPaint({
      thisSamples: [1040, 1045, 1050],
      liveSamples: [1035, 1040, 1045],
      maxSlowerPercent: 5,
    }),
    judgeFirstPaint({
      rule: "Mail appears (slow phone, first visit, 4x CPU)",
      thisSamples: [2040, 2045, 2050],
      liveSamples: [2000, 2005, 2010],
      maxSlowerPercent: 5,
    }),
    judgeNextMessage({
      rule: "Next message in list (median, 4x CPU)",
      sets: [32],
      limitMs: 50,
    }),
    judgeNextMessage({
      rule: "Next message while reading (median, 4x CPU)",
      sets: [62, 55, 52],
      limitMs: 50,
    }),
  ]);
  assert.match(table, /\| Rule \| Limit \| This version \| Live version \| Result \|/);
  assert.match(table, /First paint \(slow phone, first visit\)/);
  assert.match(table, /Mail appears \(slow phone, first visit, 4x CPU\)/);
  assert.match(table, /Next message in list \(median, 4x CPU\)/);
  assert.match(table, /Next message while reading \(median, 4x CPU\)/);
  assert.match(table, /\| PASS \|/);
  assert.match(table, /\| FAIL \|/);
  assert.doesNotMatch(table, /[\u2013\u2014]/);
});
