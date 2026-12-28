import { act, Profiler } from "react";
import { createRoot } from "react-dom/client";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import {
  assistMail,
  changeGmail,
  configureAI,
  getAISettings,
  getGmail,
} from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import GmailPage from "@/pages/gmail";
import { fakeGmail } from "./fake-gmail.mjs";

// The real page, inbox and Gmail client together. Only the two servers they
// talk to are played: ShreeMail's own answers here, and Gmail by a stand-in.
vi.mock("@/lib/session", () => ({ leave: vi.fn(async () => {}) }));
vi.mock("@workspace/api-client-react", async (original) => ({
  ...(await original()),
  getGmail: vi.fn(),
  changeGmail: vi.fn(),
  getAISettings: vi.fn(),
  configureAI: vi.fn(),
  assistMail: vi.fn(),
}));

let root, gmail, draws, height, resized;
const $ = (selector) => document.querySelector(selector);
const button = (text) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === text);
const rows = () =>
  [...document.querySelectorAll("button[id^='gmail-']")].map((b) =>
    b.id.slice(6),
  );
const chosen = () => $('[aria-current="true"]')?.id.slice(6);
const subject = () => $("article h1")?.textContent;
const text = () => $("article .prose-mail")?.textContent;
const alert = () => $('[role="alert"]')?.textContent;
const bodies = () =>
  gmail.asked
    .filter((r) => r.url.searchParams.get("format") === "full")
    .map((r) => r.url.pathname.split("/").at(-1));
