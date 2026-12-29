import { act, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getAccount } from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AccountControls } from "@/components/mail/account-controls";
import App from "@/App";
import { part } from "@/lib/part";
import { hold } from "@/lib/unsent";
import "@/pages/account";
import "@/pages/admin";
import "@/pages/demo";
import "@/pages/gmail";
import "@/pages/mail";
import "@/pages/notices";
import "@/pages/sign-in";
import "@/pages/welcome";
import { fakeGmail } from "./fake-gmail.mjs";

// The whole app with its real routes, so nothing written gets lost between
// them. Only the two servers are played: ShreeMail's own answers here, and
// Gmail by a stand-in. Who is signed in is what the cookie says.
const link = {
  available: true,
  linked: true,
  access: "modify",
  address: "me@example.invalid",
  token: "good",
  seconds: 3600,
};
const account = {
  email: "me@example.invalid",
  name: "Mia Example",
  joined: "2026-07-01T09:00:00.000Z",
  admin: false,
};
let root, gmail, server, asked;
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
/** The cookie the server sets beside the session. */
const cookie = (owner) => {
  document.cookie = owner ? "person=" + owner : "person=; max-age=0";
};
/** Another tab signs out or in, and this one is looked at again. */
function sign(owner) {
  cookie(owner);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
}
/** ShreeMail's own server, as far as a test needs it. */
async function answer(input, init = {}) {
  const url = String(input);
  if (!url.startsWith("/api/")) return gmail.fetch(input, init);
  const key = `${init.method ?? "GET"} ${url}`;
  asked.push([key, init.body && JSON.parse(init.body)]);
  const found = server[key];
  const [code, body] = Array.isArray(found) ? found : [200, found];
  return body
    ? Response.json(body, { status: code })
    : new Response(null, { status: found === undefined ? 404 : code });
}
const calls = (key) => asked.filter(([name]) => name === key).length;
async function go(path) {
  act(() => history.pushState(null, "", path));
  // Once for the page, once for what it asks the server.
  await tick();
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
  sign("1001");
  restarts.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem("shreemail.panel", "hidden");
  localStorage.setItem("shreemail.gmail", "1001 modify");
  gmail = fakeGmail();
  gmail.add({ id: "m0" });
  asked = [];
  server = {
    "GET /api/gmail": link,
    "GET /api/account": account,
    "POST /api/account/time": [204],
    "POST /api/sign-out": [204],
    "DELETE /api/account": [204],
    "GET /api/admin": [403, { error: "This page is for admins." }],
  };
  vi.stubGlobal("fetch", vi.fn(answer));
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
  expect($("h1").textContent.trim()).toBe("Privacy policy and terms");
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

test("a session that has ended never takes away what is unsent", async () => {
  await open("/gmail");
  await write("Tomorrow at");
  sign();
  // One bar below the page, nothing in its place.
  expect(status().join()).toContain("You are signed out.");
  expect(written()).toBe("Tomorrow at");
  // Signed in again in another tab: it goes on as if nothing had happened.
  sign("1001");
  expect(status().join()).not.toContain("You are signed out.");
  expect(written()).toBe("Tomorrow at");
});

test("starting the page again asks first when something is unsent", async () => {
  await open("/gmail");
  await write("Tomorrow at");
  sign();
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await act(async () => button("Sign in").click());
  expect(ask).toHaveBeenCalledOnce();
  expect(restarts).not.toHaveBeenCalled();
  expect(written()).toBe("Tomorrow at");
  expect(asks()).toBe(true);
  ask.mockReturnValue(true);
  await act(async () => button("Sign in").click());
  expect(restarts).toHaveBeenCalledOnce();
  // One question is enough.
  expect(asks()).toBe(false);
});

test("signed out while a message waits: it still goes, and then the page is left", async () => {
  await open("/gmail");
  await write("Tomorrow at ten.");
  await act(async () => $("form textarea").form.requestSubmit());
  sign();
  expect(location.pathname).toBe("/gmail");
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(location.pathname).toBe("/sign-in");
  expect($("#gmail-m0")).toBeNull();
});

test("signed out before Send is pressed: the message goes all the same", async () => {
  await open("/gmail");
  await write("Tomorrow at ten.");
  sign();
  expect(written()).toBe("Tomorrow at ten.");
  await act(async () => $("form textarea").form.requestSubmit());
  await tick();
  expect(location.pathname).toBe("/gmail");
  expect(status().join()).toContain("Sending");
  expect(asks()).toBe(true);
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(location.pathname).toBe("/sign-in");
});

test("signing out ends the mailbox at once, in every tab", async () => {
  await open("/gmail");
  expect($("#gmail-m0")).not.toBeNull();
  await act(async () => $('header [aria-label="Settings"]').click());
  await act(async () => $("#settings-tab-account").click());
  await act(async () => button("Sign out").click());
  await tick();
  expect(asked.at(-1)).toEqual(["POST /api/sign-out", { everywhere: false }]);
  expect(localStorage.getItem("shreemail.gmail")).toBeNull();
  // The other tabs hear of it from this.
  expect(localStorage.getItem("shreemail.out")).toBe(String(Date.now()));
  expect(restarts).toHaveBeenCalledOnce();
  // Another tab, or the cookie running out:
  act(() => void window.dispatchEvent(new Event("pageshow")));
  sessionStorage.setItem("shreemail.visits:1001", "[]");
  sign();
  expect($("#gmail-m0")).toBeNull();
  expect(location.pathname).toBe("/sign-in");
  expect(sessionStorage).toHaveLength(0);
});

test("a page drawn for one person never asks in another's name", async () => {
  await open("/gmail");
  await write("Tomorrow at");
  cookie("2002");
  const before = asked.length;
  await act(async () => {
    await expect(getAccount()).rejects.toMatchObject({ status: 401 });
  });
  expect(asked).toHaveLength(before);
  expect(status().join()).toContain("You are signed out.");
  expect(written()).toBe("Tomorrow at");
});

test("a session the server no longer knows leads to the one button", async () => {
  await open("/gmail");
  // The server clears the cookie with its answer.
  server["GET /api/account"] = [401, { error: "Sign in required" }];
  const known = getAccount().catch(() => {});
  cookie();
  await act(async () => known);
  await tick();
  expect(location.pathname).toBe("/sign-in");
  expect($('[data-testid="link-google"]').getAttribute("href")).toBe(
    "/api/sign-in",
  );
});

test("an assistant's request is still there after signing in", async () => {
  const request = "/connect/01234567-89ab-cdef-0123-456789abcdef";
  sign();
  await open(request);
  expect(location.pathname + location.search).toBe("/sign-in?to=" + request);
  expect($('[data-testid="link-google"]').getAttribute("href")).toBe(
    "/api/sign-in?to=" + request,
  );
  sign("1001");
  await tick();
  expect(location.pathname).toBe(request);
  // Only such a request is followed.
  await go("/sign-in?to=//evil.example");
  expect(location.pathname).toBe("/gmail");
});

test("what went wrong at Google is said once", async () => {
  sign();
  await open("/sign-in?problem=refused");
  expect($('[role="alert"]').textContent).toContain("tick the Gmail box");
  expect(location.search).toBe("");
  await go("/demo");
  await go("/sign-in");
  expect($('[role="alert"]')).toBeNull();
});

test("the account page waits for what is unsent", async () => {
  await open("/gmail");
  await write("Tomorrow at ten.");
  await go("/account");
  expect($("main").textContent).toContain("Mia Example");
  expect($("main").textContent).toContain("still unsent");
  const all = ["Sign out", "Sign out on all devices", "Delete account"];
  for (const name of all) expect(button(name).disabled).toBe(true);
  await go("/gmail");
  expect(written()).toBe("Tomorrow at ten.");
  await act(async () => $("form textarea").form.requestSubmit());
  await go("/account");
  // Sent, so nothing can be lost any more.
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  for (const name of all) expect(button(name).disabled).toBe(false);
  await act(async () => button("Sign out on all devices").click());
  await tick();
  expect(asked.at(-1)).toEqual(["POST /api/sign-out", { everywhere: true }]);
});

test("deleting the account asks first and starts afresh", async () => {
  await open("/account");
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await act(async () => button("Delete account").click());
  expect(calls("DELETE /api/account")).toBe(0);
  ask.mockReturnValue(true);
  server["DELETE /api/account"] = [500, { error: "Please try again." }];
  await act(async () => button("Delete account").click());
  await tick();
  expect($('[role="alert"]').textContent).toContain("Could not delete");
  expect(restarts).not.toHaveBeenCalled();
  server["DELETE /api/account"] = [204];
  await act(async () => button("Delete account").click());
  await tick();
  expect(restarts).toHaveBeenCalledOnce();
  expect(localStorage.getItem("shreemail.gmail")).toBeNull();
});

test("the admin page shows who came and for how long, and only to admins", async () => {
  await open("/account");
  expect($('a[href="/admin"]')).toBeNull();
  await go("/admin");
  await tick(5000);
  expect($("h1").textContent).toBe("Not in this pile.");
  act(() => root.unmount());
  root = createRoot($("#root"));
  const person = {
    id: "2002",
    email: "ana@example.invalid",
    name: "",
    joined: "2026-07-10T09:00:00.000Z",
    seen: "2026-07-14T09:30:00.000Z",
    visits: 3,
    seconds: 7260,
    recent: 25,
  };
  server["GET /api/account"] = { ...account, admin: true };
  server["GET /api/admin"] = {
    people: 2,
    joined: 1,
    active: 1,
    seconds: 3900,
    list: [person],
    visits: [{ ...person, id: 7, began: person.seen, seconds: 0 }],
  };
  await open("/account");
  await act(async () => $('a[href="/admin"]').click());
  await tick();
  const text = $("main").textContent;
  for (const words of [
    "1 h 5 min",
    "2 h 1 min",
    "< 1 min",
    "0 min",
    person.email,
  ])
    expect(text).toContain(words);
});

test("time counts only while the app is used, and is told to the server", async () => {
  const told = () =>
    asked
      .filter(([name]) => name === "POST /api/account/time")
      .map(([, { seconds }]) => seconds);
  await open("/gmail");
  await tick(10_000);
  expect(told()).toEqual([10]);
  // Untouched, it stops after two minutes.
  await tick(600_000);
  expect(told()).toEqual([10, 60]);
  act(() => void window.dispatchEvent(new Event("pointerdown")));
  await tick(10_000);
  expect(told()).toEqual([10, 60, 60]);
  // What could not be told is told the next time.
  server["POST /api/account/time"] = [500, {}];
  await tick(60_000);
  server["POST /api/account/time"] = [204];
  act(() => void window.dispatchEvent(new Event("pointerdown")));
  await tick(60_000);
  expect(told().slice(3)).toEqual([60, 65]);
  // Nobody signed in: nothing is counted.
  const before = told().length;
  sign();
  act(() => void window.dispatchEvent(new Event("pointerdown")));
  await tick(120_000);
  expect(told()).toHaveLength(before);
});

test("nobody signs out or resets while something is unsent", async () => {
  const who = {};
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <AccountControls owner="1001" />
      </QueryClientProvider>,
    ),
  );
  await tick();
  expect($("section").textContent).toContain(account.email);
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

test("phone: following links out of Settings or side menu leaves no { layer } entries behind, Back returns in one step, and unsent mail stays safe", async () => {
  // Simulate a phone: coarse pointer and narrow viewport (< 768px).
  vi.stubGlobal("matchMedia", (q) => ({
    matches: q.includes("pointer: coarse"),
    addEventListener() {},
    removeEventListener() {},
  }));
  // Provide trial inbox API responses too.
  server["GET /api/emails?view=inbox&category=important"] = {
    emails: [],
    summary: {
      inboxUnread: 0,
      importantCount: 0,
      otherCount: 0,
      starredCount: 0,
      snoozedCount: 0,
    },
    total: 0,
    hasMore: false,
  };

  // Start at /welcome -> navigate to /gmail so there is a real prior page too.
  history.replaceState(null, "", "/welcome");
  history.pushState(null, "", "/gmail");
  await act(async () => root.render(<App />));
  await tick();
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();

  // Queue a pending send so we verify unsent work is never lost across link navigation.
  await write("Still sending.");
  await act(async () => $("form textarea").form.requestSubmit());
  await tick();
  expect($('[aria-label="Outbox"]')).not.toBeNull();

  const section = (name) =>
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith(name),
    );

  // Open Settings (layer 1) -> Account (layer 2) -> tap Manage account (/account).
  await act(async () => $('header [aria-label="Settings"]').click());
  await tick();
  expect(history.state).toEqual({ layer: 1 });
  await act(async () => section("Account").click());
  await tick();
  expect(history.state).toEqual({ layer: 2 });
  await act(async () => $('a[href="/account"]').click());
  await tick(20);
  expect(location.pathname).toBe("/account");
  expect(history.state).toBeNull();
  // Pending send is still alive on /account!
  expect($('[aria-label="Outbox"]')).not.toBeNull();

  // Back from /account returns directly to /gmail in ONE step (no { layer } entries behind).
  history.back();
  await tick(20);
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();

  // Open Settings -> Account -> tap Privacy policy and terms (/notices), then Back in one step.
  await act(async () => $('header [aria-label="Settings"]').click());
  await tick();
  await act(async () => section("Account").click());
  await tick();
  await act(async () => $('a[href="/notices"]').click());
  await tick(20);
  expect(location.pathname).toBe("/notices");
  expect(history.state).toBeNull();
  history.back();
  await tick(20);
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();

  // Open Settings -> Account -> tap Trial inbox (/inbox), then Back in one step.
  await act(async () => $('header [aria-label="Settings"]').click());
  await tick();
  await act(async () => section("Account").click());
  await tick();
  await act(async () => $('a[href="/inbox"]').click());
  await tick(20);
  expect(location.pathname).toBe("/inbox");
  expect(history.state).toBeNull();

  // From Trial inbox, open side menu Drawer (layer 1) -> tap Notices (/notices), then Back in one step to /inbox.
  await act(async () => $('[data-testid="button-menu"]').click());
  await tick();
  expect(history.state).toEqual({ layer: 1 });
  await act(async () => $('[data-testid="drawer-menu"] a[href="/notices"]').click());
  await tick(20);
  expect(location.pathname).toBe("/notices");
  expect(history.state).toBeNull();
  history.back();
  await tick(20);
  expect(location.pathname).toBe("/inbox");
  expect(history.state).toBeNull();

  // From Trial inbox, open side menu Drawer (layer 1) -> tap Gmail (/gmail), then Back in one step to /inbox.
  await act(async () => $('[data-testid="button-menu"]').click());
  await tick();
  expect(history.state).toEqual({ layer: 1 });
  await act(async () => $('[data-testid="link-add-gmail"]').click());
  await tick(20);
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();
  history.back();
  await tick(20);
  expect(location.pathname).toBe("/inbox");
  expect(history.state).toBeNull();

  // From Trial inbox, Back returns to /gmail in ONE step, and pending send delivers cleanly.
  history.back();
  await tick(20);
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();
  await tick(10_000);
  expect(sent()).toHaveLength(1);
});

