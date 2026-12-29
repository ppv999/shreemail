// Measures first paint, mail appears (vs. live) and next-message latency in real Chrome.
// Usage: DATABASE_URL=postgresql://...@127.0.0.1:5432/... node scripts/speed/measure.mjs --this <dir> --live <dir>
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import { createServer as createNetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { startEdge } from "./edge.mjs";
import { startHttpsFront } from "./https-front.mjs";
import {
  assertLocalDatabaseUrl,
  isValidMeasurement,
  judgeFirstPaint,
  keepPassingVerdict,
  needsSecondSet,
  reportSummary,
  round1,
  summarizeKeydownSet,
  updateNextMessageCheck,
} from "./judge.mjs";

const BASE = "https://swift.test";
const TESTER = { sub: "1001", email: "you@example.com", name: "Mia Example" };
const SAMPLE_TOTAL = 5000;
const LIST_SETTLE_MS = 2500;
const LIST_NEXT_STEPS = 120;
const LIST_NEXT_GAP_MS = 45;
const READ_NEXT_STEPS = 40;
const READ_NEXT_GAP_MS = 260;
const NEXT_MESSAGE_MAX_SETS = 3;

function parseArgs(argv) {
  const args = { thisDir: process.cwd(), liveDir: "" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--this" && argv[i + 1]) args.thisDir = path.resolve(argv[++i]);
    else if (argv[i] === "--live" && argv[i + 1]) args.liveDir = path.resolve(argv[++i]);
  }
  if (!args.liveDir) {
    throw new Error("Usage: node scripts/speed/measure.mjs --this <dir> --live <dir>");
  }
  return args;
}

async function freePort() {
  const server = createNetServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
}

function makeTempCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shreemail-speed-cert-"));
  const keyPath = path.join(dir, "key.pem");
  const certPath = path.join(dir, "cert.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-nodes",
      "-subj",
      "/CN=swift.test",
      "-addext",
      "subjectAltName=DNS:swift.test",
    ],
    { stdio: "pipe" },
  );
  const key = fs.readFileSync(keyPath);
  const cert = fs.readFileSync(certPath);
  const spki = createHash("sha256")
    .update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");
  return { dir, key, cert, spki };
}

function withDatabaseName(rawUrl, dbName) {
  const url = assertLocalDatabaseUrl(rawUrl);
  url.pathname = `/${dbName}`;
  const out = url.toString();
  assertLocalDatabaseUrl(out);
  return out;
}

async function resolveDatabaseUrls(Pool) {
  const explicitThis = process.env.THIS_DATABASE_URL?.trim();
  const explicitLive = process.env.LIVE_DATABASE_URL?.trim();
  if (explicitThis && explicitLive) {
    assertLocalDatabaseUrl(explicitThis);
    assertLocalDatabaseUrl(explicitLive);
    return { thisDbUrl: explicitThis, liveDbUrl: explicitLive };
  }
  const baseUrl = process.env.DATABASE_URL?.trim();
  assertLocalDatabaseUrl(baseUrl);
  const admin = new Pool({ connectionString: baseUrl });
  try {
    for (const dbName of ["shreemail_speed_this", "shreemail_speed_live"]) {
      const exists = await admin.query(
        "select 1 from pg_database where datname = $1",
        [dbName],
      );
      if (exists.rowCount === 0) {
        await admin.query(`create database ${dbName}`);
      }
    }
  } finally {
    await admin.end();
  }
  return {
    thisDbUrl: withDatabaseName(baseUrl, "shreemail_speed_this"),
    liveDbUrl: withDatabaseName(baseUrl, "shreemail_speed_live"),
  };
}

function pushSchema(versionDir, dbUrl) {
  assertLocalDatabaseUrl(dbUrl);
  execFileSync("pnpm", ["--filter", "@workspace/db", "run", "push-force"], {
    cwd: versionDir,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, DATABASE_URL: dbUrl },
  });
}

async function seedDatabase(pool, fillSql) {
  await pool.query(
    "insert into people(id, email, name, proven) values($1, $2, $3, true) on conflict(id) do update set email = $2, name = $3, proven = true",
    [TESTER.sub, TESTER.email, TESTER.name],
  );
  await pool.query("delete from sessions where owner = $1", [TESTER.sub]);
  await pool.query("delete from emails where owner_id = $1", [TESTER.sub]);
  await pool.query(fillSql, [TESTER.sub, SAMPLE_TOTAL]);
  await pool.query("analyze emails");
}

