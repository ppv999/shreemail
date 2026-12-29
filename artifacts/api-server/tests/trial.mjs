// Run only against the development DB. Mount the business routes in an isolated test
// process with fixture identities, not the live app or its authentication middleware.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
if (process.env.NODE_ENV === "production")
  throw new Error("Development test only");
const dir = await mkdtemp(join(tmpdir(), "shreemail-test-"));
const appFile = join(dir, "fixtures.cjs");
await build({
  stdin: {
    contents: `export {default as router} from './src/routes/emails';export {reserve} from './src/lib/quota'; export {pool} from '@workspace/db';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: appFile,
  external: ["pg-native"],
});
const { router, reserve, pool } = createRequire(import.meta.url)(appFile);
const a = "fixture-" + randomUUID(),
  b = "fixture-" + randomUUID();
for (const id of [a, b])
  await pool.query(
    "insert into people(id,email,name,proven) values($1,$1,'',false)",
    [id],
  );
async function call(owner, method, path, params = {}, body = {}, query = {}) {
  const layer = router.stack.find(
    (l) => l.route?.path === path && l.route.methods[method],
  );
  const res = {
    locals: { owner },
    code: 200,
    json(data) {
      this.data = data;
    },
    status(n) {
      this.code = n;
      return this;
    },
    sendStatus(n) {
      this.code = n;
    },
  };
  await layer.route.stack[0].handle({ params, body, query }, res);
  return res;
}
const list = (owner, q) =>
  call(owner, "get", "/emails", {}, {}, { view: "all", q, format: "compact" });
try {
  const first = await Promise.all([list(a), list(a), list(b)]);
  assert.equal(first[0].data.length, 8);
  assert.equal(first[1].data.length, 8);
  assert.ok(
    first[2].data.every(
      (r) => !first[0].data.some((other) => other.id === r.id),
    ),
  );
  const created = await call(
    a,
    "post",
    "/emails",
    {},
    { toEmail: "recipient@example.com", body: "sample only", subject: a },
  );
  assert.equal(created.code, 201);
  const id = created.data.id;
  assert.equal((await list(b, a)).data.length, 0);
  assert.equal((await list(a, a)).data.length, 1);
  assert.equal(
    (await call(a, "patch", "/emails/:id", { id }, { starred: true })).data
      .starred,
    true,
  );
  assert.equal((await call(b, "get", "/emails/:id", { id })).code, 404);
  assert.equal(
    (await call(b, "patch", "/emails/:id", { id }, { starred: false })).code,
    404,
  );
  assert.equal((await call(a, "get", "/emails/summary")).data.starredCount, 1);
  assert.equal((await call(b, "get", "/emails/summary")).data.starredCount, 0);
  assert.equal((await call(b, "delete", "/trial")).code, 204);
  assert.equal((await list(a)).data.length, 9);
  assert.equal((await list(b)).data.length, 8);
  const quota = await Promise.all(
    Array.from({ length: 10 }, () => reserve(a, 3, 60)),
  );
  assert.equal(quota.filter(Boolean).length, 3);
  console.log(
    "PASS: concurrent starter mail, owner-scoped reads, search, writes, counts, reset and atomic quotas",
  );
} finally {
  await pool.query("delete from people where id in ($1,$2)", [a, b]);
  await pool.query("delete from trial_usage where key in ($1,$2)", [
    a,
    "send:" + a,
  ]);
  await pool.end();
  await rm(dir, { recursive: true });
}