const lists = () => gmail.asked.filter((r) => r.path === "messages");

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 12; i++)
      await new Promise((resolve) => setImmediate(resolve));
  });
}
function key(key, { on = document.body, ...more } = {}) {
  act(() => {
    on.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...more,
      }),
    );
  });
}
const click = (element) => act(async () => element.click());
/** As a mouse does it: the button has the keyboard, and the click is counted. */
function point(element) {
  element.focus();
  act(() => {
    element.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    );
  });
}
async function write(to, subject, words) {
  key("c");
  type('[aria-label="To"]', to);
  type('[aria-label="Subject"]', subject);
  type('textarea[aria-label="Message"]', words);
}
const send = () => act(async () => $("form textarea").form.requestSubmit());
const sent = () => [...gmail.box.values()].filter((m) => m.raw);
const held = () => {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};
function type(selector, value) {
  const field = $(selector);
  act(() => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      "value",
    ).set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function folder(name) {
  act(() => {
    const field = $('select[aria-label="Folder"]');
    field.value = name;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const link = {
  available: true,
  linked: true,
  access: "modify",
  address: "me@example.invalid",
  token: "good",
  seconds: 3600,
};
const draw = (active = true) =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <Profiler id="page" onRender={() => draws++}>
          <GmailPage owner="user_1" active={active} />
        </Profiler>
      </TooltipProvider>,
    ),
  );
async function open({ count = 10 } = {}) {
  for (let i = 0; i < count; i++)
    gmail.add({ id: "m" + i, date: Date.now() - i * 60_000 });
  localStorage.setItem("shreemail.gmail", "user_1 modify");
  getGmail.mockResolvedValue(link);
  await draw();
  await tick();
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
  vi.stubGlobal("matchMedia", (q) => ({
    matches: q.includes("768px"),
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb) {
        this.cb = cb;
      }
      observe() {
        (resized = () => this.cb([]))();
      }
      unobserve() {}
      disconnect() {}
    },
  );
  height = 360;
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
    () => height,
  );
  localStorage.clear();
  localStorage.setItem("shreemail.panel", "hidden");
  history.replaceState(null, "", "/gmail");
  gmail = fakeGmail();
  vi.stubGlobal("fetch", vi.fn(gmail.fetch));
  for (const played of [
    getGmail,
    changeGmail,
    getAISettings,
    configureAI,
    assistMail,
  ])
    played.mockReset();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot($("#root"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("someone who linked Gmail before gets their mail without a set-up page", async () => {
  gmail.add({ id: "m0" });
  localStorage.setItem("shreemail.gmail", "user_1 modify");
  const answer = Promise.withResolvers();
  getGmail.mockReturnValue(answer.promise);
  await draw();
  // The inbox is up while the server is still looking for the key.
  expect($('select[aria-label="Folder"]')).not.toBeNull();
  expect($('[role="status"]').textContent).toContain("Loading Gmail");
  answer.resolve(link);
  await tick();
  expect(rows()).toEqual(["m0"]);
  expect($("header").textContent).toContain("me@example.invalid · Gmail");
  expect(getGmail).toHaveBeenCalledTimes(1);
  expect(document.title).toBe("Gmail · ShreeMail");
});

test("holding J asks only for the message it stops on", async () => {
  await open({ count: 40 });
  key("Enter");
  await tick(200);
  expect(text()).toBe("Text of m0");
  const before = bodies().length;
  for (let i = 0; i < 25; i++) {
    key("j");
    await tick(30);
  }
  expect(subject()).toBe("Subject m25");
  expect(bodies().length).toBe(before);
  await tick(200);
  expect(text()).toBe("Text of m25");
  // The message itself and the two or three around it that may come next.
  expect(bodies().length - before).toBeLessThanOrEqual(4);
  // Messages passed by stay unread. The first press is an ordinary move.
  const read = [...gmail.box.values()].filter(
    (m) => !m.labels.includes("UNREAD"),
  );
  expect(read.map((m) => m.id)).toEqual(["m0", "m1", "m25"]);
});

test("archiving shows at once, opens the next message, and is undone if Gmail refuses", async () => {
  await open({ count: 5 });
  await tick(100);
  const slow = Promise.withResolvers();
  gmail.refuse = ({ method }) => (method === "POST" ? slow.promise : undefined);
  key("Enter");
  // Straight after opening, while the message is still being marked as read.
  key("e");
  expect(subject()).toBe("Subject m1");
  key("Escape");
  expect(rows()).toEqual(["m1", "m2", "m3", "m4"]);
  expect(chosen()).toBe("m1");
  slow.resolve();
  await tick();
  expect(gmail.box.get("m0").labels).toEqual([]);

  gmail.refuse = ({ method }) => (method === "POST" ? 400 : undefined);
  key("e");
  expect(rows()).toEqual(["m2", "m3", "m4"]);
  await tick();
  expect(rows()).toEqual(["m1", "m2", "m3", "m4"]);
  expect(alert()).toContain("Check permissions");
  gmail.refuse = () => undefined;
  await click(button("Refresh inbox"));
  await tick();
  expect(alert()).toBeUndefined();
});

test("archiving the last message goes to the one above, and an empty inbox says so", async () => {
  await open({ count: 2 });
  key("j");
  key("Enter");
  key("e");
  expect(subject()).toBe("Subject m0");
  key("e");
  expect($("article")).toBeNull();
  await tick();
  expect(rows()).toEqual([]);
  expect($("main").textContent).toContain("No matching messages.");
});

test("a star shows at once in the list and in the open message", async () => {
  await open({ count: 3 });
  key("s");
  expect($("#gmail-m0 [aria-label='Starred']")).not.toBeNull();
  key("Enter");
  expect($('[aria-label="Star"]').getAttribute("class")).toContain(
    "fill-primary",
  );
  key("s");
  expect($('[aria-label="Star"]').getAttribute("class")).not.toContain(
    "fill-primary",
  );
  await tick();
  expect(gmail.box.get("m0").labels).not.toContain("STARRED");
});

test("older mail is there before the person reaches the end", async () => {
  await open({ count: 90 });
  await tick(1000);
  expect(lists()).toHaveLength(1);
  for (let i = 0; i < 25; i++) key("j");
  await tick(100);
  expect(lists()).toHaveLength(2);
  for (let i = 0; i < 25; i++) key("j");
  expect(chosen()).toBe("m50");
  await tick(100);
  expect(lists()).toHaveLength(2);
});

test("reading on with J goes past every page, however fast, without a stop", async () => {
  await open({ count: 160 });
  key("Enter");
  await tick(200);
  // Faster than what Gmail allows for guesses, so the end is reached first.
  for (let i = 1; i < 160; i++) {
    key("j");
    await tick(160);
    expect(subject()).toBe("Subject m" + i);
  }
  // Nothing is left to ask for.
  const before = lists().length;
  key("j");
  await tick(1000);
  expect(lists()).toHaveLength(before);
});

test("after a tunnel mail loads by itself again, in the list and while reading", async () => {
  await open({ count: 150 });
  let gone = false;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => !gone);
  gmail.refuse = () => {
    if (gone) throw new TypeError("Failed to fetch");
  };
  const tunnel = async (into) => {
    gone = into;
    act(() => window.dispatchEvent(new Event(into ? "offline" : "online")));
    await tick();
  };
  const on = async () => {
    key("j");
    await tick(20);
  };
  // The first page has 30 messages, the next one 50.
  for (const end of ["m29", "Subject m79"]) {
    await tunnel(true);
    for (let i = 0; i < 60; i++) await on();
    expect(chosen() ?? subject()).toBe(end);
    expect(alert()).toContain("Could not reach Gmail");
    await tunnel(false);
    if (subject()) expect(text()).toBe("Text of m79");
    await tick(30_000);
    expect(alert()).toBeUndefined();
    await on();
    expect(chosen() ?? subject()).not.toBe(end);
    // Then the same with a message open.
    key("Enter");
    await tick(200);
  }
});

test("new mail arrives by itself and the chosen message stays chosen", async () => {
  await open();
  key("j");
  key("j");
  gmail.add({ id: "new", date: Date.now() + 1 });
  gmail.relabel("m0", ["STARRED"], ["UNREAD"]);
  await tick(30_000);
  expect(rows().slice(0, 4)).toEqual(["new", "m0", "m1", "m2"]);
  expect(chosen()).toBe("m2");
  expect($("#gmail-m0 [aria-label='Starred']")).not.toBeNull();
  // Quiet minutes cost one small question each time, and no list.
  const before = gmail.asked.length;
  await tick(30_000);
  expect(gmail.asked.slice(before).map((r) => r.path.split("?")[0])).toEqual([
    "history",
  ]);
});

test("a message being read stays open when it is archived somewhere else", async () => {
  await open({ count: 4 });
  key("j");
  key("Enter");
  await tick(200);
  gmail.relabel("m1", [], ["INBOX"]);
  await tick(30_000);
  expect(subject()).toBe("Subject m1");
  key("j");
  expect(subject()).toBe("Subject m2");
  key("k");
  expect(subject()).toBe("Subject m0");
});

test("a folder seen before opens again at once", async () => {
  await open({ count: 3 });
  gmail.add({ id: "out", labels: ["SENT"], date: 1 });
  folder("Sent");
  await tick();
  expect(rows()).toEqual(["out"]);
  folder("Inbox");
  expect(rows()).toEqual(["m0", "m1", "m2"]);
  await tick();
  expect(rows()).toEqual(["m0", "m1", "m2"]);
});

test("refreshing keeps the list on screen", async () => {
  await open({ count: 3 });
  const slow = Promise.withResolvers();
  gmail.refuse = () => slow.promise;
  gmail.add({ id: "new", date: Date.now() + 1 });
  await click($('[aria-label="Refresh"]'));
  expect($('[aria-label="Refresh"]').disabled).toBe(true);
  expect(rows()).toEqual(["m0", "m1", "m2"]);
  slow.resolve();
  await tick();
  expect(rows()).toEqual(["new", "m0", "m1", "m2"]);
  expect($('[aria-label="Refresh"]').disabled).toBe(false);
});

test("a message that does not open can be tried again in place", async () => {
  await open({ count: 2 });
  await tick(100);
  gmail.add({ id: "late", date: Date.now() + 1 });
  gmail.refuse = ({ url }) =>
    url.searchParams.get("format") === "full" ? 400 : undefined;
  await tick(30_000);
  key("k");
  key("Enter");
  await tick();
  expect(subject()).toBe("Subject late");
  expect(alert()).toContain("could not complete");
  expect(gmail.box.get("late").labels).toContain("UNREAD");
  gmail.refuse = () => undefined;
  await click(button("Try again"));
  await tick();
  expect(alert()).toBeUndefined();
  expect(text()).toBe("Text of late");
  expect(gmail.box.get("late").labels).not.toContain("UNREAD");
});

test("links in a message open outside ShreeMail and tell the site nothing", async () => {
  gmail.add({ id: "l", text: "Pay at https://pay.example/1." });
  await open({ count: 0 });
  key("Enter");
  await tick();
  const a = $("article .prose-mail a");
  expect(a.getAttribute("href")).toBe("https://pay.example/1");
  expect(a.target).toBe("_blank");
  expect(a.rel).toBe("noreferrer");
});

test("the hour-long key is replaced without the person noticing", async () => {
  await open({ count: 2 });
  gmail.keys = new Set(["second"]);
  changeGmail.mockResolvedValue({ ...link, token: "second" });
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({ action: "renew" });
  expect(alert()).toBeUndefined();
  // Before the hour is over the next key is asked for in the ordinary way.
  gmail.keys = new Set(["second", "third"]);
  getGmail.mockResolvedValue({ ...link, token: "third" });
  await tick(3_540_000);
  gmail.keys.delete("second");
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(changeGmail).toHaveBeenCalledTimes(1);
  expect(rows()).toEqual(["m0", "m1"]);
});

test("a link ended at Google leads back to linking, with the address", async () => {
  await open({ count: 1 });
  gmail.keys.clear();
  const ended = {
    available: true,
    linked: false,
    address: "me@example.invalid",
  };
  changeGmail.mockResolvedValue(ended);
  getGmail.mockResolvedValue(ended);
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect($("h1").textContent).toBe("Gmail session ended");
  await click(button("Back to Gmail setup"));
  await tick();
  expect($("main").textContent).toContain("Link ended");
  expect($("main").textContent).toContain("me@example.invalid");
  expect(localStorage.getItem("shreemail.gmail")).toBe("user_1 none");
});

test("another address linked in another tab never shows under this one", async () => {
  await open({ count: 2 });
  const other = { ...link, address: "other@example.invalid", token: "other" };
  gmail.keys = new Set(["other"]);
  changeGmail.mockResolvedValue(other);
  getGmail.mockResolvedValue(other);
  const before = gmail.asked.length;
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect($("h1").textContent).toBe("Gmail session ended");
  // The other mailbox was not asked anything in this one's name.
  expect(gmail.asked).toHaveLength(before);
  await click(button("Back to Gmail setup"));
  await tick();
  expect($("header").textContent).toContain("other@example.invalid");
});

test("the address appears even when the first answer never came", async () => {
  gmail.add({ id: "m0" });
  localStorage.setItem("shreemail.gmail", "user_1 modify");
  getGmail.mockRejectedValueOnce(Error("offline")).mockResolvedValue(link);
  await draw();
  await tick();
  expect(alert()).toContain("did not answer");
  await click(button("Refresh inbox"));
  await tick();
  expect(rows()).toEqual(["m0"]);
  expect($("header").textContent).toContain("me@example.invalid · Gmail");
});

test("disconnecting an address somebody else linked too says that their link stays", async () => {
  await open({ count: 1 });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    revoked: false,
    shared: true,
  });
  await click(button("Disconnect"));
  await tick();
  expect($("main").textContent).toContain("Someone else on ShreeMail");
  expect($("main").textContent).not.toContain("did not confirm");
});

test("new mail that one check could not fetch arrives with the next", async () => {
  await open({ count: 2 });
  gmail.add({ id: "new", date: Date.now() + 1 });
  // Gmail says that something changed, but not what the folder holds now.
  gmail.refuse = ({ path }) => (path === "messages" ? 400 : undefined);
  await tick(30_000);
  expect(rows()).toEqual(["m0", "m1"]);
  expect(alert()).toBeUndefined();
  gmail.refuse = () => undefined;
  await tick(30_000);
  expect(rows()).toEqual(["new", "m0", "m1"]);
});

test("a problem that has passed is no longer shown", async () => {
  await open({ count: 1 });
  gmail.refuse = () => 400;
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(alert()).toContain("could not complete");
  gmail.refuse = () => undefined;
  await tick(30_000);
  expect(alert()).toBeUndefined();
});

test("a problem that waiting does not solve stays, and is not asked about again", async () => {
  await open({ count: 90 });
  // Gmail refuses older mail, and goes on answering everything else.
  gmail.refuse = ({ url }) =>
    url.searchParams.has("pageToken") ? 400 : undefined;
  for (let i = 0; i < 40; i++) key("j");
  await tick(100);
  expect(chosen()).toBe("m29");
  expect(alert()).toContain("could not complete");
  const asked = lists().length;
  for (let i = 0; i < 3; i++) {
    await tick(30_000);
    key("k");
    key("j");
  }
  expect(alert()).toContain("could not complete");
  expect(lists()).toHaveLength(asked);
  gmail.refuse = () => undefined;
  await click(button("Load older messages"));
  await tick(100);
  expect(alert()).toBeUndefined();
  key("j");
  expect(chosen()).toBe("m30");
});

test("losing the connection changes nothing about a message that is gone", async () => {
  await open({ count: 3 });
  let online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  const connect = async (now) => {
    online = now;
    act(() => window.dispatchEvent(new Event(now ? "online" : "offline")));
    await tick();
  };
  gmail.refuse = ({ url }) =>
    url.searchParams.get("format") === "full" ? 404 : undefined;
  key("j");
  key("Enter");
  await tick(200);
  const said = alert();
  expect(said).toContain("no longer in Gmail");
  const asked = bodies().length;
  await connect(false);
  expect(alert()).toBe(said);
  expect(bodies()).toHaveLength(asked);
  // Back online one more question is worth it.
  gmail.refuse = () => undefined;
  await connect(true);
  await tick(200);
  expect(alert()).toBeUndefined();
  expect(text()).toBe("Text of m1");
});

test("after a long absence older mail is read again, and every row still reacts", async () => {
  await open({ count: 90 });
  for (let i = 0; i < 25; i++) key("j");
  await tick(100);
  for (let i = 0; i < 35; i++) key("j");
  expect(chosen()).toBe("m60");
  key("Enter");
  await tick(200);
  // Changes nobody can list any more, one of them far down.
  gmail.relabel("m55", [], ["INBOX"]);
  gmail.forget();
  gmail.relabel("m0", ["STARRED"], []);
  gmail.forget();
  await tick(30_000);
  // What is being read stays, and reacts although it is not in the new list.
  expect(subject()).toBe("Subject m60");
  key("s");
  expect($('[aria-label="Star"]').getAttribute("class")).toContain(
    "fill-primary",
  );
  await tick();
  expect(gmail.box.get("m60").labels).toContain("STARRED");
  key("Escape");
  await tick(100);
  await click(button("Load older messages") ?? document.body);
  await tick(100);
  for (let i = 0; i < 90; i++) key("k");
  expect($("#gmail-m0 [aria-label='Starred']")).not.toBeNull();
  const seen = [chosen()];
  for (let i = 0; i < 88; i++) {
    key("j");
    seen.push(chosen());
  }
  expect(seen).toEqual(
    Array.from({ length: 90 }, (_, i) => "m" + i).filter((id) => id !== "m55"),
  );
});

test("the highlight stays with its message, so E never takes one that slipped under it", async () => {
  await open({ count: 3 });
  expect(chosen()).toBe("m0");
  gmail.add({ id: "new", date: Date.now() + 1 });
  await tick(30_000);
  expect(rows()).toEqual(["new", "m0", "m1", "m2"]);
  expect(chosen()).toBe("m0");
  key("e");
  await tick();
  expect(gmail.box.get("new").labels).toContain("INBOX");
  expect(gmail.box.get("m0").labels).not.toContain("INBOX");
});

test("after a click the keyboard is the mail's again, after Tab it is not taken away", async () => {
  await open({ count: 4 });
  key("Enter");
  await tick();
  point(button("Archive"));
  expect(subject()).toBe("Subject m1");
  // Space would press the button again, for a message nobody has read.
  expect(document.activeElement).toBe(document.body);
  button("Archive").focus();
  await click(button("Archive"));
  expect(subject()).toBe("Subject m2");
  expect(document.activeElement).toBe(button("Archive"));
});

test("a phone's changing height never scrolls the list back", async () => {
  await open({ count: 40 });
  const pane = $("#gmail-m0").parentElement;
  pane.scrollTop = 600;
  act(() => pane.dispatchEvent(new Event("scroll")));
  height = 420;
  act(() => resized());
  expect(pane.scrollTop).toBe(600);
  // The next key still brings the chosen message into view.
  key("j");
  expect(pane.scrollTop).toBeLessThan(100);
});

test("linking asks for the chosen access and goes to Google", async () => {
  getGmail.mockResolvedValue({ available: true, linked: false });
  await draw();
  await tick();
  expect($("h1").textContent).toBe("AddGmail.");
  const start = button("Continue with Google");
  expect(start.disabled).toBe(false);
  // Read only stays the default until the person chooses more.
  expect(
    $("input[name=permission]:checked").closest("label").textContent,
  ).toMatch(/^Read only/);
  await click(document.querySelectorAll("input[name=permission]")[1]);
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    url: "#google",
  });
  await click(start);
  await tick();
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({
    action: "start",
    access: "modify",
  });
  expect(location.hash).toBe("#google");
});

