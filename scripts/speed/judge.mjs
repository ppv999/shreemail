// Pure judging and validation helpers for the speed and size rules.
import fs from "node:fs";

export const KB = 1000;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function assertLocalDatabaseUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw new Error("DATABASE_URL is required and must point to localhost.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("DATABASE_URL is not a valid URL.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `Refusing database URL with unsupported protocol: ${parsed.protocol}`,
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing non-local database host "${parsed.hostname}". Speed checks require a localhost database.`,
    );
  }
  for (const paramHost of parsed.searchParams.getAll("host")) {
    if (!LOCAL_HOSTS.has(paramHost.toLowerCase())) {
      throw new Error(
        `Refusing non-local database host parameter "${paramHost}". Speed checks require a localhost database.`,
      );
    }
  }
  return parsed;
}

export function isValidMeasurement(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function round1(value) {
  return Math.round(value * 10) / 10;
}

export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  for (const v of values) {
    if (!isValidMeasurement(v)) return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (typeof p !== "number" || !Number.isFinite(p) || p < 0 || p > 1) {
    return null;
  }
  for (const v of values) {
    if (!isValidMeasurement(v)) return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export function judgeSize({ rule, bytes, limitKB }) {
  const limitValid = isValidMeasurement(limitKB);
  const limit = limitValid ? `<= ${limitKB} KB` : "invalid";
  if (!limitValid || !isValidMeasurement(bytes)) {
    return {
      rule,
      limit,
      actual: "invalid",
      live: "-",
      kb: null,
      pass: false,
      valid: false,
    };
  }
  const kb = bytes / KB;
  const pass = kb <= limitKB;
  return {
    rule,
    limit,
    actual: `${kb.toFixed(1)} KB`,
    live: "-",
    kb,
    pass,
    valid: true,
  };
}

export function judgeFirstPaint({
  rule = "First paint (slow phone, first visit)",
  thisSamples,
  liveSamples,
  maxSlowerPercent,
}) {
  const limitValid =
    typeof maxSlowerPercent === "number" &&
    Number.isFinite(maxSlowerPercent) &&
    maxSlowerPercent >= 0;
  const limit = limitValid ? `<= +${maxSlowerPercent}% vs live` : "invalid";
  const thisMedian = median(thisSamples);
  const liveMedian = median(liveSamples);
  if (!limitValid || thisMedian === null || liveMedian === null) {
    return {
      rule,
      limit,
      actual: thisMedian === null ? "invalid" : `${round1(thisMedian)} ms`,
      live: liveMedian === null ? "invalid" : `${round1(liveMedian)} ms`,
      thisMedian,
      liveMedian,
      diffPercent: null,
      pass: false,
      valid: false,
    };
  }
  const diffPercent = ((thisMedian - liveMedian) / liveMedian) * 100;
  const pass = thisMedian * 100 <= liveMedian * (100 + maxSlowerPercent);
  const sign = diffPercent >= 0 ? "+" : "";
  return {
    rule,
    limit,
    actual: `${round1(thisMedian)} ms (${sign}${diffPercent.toFixed(1)}%)`,
    live: `${round1(liveMedian)} ms`,
    thisMedian,
    liveMedian,
    diffPercent,
    pass,
    valid: true,
  };
}

export function needsSecondSet(verdicts) {
  return (
    Array.isArray(verdicts) &&
    verdicts.length > 0 &&
    verdicts.every((v) => v?.valid === true) &&
    verdicts.some((v) => !v.pass)
  );
}

export function keepPassingVerdict(firstVerdict, combinedVerdict) {
  return firstVerdict?.valid === true && firstVerdict.pass === true
    ? firstVerdict
    : combinedVerdict;
}

export function summarizeKeydownSet({ durations, steps, moved, keydowns }) {
  if (!Number.isInteger(steps) || steps < 1) return null;
  if (!Number.isInteger(moved) || moved < steps) return null;
  if (!Number.isInteger(keydowns) || keydowns < steps) return null;
  if (!Array.isArray(durations)) return null;
  if (durations.some((d) => !isValidMeasurement(d))) return null;
  const padded = [...durations];
  while (padded.length < steps) padded.push(8);
  const p50 = median(padded);
  const p95 = percentile(padded, 0.95);
  const max = Math.max(...padded);
  if (
    !isValidMeasurement(p50) ||
    !isValidMeasurement(p95) ||
    !isValidMeasurement(max)
  ) {
    return null;
  }
  return { p50: round1(p50), p95: round1(p95), max: round1(max) };
}

export function updateNextMessageCheck({
  rule,
  sets,
  verdict,
  nextP50,
  limitMs,
}) {
  if (verdict?.valid && verdict.pass) return { sets, verdict };
  const nextSets = [...sets, nextP50];
  return {
    sets: nextSets,
    verdict: judgeNextMessage({ rule, sets: nextSets, limitMs }),
  };
}

export function judgeNextMessage({
  rule = "Next message (median, 4x CPU)",
  sets,
  limitMs,
}) {
  const limitValid = isValidMeasurement(limitMs);
  const limit = limitValid ? `<= ${limitMs} ms` : "invalid";
  if (
    !limitValid ||
    !Array.isArray(sets) ||
    sets.length === 0 ||
    sets.some((v) => !isValidMeasurement(v))
  ) {
    return {
      rule,
      limit,
      actual: "invalid",
      live: "-",
      best: null,
      pass: false,
      valid: false,
    };
  }
  const best = Math.min(...sets);
  const pass = best <= limitMs;
  return {
    rule,
    limit,
    actual: `${round1(best)} ms`,
    live: "-",
    best,
    pass,
    valid: true,
  };
}

export function formatSummaryTable(results) {
  const lines = [
    "| Rule | Limit | This version | Live version | Result |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const r of results) {
    lines.push(
      `| ${r.rule} | ${r.limit} | ${r.actual} | ${r.live} | ${r.pass ? "PASS" : "FAIL"} |`,
    );
  }
  return lines.join("\n");
}

export function reportSummary(results, summaryPath = process.env.GITHUB_STEP_SUMMARY) {
  const table = formatSummaryTable(results);
  console.log("\n" + table + "\n");
  if (summaryPath) {
    fs.appendFileSync(summaryPath, table + "\n\n", "utf8");
  }
  return table;
}