async function signIn(context, pool) {
  const token = randomBytes(32).toString("base64url");
  const hashed = createHash("sha256").update(token).digest("base64url");
  await pool.query(
    "insert into sessions(id, owner, expires) values($1, $2, now() + interval '1 day')",
    [hashed, TESTER.sub],
  );
  const cookie = { url: BASE, secure: true, sameSite: "Lax" };
  await context.addCookies([
    { ...cookie, name: "__Host-session", value: token, httpOnly: true },
    { ...cookie, name: "__Host-person", value: TESTER.sub },
  ]);
}

async function startAppServer(label, versionDir, dbUrl) {
  assertLocalDatabaseUrl(dbUrl);
  const entry = path.join(versionDir, "artifacts/api-server/dist/index.mjs");
  if (!fs.existsSync(entry)) {
    throw new Error(`Built server missing for ${label}: ${entry}`);
  }
  const port = await freePort();
  const child = spawn(process.execPath, ["--enable-source-maps", entry], {
    cwd: versionDir,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      NODE_ENV: "production",
      LOG_LEVEL: "silent",
      PORT: String(port),
      DATABASE_URL: dbUrl,
      MCP_PUBLIC_ORIGIN: BASE,
      MAIL_VAULT_KEY: randomBytes(32).toString("hex"),
      GMAIL_OAUTH_CLIENT_ID: "speed-check-client-id",
      GMAIL_OAUTH_CLIENT_SECRET: "speed-check-client-secret",
    },
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  let exited = null;
  child.once("exit", (code, signal) => {
    exited = { code, signal };
  });

  const healthUrl = `http://127.0.0.1:${port}/api/healthz`;
  for (let i = 0; i < 60; i++) {
    if (exited) {
      throw new Error(
        `Server ${label} exited early (${JSON.stringify(exited)}): ${stderr}`,
      );
    }
    const ok = await fetch(healthUrl)
      .then((r) => r.status === 200)
      .catch(() => false);
    if (ok) {
      return {
        port,
        stop: async () => {
          if (child.exitCode !== null || child.killed) return;
          child.kill("SIGTERM");
          await Promise.race([
            once(child, "exit"),
            new Promise((resolve) => setTimeout(resolve, 5000)),
          ]);
          if (child.exitCode === null) child.kill("SIGKILL");
        },
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill("SIGKILL");
  throw new Error(`Server ${label} did not answer /api/healthz: ${stderr}`);
}

const nextMessageProbe = () => {
  const t = (window.__t = { events: [], keydowns: 0 });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.isTrusted && e.key === "j") t.keydowns++;
    },
    { capture: true, passive: true },
  );
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      t.events.push([
        entry.name,
        entry.duration,
        entry.processingEnd - entry.processingStart,
      ]);
    }
  }).observe({ type: "event", durationThreshold: 16, buffered: true });
};

function finishKeydownSet({
  label,
  events,
  keydowns,
  steps,
  moved,
  before,
  after,
}) {
  if (moved < steps) {
    console.error(
      `${label} verification failed: expected >= ${steps} selection moves, saw ${moved} ("${before.trim().slice(0, 80)}" -> "${after.trim().slice(0, 80)}")`,
    );
    return null;
  }
  if (keydowns < steps) {
    console.error(
      `${label} verification failed: expected >= ${steps} keydown events, saw ${keydowns}`,
    );
    return null;
  }
  return summarizeKeydownSet({
    durations: events.map((e) => e[1]),
    steps,
    moved,
    keydowns,
  });
}

