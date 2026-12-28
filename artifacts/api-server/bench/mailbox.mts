import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { pool } from "@workspace/db";
import router from "../src/routes/emails";
import type { AddressInfo } from "node:net";
import type { MailPage } from "@workspace/api-zod";

// Refuse to seed anything except the disposable socket-only cluster.
const socket = process.argv[2];
assert(socket && socket.startsWith("/tmp/"));
const {
  rows: [server],
} = await pool.query(
  `select current_setting('data_directory') as dir, inet_server_addr() as addr`,
);
assert.equal(server.dir, socket + "/db");
assert.equal(server.addr, null);
await pool.query(`insert into people (id,email,name,proven)
 select id, id||'@example.test', '', false from unnest(array['benchmark','separate']) id`);
await pool.query(`insert into emails (owner_id,id,from_name,from_email,to_email,subject,body,received_at,category)
 select 'benchmark',n,'Sender','sender@example.test','me@example.test','Subject '||n,
 repeat('body ',220)||case when n%200=0 then 'needle' else '' end,
 now() - (n/7)*interval '1 second',case when n%3=0 then 'other' else 'important' end
 from generate_series(1,50000) n; analyze emails`);
await pool.query(
  `insert into emails(owner_id,id,from_name,from_email,to_email,subject,body) values ('separate',50001,'Other','other@example.test','me@example.test','Private','needle')`,
);
const app = express()
  .use((_req, res, next) => {
    res.locals.owner = "benchmark";
    next();
  })
  .use(router)
  .listen(0, "127.0.0.1");
await once(app, "listening");
try {
  const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/emails`;
  async function fetchPage(params: Record<string, string>, label: string) {
    const start = performance.now();
    const response = await fetch(
      base + "/snapshot?" + new URLSearchParams(params),
    );
    assert.equal(response.status, 200);
    const raw = await response.text();
    const page: MailPage = JSON.parse(raw);
    console.info(
      label,
      (performance.now() - start).toFixed(1) + " ms",
      Buffer.byteLength(raw) + " bytes",
      page.rows.length + " rows",
    );
    return page;
  }
  const split = { view: "inbox", category: "important" };
  const first = await fetchPage(split, "initial");
  assert.equal(first.total, 33334);
  assert.equal(first.summary.otherCount, 16666);
  assert.equal(first.summary.inboxUnread, 50000);
  assert.equal(first.rows.length, 100);
  assert(first.rows.every((e) => e.truncated));
  const start = performance.now();
  const legacy = await (await fetch(base + "?view=all&format=compact")).text();
  assert.equal(JSON.parse(legacy).length, 50000);
  console.info(
    "legacy compact",
    (performance.now() - start).toFixed(1) + " ms",
    Buffer.byteLength(legacy) + " bytes",
  );
  const second = await fetchPage({ ...split, cursor: first.cursor! }, "next");
  const expected = Array.from({ length: 310 }, (_, i) => i + 1)
    .filter((n) => n % 3)
    .sort((a, b) => Math.floor(a / 7) - Math.floor(b / 7) || b - a);
  assert.deepEqual(
    [...first.rows, ...second.rows].map((e) => e.id),
    expected.slice(0, 200),
  );
  const delta = { ...split, cursor: second.cursor!, since: first.sync };
  await pool.query(`update emails set starred=true where id=50001`);
  const idle = await fetchPage(delta, "idle sync");
  assert.equal(idle.rows.length + idle.removed.length, 0);
  await pool.query(
    `update emails set folder='trash' where id=1; update emails set starred=true where id=2`,
  );
  const changes = await fetchPage(delta, "changed sync");
  assert.deepEqual(changes.removed, [1]);
  assert.equal(changes.rows[0]?.starred, true);
  assert.equal(changes.summary.importantCount, 33333);
  const search = { view: "all", q: "needle" };
  const matches = await fetchPage(search, "body search");
  assert.equal(matches.total, 250);
  const more = await fetchPage(
    { ...search, cursor: matches.cursor! },
    "search continuation",
  );
  assert.equal(more.rows[0]?.id, 20200);
  await pool.query(`update emails set read=true where id<=160`);
  const bulk = await fetchPage(
    { ...search, since: matches.sync },
    "bulk changes",
  );
  assert(bulk.moreChanges);
  const rest = await fetchPage(
    { ...search, since: matches.sync, afterId: String(bulk.moreChanges) },
    "bulk continuation",
  );
  assert.equal(rest.removed.length, 60);
  const side = await fetchPage(
    {
      view: "all",
      context: JSON.stringify({ address: "sender@example.test", ids: [49999] }),
    },
    "sidebar",
  );
  assert.equal(side.rows.length, 7);
  const vip = await fetchPage(
    { ...split, senders: JSON.stringify(["sender@example.test"]) },
    "VIP",
  );
  assert.equal(vip.total, 33333);
  const writer = await pool.connect();
  await writer.query("begin");
  await writer.query(`update emails set starred=true where id=4`);
  const beforeCommit = await fetchPage(split, "concurrent snapshot");
  await writer.query("commit");
  writer.release();
  const late = await fetchPage(
    { ...split, since: beforeCommit.sync, cursor: beforeCommit.cursor! },
    "late commit",
  );
  assert(late.rows.some((row) => row.id === 4 && row.starred));
  await pool.query(
    `update emails set snoozed_until=now()+interval '1 hour' where id between 2 and 121`,
  );
  const reminders = await fetchPage({ view: "snoozed" }, "reminders");
  const upcoming = await fetchPage(
    { view: "snoozed", cursor: reminders.cursor! },
    "reminders continuation",
  );
  assert.equal(
    new Set([...reminders.rows, ...upcoming.rows].map((e) => e.id)).size,
    120,
  );
  await pool.query(
    `update emails set snoozed_until=now()+interval '300 milliseconds' where id=49999`,
  );
  const sleeping = await fetchPage(split, "before wake");
  await pool.query(`select pg_sleep(0.35)`);
  const returned = await fetchPage(
    { ...split, since: sleeping.sync, cursor: sleeping.cursor! },
    "timer-only change",
  );
  assert.equal(returned.rows[0]?.id, 49999);
  assert.equal(returned.total, sleeping.total + 1);
} finally {
  app.close();
  await pool.end();
}
