import { afterEach, beforeEach, expect, test, vi } from "vitest";

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout"],
  });
  history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("back.ts loaded alone and first still wraps history.pushState after wouter", async () => {
  // Load back.ts alone and first, before wouter is ever imported in this environment.
  await import("@/lib/back");

  const pushed = [];
  const onPush = () => pushed.push([location.pathname, history.state]);
  window.addEventListener("pushState", onPush);

  // Even before any caller imports wouter, back.ts already ensured wouter patched history first.
  history.pushState(null, "", "/welcome");
  expect(pushed).toEqual([["/welcome", null]]);

  // Importing wouter afterwards must not wrap outside back.ts.
  const { navigate } = await import("wouter/use-browser-location");
  history.pushState(null, "", "/gmail");
  history.pushState({ layer: 1 }, "", "/gmail");
  history.pushState({ layer: 2 }, "", "/gmail");
  pushed.length = 0;

  navigate("/account");
  // If back.ts had wrapped before wouter, wouter's outer wrapper would fire
  // pushState immediately while location is still /gmail.
  expect(pushed).toEqual([]);

  await vi.advanceTimersByTimeAsync(20);
  expect(location.pathname).toBe("/account");
  expect(history.state).toBeNull();
  expect(pushed).toEqual([["/account", null]]);

  history.back();
  await vi.advanceTimersByTimeAsync(20);
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();

  window.removeEventListener("pushState", onPush);
});