/** The page is left, as when a tab is closed, and opened again later. */
async function leaveAndReturn(meanwhile = () => {}) {
  // jsdom stays on the page an earlier test signed out from.
  window.dispatchEvent(new Event("pageshow"));
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  hidden.mockRestore();
  act(() => root.unmount());
  meanwhile();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot($("#root"));
}
const place = "shreemail.inbox";
const shownRows = () =>
  [...document.querySelectorAll('[id^="gmail-m"]')].map((e) => e.id);
/** A server that does not answer about Gmail until it is told to. */
function slowGmail(state = link) {
  let tell;
  const wait = new Promise((done) => (tell = done));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      if (String(input) === "/api/gmail" && !init?.body) {
        await wait;
        server["GET /api/gmail"] = state;
      }
      return answer(input, init);
    }),
  );
  return tell;
}

test("the inbox is there before anybody answered, and then follows Gmail", async () => {
  await open("/gmail");
  await tick();
  expect(shownRows()).toEqual(["gmail-m0"]);
  let tell;
  await leaveAndReturn(() => {
    gmail.add({ id: "m1", date: Date.now() + 1000 });
    tell = slowGmail();
  });
  // Nothing but the list is kept: no key and none of the message's words.
  expect(localStorage.getItem(place)).not.toContain("good");
  expect(localStorage.getItem(place)).toContain("Subject m0");
  await open("/gmail");
  expect(shownRows()).toEqual(["gmail-m0"]);
  expect($("header").textContent).toContain("me@example.invalid");
  tell();
  await tick();
  await tick();
  expect(shownRows()).toEqual(["gmail-m1", "gmail-m0"]);
});
test("the kept inbox of another mailbox goes once the server names this one", async () => {
  await open("/gmail");
  await tick();
  let tell;
  await leaveAndReturn(() => {
    gmail.box.clear();
    gmail.add({ id: "m7" });
    tell = slowGmail({ ...link, address: "other@example.invalid" });
  });
  await open("/gmail");
  expect(shownRows()).toEqual(["gmail-m0"]);
  tell();
  await tick();
  await tick();
  expect(shownRows()).toEqual(["gmail-m7"]);
  expect($("header").textContent).toContain("other@example.invalid");
  expect(localStorage.getItem(place)).toBeNull();
});
test("a message begun in the kept mailbox never goes out from another one", async () => {
  await open("/gmail");
  await tick();
  let tell;
  await leaveAndReturn(() => {
    tell = slowGmail({ ...link, address: "other@example.invalid" });
  });
  await open("/gmail");
  await write("For the first mailbox only");
  tell();
  await tick();
  await tick();
  expect(document.body.textContent).toContain("Gmail session ended");
  expect($('[aria-label="Unsaved draft"]').value).toContain(
    "For the first mailbox only",
  );
  expect(sent()).toEqual([]);
  expect(localStorage.getItem(place)).toBeNull();
});
test("an answer opened but not begun closes when the mailbox is another one", async () => {
  await open("/gmail");
  await tick();
  let tell;
  await leaveAndReturn(() => {
    tell = slowGmail({ ...link, address: "other@example.invalid" });
  });
  await open("/gmail");
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "c", bubbles: true }),
    );
  });
  expect($('textarea[aria-label="Message"]')).not.toBeNull();
  tell();
  await tick();
  await tick();
  expect($('textarea[aria-label="Message"]')).toBeNull();
  expect($("header").textContent).toContain("other@example.invalid");
});
test("a mailbox unlinked in another tab is not written back by this one", async () => {
  await open("/gmail");
  await tick();
  // The other tab unlinks it, then links another mailbox.
  localStorage.setItem("shreemail.gmail", "1001 none");
  act(() => void window.dispatchEvent(new Event("storage")));
  localStorage.setItem("shreemail.gmail", "1001 modify");
  act(() => void window.dispatchEvent(new Event("storage")));
  await leaveAndReturn();
  expect(localStorage.getItem(place)).toBeNull();
});
test("after a first load that failed, older mail still follows the fresh list", async () => {
  for (let i = 1; i < 60; i++) gmail.add({ id: "m" + i, date: 9e11 - i });
  await open("/gmail");
  await tick();
  await leaveAndReturn(() => {
    gmail.add({ id: "m99", date: Date.now() + 1000 });
    gmail.refuse = () => 400;
  });
  await open("/gmail");
  await tick();
  expect(shownRows()[0]).toBe("gmail-m0");
  gmail.refuse = () => undefined;
  await act(async () => $('[aria-label="Refresh"]').click());
  await tick();
  await tick();
  expect(shownRows()[0]).toBe("gmail-m99");
  const before = gmail.asked.length;
  for (let i = 0; i < 45; i++)
    act(
      () =>
        void document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "j", bubbles: true }),
        ),
    );
  await tick(100);
  expect(
    gmail.asked.slice(before).some(({ url }) => url.search.includes("pageToken")),
  ).toBe(true);
});
test("signing out, another person and a week each end the kept inbox", async () => {
  await open("/gmail");
  await tick();
  await leaveAndReturn();
  const kept = localStorage.getItem(place);
  expect(kept).not.toBeNull();
  // Somebody else signs in here.
  sign("1002");
  expect(localStorage.getItem(place)).toBeNull();
  sign("1001");
  // More than a week later.
  localStorage.setItem(place, kept);
  vi.setSystemTime(Date.now() + 8 * 24 * 60 * 60 * 1000);
  const tell = slowGmail();
  await open("/gmail");
  expect(shownRows()).toEqual([]);
  expect(localStorage.getItem(place)).toBeNull();
  tell();
  await tick();
  await tick();
  // Signed out in another tab: closing this one writes nothing back.
  cookie();
  await leaveAndReturn();
  expect(localStorage.getItem(place)).toBeNull();
});
test("a damaged entry is thrown away and the inbox opens as always", async () => {
  for (const bad of ["{", "null", '{"owner":"1001","rows":[{}]}']) {
    localStorage.setItem(place, bad);
    await open("/gmail");
    await tick();
    expect(shownRows()).toEqual(["gmail-m0"]);
    await leaveAndReturn(() => localStorage.removeItem(place));
  }
});