test("coming back from Google opens the mail, without the page for linking on the way", async () => {
  gmail.add({ id: "m0" });
  localStorage.setItem("shreemail.gmail", "user_1 none");
  getGmail.mockResolvedValue({ available: true, linked: false });
  await draw();
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    url: "#google",
  });
  await click(button("Continue with Google"));
  // Google's page stands in between. The server has the link meanwhile.
  await act(async () => root.unmount());
  root = createRoot($("#root"));
  let answer;
  getGmail.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await draw();
  await tick();
  expect($("main")).toBeNull();
  await act(async () => answer(link));
  await tick();
  expect(rows()).toEqual(["m0"]);
  expect(localStorage.getItem("shreemail.gmail")).toBe("user_1 modify");
});

test.each([
  ["expired", "Start again"],
  ["cancelled", "Nothing was linked"],
  ["refused", "tick the Gmail box"],
  ["something new", "Google did not answer"],
])("coming back %s explains what happened", async (problem, words) => {
  history.replaceState(null, "", "/gmail?problem=" + problem);
  getGmail.mockResolvedValue({ available: true, linked: false });
  await draw();
  await tick();
  expect($("main").textContent).toContain(words);
  expect(location.search).toBe("");
  expect(changeGmail).not.toHaveBeenCalled();
  expect(button("Continue with Google").disabled).toBe(false);
});