const mailAppearsProbe = () => {
  let resolveReady;
  const state = (window.__mailAppears = {
    time: null,
    ready: new Promise((resolve) => {
      resolveReady = resolve;
    }),
  });
  let pending = false;

  const hasMessageText = (row) => {
    if (
      !row ||
      row.hidden ||
      row.closest(
        '[aria-hidden="true"], [aria-busy="true"], [data-placeholder], [data-testid="status-loading"]',
      )
    ) {
      return false;
    }
    let text = "";
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (
        parent &&
        !parent.closest(
          '.sr-only, .hidden, [hidden], [aria-hidden="true"], script, style',
        )
      ) {
        text += " " + node.nodeValue;
      }
    }
    const cleaned = text.replace(/\s+/g, " ").trim();
    return (
      /[\p{L}\p{N}]/u.test(cleaned) &&
      !/^(loading(\s+messages?)?|placeholder)[\s.\u2026]*$/i.test(cleaned)
    );
  };

  const isVisible = (row) => {
    if (!row.isConnected) return false;
    if (!row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      return false;
    }
    const rect = row.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight &&
      rect.right > 0 &&
      rect.left < window.innerWidth
    );
  };

  const findMessageRow = (requireVisible = false) => {
    if (!document.querySelector("[data-row]")) return null;
    for (const row of document.querySelectorAll("[data-row]")) {
      if (hasMessageText(row) && (!requireVisible || isVisible(row))) return row;
    }
    return null;
  };

  const waitUntilVisible = () => {
    if (state.time !== null) {
      pending = false;
      return;
    }
    if (findMessageRow(true)) {
      state.time = performance.now();
      pending = false;
      observer.disconnect();
      resolveReady(state.time);
      return;
    }
    if (!findMessageRow(false)) {
      pending = false;
      return;
    }
    requestAnimationFrame(waitUntilVisible);
  };

  const check = () => {
    if (state.time !== null || pending) return;
    if (!findMessageRow(false)) return;
    pending = true;
    requestAnimationFrame(() => {
      if (!findMessageRow(false)) {
        pending = false;
        return;
      }
      requestAnimationFrame(waitUntilVisible);
    });
  };

  const observer = new MutationObserver(check);
  observer.observe(document, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [
      "data-row",
      "hidden",
      "aria-hidden",
      "aria-busy",
      "data-placeholder",
      "class",
      "style",
    ],
  });
  check();
};

async function measureFirstVisitOnce(browser, front, target) {
  front.setTarget(target.edge.port);
  const cx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await signIn(cx, target.pool);
    await cx.addInitScript(mailAppearsProbe);
    const page = await cx.newPage();
    const cdp = await cx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 2e5,
      uploadThroughput: 1e5,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.goto(BASE + "/inbox");
    const ready = await page.evaluate(
      (timeoutMs) =>
        new Promise((resolve) => {
          const probe = window.__mailAppears;
          if (!probe?.ready) {
            resolve(false);
            return;
          }
          const timer = setTimeout(() => resolve(false), timeoutMs);
          probe.ready.then(() => {
            clearTimeout(timer);
            resolve(true);
          });
        }),
      90_000,
    );
    if (!ready) {
      throw new Error("Timed out waiting for first message [data-row]");
    }
    await page.waitForTimeout(500);
    const { fcp, mailAppears } = await page.evaluate(() => ({
      fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
      mailAppears: window.__mailAppears?.time,
    }));
    return {
      fcp: isValidMeasurement(fcp) ? round1(fcp) : null,
      mailAppears: isValidMeasurement(mailAppears) ? round1(mailAppears) : null,
    };
  } finally {
    await cx.close();
  }
}

async function measureNextMessageSet(
  browser,
  front,
  target,
  { runList = true, runRead = true } = {},
) {
  front.setTarget(target.edge.port);
  const cx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await signIn(cx, target.pool);
    await cx.addInitScript(nextMessageProbe);
    const page = await cx.newPage();
    const cdp = await cx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 80,
      downloadThroughput: (10 * 1e6) / 8,
      uploadThroughput: (10 * 1e6) / 16,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.goto(BASE + "/inbox");
    await page.waitForSelector("[data-row]", { timeout: 90_000 });
    await page.waitForTimeout(LIST_SETTLE_MS);

    const takeProbe = () =>
      page.evaluate(() => {
        const events = window.__t.events.splice(0);
        const keydowns = window.__t.keydowns;
        window.__t.keydowns = 0;
        return { events, keydowns };
      });
    // Single-node MutationObserver on listbox active row and reader subject counts every move without subtree scans or extra key work.
    const startMoveObserver = (mode) =>
      page.evaluate((m) => {
        const el = document.querySelector(
          m === "list" ? '[role="listbox"]' : '[data-testid="text-subject"]',
        );
        const read = () =>
          m === "list"
            ? (el?.getAttribute("aria-activedescendant") ?? "")
            : (el?.textContent ?? "");
        const initial = read();
        const tracker = { last: initial, moves: 0, before: initial, obs: null };
        if (el && initial) {
          tracker.obs = new MutationObserver(() => {
            const next = read();
            if (next && next !== tracker.last) {
              tracker.last = next;
              tracker.moves++;
            }
          });
          tracker.obs.observe(
            el,
            m === "list"
              ? { attributes: true, attributeFilter: ["aria-activedescendant"] }
              : { childList: true, characterData: true, subtree: true },
          );
        }
        window.__moveTracker = tracker;
      }, mode);
    const stopMoveObserver = () =>
      page.evaluate(() => {
        const tracker = window.__moveTracker;
        tracker?.obs?.disconnect();
        window.__moveTracker = null;
        return tracker
          ? { moved: tracker.moves, before: tracker.before, after: tracker.last }
          : { moved: 0, before: "", after: "" };
      });

    let list = null;
    if (runList) {
      await startMoveObserver("list");
      await takeProbe();

      for (let i = 0; i < LIST_NEXT_STEPS; i++) {
        await page.keyboard.press("j");
        await page.waitForTimeout(LIST_NEXT_GAP_MS);
      }
      await page.waitForTimeout(400);

      const listProbe = await takeProbe();
      const listMoves = await stopMoveObserver();
      list = finishKeydownSet({
        label: "Next message (list)",
        events: listProbe.events.filter((e) => e[0] === "keydown"),
        keydowns: listProbe.keydowns,
        steps: LIST_NEXT_STEPS,
        ...listMoves,
      });
    }

    let read = null;
    if (runRead) {
      await page.keyboard.press("Enter");
      await page.waitForSelector('[data-testid="text-body"]', { timeout: 30_000 });
      await page.waitForSelector('[data-testid="text-subject"]', {
        timeout: 30_000,
      });
      await page.waitForTimeout(1200);

      await startMoveObserver("read");
      await takeProbe();

      for (let i = 0; i < READ_NEXT_STEPS; i++) {
        await page.keyboard.press("j");
        await page.waitForTimeout(READ_NEXT_GAP_MS);
      }
      await page.waitForTimeout(400);

      const readProbe = await takeProbe();
      const readMoves = await stopMoveObserver();
      read = finishKeydownSet({
        label: "Next message (reading)",
        events: readProbe.events.filter((e) => e[0] === "keydown"),
        keydowns: readProbe.keydowns,
        steps: READ_NEXT_STEPS,
        ...readMoves,
      });
    }

    return { list, read };
  } finally {
    await cx.close();
  }
}

