// Checks the gzipped sizes of the built app bundles against .github/speed-limits.json.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { judgeSize, reportSummary } from "./judge.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const limitsPath = path.join(root, ".github/speed-limits.json");
const limits = JSON.parse(fs.readFileSync(limitsPath, "utf8"));

const assetsArgIndex = process.argv.indexOf("--assets");
const assetsDir =
  assetsArgIndex !== -1 && process.argv[assetsArgIndex + 1]
    ? path.resolve(process.argv[assetsArgIndex + 1])
    : path.join(root, "artifacts/mail-app/dist/public/assets");

function measureAsset(pattern) {
  if (!fs.existsSync(assetsDir)) return { error: `Missing directory ${assetsDir}` };
  const matches = fs
    .readdirSync(assetsDir)
    .filter((name) => pattern.test(name))
    .sort();
  if (matches.length !== 1) {
    return {
      error: `Expected 1 file matching ${pattern}, found ${matches.length}`,
    };
  }
  const filePath = path.join(assetsDir, matches[0]);
  const raw = fs.readFileSync(filePath);
  const gzipped = zlib.gzipSync(raw, { level: 9 });
  return { file: matches[0], bytes: gzipped.length };
}

const checks = [
  {
    rule: "App main file (assets/index-*.js, gzip)",
    pattern: /^index-.*\.js$/,
    limitKB: limits.mainBundleGzipKB,
  },
  {
    rule: "Gmail screen file (assets/gmail-*.js, gzip)",
    pattern: /^gmail-.*\.js$/,
    limitKB: limits.gmailBundleGzipKB,
  },
];

const results = checks.map(({ rule, pattern, limitKB }) => {
  const found = measureAsset(pattern);
  if (found.error) {
    console.error(`${rule}: ${found.error}`);
    return judgeSize({ rule, bytes: null, limitKB });
  }
  console.log(`${found.file}: ${found.bytes} bytes gzip`);
  return judgeSize({ rule, bytes: found.bytes, limitKB });
});

reportSummary(results);

if (results.some((r) => !r.pass)) {
  process.exit(1);
}
