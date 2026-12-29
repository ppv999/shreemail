import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  customFetch,
  setSession,
} from "../../../lib/api-client-react/src/custom-fetch.ts";
import { early, firstRequest } from "../src/lib/early.ts";

const url = firstRequest["/gmail"];
const real = { fetch: globalThis.fetch, now: performance.now };
const ask = (answer, who = "7") => {
  globalThis.early = { who, url, answer };
};
afterEach(() => {
  globalThis.fetch = real.fetch;
  performance.now = real.now;
  delete globalThis.early;
});

test("the answer asked for ahead is used once, and only for its own address", async () => {
  performance.now = () => 1000;
  ask(Promise.resolve("ahead"));
  assert.equal(early(firstRequest["/inbox"], "7"), undefined);
  assert.equal(await early(url, "7"), "ahead");
  assert.equal(early(url, "7"), undefined);
});
test("somebody else's answer, or an old one, is never used", () => {
  performance.now = () => 1000;
  ask(Promise.resolve("theirs"), "8");
  assert.equal(early(url, "7"), undefined);
  assert.equal(globalThis.early, undefined);
  ask(Promise.resolve("old"));
  performance.now = () => 31_000;
  assert.equal(early(url, "7"), undefined);
});
test("a request that got lost ahead is sent again, but never for somebody else", async () => {
  performance.now = () => 1000;
  let signedIn = "7";
  const sent = [];
  globalThis.fetch = async (asked) => {
    sent.push(asked);
    return Response.json({ of: signedIn });
  };
  let ended = 0;
  setSession({
    current: () => signedIn === "7",
    ended: () => ended++,
    asked: (asked) => early(asked, "7"),
  });
  const lost = () => {
    let lose;
    ask(new Promise((_, no) => (lose = () => no(Error("offline")))));
    return () => lose();
  };
  let lose = lost();
  let answer = customFetch(url);
  await new Promise(setImmediate);
  lose();
  assert.deepEqual(await answer, { of: "7" });
  assert.deepEqual(sent, [url]);

  lose = lost();
  answer = customFetch(url);
  await new Promise(setImmediate);
  signedIn = "8";
  lose();
  await assert.rejects(answer, { status: 401 });
  assert.equal(sent.length, 1);
  assert.equal(ended, 1);
});
