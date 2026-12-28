import { act, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { getGmail } from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AccountControls } from "@/account";
import App from "@/App";
import { part } from "@/lib/part";
import { hold } from "@/lib/unsent";
import "@/pages/gmail";
import "@/pages/notices";
import { fakeGmail } from "./fake-gmail.mjs";

// The whole app with its real routes, so nothing written gets lost between
// them. Only Clerk, our server's answer about Gmail and Gmail are played.
const clerk = vi.hoisted(() => ({ now: {}, listeners: new Set() }));
vi.mock("@clerk/react", async () => {
  const { useSyncExternalStore } = await import("react");
  const listen = (tell) => {
    clerk.listeners.add(tell);
    return () => clerk.listeners.delete(tell);
  };
  const use = () => useSyncExternalStore(listen, () => clerk.now);
  return {
    ClerkProvider: ({ children }) => children,
    SignIn: () => "Sign-in form",
    SignUp: () => null,
    UserProfile: () => "Account form",
    useAuth: () => ({ isLoaded: use().known, userId: use().userId }),
    useClerk: () => ({ loaded: use().loaded, signOut: async () => {} }),
    useUser: () => ({ user: { id: use().userId } }),
  };
});
const forms = vi.hoisted(() => ({ loaded: true }));
vi.mock("@/lib/session", () => ({
  clerkKey: "pk_test",
  clerkProxy: undefined,
  initialState: undefined,
  get formsLoaded() {
    return forms.loaded;
  },
  sessionReady() {},
}));
vi.mock("@workspace/api-client-react", async (original) => ({
  ...(await original()),
  getGmail: vi.fn(),
}));

let root, gmail;
const $ = (selector) => document.querySelector(selector);
const button = (text) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === text);
const status = () =>
  [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent);
const sent = () => [...gmail.box.values()].filter((m) => m.raw);
const written = () => $('textarea[aria-label="Message"]')?.value;
/** Called when the page starts again. jsdom cannot, and says so instead. */
const restarts = vi.fn();
jsdom.virtualConsole.on("jsdomError", ({ message }) => {
  if (message.includes("navigation")) restarts();
});
/** Whether the browser would ask before it closes the page. */
const asks = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};
async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 12; i++)
      await new Promise((resolve) => setImmediate(resolve));
  });
}
/** Clerk has news about the person or about itself. */
function hear(news) {
  clerk.now = { ...clerk.now, ...news };
  clerk.listeners.forEach((tell) => tell());
}
async function go(path) {
  act(() => history.pushState(null, "", path));
  await tick();
}
async function open(path) {
  history.replaceState(null, "", path);
  await act(async () => root.render(<App />));
  await tick();
}
async function write(words) {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "c", bubbles: true }),
    );
  });
  for (const [selector, value] of [
    ['[aria-label="To"]', "alex@example.invalid"],
    ['[aria-label="Subject"]', "Plan"],
    ['textarea[aria-label="Message"]', words],
  ])
    act(() => {
      const field = $(selector);
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        "value",
      ).set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
    ],
    now: new Date(2026, 6, 14, 12),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  hear({ known: true, loaded: true, userId: "user_1" });
  forms.loaded = true;
  restarts.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem("shreemail.panel", "hidden");
  localStorage.setItem("shreemail.gmail", "user_1 modify");
  gmail = fakeGmail();
  gmail.add({ id: "m0" });
  vi.stubGlobal("fetch", vi.fn(gmail.fetch));
  getGmail.mockReset().mockResolvedValue({
    available: true,
    linked: true,
    access: "modify",
    address: "me@example.invalid",
    token: "good",
    seconds: 3600,
  });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot($("#root"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a message on its way is sent from every page, also from public ones", async () => {
  await open("/gmail");
  await write("Tomorrow at ten.");
  await act(async () => $("form textarea").form.requestSubmit());
  await go("/notices");
  expect($("h1").textContent).toBe("Privacy policy and terms");
  expect($('[aria-label="Outbox"]').textContent).toContain("Plan");
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect($('[aria-label="Outbox"]')).toBeNull();
});

test("what is half written is still there after a look at another page", async () => {
  await open("/gmail");
  await write("Tomorrow at");
  await go("/notices");
  expect(written()).toBeUndefined();
  await go("/gmail");
  expect(written()).toBe("Tomorrow at");
  expect(document.title).toBe("Gmail · ShreeMail");
});