test("without Google details from the owner, linking is off and says so", async () => {
  getGmail.mockResolvedValue({ available: false, linked: false });
  await draw();
  await tick();
  expect($("main").textContent).toContain("Not switched on yet");
  expect(button("Continue with Google").disabled).toBe(true);
});

test("disconnecting asks first, ends the link and forgets it here", async () => {
  await open({ count: 1 });
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
  await click(button("Disconnect"));
  expect(changeGmail).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    revoked: true,
  });
  await click(button("Disconnect"));
  await tick();
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({ action: "unlink" });
  expect($("main").textContent).toContain("Google access revoked.");
  expect(localStorage.getItem("shreemail.gmail")).toBe("user_1 none");
});

test("a waiting message is still sent after going to another screen", async () => {
  await open({ count: 1 });
  await write("alex@example.invalid", "Plan", "Tomorrow at ten.");
  await send();
  // Leaving the account while it waits would lose it.
  expect(button("Sign out").disabled).toBe(true);
  await draw(false);
  expect($("main")).toBeNull();
  // Its shortcuts must not reach a screen that is not there.
  key("c");
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(sent()[0].raw).toMatch(/^To: alex@example.invalid/);
  expect(held()).toBe(false);
  await draw(true);
  expect(rows()).toEqual(["m0"]);
});

