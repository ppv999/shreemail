import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../src/sw.js", import.meta.url), "utf8");
const day = 86_400_000;
const hash = (text) => createHash("sha256").update(text).digest("hex");

/** One browser: its kept files outlive every release that is started in it. */
function browser() {
  const kept = new Map();
  const store = (name) => {
    if (!kept.has(name)) kept.set(name, new Map());
    const files = kept.get(name);
    const key = (asked) =>
      new URL(asked.url ?? asked, "https://mail.test").pathname;
    return {
      put: async (asked, answer) => void files.set(key(asked), answer),
      match: async (asked) => files.get(key(asked))?.clone(),
      async addAll(list) {
        for (const file of list) {
          const answer = await me.server(file);
          if (!answer.ok) throw new Error("Missing " + file);
          files.set(key(file), answer);
        }
      },
    };
  };
  const me = {
    kept,
    now: Date.now(),
    updates: 0,
    server: async () => new Response("", { status: 404 }),
    start(page, files, chrome = true) {
      const on = {};
      const values = {
        BASE: "/",
        FILES: files,
        PAGES: ["/", "/gmail"],
        VERSION: hash(page),
        RELEASE: hash(page),
      };
      const self = {
        addEventListener: (kind, act) => (on[kind] = act),
        skipWaiting: async () => {},
        registration: { update: async () => void me.updates++ },
      };
      vm.runInNewContext(
        source.replace(/\b(BASE|FILES|PAGES|VERSION|RELEASE)\b/g, (key) =>
          JSON.stringify(values[key]),
        ),
        {
          self,
          caches: {
            open: async (name) => store(name),
            has: async (name) => kept.has(name),
            keys: async () => [...kept.keys()],
            delete: async (name) => kept.delete(name),
            async match(asked) {
              for (const name of kept.keys()) {
                const found = await store(name).match(asked);
                if (found) return found;
              }
            },
          },
          fetch: (asked) => me.server(asked.url ?? asked),
          Date: { now: () => me.now },
          crypto: webcrypto,
          location: { origin: "https://mail.test" },
          Response,
          Request: { prototype: chrome ? { isReloadNavigation: 0 } : {} },
          URL,
        },
      );
      const send = async (kind, more = {}) => {
        const waits = [];
        let answer;
        on[kind]({
          ...more,
          waitUntil: (wait) => waits.push(wait),
          respondWith: (given) => (answer = given),
        });
        const given = await answer;
        await Promise.all(waits);
        return given && given.text();
      };
      return {
        install: () => send("install"),
        activate: () => send("activate"),
        get: (path, more) =>
          send("fetch", {
            request: {
              method: "GET",
              mode: "cors",
              url: new URL(path, "https://mail.test").href,
              ...more,
            },
          }),
      };
    },
  };
  return me;
}
const visit = { mode: "navigate" };
const answers =
  (page, files = {}) =>
  async (asked) => {
    const path = new URL(asked, "https://mail.test").pathname;
    if (path in files) return new Response(files[path]);
    return path.startsWith("/assets/")
      ? new Response("", { status: 404 })
      : new Response(page);
  };

test("the app opens from the browser; mail, sign-in and the policy do not", async () => {
  const b = browser();
  b.server = answers("one", { "/assets/a.js": "a" });
  const app = b.start("one", ["/assets/a.js"]);
  await app.install();
  b.server = async () => new Response("server");
  assert.equal(await app.get("/gmail?x=1", visit), "one");
  assert.equal(await app.get("/assets/a.js"), "a");
  assert.equal(await app.get("/assets/b.js"), "server");
  for (const path of ["/notices", "/api/sign-in", "/connect/1"])
    assert.equal(await app.get(path, visit), undefined);
  for (const path of ["/api/gmail", "https://gmail.googleapis.com/x"])
    assert.equal(await app.get(path), undefined);
  assert.equal(
    await app.get("/gmail", { ...visit, method: "POST" }),
    undefined,
  );
});
test("a reload asks the server, and works without it", async () => {
  const b = browser();
  b.server = answers("one");
  const app = b.start("one", []);
  await app.install();
  const reload = { ...visit, isReloadNavigation: true };
  b.server = answers("two");
  assert.equal(await app.get("/", reload), "two");
  b.server = () => Promise.reject(new Error("offline"));
  assert.equal(await app.get("/", reload), "one");
});
test("half a release is not kept, and the one before stays", async () => {
  const b = browser();
  b.server = answers("one");
  await b.start("one", []).install();
  const next = b.start("two", ["/assets/b.js"]);
  await assert.rejects(next.install());
  b.server = answers("two");
  await assert.rejects(next.install());
  assert.equal(b.kept.size, 1);
});
test("open tabs keep the files of the release before, older ones go", async () => {
  const b = browser();
  for (const page of ["one", "two", "three"]) {
    b.now += 1000;
    const file = `/assets/${page}.js`;
    b.server = answers(page, { [file]: page });
    const app = b.start(page, [file]);
    await app.install();
    await app.activate();
  }
  b.server = answers("three");
  const app = b.start("three", []);
  assert.equal(await app.get("/assets/two.js"), "two");
  assert.equal(await app.get("/assets/one.js"), "");
  assert.equal(b.kept.size, 2);
});
test("what was not checked for a week is not opened without asking", async () => {
  const b = browser();
  b.server = answers("one");
  const app = b.start("one", []);
  await app.install();
  b.server = answers("two");
  b.now += 2 * day;
  assert.equal(await app.get("/", visit), "one");
  assert.equal(b.updates, 1);
  await app.get("/", visit);
  assert.equal(b.updates, 1);
  b.now += 8 * day;
  assert.equal(await app.get("/", visit), "two");
  b.server = () => Promise.reject(new Error("offline"));
  b.now += 8 * day;
  assert.equal(await app.get("/", visit), "one");
});
test("after a rollback the release before is the one last used", async () => {
  const b = browser();
  for (const page of ["one", "two", "one", "three"]) {
    b.now += 1000;
    b.server = answers(page);
    const app = b.start(page, []);
    await app.install();
    await app.activate();
  }
  assert.deepEqual(
    [...b.kept.keys()].sort(),
    ["one", "three"].map((page) => "shreemail-app-" + hash(page)).sort(),
  );
});
test("a browser that does not tell of reloads asks the server for the page", async () => {
  const b = browser();
  b.server = answers("one", { "/assets/a.js": "a" });
  const app = b.start("one", ["/assets/a.js"], false);
  await app.install();
  b.server = answers("two");
  assert.equal(await app.get("/", visit), "two");
  assert.equal(await app.get("/assets/a.js"), "a");
  b.server = () => Promise.reject(new Error("offline"));
  assert.equal(await app.get("/", visit), "one");
});