test("a sign-in service that is late never takes the page away", async () => {
  hear({ loaded: false });
  await open("/gmail");
  await write("Tomorrow at");
  await tick(10_000);
  // One bar below the page, nothing in its place.
  const late = status().filter((text) => text.includes("Could not load"));
  expect(late).toEqual(["Could not load sign-in.Try again"]);
  expect(button("Try again")).toBeDefined();
  expect(written()).toBe("Tomorrow at");
  // It goes by itself once the service is there.
  act(() => hear({ loaded: true }));
  expect(status().join()).not.toContain("Could not load sign-in.");
  expect(written()).toBe("Tomorrow at");
});

test("starting the page again asks first when something is unsent", async () => {
  hear({ loaded: false });
  await open("/gmail");
  await write("Tomorrow at");
  await tick(10_000);
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await act(async () => button("Try again").click());
  expect(ask).toHaveBeenCalledOnce();
  expect(restarts).not.toHaveBeenCalled();
  expect(written()).toBe("Tomorrow at");
  expect(asks()).toBe(true);
  ask.mockReturnValue(true);
  await act(async () => button("Try again").click());
  expect(restarts).toHaveBeenCalledOnce();
  // One question is enough.
  expect(asks()).toBe(false);
});

test("the account page waits for what is unsent", async () => {
  // Mail opened first, so Clerk's forms were left out.
  forms.loaded = false;
  await open("/gmail");
  await write("Tomorrow at ten.");
  await go("/account");
  expect(status().join()).toContain("unsent Gmail message");
  await act(async () => $('[role="status"] a').click());
  await tick();
  expect(written()).toBe("Tomorrow at ten.");
  await act(async () => $("form textarea").form.requestSubmit());
  await go("/account");
  expect(restarts).not.toHaveBeenCalled();
  // Sent, so nothing can be lost any more.
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(restarts).toHaveBeenCalledOnce();
});

test("without a known person the same problem fills the page", async () => {
  hear({ known: false, loaded: false, userId: undefined });
  await open("/gmail");
  expect(status()).toEqual(["Opening ShreeMail…"]);
  await tick(10_000);
  expect(status()).toEqual(["Could not load sign-in.Try again"]);
});

test("signing out ends the mailbox at once", async () => {
  await open("/gmail");
  expect($("#gmail-m0")).not.toBeNull();
  act(() => hear({ userId: null }));
  expect($("#gmail-m0")).toBeNull();
  expect(location.pathname).toBe("/sign-in");
});

test("nobody signs out or resets while something is unsent", async () => {
  const who = {};
  await act(async () => root.render(<AccountControls />));
  expect(button("Sign out").disabled).toBe(false);
  act(() => hold(who, true));
  expect(button("Sign out").disabled).toBe(true);
  expect(button("Reset trial inbox").disabled).toBe(true);
  expect($("section").textContent).toContain("still unsent");
  act(() => hold(who, false));
  expect(button("Sign out").disabled).toBe(false);
  expect($("section").textContent).not.toContain("still unsent");
});

test("a screen a release took away starts the page again once, never over something unsent", async () => {
  const mark = () => sessionStorage.getItem("shreemail.reloaded");
  const gone = () => Promise.reject(Error("Failed to fetch"));
  const show = async (props) => {
    const Screen = part(gone);
    await act(async () =>
      root.render(
        <Suspense key={Math.random()} fallback="Opening…">
          <Screen {...props} />
        </Suspense>,
      ),
    );
    await tick();
  };
  const who = {};
  act(() => hold(who, true));
  await show();
  expect(mark()).toBeNull();
  expect($('[role="alert"]').textContent).toContain("did not load");
  act(() => hold(who, false));
  expect(restarts).not.toHaveBeenCalled();
  await show();
  expect(restarts).toHaveBeenCalledOnce();
  expect(mark()).toBe(String(Date.now()));
  expect($("#root").textContent).toBe("Opening…");
  // Straight after that, trying again is up to the person.
  await tick(5000);
  await show();
  expect($('[role="alert"]').textContent).toContain("did not load");
  // Behind another screen it says nothing.
  await show({ active: false });
  expect($("#root").textContent).toBe("");
});