test("a waiting message can be seen and stopped from another screen", async () => {
  await open({ count: 1 });
  await write("alex@example.invalid", "Plan", "Tomorrow at ten.");
  await send();
  act(() => history.replaceState(null, "", "/inbox"));
  await draw(false);
  expect($('[aria-label="Outbox"]').textContent).toContain(
    "alex@example.invalid · Plan",
  );
  await click(button("Undo"));
  // Back where it can be changed.
  expect(location.pathname).toBe("/gmail");
  await draw(true);
  expect($('textarea[aria-label="Message"]').value).toBe("Tomorrow at ten.");
  expect(held()).toBe(true);
  await tick(20_000);
  expect(sent()).toHaveLength(0);
});

test("a message written while the link became read only stays on screen", async () => {
  await open({ count: 1 });
  await write("alex@example.invalid", "Plan", "Tomorrow at ten.");
  // Linked again in another tab, this time to read only.
  gmail.keys = new Set(["second"]);
  changeGmail.mockResolvedValue({
    ...link,
    access: "readonly",
    token: "second",
  });
  await tick(30_000);
  await send();
  expect($('textarea[aria-label="Message"]').value).toBe("Tomorrow at ten.");
  expect(alert()).toContain("linked as read only");
  // Trying again is possible, and still nothing is lost.
  await send();
  expect($('textarea[aria-label="Message"]').value).toBe("Tomorrow at ten.");
  expect(held()).toBe(true);
  await tick(10_000);
  expect(sent()).toHaveLength(0);
});

test("a message of spaces alone is not sent, and the screen stays", async () => {
  await open({ count: 1 });
  await write("alex@example.invalid", "Plan", "  \n ");
  await send();
  expect($('[aria-label="Subject"]').value).toBe("Plan");
  expect($('textarea[aria-label="Message"]').validity.valueMissing).toBe(true);
  await write("alex@example.invalid", "Plan", "Tomorrow at ten.");
  await send();
  await tick(10_000);
  expect(sent()).toHaveLength(1);
});

test("what is written when the link ends can still be copied", async () => {
  await open({ count: 1 });
  await write("alex@example.invalid", "Plan", "Tomorrow at ten.");
  gmail.keys.clear();
  changeGmail.mockResolvedValue({ available: true, linked: false });
  await tick(30_000);
  expect($("h1").textContent).toBe("Gmail session ended");
  expect($("textarea").value).toContain("Tomorrow at ten.");
  expect(held()).toBe(true);
});

test("typing a message does not draw the page again, and nothing typed is lost", async () => {
  await open({ count: 1 });
  key("r");
  // An answer nobody has started holds nobody up.
  expect(held()).toBe(false);
  expect($("form h1").textContent).toBe("Reply");
  expect($('[aria-label="To"]').value).toBe("sender@example.invalid");
  expect($('[aria-label="Subject"]').value).toBe("Re: Subject m0");
  draws = 0;
  type('textarea[aria-label="Message"]', "Thank you.");
  expect(draws).toBe(0);
  expect(held()).toBe(true);
  gmail.add({ id: "new", date: Date.now() + 1 });
  await tick(30_000);
  expect($('textarea[aria-label="Message"]').value).toBe("Thank you.");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await click(button("Discard"));
  expect(held()).toBe(false);
  expect($("form textarea")).toBeNull();
  expect(rows()).toEqual(["new", "m0"]);
});