async function main() {
  const { thisDir, liveDir } = parseArgs(process.argv.slice(2));
  const limits = JSON.parse(
    fs.readFileSync(path.join(thisDir, ".github/speed-limits.json"), "utf8"),
  );
  const fillSql = fs.readFileSync(
    path.join(import.meta.dirname, "fill-mailbox.sql"),
    "utf8",
  );
  const roundsEnv = Number(process.env.SPEED_FP_ROUNDS ?? "7");
  const roundsPerSet =
    Number.isInteger(roundsEnv) && roundsEnv >= 1 ? roundsEnv : 7;

  const { Pool } = createRequire(path.join(thisDir, "lib/db/package.json"))("pg");
  const { thisDbUrl, liveDbUrl } = await resolveDatabaseUrls(Pool);

  console.log("Pushing schemas to separate local databases...");
  pushSchema(thisDir, thisDbUrl);
  pushSchema(liveDir, liveDbUrl);

  const thisPool = new Pool({ connectionString: thisDbUrl });
  const livePool = new Pool({ connectionString: liveDbUrl });
  const certInfo = makeTempCert();
  let thisServer, liveServer, thisEdge, liveEdge, front, browser;

  try {
    console.log("Seeding local test mailboxes...");
    await seedDatabase(thisPool, fillSql);
    await seedDatabase(livePool, fillSql);

    thisServer = await startAppServer("this", thisDir, thisDbUrl);
    liveServer = await startAppServer("live", liveDir, liveDbUrl);
    thisEdge = await startEdge(thisServer.port);
    liveEdge = await startEdge(liveServer.port);
    front = await startHttpsFront({
      targetPort: thisEdge.port,
      key: certInfo.key,
      cert: certInfo.cert,
    });

    const chromePath = process.env.CHROME_PATH?.trim() || undefined;
    browser = await chromium.launch({
      ...(chromePath ? { executablePath: chromePath } : { channel: "chrome" }),
      args: [
        `--ignore-certificate-errors-spki-list=${certInfo.spki}`,
        "--disable-features=CalculateNativeWinOcclusion",
        `--host-resolver-rules=MAP swift.test 127.0.0.1:${front.port}`,
      ],
    });

    const targets = {
      this: { name: "this", edge: thisEdge, pool: thisPool },
      live: { name: "live", edge: liveEdge, pool: livePool },
    };

    console.log("Warming up both servers...");
    for (let i = 0; i < 2; i++) {
      await measureFirstVisitOnce(browser, front, targets.this);
      await measureFirstVisitOnce(browser, front, targets.live);
    }

    const thisFp = [];
    const liveFp = [];
    const thisMail = [];
    const liveMail = [];
    const runVisitSet = async (setIndex, startRound) => {
      console.log(`First visit set ${setIndex} (${roundsPerSet} alternating rounds):`);
      for (let i = 0; i < roundsPerSet; i++) {
        const roundNum = startRound + i;
        const order = roundNum % 2 === 0 ? ["this", "live"] : ["live", "this"];
        const roundResult = {};
        for (const key of order) {
          roundResult[key] = await measureFirstVisitOnce(browser, front, targets[key]);
        }
        thisFp.push(roundResult.this.fcp);
        liveFp.push(roundResult.live.fcp);
        thisMail.push(roundResult.this.mailAppears);
        liveMail.push(roundResult.live.mailAppears);
        console.log(
          `  round ${roundNum + 1} (${order.join(" then ")}): first paint this=${roundResult.this.fcp} ms, live=${roundResult.live.fcp} ms; mail appears this=${roundResult.this.mailAppears} ms, live=${roundResult.live.mailAppears} ms`,
        );
      }
    };

    const judgeVisits = () => ({
      fpVerdict: judgeFirstPaint({
        thisSamples: thisFp,
        liveSamples: liveFp,
        maxSlowerPercent: limits.firstPaintMaxSlowerPercent,
      }),
      mailVerdict: judgeFirstPaint({
        rule: "Mail appears (slow phone, first visit, 4x CPU)",
        thisSamples: thisMail,
        liveSamples: liveMail,
        maxSlowerPercent: limits.mailAppearsMaxSlowerPercent,
      }),
    });

    await runVisitSet(1, 0);
    let { fpVerdict, mailVerdict } = judgeVisits();
    if (needsSecondSet([fpVerdict, mailVerdict])) {
      console.log(
        `Set 1 was over limit (first paint: ${fpVerdict.actual} vs ${fpVerdict.live}; mail appears: ${mailVerdict.actual} vs ${mailVerdict.live}); running second set...`,
      );
      await runVisitSet(2, roundsPerSet);
      const combined = judgeVisits();
      fpVerdict = keepPassingVerdict(fpVerdict, combined.fpVerdict);
      mailVerdict = keepPassingVerdict(mailVerdict, combined.mailVerdict);
    }
    console.log(`First paint all this ms: [${thisFp.join(", ")}]`);
    console.log(`First paint all live ms: [${liveFp.join(", ")}]`);
    console.log(`Mail appears all this ms: [${thisMail.join(", ")}]`);
    console.log(`Mail appears all live ms: [${liveMail.join(", ")}]`);

    const formatSet = (res) =>
      res ? `p50=${res.p50} ms p95=${res.p95} ms max=${res.max} ms` : "invalid";

    let listCheck = { sets: [], verdict: null };
    let readCheck = { sets: [], verdict: null };
    for (let setNum = 1; setNum <= NEXT_MESSAGE_MAX_SETS; setNum++) {
      const runList = !listCheck.verdict?.pass;
      const runRead = !readCheck.verdict?.pass;
      const { list, read } = await measureNextMessageSet(
        browser,
        front,
        targets.this,
        { runList, runRead },
      );
      if (runList) {
        console.log(`Next message (list) set ${setNum}: ${formatSet(list)}`);
        listCheck = updateNextMessageCheck({
          rule: "Next message in list (median, 4x CPU)",
          ...listCheck,
          nextP50: list ? list.p50 : null,
          limitMs: limits.nextMessageMedianMs,
        });
      }
      if (runRead) {
        console.log(`Next message (reading) set ${setNum}: ${formatSet(read)}`);
        readCheck = updateNextMessageCheck({
          rule: "Next message while reading (median, 4x CPU)",
          ...readCheck,
          nextP50: read ? read.p50 : null,
          limitMs: limits.nextMessageMedianMs,
        });
      }
      if (
        !listCheck.verdict.valid ||
        !readCheck.verdict.valid ||
        (listCheck.verdict.pass && readCheck.verdict.pass)
      ) {
        break;
      }
    }

    const results = [fpVerdict, mailVerdict, listCheck.verdict, readCheck.verdict];
    reportSummary(results);
    if (results.some((r) => !r.pass)) {
      process.exitCode = 1;
    }
  } finally {
    await browser?.close().catch(() => {});
    await front?.close().catch(() => {});
    await thisEdge?.close().catch(() => {});
    await liveEdge?.close().catch(() => {});
    await thisServer?.stop().catch(() => {});
    await liveServer?.stop().catch(() => {});
    await thisPool.end().catch(() => {});
    await livePool.end().catch(() => {});
    fs.rmSync(certInfo.dir, { recursive: true, force: true });
  }
}

await main();