test("sent mail names who it went to, and an answer goes on to them", async () => {
  gmail.add({
    id: "s0",
    from: "Me <me@example.invalid>",
    to: '"Rao, Asha" <asha@example.invalid>, Vikram <v@example.invalid>',
    labels: ["SENT"],
    date: Date.now(),
  });
  await open({ count: 2 });
  expect($("#gmail-m0 span").textContent).toBe("Sender");
  folder("Sent");
  await tick();
  expect($("#gmail-s0 span").textContent).toBe("To: Rao, Asha, Vikram");
  key("Enter");
  await tick();
  expect($("article p").textContent).toContain("Vikram <v@example.invalid>");
  key("r");
  expect($('[aria-label="To"]').value).toBe("asha@example.invalid");
});

test("Escape leaves the search box and brings the folder back", async () => {
  await open({ count: 4 });
  key("/");
  const field = $("#gmail-search");
  expect(document.activeElement).toBe(field);
  type("#gmail-search", "m2");
  act(() => field.form.requestSubmit());
  await tick();
  expect(rows()).toEqual(["m2"]);
  field.focus();
  act(() => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await tick();
  expect(document.activeElement).not.toBe(field);
  expect(field.value).toBe("");
  expect(rows()).toHaveLength(4);
  key("j");
  expect(chosen()).toBe("m1");
});

/** What the server says about somebody's AI. */
const noAI = {
  available: true,
  active: "none",
  openai: false,
  anthropic: false,
  responses: false,
  followups: false,
  gmail: false,
  models: [
    { provider: "openai", name: "small-one", use: "summaries" },
    { provider: "openai", name: "strong-one", use: "writing" },
  ],
};
const withKey = { ...noAI, active: "openai", openai: true };
const allowed = { ...withKey, gmail: true };
const dialog = () => $('[role="dialog"]')?.textContent;
/** Opens one message with an id of its own, as answers are kept for a visit. */
async function openOne(id, more) {
  gmail.add({ id, date: Date.now(), text: "Can we meet on Friday?", ...more });
  await open({ count: 0 });
  key("Enter");
  await tick();
}

test("the first summary leads through the key and the agreement, then goes on by itself", async () => {
  await openOne("ai1");
  // Nothing about AI is asked for until somebody wants it.
  expect(getAISettings).not.toHaveBeenCalled();
  getAISettings.mockResolvedValue(noAI);
  assistMail.mockResolvedValue({ text: "They ask for Friday." });
  await click(button("Summarize with AI"));
  await tick();
  expect(button("Summarizing…").disabled).toBe(true);
  expect(dialog()).toContain("Your AI provider");
  expect(assistMail).not.toHaveBeenCalled();
  // A key that is refused says why, and where to put it right.
  configureAI.mockRejectedValueOnce({
    data: {
      error: "Your OpenAI credit is used up.",
      fix: { text: "Open OpenAI billing", href: "https://example.org/pay" },
    },
  });
  const paste = async (secret) => {
    if (!$('[aria-label="OpenAI API key"]')) await click(button("Connect"));
    type('[aria-label="OpenAI API key"]', secret);
    await act(async () =>
      $('[aria-label="OpenAI API key"]').form.requestSubmit(),
    );
    await tick();
  };
  await paste("sk-refused");
  expect(dialog()).toContain("Your OpenAI credit is used up.");
  expect($('a[href="https://example.org/pay"]')).not.toBeNull();
  configureAI.mockResolvedValue(withKey);
  getAISettings.mockResolvedValue(withKey);
  await paste("sk-good");
  expect(configureAI).toHaveBeenLastCalledWith({
    action: "connect",
    provider: "openai",
    secret: "sk-good",
  });
  expect(dialog()).toContain(
    "Accepted. small-one and strong-one both answered.",
  );
  expect(dialog()).toContain("ShreeMail sends the message to OpenAI");
  expect(dialog()).toContain("the message you are answering");
  expect(assistMail).not.toHaveBeenCalled();
  configureAI.mockResolvedValue(allowed);
  await click(button("Allow"));
  await tick();
  expect(configureAI).toHaveBeenLastCalledWith({
    action: "gmail",
    provider: "openai",
    gmail: true,
  });
  expect(dialog()).toBeUndefined();
  expect(assistMail).toHaveBeenCalledExactlyOnceWith({
    mode: "summary",
    text: "Subject ai1\nCan we meet on Friday?",
    gmail: true,
  });
  expect($("article").textContent).toContain("They ask for Friday.");
});

test("while the AI settings do not load, nothing is sent", async () => {
  await openOne("ai0");
  getAISettings.mockRejectedValue(new Error("offline"));
  await click(button("Summarize with AI"));
  await tick();
  expect(dialog()).toContain("Settings unavailable");
  expect(assistMail).not.toHaveBeenCalled();
  // They come at the second try. A key that was there before was not tested now.
  getAISettings.mockResolvedValue(withKey);
  await click(button("Settings unavailable · Retry"));
  await tick();
  expect(dialog()).toContain("Use AI on your Gmail?");
  expect(dialog()).not.toContain("Accepted.");
  configureAI.mockResolvedValue(allowed);
  assistMail.mockResolvedValue({ text: "They ask for Friday." });
  await click(button("Allow"));
  await tick();
  expect($("article").textContent).toContain("They ask for Friday.");
  // Known once, they are not needed again for the next message.
  gmail.add({ id: "ai00", date: Date.now() - 60_000 });
  await tick(30_000);
  getAISettings.mockRejectedValue(new Error("offline"));
  key("j");
  await tick(200);
  expect(subject()).toBe("Subject ai00");
  await click(button("Summarize with AI"));
  await tick();
  expect(dialog()).toBeUndefined();
  expect(assistMail).toHaveBeenCalledTimes(2);
});

test("saying no sends nothing, and an answer is paid for once", async () => {
  await openOne("ai2");
  gmail.add({ id: "older", date: Date.now() - 60_000 });
  await tick(30_000);
  getAISettings.mockResolvedValue(withKey);
  await click(button("Summarize with AI"));
  await tick();
  expect(dialog()).toContain("Use AI on your Gmail?");
  await click(button("Not now"));
  await tick();
  expect(assistMail).not.toHaveBeenCalled();
  expect(button("Summarize with AI").disabled).toBe(false);
  // Allowed in the trial inbox or in another tab in the meantime.
  getAISettings.mockResolvedValue(allowed);
  const answer = Promise.withResolvers();
  assistMail.mockReturnValue(answer.promise);
  await click(button("Summarize with AI"));
  await tick();
  // Leaving and coming back while it is under way does not ask again.
  key("j");
  await tick();
  expect(subject()).toBe("Subject older");
  key("k");
  await tick(200);
  await click(button("Summarize with AI"));
  answer.resolve({ text: "Friday it is." });
  await tick();
  expect($("article").textContent).toContain("Friday it is.");
  // What was answered once is there at once, without a question to anybody.
  await click(button("Hide AI summary"));
  getAISettings.mockClear();
  await click(button("Summarize with AI"));
  await tick();
  expect($("article").textContent).toContain("Friday it is.");
  expect(getAISettings).not.toHaveBeenCalled();
  expect(assistMail).toHaveBeenCalledTimes(1);
});

test("closing a message takes back what was pressed for it", async () => {
  await openOne("ai7");
  gmail.add({ id: "ai8", date: Date.now() - 60_000 });
  await tick(30_000);
  let settings = Promise.withResolvers();
  getAISettings.mockReturnValue(settings.promise);
  await click(button("Summarize with AI"));
  key("j");
  await tick(200);
  expect(subject()).toBe("Subject ai8");
  settings.resolve(withKey);
  await tick();
  expect(dialog()).toBeUndefined();
  settings = Promise.withResolvers();
  getAISettings.mockReturnValue(settings.promise);
  await click(button("Summarize with AI"));
  key("Escape");
  await tick();
  settings.resolve(allowed);
  await tick();
  expect(assistMail).not.toHaveBeenCalled();
});

test("going to another screen ends the question about AI", async () => {
  await openOne("ai9");
  getAISettings.mockResolvedValue(withKey);
  await click(button("Summarize with AI"));
  await tick();
  expect(dialog()).toContain("Use AI on your Gmail?");
  await draw(false);
  await tick();
  await draw();
  await tick();
  expect(dialog()).toBeUndefined();
  expect(button("Summarize with AI").disabled).toBe(false);
  expect(assistMail).not.toHaveBeenCalled();
});

test("a link that ends takes the question about AI along", async () => {
  await openOne("ai11");
  getAISettings.mockResolvedValue(withKey);
  key("r");
  type("form textarea", "friday ok");
  key("j", { ctrlKey: true });
  await tick();
  expect(dialog()).toContain("Use AI on your Gmail?");
  gmail.keys.clear();
  changeGmail.mockResolvedValue({ available: true, linked: false });
  await tick(30_000);
  expect($("h1").textContent).toBe("Gmail session ended");
  expect($("textarea").value).toContain("friday ok");
  expect(dialog()).toBeUndefined();
});

test("of two answers about the settings the latest question counts", async () => {
  await openOne("ai12");
  gmail.add({ id: "ai13", date: Date.now() - 60_000 });
  await tick(30_000);
  const first = Promise.withResolvers();
  getAISettings.mockReturnValueOnce(first.promise);
  await click(button("Summarize with AI"));
  key("j");
  await tick(200);
  // Another tab has connected another provider by now.
  getAISettings.mockResolvedValue({
    ...withKey,
    active: "anthropic",
    anthropic: true,
  });
  await click(button("Summarize with AI"));
  await tick();
  expect(dialog()).toContain("sends the message to Claude (Anthropic)");
  first.resolve(allowed);
  await tick();
  expect(dialog()).toContain("sends the message to Claude (Anthropic)");
  expect(assistMail).not.toHaveBeenCalled();
});

test("opening the AI settings takes back what was pressed before", async () => {
  await openOne("ai14");
  const slow = Promise.withResolvers();
  getAISettings.mockReturnValueOnce(slow.promise).mockResolvedValue(allowed);
  await click(button("Summarize with AI"));
  await act(async () => $('header [aria-label="Reading settings"]').click());
  await click(button("AI settings"));
  slow.resolve(allowed);
  await tick();
  expect(dialog()).toContain("Your AI provider");
  expect(button("Summarize with AI").disabled).toBe(false);
  expect(assistMail).not.toHaveBeenCalled();
});

test("no draft goes to another provider than the one named beside it", async () => {
  await openOne("ai10");
  getAISettings.mockResolvedValue(allowed);
  key("r");
  type("form textarea", "friday ok");
  key("j", { ctrlKey: true });
  await tick();
  expect($("form").textContent).toContain("Uses OpenAI with this draft");
  // Another tab connects Anthropic, and allows it for Gmail as well.
  getAISettings.mockResolvedValue({
    ...allowed,
    active: "anthropic",
    anthropic: true,
  });
  await click(button("Shorten"));
  await tick();
  expect(assistMail).not.toHaveBeenCalled();
  expect(dialog()).toContain("sends the message to Claude (Anthropic)");
  configureAI.mockResolvedValue({ ...allowed, active: "anthropic" });
  assistMail.mockResolvedValue({ text: "Friday." });
  await click(button("Allow"));
  await tick();
  expect(assistMail).toHaveBeenCalledTimes(1);
  expect($("form").textContent).toContain("Uses Claude (Anthropic)");
});

test("a suggested reply opens as an answer, and a failure can be tried again", async () => {
  await openOne("ai3");
  getAISettings.mockResolvedValue(allowed);
  assistMail.mockRejectedValueOnce({
    data: { error: "small-one is overloaded at OpenAI right now." },
  });
  await click(button("Suggest replies"));
  await tick();
  expect($("article").textContent).toContain("small-one is overloaded");
  assistMail.mockResolvedValue({ text: "", choices: ["Friday works.", "No."] });
  await click(button("Suggest replies"));
  await tick();
  expect(assistMail).toHaveBeenCalledTimes(2);
  await click(button("Friday works."));
  expect($("form h1").textContent).toBe("Reply");
  expect($('[aria-label="To"]').value).toBe("sender@example.invalid");
  expect($("form textarea").value).toBe("Friday works.");
  // It counts as written, so it is not lost unasked.
  expect(held()).toBe(true);
});

test("AI writes into the message only when the person takes it", async () => {
  await openOne("ai4");
  getAISettings.mockResolvedValue(allowed);
  assistMail.mockResolvedValue({ text: "Friday at ten suits me." });
  key("r");
  // More than AI can take at once.
  type("form textarea", "Long. ".repeat(8_000));
  key("j", { ctrlKey: true });
  await tick();
  expect($("form").textContent).toContain("This draft is too long for AI.");
  expect($("form textarea")).not.toBe(document.activeElement);
  key("Escape", { on: document.activeElement });
  expect($("form").textContent).not.toContain("This draft is too long for AI.");
  type("form textarea", "friday ok");
  // The whole draft selected is the draft, and is not sent twice.
  $("form textarea").select();
  key("j", { ctrlKey: true });
  await tick();
  expect($("form textarea").readOnly).toBe(true);
  expect(button("Send via Gmail").disabled).toBe(true);
  // Escape leaves the writer at any time, also while it writes.
  const slow = Promise.withResolvers();
  assistMail.mockReturnValueOnce(slow.promise);
  point(button("Shorten"));
  await tick();
  expect($("form").textContent).toContain("Writing…");
  expect($("form").contains(document.activeElement)).toBe(true);
  key("Escape", { on: document.activeElement });
  expect($("form textarea").readOnly).toBe(false);
  expect(document.activeElement).toBe($("form textarea"));
  slow.resolve({ text: "Too late." });
  await tick();
  expect($("form").textContent).not.toContain("Too late.");
  $("form textarea").select();
  key("j", { ctrlKey: true });
  await tick();
  await click(button("Polish writing"));
  await tick();
  const [asked] = assistMail.mock.lastCall;
  expect(asked).toMatchObject({
    mode: "write",
    instruction: "Polish writing",
    gmail: true,
  });
  expect(JSON.parse(asked.text)).toEqual({
    subject: "Re: Subject ai4",
    quotedContext: "Can we meet on Friday?",
    draft: "friday ok",
  });
  expect($("form textarea").value).toBe("friday ok");
  await click(button("Use draft"));
  expect($("form textarea").value).toBe("Friday at ten suits me.");
  expect($("form textarea").readOnly).toBe(false);
  await send();
  await tick(10_000);
  const [, words] = sent()[0].raw.split("\r\n\r\n");
  expect(Buffer.from(words, "base64").toString()).toBe(
    "Friday at ten suits me.",
  );
});

test("a read-only link offers no replies, and a mail without words no AI", async () => {
  gmail.add({ id: "ai5", date: Date.now(), text: "Some words." });
  gmail.add({ id: "ai6", date: Date.now() - 1000, text: "" });
  localStorage.setItem("shreemail.gmail", "user_1 readonly");
  getGmail.mockResolvedValue({ ...link, access: "readonly" });
  await draw();
  await tick();
  key("Enter");
  await tick();
  expect(button("Suggest replies")).toBeUndefined();
  expect(button("Summarize with AI")).toBeDefined();
  key("j");
  await tick(200);
  expect($("article h1").textContent).toBe("Subject ai6");
  expect(button("Summarize with AI")).toBeUndefined();
});

test("AI settings can be opened from the reading settings, and AI taken back", async () => {
  await open({ count: 1 });
  getAISettings.mockResolvedValue(allowed);
  await act(async () => $('header [aria-label="Reading settings"]').click());
  await click(button("AI settings"));
  await tick();
  expect(dialog()).toContain("Use AI on my Gmail messages when I ask for it");
  // Automatic drafts belong to the trial inbox.
  expect(dialog()).not.toContain("Automatic drafts");
  // The window in front has the keyboard.
  key("k", { ctrlKey: true });
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  configureAI.mockResolvedValue(withKey);
  getAISettings.mockResolvedValue(withKey);
  await click($('[role="dialog"] input[type="checkbox"]'));
  await tick();
  expect(configureAI).toHaveBeenLastCalledWith({
    action: "gmail",
    provider: "openai",
    gmail: false,
  });
  expect($('[role="dialog"] input[type="checkbox"]').checked).toBe(false);
});
