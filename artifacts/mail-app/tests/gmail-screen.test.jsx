import { act, Profiler } from "react";
import { createRoot } from "react-dom/client";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import {
  assistMail,
  changeConnection,
  changeGmail,
  configureAI,
  getAISettings,
  getGmail,
  useGetConnections,
} from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setReading } from "@/hooks/use-reading";
import { knownMailboxes } from "@/lib/mailboxes";
import { isHere } from "@/lib/session";
import { inboxNumber } from "@/lib/shortcut-key";
import GmailPage from "@/pages/gmail";
// Loads with the first draft opened. Here beforehand, so no test waits for it.
import "@/gmail/saved-draft";
import "@/gmail/command-menu";
import "@/gmail/assistants";
import { fakeGmail } from "./fake-gmail.mjs";

// The real page, inbox and Gmail client together. Only the two servers they
// talk to are played: ShreeMail's own answers here, and Gmail by a stand-in.
vi.mock("@/lib/session", () => ({
  leave: vi.fn(async () => {}),
  isHere: vi.fn(() => true),
  usePerson: () => "user_1",
}));
vi.mock("@workspace/api-client-react", async (original) => ({
  ...(await original()),
  getGmail: vi.fn(),
  // Nobody has connected an assistant, unless a test says so.
  useGetConnections: vi.fn(() => ({ refetch: async () => {} })),
  changeGmail: vi.fn(),
  changeConnection: vi.fn(),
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
/** The addresses in a field, those in boxes first. */
const people = (label) => {
  const field = $(`[aria-label="${label}"]`);
  const boxes = field.parentElement.querySelectorAll("button");
  return [...boxes]
    .map((b) => b.getAttribute("aria-label").replace("Remove ", ""))
    .concat(field.value || []);
};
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
  setReading({ escape: "Ask" });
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
  expect($("header").textContent).toContain("me@example.invalid");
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
  // That screen comes in a file of its own.
  await act(() => import("../src/gmail/linking"));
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
  expect($("header").textContent).toContain("me@example.invalid");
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
  await click($('header [aria-label="Settings"]'));
  await click($("#settings-tab-account"));
  await click(button("Disconnect Gmail"));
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
  await click($('header [aria-label="Settings"]'));
  await click($("#settings-tab-account"));
  expect($('[role="dialog"]').textContent).toContain(
    "without touching your mail at Google",
  );
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
  await click(button("Disconnect Gmail"));
  expect(changeGmail).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    revoked: true,
  });
  await click(button("Disconnect Gmail"));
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
  await click($('header [aria-label="Settings"]'));
  await click($("#settings-tab-account"));
  expect(button("Sign out").disabled).toBe(true);
  key("Escape", { on: document.activeElement });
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
  expect(people("To")).toEqual(["sender@example.invalid"]);
  expect($('[aria-label="Subject"]').value).toBe("Re: Subject m0");
  draws = 0;
  type('textarea[aria-label="Message"]', "Thank you.");
  expect(draws).toBe(0);
  expect(held()).toBe(true);
  gmail.add({ id: "new", date: Date.now() + 1 });
  await tick(30_000);
  expect($('textarea[aria-label="Message"]').value).toBe("Thank you.");
  await click(button("Discard"));
  expect($('[role="dialog"]')).not.toBeNull();
  const confirmDiscard = [
    ...$('[role="dialog"]').querySelectorAll("button"),
  ].find((b) => b.textContent === "Discard");
  await click(confirmDiscard);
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
  expect(people("To")).toEqual(["asha@example.invalid"]);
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
  await act(async () => $('header [aria-label="Settings"]').click());
  await click($("#settings-tab-ai"));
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
  expect(people("To")).toEqual(["sender@example.invalid"]);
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

test("AI settings can be opened from Settings, and AI taken back", async () => {
  await open({ count: 1 });
  getAISettings.mockResolvedValue(allowed);
  await act(async () => $('header [aria-label="Settings"]').click());
  await click($("#settings-tab-ai"));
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

test("formatted HTML mail renders headings, emphasis, lists, quotes and links with our own elements", async () => {
  gmail.add({
    id: "fmt1",
    date: Date.now(),
    text: "Plain fallback",
    html: `<h1>Weekly update</h1>
      <p>Please check <strong>budget</strong> and <em>timeline</em>.</p>
      <ul><li>Alpha</li><li>Beta</li></ul>
      <ol><li>First</li><li>Second</li></ol>
      <blockquote><p>Earlier reply</p></blockquote>
      <p><a href="https://docs.example/plan">Read plan</a> ·
         <a href="mailto:team@docs.example">Email team</a> ·
         <a href="tel:+1-555-0199">Call desk</a> ·
         <a href="https://evil.example/a">bank.example</a></p>
      <img src="https://track.example/pixel.gif"><script>window.__xss=1</script>`,
  });
  await open({ count: 0 });
  key("Enter");
  await tick();
  const prose = $("article .prose-mail");
  expect(prose.querySelector("h2")?.textContent).toBe("Weekly update");
  expect(prose.querySelector("strong")?.textContent).toBe("budget");
  expect(prose.querySelector("em")?.textContent).toBe("timeline");
  expect(
    [...prose.querySelectorAll("ul li")].map((li) => li.textContent),
  ).toEqual(["Alpha", "Beta"]);
  expect(
    [...prose.querySelectorAll("ol li")].map((li) => li.textContent),
  ).toEqual(["First", "Second"]);
  expect(prose.querySelector("blockquote")?.textContent).toContain(
    "Earlier reply",
  );
  const links = [...prose.querySelectorAll("a.mail-link")];
  expect(links).toHaveLength(4);
  expect(links[0].getAttribute("href")).toBe("https://docs.example/plan");
  expect(links[0].textContent).toBe("Read plan");
  expect(links[0].target).toBe("_blank");
  expect(links[0].rel).toBe("noreferrer");
  expect(links[1].getAttribute("href")).toBe("mailto:team@docs.example");
  expect(links[1].getAttribute("target")).toBeNull();
  expect(links[2].getAttribute("href")).toBe("tel:+1-555-0199");
  expect(links[2].getAttribute("target")).toBeNull();
  expect(links[3].textContent).toBe("bank.example (evil.example)");
  // Never puts sender images or scripts into the page.
  expect(prose.querySelector("img")).toBeNull();
  expect(prose.querySelector("script")).toBeNull();
  expect(window.__xss).toBeUndefined();
});

test("plain-text mail renders bold, markdown links and collapsed breaks, and AI gets plain text", async () => {
  gmail.add({
    id: "plain1",
    date: Date.now(),
    text: "Hello *team*!\n\n\n\nSee [the report](https://a.example/r).\n\n> Quoted line",
  });
  getAISettings.mockResolvedValue(allowed);
  assistMail.mockResolvedValue({ text: "Short summary." });
  await open({ count: 0 });
  key("Enter");
  await tick();
  const prose = $("article .prose-mail");
  expect(prose.querySelector("strong")?.textContent).toBe("team");
  const a = prose.querySelector("a.mail-link");
  expect(a?.textContent).toBe("the report");
  expect(a?.getAttribute("href")).toBe("https://a.example/r");
  expect(prose.querySelector("blockquote")?.textContent).toContain(
    "Quoted line",
  );
  expect(prose.textContent).not.toContain("\n\n\n");
  await click(button("Summarize with AI"));
  await tick();
  expect(assistMail).toHaveBeenCalledExactlyOnceWith({
    mode: "summary",
    text: "Subject plain1\nHello team!\n\nSee the report.\n\nQuoted line",
    gmail: true,
  });
});

test("attachments list under the message, download on click with progress and retry, and show paperclip in list", async () => {
  const bytes = Buffer.from("PDF-DATA-12345");
  gmail.add({
    id: "files1",
    date: Date.now(),
    text: "Invoice attached.",
    html: '<p>Invoice attached.</p><img src="cid:logo@example">',
    attachments: [
      {
        id: "cid-img",
        filename: "logo.png",
        mimeType: "image/png",
        contentId: "<logo@example>",
        disposition: "inline",
        data: "logo",
      },
      {
        id: "att-1",
        filename: "../../<b>invoice\x00.pdf",
        mimeType: "application/pdf",
        disposition: "attachment",
        data: bytes,
      },
    ],
  });
  const createdUrls = [];
  const revokedUrls = [];
  const createUrl = vi.fn((blob) => {
    createdUrls.push(blob);
    return "blob:test-1";
  });
  const revokeUrl = vi.fn((url) => revokedUrls.push(url));
  vi.stubGlobal(
    "URL",
    Object.assign(URL, {
      createObjectURL: createUrl,
      revokeObjectURL: revokeUrl,
    }),
  );
  const clickedDownloads = [];
  const origClick = HTMLAnchorElement.prototype.click;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function () {
      if (this.hasAttribute("download")) {
        clickedDownloads.push({
          href: this.getAttribute("href"),
          download: this.download,
        });
        return;
      }
      return origClick.call(this);
    },
  );

  await open({ count: 0 });
  // Before reading, metadata list has no paperclip and made no attachment request.
  expect($("#gmail-files1 [aria-label='Has attachments']")).toBeNull();
  key("Enter");
  await tick();

  const section = $('section[aria-label="Attachments"]');
  expect(section).not.toBeNull();
  // Inline cid image skipped; only the PDF attachment is shown.
  expect(section.querySelectorAll("li")).toHaveLength(1);
  // Filename sanitized and treated strictly as text (no <b> tag injected).
  expect(section.querySelector("b")).toBeNull();
  expect(section.textContent).toContain("<b>invoice.pdf");
  expect(section.textContent).toContain("application/pdf");
  expect(section.textContent).toContain("14 B");
  // Nothing fetched before clicking.
  expect(gmail.asked.some((r) => r.path.includes("/attachments/"))).toBe(false);

  // First click fails -> shows error and Retry button.
  gmail.refuse = ({ path }) =>
    path.includes("/attachments/") ? 400 : undefined;
  await click(section.querySelector("li button"));
  await tick();
  expect(section.querySelector('[role="alert"]')?.textContent).toContain(
    "could not complete",
  );
  expect(clickedDownloads).toHaveLength(0);

  // Retry shows Downloading… progress, then downloads Blob via a[download].
  const slow = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path.includes("/attachments/") ? slow.promise : undefined;
  await click(button("Retry"));
  expect(section.querySelector('[role="status"]')?.textContent).toBe(
    "Downloading…",
  );
  slow.resolve();
  await tick();
  expect(section.querySelector('[role="status"]')).toBeNull();
  expect(section.querySelector('[role="alert"]')).toBeNull();
  expect(createdUrls).toHaveLength(1);
  expect(createdUrls[0]).toBeInstanceOf(Blob);
  expect(createdUrls[0].size).toBe(bytes.length);
  expect(createdUrls[0].type).toBe("application/octet-stream");
  expect(clickedDownloads).toEqual([
    { href: "blob:test-1", download: "<b>invoice.pdf" },
  ]);

  // Returning to the message list shows the paperclip without extra requests.
  const askedBeforeBack = gmail.asked.length;
  key("Escape");
  await tick();
  expect($("#gmail-files1 [aria-label='Has attachments']")).not.toBeNull();
  expect(gmail.asked.length).toBe(askedBeforeBack);
});

test("phone viewport (< 768px) uses the same formatted reader and attachment rows", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  gmail.add({
    id: "mob1",
    date: Date.now(),
    text: "",
    html: "<h2>Hello</h2><p><b>Important</b> update</p>",
    attachments: [
      {
        id: "m-att",
        filename: "notes.txt",
        mimeType: "text/plain",
        data: "hello",
      },
    ],
  });
  await open({ count: 0 });
  key("Enter");
  await tick();
  expect($("article .prose-mail h3")?.textContent).toBe("Hello");
  expect($("article .prose-mail strong")?.textContent).toBe("Important");
  expect($('section[aria-label="Attachments"]')?.textContent).toContain(
    "notes.txt",
  );
});

test("mark read and unread with U, reader top-bar button, rollback, and history sync both ways", async () => {
  await open({ count: 3 });
  // m0 starts unread (font-bold on sender span).
  expect($("#gmail-m0 span").className).toContain("font-bold");
  key("u");
  expect($("#gmail-m0 span").className).not.toContain("font-bold");
  await tick();
  expect(gmail.box.get("m0").labels).not.toContain("UNREAD");

  // Toggle back to unread in list; refusal rolls back with message.
  gmail.refuse = ({ method }) => (method === "POST" ? 400 : undefined);
  key("u");
  expect($("#gmail-m0 span").className).toContain("font-bold");
  await tick();
  expect($("#gmail-m0 span").className).not.toContain("font-bold");
  expect(alert()).toContain("Check permissions");
  gmail.refuse = () => undefined;

  // Open m1 (unread -> gets marked read), then click mail icon button next to star.
  key("j");
  key("Enter");
  await tick(200);
  expect(gmail.box.get("m1").labels).not.toContain("UNREAD");
  const unreadBtn = $('[aria-label="Mark as unread"]');
  expect(unreadBtn).not.toBeNull();
  await click(unreadBtn);
  // Returns to list, and m1 stays UNREAD (not marked read again by itself).
  expect($("article")).toBeNull();
  expect($("#gmail-m1 span").className).toContain("font-bold");
  await tick(300);
  expect(gmail.box.get("m1").labels).toContain("UNREAD");

  // Key U inside an open message also marks unread and returns to list.
  key("Enter");
  await tick(200);
  expect(gmail.box.get("m1").labels).not.toContain("UNREAD");
  key("u");
  expect($("article")).toBeNull();
  await tick(300);
  expect(gmail.box.get("m1").labels).toContain("UNREAD");

  // External changes in Gmail arrive through history.list both ways.
  gmail.relabel("m1", [], ["UNREAD"]);
  await tick(30_000);
  expect($("#gmail-m1 span").className).not.toContain("font-bold");
  gmail.relabel("m1", ["UNREAD"], []);
  await tick(30_000);
  expect($("#gmail-m1 span").className).toContain("font-bold");
});

test("row context menu acts on clicked row, supports Menu/Shift+F10, Escape, read-only, and keeps browser menu in open message", async () => {
  gmail.add({
    id: "a0",
    from: "Alice <alice@example.invalid>",
    subject: "First",
    text: "Check https://docs.example/a",
    date: Date.now(),
  });
  gmail.add({
    id: "b1",
    from: "Bob <bob@example.invalid>",
    subject: "Second",
    text: "Hello from Bob",
    date: Date.now() - 60_000,
  });
  await open({ count: 0 });
  expect(chosen()).toBe("a0");

  // Right-click on b1 while a0 is selected -> acts on b1, not a0.
  act(() => {
    $("#gmail-b1").dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 160,
      }),
    );
  });
  const menu = () => $('[role="menu"]');
  await tick();
  expect(menu()).not.toBeNull();
  const menuItems = () =>
    [...(menu()?.querySelectorAll('[role="menuitem"]') ?? [])].map((el) =>
      el.textContent.trim(),
    );
  expect(menuItems().some((t) => t.startsWith("Reply"))).toBe(true);
  expect(menuItems().some((t) => t.startsWith("Reply all"))).toBe(true);
  expect(menuItems().some((t) => t.startsWith("Forward"))).toBe(true);
  expect(menuItems().some((t) => t.startsWith("Archive"))).toBe(true);
  expect(menuItems().some((t) => t.startsWith("Move to trash"))).toBe(true);
  expect(menuItems().some((t) => t.startsWith("Mark as read"))).toBe(true);
  expect(menuItems().some((t) => t.startsWith("Star"))).toBe(true);
  expect(menuItems().some((t) => t.includes("Find mail from Bob"))).toBe(true);
  expect(menuItems().some((t) => t.includes("Open in Gmail"))).toBe(true);

  // Star b1 through the menu; a0 stays unstarred.
  const starItem = [...menu().querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent.startsWith("Star"),
  );
  await click(starItem);
  await tick();
  expect(gmail.box.get("b1").labels).toContain("STARRED");
  expect(gmail.box.get("a0").labels).not.toContain("STARRED");
  expect(menu()).toBeNull();

  // Open via Shift+F10 on current row (a0), close with Escape without closing anything behind it.
  key("F10", { shiftKey: true });
  expect(menu()).not.toBeNull();
  expect(menu().textContent).toContain("Find mail from Alice");
  key("Escape");
  expect(menu()).toBeNull();

  // Open via ContextMenu key and click "Find mail from Alice".
  key("ContextMenu");
  expect(menu()).not.toBeNull();
  const findItem = [...menu().querySelectorAll('[role="menuitem"]')].find(
    (el) => el.textContent.includes("Find mail from Alice"),
  );
  await click(findItem);
  await tick();
  expect($("#gmail-search").value).toBe("from:alice@example.invalid");
  expect(rows()).toEqual(["a0"]);

  // Right-click on text or link inside an open message keeps browser's own menu.
  key("Enter");
  await tick(200);
  const linkEv = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
  });
  $("article .prose-mail a").dispatchEvent(linkEv);
  expect(linkEv.defaultPrevented).toBe(false);
  expect(menu()).toBeNull();
});

test("read-only hides write actions in context menu and phone More sheet", async () => {
  gmail.add({
    id: "ro1",
    from: "Alice <alice@example.invalid>",
    date: Date.now(),
  });
  localStorage.setItem("shreemail.gmail", "user_1 readonly");
  getGmail.mockResolvedValue({ ...link, access: "readonly" });
  await draw();
  await tick();

  // Desktop context menu hides write actions.
  act(() => {
    $("#gmail-ro1").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
  });
  await tick();
  const items = [
    ...$('[role="menu"]').querySelectorAll('[role="menuitem"]'),
  ].map((el) => el.textContent);
  expect(items).toEqual(["Find mail from Alice", "Open in Gmail"]);
  key("Escape");

  // Desktop open message More button also hides write actions.
  key("Enter");
  await tick();
  await click($('button[aria-label="More"]'));
  expect(
    [...$('[role="menu"]').querySelectorAll('[role="menuitem"]')].map(
      (el) => el.textContent,
    ),
  ).toEqual(["Find mail from Alice", "Open in Gmail"]);
  key("Escape");
  key("Escape");

  // Phone viewport: open message has More button opening bottom sheet Window.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  key("Enter");
  await tick();
  const moreThumb = [
    ...document.querySelectorAll('[role="toolbar"] button'),
  ].find((b) => b.textContent === "More");
  expect(moreThumb).toBeDefined();
  await click(moreThumb);
  expect($('[role="dialog"]').textContent).toContain("Find mail from Alice");
  expect($('[role="dialog"]').textContent).toContain("Open in Gmail");
  expect($('[role="dialog"]').textContent).not.toContain("Move to trash");
});

test("move to trash with # and Undo, and never deletes permanently in Trash", async () => {
  await open({ count: 3 });
  key("#");
  expect(rows()).toEqual(["m1", "m2"]);
  expect($('[data-testid="status-notice"]').textContent).toContain(
    "Moved to trash",
  );
  await tick();
  expect(gmail.box.get("m0").labels).toContain("TRASH");
  expect(gmail.asked.some((r) => r.path === "messages/m0/trash")).toBe(true);

  // Undo via Z key untrashing the message back into Inbox.
  key("z");
  expect(rows()).toEqual(["m0", "m1", "m2"]);
  await tick();
  expect(gmail.box.get("m0").labels).toContain("INBOX");
  expect(gmail.box.get("m0").labels).not.toContain("TRASH");
  expect(gmail.asked.some((r) => r.path === "messages/m0/untrash")).toBe(true);

  // Move to trash again (selection is on m1), switch to Trash folder, press # -> never deletes permanently.
  key("#");
  await tick();
  folder("Trash");
  await tick();
  expect(rows()).toEqual(["m1"]);
  const askedBefore = gmail.asked.length;
  key("#");
  await tick();
  expect(rows()).toEqual(["m1"]);
  expect(gmail.asked.length).toBe(askedBefore);
});

test("reply all (A), Cc field, and forward (F) with attachment notice", async () => {
  gmail.add({
    id: "team1",
    from: "Alice <alice@example.invalid>",
    replyTo: "Team <team@example.invalid>",
    to: "Me <me@example.invalid>, Bob <bob@example.invalid>",
    cc: "Carol <carol@example.invalid>, bob@example.invalid, me@example.invalid",
    references: "<root@example.invalid>",
    subject: "Launch plan",
    text: "Original message text.",
    attachments: [
      {
        id: "att-1",
        filename: "spec.pdf",
        mimeType: "application/pdf",
        data: "pdf",
      },
    ],
    date: Date.now(),
  });
  await open({ count: 0 });
  // Normal compose hides Cc until asked for.
  key("c");
  expect($('[aria-label="Cc"]')).toBeNull();
  await click(button("Cc"));
  expect($('[aria-label="Cc"]')).not.toBeNull();
  key("Escape", { on: $("form textarea") });
  expect($("form textarea")).toBeNull();

  // Reply all (A) fills To, Cc (without self or duplicates) and sends threading headers.
  key("a");
  expect($("form h1").textContent).toBe("Reply all");
  expect(people("To")).toEqual(["team@example.invalid"]);
  expect(people("Cc")).toEqual([
    "bob@example.invalid",
    "carol@example.invalid",
  ]);
  expect($('[aria-label="Subject"]').value).toBe("Re: Launch plan");
  type('textarea[aria-label="Message"]', "Count me in.");
  await send();
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(sent()[0].raw).toContain("To: team@example.invalid");
  expect(sent()[0].raw).toContain(
    "Cc: bob@example.invalid, carol@example.invalid",
  );
  expect(sent()[0].raw).toContain("In-Reply-To: <team1@example.invalid>");
  expect(sent()[0].raw).toContain(
    "References: <root@example.invalid> <team1@example.invalid>",
  );

  // Forward (F) quotes headers and body, warns that attachments are not forwarded, and starts a new thread.
  key("f");
  await tick();
  expect($("form h1").textContent).toBe("Forward");
  expect($('[aria-label="Subject"]').value).toBe("Fwd: Launch plan");
  expect($("form").textContent).toContain(
    "Attachments from the original message are not forwarded.",
  );
  const fwdBody = $('textarea[aria-label="Message"]').value;
  expect(fwdBody).toContain("Forwarded message");
  expect(fwdBody).toContain("From: Alice <alice@example.invalid>");
  expect(fwdBody).toContain("Original message text.");
  type('[aria-label="To"]', "dave@example.invalid");
  await send();
  await tick(10_000);
  expect(sent()).toHaveLength(2);
  expect(sent()[1].raw).not.toContain("In-Reply-To:");
  expect(sent()[1].threadId).not.toBe("t-team1");
  expect(
    gmail.asked.filter((r) => r.path === "messages/send").at(-1).body.threadId,
  ).toBeUndefined();
});

test("drafts: Escape window, Always save setting, Drafts folder, update, send, delete, failed save, rich draft", async () => {
  await open({ count: 1 });
  // Escape with nothing written closes immediately.
  key("c");
  key("Escape", { on: $("form textarea") });
  expect($("form textarea")).toBeNull();

  // Escape with something written opens our Window with Save as draft focused; Escape again returns to writing.
  await write("alex@example.invalid", "Proposal", "Draft body v1.");
  key("Escape", { on: $("form textarea") });
  const dlg = $('[role="dialog"]');
  expect(dlg).not.toBeNull();
  expect(dlg.className).toContain("max-md:max-w-none");
  const saveBtn = [...dlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Save as draft",
  );
  const discardBtn = [...dlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Discard",
  );
  expect(saveBtn).toBeDefined();
  expect(discardBtn).toBeDefined();
  expect(document.activeElement).toBe(saveBtn);
  // Escape again returns to writing.
  key("Escape", { on: saveBtn });
  expect($('[role="dialog"]')).toBeNull();
  expect($('textarea[aria-label="Message"]').value).toBe("Draft body v1.");

  // Failed save keeps text and shows error.
  gmail.refuse = ({ path }) => (path === "drafts" ? 500 : undefined);
  key("Escape", { on: $("form textarea") });
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Save as draft",
    ),
  );
  await tick();
  expect($("form textarea")).not.toBeNull();
  expect($('textarea[aria-label="Message"]').value).toBe("Draft body v1.");
  expect(alert()).toContain("Your text is still here");

  // Two quick clicks on Save as draft create only ONE draft.
  const slow = Promise.withResolvers();
  gmail.refuse = ({ method, path }) =>
    method === "POST" && path === "drafts" ? slow.promise : undefined;
  key("Escape", { on: $("form textarea") });
  const save2 = [...$('[role="dialog"]').querySelectorAll("button")].find(
    (b) => b.textContent === "Save as draft",
  );
  act(() => {
    save2.click();
    save2.click();
  });
  slow.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(1);
  gmail.refuse = () => undefined;

  // Open Drafts folder, continue draft, update the same draft, then send it (disappears from Drafts).
  folder("Drafts");
  await tick();
  expect(rows()).toHaveLength(1);
  key("Enter");
  await tick();
  expect($('textarea[aria-label="Message"]').value).toBe("Draft body v1.");
  type('textarea[aria-label="Message"]', "Draft body v2.");
  key("Escape", { on: $("form textarea") });
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Save changes",
    ),
  );
  await tick();
  // Still only 1 draft (updated via PUT, not doubled).
  expect(gmail.drafts.size).toBe(1);
  expect(gmail.asked.some((r) => r.method === "PUT")).toBe(true);

  // Reopen draft and send -> disappears from Drafts.
  key("Enter");
  await tick();
  expect($('textarea[aria-label="Message"]').value).toBe("Draft body v2.");
  await send();
  await tick(10_000);
  expect(gmail.drafts.size).toBe(0);
  expect(rows()).toEqual([]);

  // Setting "Leaving a message you are writing" -> "Always save as draft": hides Discard and saves on Escape without asking.
  await click($('header [aria-label="Settings"]'));
  await click($("#settings-tab-writing"));
  const alwaysBtn = button("Always save as draft");
  expect(alwaysBtn).toBeDefined();
  await click(alwaysBtn);
  key("Escape", { on: document.activeElement });
  await write("alex@example.invalid", "Auto", "Saved on Escape.");
  expect(button("Discard")).toBeUndefined();
  key("Escape", { on: $("form textarea") });
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(1);

  // Deleting a draft in Drafts asks first.
  expect(rows()).toHaveLength(1);
  await click($('[aria-label="Delete draft"]'));
  expect($('[role="dialog"]').textContent).toContain("Delete this draft?");
  await click(button("Cancel"));
  expect(gmail.drafts.size).toBe(1);
  await click($('[aria-label="Delete draft"]'));
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Delete draft",
    ),
  );
  await tick();
  expect(gmail.drafts.size).toBe(0);
  expect(rows()).toEqual([]);

  // Rich draft made in Gmail opens in Gmail instead of our composer.
  const openedUrls = [];
  vi.spyOn(window, "open").mockImplementation((url) => {
    openedUrls.push(String(url));
    return null;
  });
  gmail.addDraft({
    id: "rich1",
    draftId: "d-rich1",
    subject: "Styled in Gmail",
    text: "Styled",
    html: "<p><b>Styled</b></p>",
  });
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(rows()).toEqual(["rich1"]);
  key("Enter");
  await tick();
  expect($("form textarea")).toBeNull();
  expect(openedUrls).toHaveLength(1);
  expect(openedUrls[0]).toContain("#drafts/rich1");
  expect($("main").textContent).toContain("opens in Gmail");
});

test("conversations load thread after open message text, fold others oldest first, and mark unfolded ones read", async () => {
  const base = Date.now();
  gmail.add({
    id: "c1",
    threadId: "t-conv",
    from: "Alice <alice@example.invalid>",
    subject: "Project sync",
    text: "First message in thread.",
    labels: ["INBOX", "UNREAD"],
    date: base - 120_000,
  });
  gmail.add({
    id: "c2",
    threadId: "t-conv",
    from: "Bob <bob@example.invalid>",
    subject: "Project sync",
    text: "Second message in thread.",
    labels: ["INBOX", "UNREAD"],
    date: base - 60_000,
  });
  gmail.add({
    id: "c3",
    threadId: "t-conv",
    from: "Carol <carol@example.invalid>",
    subject: "Project sync",
    text: "Third message in thread.",
    labels: ["INBOX", "UNREAD"],
    date: base,
  });
  await open({ count: 0 });
  // List stays one row per message and makes NO thread request.
  expect(rows()).toEqual(["c3", "c2", "c1"]);
  expect(gmail.asked.some((r) => r.path.startsWith("threads/"))).toBe(false);

  // Hold thread response to prove the open message's own text is never delayed.
  const holdThread = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path.startsWith("threads/") ? holdThread.promise : undefined;

  // Open middle message (c2).
  key("j");
  key("Enter");
  await tick(200);
  expect(text()).toBe("Second message in thread.");
  // Thread request started only after c2's own text loaded.
  const fullIndex = gmail.asked.findIndex(
    (r) =>
      r.path === "messages/c2" && r.url.searchParams.get("format") === "full",
  );
  const threadIndex = gmail.asked.findIndex((r) => r.path === "threads/t-conv");
  expect(fullIndex).toBeGreaterThanOrEqual(0);
  expect(threadIndex).toBeGreaterThan(fullIndex);

  holdThread.resolve();
  await tick();

  // c1 is folded above c2, c3 is folded below c2; both stay unread until unfolded.
  const folded = [...document.querySelectorAll("[data-thread-row]")];
  expect(folded.map((el) => el.getAttribute("data-thread-row"))).toEqual([
    "c1",
    "c3",
  ]);
  expect(folded[0].textContent).toContain("Alice");
  expect(folded[0].textContent).toContain("First message in thread.");
  expect(gmail.box.get("c1").labels).toContain("UNREAD");
  expect(gmail.box.get("c2").labels).not.toContain("UNREAD");
  expect(gmail.box.get("c3").labels).toContain("UNREAD");

  // Unfolding c1 loads its body and marks it read.
  await click(folded[0]);
  await tick();
  const unfolded = $('[data-thread-open="c1"]');
  expect(unfolded).not.toBeNull();
  expect(unfolded.textContent).toContain("First message in thread.");
  expect(gmail.box.get("c1").labels).not.toContain("UNREAD");
  expect(gmail.box.get("c3").labels).toContain("UNREAD");
});

test("unified Settings: single gear button, comma shortcut, tablist navigation, AI state, lazy load, and no kept half-typed key", async () => {
  await open({ count: 2 });
  // Single Settings gear button replaces Aa, Sign out, Disconnect and More.
  const headerButtons = [...$("header").querySelectorAll("button")];
  expect(headerButtons).toHaveLength(1);
  expect(headerButtons[0].getAttribute("aria-label")).toBe("Settings");
  expect(button("Sign out")).toBeUndefined();
  expect(button("Disconnect")).toBeUndefined();
  // No AI request before Settings is opened.
  expect(getAISettings).not.toHaveBeenCalled();

  // Shortcuts window lists comma for Settings.
  key("?");
  await tick();
  expect(dialog()).toContain(", · Settings");
  key("Escape", { on: document.activeElement });
  expect($('[role="dialog"]')).toBeNull();

  // Comma inside search input does NOT open Settings.
  const search = $("#gmail-search");
  search.focus();
  key(",", { on: search });
  expect($('[role="dialog"]')).toBeNull();
  search.blur();

  // Open a message, then open Settings with comma; Escape closes only Settings and returns focus.
  key("Enter");
  await tick(200);
  expect(subject()).toBe("Subject m0");
  getAISettings.mockResolvedValue(noAI);
  const gear = $('header [aria-label="Settings"]');
  gear.focus();
  key(",", { on: document.body });
  await tick();
  expect(getAISettings).toHaveBeenCalledTimes(1);
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  expect(tabs.map((t) => t.id)).toEqual([
    "settings-tab-appearance",
    "settings-tab-trays",
    "settings-tab-ai",
    "settings-tab-assistants",
    "settings-tab-writing",
    "settings-tab-account",
  ]);
  expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  expect(tabs[2].textContent).toContain("No key added");

  // Arrow keys move between sections in the tablist.
  tabs[0].focus();
  key("ArrowDown", { on: tabs[0] });
  expect(document.activeElement).toBe(tabs[1]);
  expect(tabs[1].getAttribute("aria-selected")).toBe("true");
  key("ArrowDown", { on: tabs[1] });
  expect(document.activeElement).toBe(tabs[2]);
  expect(tabs[2].getAttribute("aria-selected")).toBe("true");
  expect($('[role="tabpanel"]').textContent).toContain("Your AI provider");

  // Type a half-typed AI key, then switch tab / close: it must never be kept.
  await click(button("Connect"));
  type('[aria-label="OpenAI API key"]', "sk-half-typed-secret");
  key("Escape", { on: $('[aria-label="OpenAI API key"]') });
  expect($('[role="dialog"]')).toBeNull();
  // Focus returns to the element that was focused before Settings opened.
  expect(document.activeElement).toBe(gear);
  // The open message behind Settings stays open.
  expect(subject()).toBe("Subject m0");
  expect(JSON.stringify(localStorage)).not.toContain("sk-half-typed-secret");

  // Reopen Settings with provider active: shows provider name beside AI and no kept key.
  getAISettings.mockResolvedValue(withKey);
  await click(gear);
  await tick();
  expect($("#settings-tab-ai").textContent).toContain("OpenAI");
  await click($("#settings-tab-ai"));
  expect($('[aria-label="OpenAI API key"]')).toBeNull();
  expect($('[role="dialog"]').textContent).not.toContain(
    "sk-half-typed-secret",
  );

  // Navigate to Writing and Account with arrows.
  $("#settings-tab-ai").focus();
  key("ArrowDown", { on: $("#settings-tab-ai") });
  expect(document.activeElement).toBe($("#settings-tab-assistants"));
  key("ArrowDown", { on: $("#settings-tab-assistants") });
  expect(document.activeElement).toBe($("#settings-tab-writing"));
  expect($('[role="tabpanel"]').textContent).toContain(
    "Leaving a message you are writing",
  );
  expect($('[role="tabpanel"]').textContent).not.toContain("Escape");
  key("ArrowDown", { on: $("#settings-tab-writing") });
  expect(document.activeElement).toBe($("#settings-tab-account"));
  expect($('[role="tabpanel"]').textContent).toContain("me@example.invalid");
  expect($('[role="tabpanel"]').textContent).toContain("Trial inbox");
  expect($('[role="tabpanel"]').textContent).toContain("Manage account");
  expect($('[role="tabpanel"]').textContent).toContain("Disconnect Gmail");
});

test("saved draft Escape/Back offers Save changes and Discard changes without deleting; Delete draft asks first", async () => {
  gmail.addDraft({
    id: "saved1",
    draftId: "d-saved1",
    to: "alex@example.invalid",
    subject: "Saved plan",
    text: "Original draft words.",
  });
  await open({ count: 0 });
  folder("Drafts");
  await tick();
  expect(rows()).toEqual(["saved1"]);

  // Open saved draft: bottom bar has Delete draft (not Discard).
  key("Enter");
  await tick();
  expect($('textarea[aria-label="Message"]').value).toBe(
    "Original draft words.",
  );
  expect(button("Delete draft")).toBeDefined();
  expect(button("Discard")).toBeUndefined();

  // Edit a word, press Escape -> offers Save changes (primary, focused) and Discard changes (quieter).
  type('textarea[aria-label="Message"]', "Changed draft words.");
  key("Escape", { on: $("form textarea") });
  const dlg1 = $('[role="dialog"]');
  expect(dlg1).not.toBeNull();
  const saveChangesBtn = [...dlg1.querySelectorAll("button")].find(
    (b) => b.textContent === "Save changes",
  );
  const discardChangesBtn = [...dlg1.querySelectorAll("button")].find(
    (b) => b.textContent === "Discard changes",
  );
  expect(saveChangesBtn).toBeDefined();
  expect(discardChangesBtn).toBeDefined();
  expect(saveChangesBtn.className).toContain("btn");
  expect(discardChangesBtn.className).toContain("btn-quiet");
  expect(document.activeElement).toBe(saveChangesBtn);

  // Choosing Discard changes closes composer and leaves the saved draft intact in Gmail.
  await click(discardChangesBtn);
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.has("d-saved1")).toBe(true);
  expect(gmail.box.get("saved1").text).toBe("Original draft words.");
  expect(gmail.asked.some((r) => r.method === "DELETE")).toBe(false);

  // Reopen, edit a word, click Back -> same dialog; choose Save changes.
  key("Enter");
  await tick();
  expect($('textarea[aria-label="Message"]').value).toBe(
    "Original draft words.",
  );
  type('textarea[aria-label="Message"]', "Saved revision.");
  await click($('form [aria-label="Back"]'));
  const dlg2 = $('[role="dialog"]');
  expect(dlg2).not.toBeNull();
  const saveBtn2 = [...dlg2.querySelectorAll("button")].find(
    (b) => b.textContent === "Save changes",
  );
  expect(saveBtn2).toBeDefined();
  await click(saveBtn2);
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(1);
  expect(gmail.box.get("saved1").text).toBe("Saved revision.");

  // Deleting a saved draft is only behind "Delete draft", which asks first.
  key("Enter");
  await tick();
  await click(button("Delete draft"));
  const delDlg = $('[role="dialog"]');
  expect(delDlg).not.toBeNull();
  expect(delDlg.textContent).toContain("Delete this draft?");
  await click(
    [...delDlg.querySelectorAll("button")].find(
      (b) => b.textContent === "Cancel",
    ),
  );
  expect($('[role="dialog"]')).toBeNull();
  expect($("form textarea")).not.toBeNull();
  expect(gmail.drafts.has("d-saved1")).toBe(true);

  await click(button("Delete draft"));
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Delete draft",
    ),
  );
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(0);
  expect(rows()).toEqual([]);

  // New message behavior is unchanged: Escape offers Save as draft and Discard.
  await write("alex@example.invalid", "Fresh", "Brand new note.");
  expect(button("Discard")).toBeDefined();
  expect(button("Delete draft")).toBeUndefined();
  key("Escape", { on: $("form textarea") });
  const newDlg = $('[role="dialog"]');
  expect(
    [...newDlg.querySelectorAll("button")]
      .map((b) => b.textContent)
      .filter(Boolean),
  ).toEqual(["Save as draft", "Discard"]);
  await click(
    [...newDlg.querySelectorAll("button")].find(
      (b) => b.textContent === "Discard",
    ),
  );
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(0);
});

test("forward disables Send while loading, shows error with Retry on failure, keeps typed text and cursor position", async () => {
  gmail.add({
    id: "fwd1",
    from: "Alice <alice@example.invalid>",
    subject: "Quarterly report",
    text: "Full original body.",
    date: Date.now(),
  });
  await open({ count: 0 });

  // Hold the full message fetch so Forward opens while loading.
  const hold = Promise.withResolvers();
  let mode = "hold";
  gmail.refuse = ({ path, url }) => {
    if (path === "messages/fwd1" && url.searchParams.get("format") === "full") {
      if (mode === "hold") return hold.promise;
      if (mode === "fail") return 400;
    }
  };

  key("f");
  expect($("form h1").textContent).toBe("Forward");
  // Send is disabled while loading.
  expect(button("Send via Gmail").disabled).toBe(true);

  // User fills To, types text into Message, and places cursor in the middle.
  type('[aria-label="To"]', "dave@example.invalid");
  const area = $('textarea[aria-label="Message"]');
  area.focus();
  type('textarea[aria-label="Message"]', "Hi Dave, please check.");
  area.setSelectionRange(3, 3);

  // Attempting to submit while loading does NOT send.
  act(() => {
    $("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await tick();
  expect(sent()).toHaveLength(0);

  // Make the held request fail -> shows error with Retry, Send stays off, typed text stays.
  mode = "fail";
  hold.resolve(400);
  await tick();
  expect(alert()).toContain("Could not load the forwarded message");
  expect(button("Retry")).toBeDefined();
  expect(button("Send via Gmail").disabled).toBe(true);
  expect(area.value).toBe("Hi Dave, please check.");

  // Submitting after failure still does NOT send without the forwarded text.
  act(() => {
    $("form").dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await tick();
  expect(sent()).toHaveLength(0);

  // Retry succeeds -> typed text stays, forwarded message arrives, cursor stays at 3, Send unlocks.
  area.focus();
  area.setSelectionRange(3, 3);
  mode = "ok";
  await click(button("Retry"));
  await tick();
  expect(alert()).toBeUndefined();
  expect(area.value).toContain("Hi Dave, please check.");
  expect(area.value).toContain("Forwarded message");
  expect(area.value).toContain("Full original body.");
  expect(area.selectionStart).toBe(3);
  expect(area.selectionEnd).toBe(3);
  expect(button("Send via Gmail").disabled).toBe(false);

  await send();
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(sent()[0].text).toContain("Hi Dave, please check.");
  expect(sent()[0].text).toContain("Full original body.");
});

test("Gmail drafts with a signature open in Gmail, while plain ones edit in our composer with their Bcc", async () => {
  const openedUrls = [];
  vi.spyOn(window, "open").mockImplementation((url) => {
    openedUrls.push(String(url));
    return null;
  });
  gmail.addDraft({
    id: "bcc1",
    draftId: "d-bcc1",
    to: "alex@example.invalid",
    bcc: "secret@example.invalid",
    subject: "Has Bcc",
    text: "Plain body",
    date: Date.now() - 3000,
  });
  gmail.addDraft({
    id: "sig1",
    draftId: "d-sig1",
    to: "alex@example.invalid",
    subject: "Has signature",
    text: "Hi",
    html: '<div dir="ltr">Hi<div class="gmail_signature">-- <br>Me</div></div>',
    date: Date.now() - 2000,
  });
  gmail.addDraft({
    id: "plainhtml1",
    draftId: "d-plainhtml1",
    to: "alex@example.invalid",
    subject: "Typed in Gmail",
    text: "Line one\n\nLine two",
    html: '<div dir="ltr">Line one<div><br></div><div>Line two</div></div>',
    date: Date.now() - 1000,
  });
  await open({ count: 0 });
  folder("Drafts");
  await tick();
  expect(rows()).toEqual(["plainhtml1", "sig1", "bcc1"]);

  // Plain-paragraph HTML draft opens in our composer and can be edited.
  key("Enter");
  await tick();
  expect($("form textarea")).not.toBeNull();
  expect($('textarea[aria-label="Message"]').value).toBe(
    "Line one\n\nLine two",
  );
  expect(openedUrls).toHaveLength(0);
  key("Escape", { on: $("form textarea") });
  expect($("form textarea")).toBeNull();

  // Signature draft opens in Gmail.
  key("j");
  key("Enter");
  await tick();
  expect($("form textarea")).toBeNull();
  expect(openedUrls).toHaveLength(1);
  expect(openedUrls[0]).toContain("#drafts/sig1");

  // A Bcc is kept when the draft is saved here.
  key("j");
  key("Enter");
  await tick();
  expect(openedUrls).toHaveLength(1);
  expect(people("Bcc")).toEqual(["secret@example.invalid"]);
  type('textarea[aria-label="Message"]', "Changed body");
  key("Escape", { on: $("form textarea") });
  await click(button("Save changes"));
  await tick();
  expect(gmail.box.get("bcc1") ?? gmail.drafts.get("d-bcc1")).toBeTruthy();
  const kept = [...gmail.box.values()].find((m) => m.subject === "Has Bcc");
  expect(kept.bcc).toBe("secret@example.invalid");
  expect(kept.text).toBe("Changed body");
});

test("reader More button on desktop opens message menu for Reply all, Forward, and toggles closed", async () => {
  gmail.add({
    id: "m-more",
    from: "Alice <alice@example.invalid>",
    to: "Me <me@example.invalid>, Bob <bob@example.invalid>",
    subject: "Quarterly plan",
    text: "Please review the plan.",
    date: Date.now(),
  });
  await open({ count: 0 });
  key("Enter");
  await tick(200);
  expect(subject()).toBe("Quarterly plan");

  const moreBtn = () => $('button[aria-label="More"]');
  expect(moreBtn()).not.toBeNull();
  expect(moreBtn().getAttribute("aria-haspopup")).toBe("menu");
  expect(moreBtn().getAttribute("aria-expanded")).toBe("false");

  // Clicking More opens the existing menu with Reply all and Forward.
  await click(moreBtn());
  const menu = () => $('[role="menu"]');
  expect(menu()).not.toBeNull();
  expect(moreBtn().getAttribute("aria-expanded")).toBe("true");
  const items = () =>
    [...(menu()?.querySelectorAll('[role="menuitem"]') ?? [])].map((el) =>
      el.textContent.trim(),
    );
  expect(items().some((t) => t.startsWith("Reply all"))).toBe(true);
  expect(items().some((t) => t.startsWith("Forward"))).toBe(true);
  expect(items().some((t) => t.includes("Find mail from Alice"))).toBe(true);

  // Escape closes only the menu, leaving the open message visible.
  key("Escape");
  expect(menu()).toBeNull();
  expect(subject()).toBe("Quarterly plan");

  // Reopen, then mousedown + click on More toggles it closed (does not immediately reopen).
  await click(moreBtn());
  expect(menu()).not.toBeNull();
  act(() => {
    moreBtn().dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    moreBtn().click();
  });
  expect(menu()).toBeNull();

  // Choosing Reply all from the menu opens Reply all composer.
  await click(moreBtn());
  await click(
    [...menu().querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent.startsWith("Reply all"),
    ),
  );
  expect($("form h1").textContent).toBe("Reply all");
  key("Escape", { on: $("form textarea") });
  expect(subject()).toBe("Quarterly plan");

  // Choosing Forward from the menu opens Forward composer.
  await click(moreBtn());
  await click(
    [...menu().querySelectorAll('[role="menuitem"]')].find((el) =>
      el.textContent.startsWith("Forward"),
    ),
  );
  expect($("form h1").textContent).toBe("Forward");
  key("Escape", { on: $("form textarea") });
});

test("Delete this draft? focuses Cancel in both the composer and the Drafts folder", async () => {
  gmail.addDraft({
    id: "del-focus",
    draftId: "d-del-focus",
    to: "alex@example.invalid",
    subject: "Keep me safe",
    text: "Important draft words.",
  });
  await open({ count: 0 });
  folder("Drafts");
  await tick();
  expect(rows()).toEqual(["del-focus"]);

  // Drafts folder delete button -> Cancel has focus, so activating the focused button keeps the draft.
  await click($('[aria-label="Delete draft"]'));
  const listDlg = $('[role="dialog"]');
  expect(listDlg).not.toBeNull();
  expect(listDlg.textContent).toContain("Delete this draft?");
  const listCancel = [...listDlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Cancel",
  );
  const listDelete = [...listDlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Delete draft",
  );
  expect(document.activeElement).toBe(listCancel);
  expect(document.activeElement).not.toBe(listDelete);
  await click(document.activeElement);
  expect($('[role="dialog"]')).toBeNull();
  expect(gmail.drafts.has("d-del-focus")).toBe(true);

  // Drafts folder # shortcut -> Cancel also has focus.
  key("#");
  const keyDlg = $('[role="dialog"]');
  expect(keyDlg).not.toBeNull();
  const keyCancel = [...keyDlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Cancel",
  );
  expect(document.activeElement).toBe(keyCancel);
  await click(keyCancel);
  expect(gmail.drafts.has("d-del-focus")).toBe(true);

  // Composer Delete draft -> Cancel has focus, so activating the focused button keeps the draft open.
  key("Enter");
  await tick();
  expect($('textarea[aria-label="Message"]').value).toBe(
    "Important draft words.",
  );
  await click(button("Delete draft"));
  const composeDlg = $('[role="dialog"]');
  expect(composeDlg).not.toBeNull();
  expect(composeDlg.textContent).toContain("Delete this draft?");
  const composeCancel = [...composeDlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Cancel",
  );
  const composeDelete = [...composeDlg.querySelectorAll("button")].find(
    (b) => b.textContent === "Delete draft",
  );
  expect(document.activeElement).toBe(composeCancel);
  expect(document.activeElement).not.toBe(composeDelete);
  await click(document.activeElement);
  expect($('[role="dialog"]')).toBeNull();
  expect($("form textarea")).not.toBeNull();
  expect(gmail.drafts.has("d-del-focus")).toBe(true);
});

test("saving a forward as a draft waits for the original and asks with a warning on failure, including under Always save as draft", async () => {
  const base = Date.now();
  for (let i = 1; i <= 5; i++) {
    gmail.add({
      id: `fwd-save${i}`,
      from: "Alice <alice@example.invalid>",
      subject: `Report ${i}`,
      text: `Original body ${i}.`,
      date: base - i * 1000,
    });
  }
  await open({ count: 0 });
  const draftTexts = () =>
    [...gmail.drafts.values()].map((msgId) => gmail.box.get(msgId).text);

  // 1. Ask mode: saving while original is still loading waits for it and saves with forwarded text.
  let hold = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path === "messages/fwd-save1" && url.searchParams.get("format") === "full"
      ? hold.promise
      : undefined;
  key("f");
  type('[aria-label="To"]', "dave@example.invalid");
  type('textarea[aria-label="Message"]', "Note 1.");
  key("Escape", { on: $("form textarea") });
  expect($('[role="dialog"]').textContent).toContain("still loading");
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Save as draft",
    ),
  );
  await tick();
  // Still waiting — no draft saved yet without the forwarded text.
  expect(gmail.drafts.size).toBe(0);
  expect($("form textarea")).not.toBeNull();
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(1);
  expect(draftTexts()[0]).toContain("Note 1.");
  expect(draftTexts()[0]).toContain("Original body 1.");

  // 2. Ask mode: saving while original is still loading and it fails -> does NOT save, asks with missing-text warning.
  key("j");
  hold = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path === "messages/fwd-save2" && url.searchParams.get("format") === "full"
      ? hold.promise
      : undefined;
  key("f");
  type('textarea[aria-label="Message"]', "Note 2.");
  key("Escape", { on: $("form textarea") });
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Save as draft",
    ),
  );
  await tick();
  expect(gmail.drafts.size).toBe(1);
  hold.resolve(400);
  await tick();
  // Did not save; question explains forwarded text will be missing and lets person choose.
  expect(gmail.drafts.size).toBe(1);
  const failDlg1 = $('[role="dialog"]');
  expect(failDlg1).not.toBeNull();
  expect(failDlg1.textContent).toContain("forwarded text will be missing");
  const cancelBtn1 = [...failDlg1.querySelectorAll("button")].find(
    (b) => b.textContent === "Cancel",
  );
  expect(document.activeElement).toBe(cancelBtn1);
  // Cancel returns to composer without saving.
  await click(cancelBtn1);
  expect($('[role="dialog"]')).toBeNull();
  expect($("form textarea")).not.toBeNull();
  expect(gmail.drafts.size).toBe(1);
  // Pressing Escape again asks with the same warning; choosing Save without forwarded text saves it.
  key("Escape", { on: $("form textarea") });
  const failDlg2 = $('[role="dialog"]');
  expect(failDlg2.textContent).toContain("forwarded text will be missing");
  await click(
    [...failDlg2.querySelectorAll("button")].find(
      (b) => b.textContent === "Save without forwarded text",
    ),
  );
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(2);
  expect(draftTexts()[1]).toContain("Note 2.");
  gmail.refuse = () => undefined;

  // 3. Always save as draft: leaving while original is still loading waits, then saves with forwarded text.
  act(() => setReading({ escape: "Always save as draft" }));
  key("j");
  hold = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path === "messages/fwd-save3" && url.searchParams.get("format") === "full"
      ? hold.promise
      : undefined;
  key("f");
  type('textarea[aria-label="Message"]', "Auto note 3.");
  key("Escape", { on: $("form textarea") });
  await tick();
  expect(gmail.drafts.size).toBe(2);
  expect($("form textarea")).not.toBeNull();
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(3);
  expect(draftTexts()[2]).toContain("Auto note 3.");
  expect(draftTexts()[2]).toContain("Original body 3.");

  // 4. Always save as draft: leaving while original is still loading and it fails -> asks instead of saving silently.
  key("j");
  hold = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path === "messages/fwd-save4" && url.searchParams.get("format") === "full"
      ? hold.promise
      : undefined;
  key("f");
  type('textarea[aria-label="Message"]', "Auto note 4.");
  key("Escape", { on: $("form textarea") });
  await tick();
  expect(gmail.drafts.size).toBe(3);
  hold.resolve(400);
  await tick();
  expect(gmail.drafts.size).toBe(3);
  const autoFailDlg1 = $('[role="dialog"]');
  expect(autoFailDlg1).not.toBeNull();
  expect(autoFailDlg1.textContent).toContain("forwarded text will be missing");
  await click(
    [...autoFailDlg1.querySelectorAll("button")].find(
      (b) => b.textContent === "Discard",
    ),
  );
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(3);

  // 5. Always save as draft: original already failed before leaving -> still asks.
  key("j");
  gmail.refuse = ({ path, url }) =>
    path === "messages/fwd-save5" && url.searchParams.get("format") === "full"
      ? 400
      : undefined;
  key("f");
  await tick();
  expect(alert()).toContain("Could not load the forwarded message");
  type('textarea[aria-label="Message"]', "Auto note 5.");
  key("Escape", { on: $("form textarea") });
  await tick();
  expect(gmail.drafts.size).toBe(3);
  const autoFailDlg2 = $('[role="dialog"]');
  expect(autoFailDlg2).not.toBeNull();
  expect(autoFailDlg2.textContent).toContain("forwarded text will be missing");
  await click(
    [...autoFailDlg2.querySelectorAll("button")].find(
      (b) => b.textContent === "Save without forwarded text",
    ),
  );
  await tick();
  expect($("form textarea")).toBeNull();
  expect(gmail.drafts.size).toBe(4);
  expect(draftTexts()[3]).toContain("Auto note 5.");
});

test("undoing Trash when /modify fails does not show message in Inbox and tells the person", async () => {
  await open({ count: 2 });
  // Trash m0 from Inbox -> Undo bar offers Undo.
  key("#");
  await tick();
  expect(rows()).toEqual(["m1"]);
  expect(gmail.box.get("m0").labels).toEqual(["UNREAD", "TRASH"]);

  // Fail /modify when restoring INBOX after /untrash succeeds.
  gmail.refuse = ({ path }) =>
    path === "messages/m0/modify" ? 400 : undefined;
  await click(
    [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Undo"),
    ),
  );
  await tick();
  expect(rows()).toEqual(["m1"]);
  expect(gmail.box.get("m0").labels).toEqual(["UNREAD"]);
  expect(alert()).toContain("could not complete");
});

test("openDraft ignores stale slow drafts across moves, messages, composing, deleting, leaving, sign-out and account switch, and preserves text on undo send", async () => {
  const plainA = gmail.addDraft({
    id: "slow-a",
    draftId: "d-slow-a",
    to: "a@example.invalid",
    subject: "Slow A",
    text: "Body A",
    date: Date.now() - 1000,
  });
  const richB = gmail.addDraft({
    id: "slow-b",
    draftId: "d-slow-b",
    to: "b@example.invalid",
    subject: "Slow Rich B",
    text: "Bold",
    html: "<p><b>Bold</b></p>",
    date: Date.now() - 2000,
  });
  await open({ count: 2 });
  const winOpen = vi.spyOn(window, "open").mockImplementation(() => null);

  // 1. Switch folder while a slow draft is loading -> ignored.
  folder("Drafts");
  await tick();
  let hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-a" ? hold.promise : undefined;
  await click($("#gmail-slow-a"));
  folder("Inbox");
  await tick();
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(rows()).toEqual(["m0", "m1"]);

  // 2. Start writing while a slow plain draft and slow rich draft load -> neither replaces compose nor opens a tab.
  folder("Drafts");
  await tick();
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-a" ? hold.promise : undefined;
  await click($("#gmail-slow-a"));
  await write("friend@example.invalid", "My note", "Keep this text");
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($('textarea[aria-label="Message"]').value).toBe("Keep this text");
  expect($('[aria-label="Subject"]').value).toBe("My note");
  // Queue send, then Undo send -> text is preserved (writing session key does not lose it).
  await send();
  expect($("form textarea")).toBeNull();
  await click(button("Undo"));
  expect($('textarea[aria-label="Message"]').value).toBe("Keep this text");
  expect($('[aria-label="Subject"]').value).toBe("My note");
  // Discard current draft.
  key("Escape", { on: $("form textarea") });
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Discard",
    ),
  );
  expect($("form textarea")).toBeNull();

  // 3. Slow rich draft while user starts writing -> never opens a tab.
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-b" ? hold.promise : undefined;
  await click($("#gmail-slow-b"));
  await write("other@example.invalid", "Writing", "Do not disturb");
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect(winOpen).not.toHaveBeenCalled();
  expect($('textarea[aria-label="Message"]').value).toBe("Do not disturb");
  key("Escape", { on: $("form textarea") });
  await click(
    [...$('[role="dialog"]').querySelectorAll("button")].find(
      (b) => b.textContent === "Discard",
    ),
  );

  // 4. Slow draft while user deletes that draft -> ignored.
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-a" ? hold.promise : undefined;
  await click($("#gmail-slow-a"));
  await click(
    $("#gmail-slow-a").parentElement.querySelector(
      '[aria-label="Delete draft"]',
    ),
  );
  await click(button("Delete draft"));
  await tick();
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(alert()).toBeUndefined();

  // 5. Slow draft while user opens a regular message in search -> ignored.
  const plainC = gmail.addDraft({
    id: "slow-c",
    draftId: "d-slow-c",
    to: "c@example.invalid",
    subject: "Slow C",
    text: "Body C",
    date: Date.now() - 500,
  });
  folder("Inbox");
  await tick();
  type("#gmail-search", "Slow");
  act(() => $("#gmail-search").form.requestSubmit());
  await tick();
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-c" ? hold.promise : undefined;
  await click($("#gmail-slow-c"));
  // Clear search and open m0.
  type("#gmail-search", "");
  await tick();
  await click($("#gmail-m0"));
  await tick();
  expect(subject()).toBe("Subject m0");
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(subject()).toBe("Subject m0");

  // 6. Slow rich draft while leaving (active=false) -> ignored, no tab opened.
  key("Escape");
  folder("Drafts");
  await tick();
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-b" ? hold.promise : undefined;
  await click($("#gmail-slow-b"));
  await draw(false);
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect(winOpen).not.toHaveBeenCalled();

  // 7. Slow draft while session expires (signed out / another account) -> ignored without error.
  await draw(true);
  await tick();
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-slow-c" ? hold.promise : undefined;
  await click($("#gmail-slow-c"));
  gmail.keys.clear();
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    address: "me@example.invalid",
  });
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect($("h1")?.textContent).toBe("Gmail session ended");
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick();
  expect($("form textarea")).toBeNull();
  expect(plainA.id).toBe("slow-a");
  expect(richB.id).toBe("slow-b");
  expect(plainC.id).toBe("slow-c");
});

test("reader links with leading spaces or control chars normalize href, keep target=_blank rel=noreferrer and real-site warnings", async () => {
  gmail.add({
    id: "norm-links",
    html: `<p><a href=" https://evil.example/a ">bank.example</a> · <a href="&#9;https://evil.example/b">Docs</a> · <a href=" mailto:thief@evil.example ">help@bank.example</a> · <a href="&#7; tel:+1-555-0199 ">bank.example</a></p>`,
  });
  await open({ count: 0 });
  key("Enter");
  await tick();
  const links = [...document.querySelectorAll("article .prose-mail a")];
  expect(links).toHaveLength(4);
  expect(links[0].getAttribute("href")).toBe("https://evil.example/a");
  expect(links[0].target).toBe("_blank");
  expect(links[0].rel).toBe("noreferrer");
  expect(links[0].textContent).toBe("bank.example (evil.example)");

  expect(links[1].getAttribute("href")).toBe("https://evil.example/b");
  expect(links[1].target).toBe("_blank");
  expect(links[1].rel).toBe("noreferrer");

  expect(links[2].getAttribute("href")).toBe("mailto:thief@evil.example");
  expect(links[2].target).toBe("");
  expect(links[2].textContent).toBe("help@bank.example (thief@evil.example)");

  expect(links[3].getAttribute("href")).toBe("tel:+1-555-0199");
  expect(links[3].target).toBe("");
  expect(links[3].textContent).toBe("bank.example (tel:+1-555-0199)");
});

test("Gmail draft with named To/Cc recipients edits, saves and sends without losing any recipient", async () => {
  const named = gmail.addDraft({
    id: "named1",
    draftId: "d-named1",
    to: 'Alice Smith <alice@example.com>, "Rao, Asha" <asha@example.com>',
    cc: '"Patel, Dev" <dev@example.com>',
    subject: "Launch",
    text: "Initial note",
  });
  await open({ count: 0 });
  folder("Drafts");
  await tick();
  await click($("#gmail-named1"));
  await tick();
  const toField = $('[aria-label="To"]');
  expect(toField.validity.valid).toBe(true);
  expect(people("To")).toEqual([
    "alice@example.com",
    "asha@example.com",
  ]);
  expect(people("Cc")).toEqual(["dev@example.com"]);

  // Save updated body -> all recipients remain intact.
  type('textarea[aria-label="Message"]', "Updated note");
  key("Escape", { on: $("form textarea") });
  await click(button("Save changes"));
  await tick();
  const stored = gmail.box.get(named.id);
  expect(stored.to).toBe("alice@example.com, asha@example.com");
  expect(stored.cc).toBe("dev@example.com");

  // Reopen and send -> succeeds with all recipients.
  await click($("#gmail-named1"));
  await tick();
  await send();
  await tick(10_000);
  expect(sent()).toHaveLength(1);
  expect(sent()[0].to).toBe("alice@example.com, asha@example.com");
  expect(sent()[0].cc).toBe("dev@example.com");
});

test("sparse search does not keep auto-loading pages without canPredict() or api.room(), while explicit scroll and button still load more", async () => {
  gmail.add({
    id: "hit0",
    subject: "needle zero",
    labels: [],
    date: Date.now() - 1000,
  });
  gmail.add({
    id: "hit1",
    subject: "needle one",
    labels: [],
    date: Date.now() - 2000,
  });
  gmail.add({
    id: "hit2",
    subject: "needle two",
    labels: [],
    date: Date.now() - 3000,
  });

  // Intercept messages? list for q=needle to simulate sparse pages with nextPageToken.
  const sparsePages = new Map([
    [
      "",
      { messages: [{ id: "hit0", threadId: "t-hit0" }], nextPageToken: "p2" },
    ],
    ["p2", { messages: [], nextPageToken: "p3" }],
    [
      "p3",
      { messages: [{ id: "hit1", threadId: "t-hit1" }], nextPageToken: "p4" },
    ],
    ["p4", { messages: [{ id: "hit2", threadId: "t-hit2" }] }],
  ]);
  const realFetch = gmail.fetch;
  let sparseCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      if (
        String(input).endsWith("/batch/gmail/v1") &&
        typeof init.body === "string"
      ) {
        const match = /GET \/gmail\/v1\/users\/me\/messages\?([^\r\n]+)/.exec(
          init.body,
        );
        if (match) {
          const sp = new URLSearchParams(match[1]);
          if (sp.get("q") === "needle") {
            sparseCalls++;
            const tok = sp.get("pageToken") ?? "";
            const page = sparsePages.get(tok) ?? { messages: [] };
            const body = `--batch_s\r\nContent-Type: application/http\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(page)}\r\n--batch_s--`;
            return new Response(body, {
              status: 200,
              headers: { "Content-Type": "multipart/mixed; boundary=batch_s" },
            });
          }
        }
      }
      return realFetch(input, init);
    }),
  );

  // Disable canPredict() via Save-Data.
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: true },
  });

  await open({ count: 0 });
  // Pressing "/" marks used.current = true before searching.
  key("/");
  type("#gmail-search", "needle");
  act(() => $("#gmail-search").form.requestSubmit());
  await tick(200);
  // Only page 1 loaded — did NOT keep loading pages 2, 3, 4 by itself!
  expect(sparseCalls).toBe(1);
  expect(rows()).toEqual(["hit0"]);

  // Clicking "Load older messages" loads page 2 (0 hits) and then stops.
  await click(button("Load older messages"));
  await tick(200);
  expect(sparseCalls).toBe(2);
  expect(rows()).toEqual(["hit0"]);

  // Explicit scroll loads page 3 (1 hit) and then stops.
  const pane = $("#gmail-hit0").parentElement;
  act(() => pane.dispatchEvent(new Event("scroll")));
  await tick(200);
  expect(sparseCalls).toBe(3);
  expect(rows()).toEqual(["hit0", "hit1"]);

  // Restore connection.
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: undefined,
  });
});

/** Two mailboxes of one person. Each has its own messages and its own key. */
const boxes = [
  ["AAAAAAAAAAAAAAAA", "me@example.invalid", "good"],
  ["BBBBBBBBBBBBBBBB", "work@example.invalid", "work"],
].map(([id, address, token]) => ({ id, address, token }));
async function openTwo({ search = "", known = true } = {}) {
  const work = fakeGmail();
  work.keys = new Set(["work"]);
  gmail.add({ id: "m0", subject: "At home" });
  work.add({ id: "w0", subject: "At work" });
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init) => {
      const key = new Headers(init?.headers).get("authorization");
      return (key === "Bearer work" ? work : gmail).fetch(input, init);
    }),
  );
  const mailboxes = boxes.map(({ id, address }) => ({
    id,
    address,
    access: "modify",
    linked: true,
  }));
  const answer = (mailbox = boxes[0].id, list = mailboxes) => {
    const box = boxes.find(({ id }) => id === mailbox);
    return list.some(({ id }) => id === mailbox)
      ? {
          ...link,
          address: box.address,
          token: box.token,
          mailbox,
          mailboxes: list,
        }
      : { available: true, linked: false, mailboxes: list };
  };
  getGmail.mockImplementation(async (asked) => answer(asked?.mailbox));
  localStorage.setItem("shreemail.gmail", "user_1 modify");
  if (known)
    localStorage.setItem(
      "shreemail.gmail.mailboxes",
      JSON.stringify({ owner: "user_1", list: mailboxes }),
    );
  history.replaceState(null, "", "/gmail" + search);
  await draw();
  await tick();
  return { work, answer, mailboxes };
}
const tabs = () =>
  [...document.querySelectorAll('nav[aria-label="Inboxes"] button')].map(
    (b) => (b.getAttribute("aria-current") ? "*" : "") + b.textContent,
  );
const second = { altKey: true, code: "Digit2" };

test("several inboxes are tabs, and a click or a key changes between them", async () => {
  await openTwo();
  expect(tabs()).toEqual(["*me@example.invalid", "work@example.invalid"]);
  expect(rows()).toEqual(["m0"]);
  await click(button("work@example.invalid"));
  await tick();
  expect(tabs()).toEqual(["me@example.invalid", "*work@example.invalid"]);
  expect(rows()).toEqual(["w0"]);
  key("1", { altKey: true, code: "Digit1" });
  expect(rows()).toEqual(["m0"]);
  // On a Mac the key types a sign, so only its place on the keyboard counts.
  key("™", second);
  expect(rows()).toEqual(["w0"]);
  // There is no third one, and the number alone belongs to the trays.
  key("3", { altKey: true, code: "Digit3" });
  key("1", { code: "Digit1" });
  expect(rows()).toEqual(["w0"]);
});

const pointer = (type, x, on = window, more = {}) =>
  act(() => {
    const e = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      buttons: more.buttons ?? 1,
    });
    Object.assign(e, { pointerId: 1, isPrimary: true, pointerType: "mouse" });
    if (more.pointerType) e.pointerType = more.pointerType;
    on.dispatchEvent(e);
  });
/** Tabs of 100 pixels each, as jsdom has no layout. */
async function layTabs() {
  await act(() => import("../src/gmail/move-tabs"));
  await tick();
  const strip = $('nav[aria-label="Inboxes"]');
  strip.getBoundingClientRect = () => ({ left: 0, right: 200, width: 200 });
  [...strip.children].forEach((tab) => {
    tab.getBoundingClientRect = () => {
      const left = [...strip.children].indexOf(tab) * 100;
      return { left, right: left + 100, width: 100 };
    };
  });
  return strip;
}

test("a tab dragged to the left opens first next time", async () => {
  await openTwo();
  const strip = await layTabs();
  const work = button("work@example.invalid");
  pointer("pointerdown", 150, work);
  pointer("pointermove", 90);
  pointer("pointerup", 60);
  await click(work);
  expect(tabs()).toEqual(["work@example.invalid", "*me@example.invalid"]);
  expect(rows()).toEqual(["m0"]);
  // The keys count from the left too.
  key("1", { altKey: true, code: "Digit1" });
  await tick();
  expect(rows()).toEqual(["w0"]);
  key("2", second);
  // What the server says later does not put them back.
  vi.setSystemTime(Date.now() + 3_600_000);
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(tabs()).toEqual(["work@example.invalid", "*me@example.invalid"]);
  expect(strip.children[0].style.cssText).toBe("");
  // The list kept for next time is the one of the first tab.
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  hidden.mockRestore();
  expect(JSON.parse(localStorage.getItem("shreemail.inbox")).address).toBe(
    "work@example.invalid",
  );
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await draw();
  await tick();
  expect(tabs()).toEqual(["*work@example.invalid", "me@example.invalid"]);
  expect(rows()).toEqual(["w0"]);
});

test("another order made in a second tab of the browser is taken over", async () => {
  const { answer, mailboxes } = await openTwo();
  const third = { ...mailboxes[0], id: "CCCCCCCCCCCCCCCC", address: "c@x.y" };
  const place = "shreemail.gmail.mailboxes";
  const list = [mailboxes[1], mailboxes[0]];
  localStorage.setItem(place, JSON.stringify({ owner: "user_1", list }));
  // This page had the other one first, and no longer keeps its list.
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  hidden.mockRestore();
  expect(localStorage.getItem("shreemail.inbox")).toBeNull();
  getGmail.mockImplementation(async (asked) =>
    answer(asked?.mailbox, [third, ...mailboxes]),
  );
  vi.setSystemTime(Date.now() + 3_600_000);
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(tabs()).toEqual([
    "work@example.invalid",
    "*me@example.invalid",
    "c@x.y",
  ]);
  expect(JSON.parse(localStorage.getItem(place)).list).toHaveLength(3);
});

test("a move that the browser breaks off leaves the tabs as they were", async () => {
  await openTwo();
  await layTabs();
  const work = button("work@example.invalid");
  for (const end of [
    () => pointer("pointercancel", 20),
    () => pointer("blur", 0),
    () => pointer("pointermove", 20, window, { buttons: 0 }),
  ]) {
    pointer("pointerdown", 150, work);
    pointer("pointermove", 20);
    expect(work.style.transform).not.toBe("");
    end();
    pointer("pointerup", 20);
    expect(work.style.cssText).toBe("");
    expect(tabs()).toEqual(["*me@example.invalid", "work@example.invalid"]);
  }
});

test("tabs can be moved when the browser keeps nothing", async () => {
  await openTwo();
  await layTabs();
  const blocked = () => {
    throw Error("blocked");
  };
  const spies = ["getItem", "setItem", "removeItem"].map((name) =>
    vi.spyOn(Storage.prototype, name).mockImplementation(blocked),
  );
  pointer("pointerdown", 150, button("work@example.invalid"));
  pointer("pointermove", 20);
  pointer("pointerup", 20);
  await tick();
  spies.forEach((spy) => spy.mockRestore());
  expect(tabs()).toEqual(["work@example.invalid", "*me@example.invalid"]);
});

test("a small move is a click, and Escape puts a dragged tab back", async () => {
  await openTwo();
  await layTabs();
  const work = button("work@example.invalid");
  pointer("pointerdown", 150, work);
  pointer("pointermove", 147);
  pointer("pointerup", 147);
  await click(work);
  expect(tabs()).toEqual(["me@example.invalid", "*work@example.invalid"]);
  pointer("pointerdown", 150, work);
  pointer("pointermove", 20);
  key("Escape");
  pointer("pointermove", 10);
  pointer("pointerup", 10);
  await tick();
  expect(tabs()).toEqual(["me@example.invalid", "*work@example.invalid"]);
  expect(work.style.cssText).toBe("");
});

test("a finger rests on a tab before it moves it, or else it scrolls", async () => {
  await openTwo();
  const strip = await layTabs();
  const work = button("work@example.invalid");
  const touch = { pointerType: "touch" };
  const scrolls = () =>
    strip.dispatchEvent(new Event("touchmove", { cancelable: true }));
  pointer("pointerdown", 150, work, touch);
  pointer("pointermove", 60, window, touch);
  await tick(400);
  expect(scrolls()).toBe(true);
  pointer("pointerup", 60, window, touch);
  expect(tabs()[0]).toBe("*me@example.invalid");
  pointer("pointerdown", 150, work, touch);
  await tick(400);
  expect(scrolls()).toBe(false);
  pointer("pointermove", 60, window, touch);
  pointer("pointerup", 60, window, touch);
  expect(tabs()).toEqual(["work@example.invalid", "*me@example.invalid"]);
  // A touch may end without a click, and then the next one counts again.
  await tick();
  await click(work);
  expect(tabs()[0]).toBe("*work@example.invalid");
});

test("the other inboxes load quietly, so changing to them asks for nothing", async () => {
  const { work } = await openTwo();
  expect(work.asked).toHaveLength(0);
  await tick(3000);
  expect(work.asked.length).toBeGreaterThan(0);
  const before = getGmail.mock.calls.length;
  key("2", second);
  expect(rows()).toEqual(["w0"]);
  expect(getGmail).toHaveBeenCalledTimes(before);
});

test("what is written in one inbox waits there and goes out from there", async () => {
  const { work } = await openTwo();
  await write("a@example.invalid", "Mine", "From home only");
  expect($("form").textContent).toContain("From me@example.invalid");
  // In a field, Option and a number types a sign.
  key("™", { ...second, on: $('textarea[aria-label="Message"]') });
  expect($('textarea[aria-label="Message"]')).not.toBeNull();
  key("™", second);
  await tick();
  expect($('textarea[aria-label="Message"]')).toBeNull();
  expect(rows()).toEqual(["w0"]);
  await click($('[aria-label="Add an inbox"]'));
  expect(button("Continue with Google").disabled).toBe(true);
  key("Escape", { on: $('[role="dialog"]') });
  await tick();
  key("1", { altKey: true, code: "Digit1" });
  expect($('textarea[aria-label="Message"]').value).toBe("From home only");
  await send();
  key("2", second);
  await tick(20_000);
  expect(sent()).toHaveLength(1);
  expect([...work.box.values()].filter((m) => m.raw)).toHaveLength(0);
});

test("adding an inbox goes to Google and comes back to its tab", async () => {
  await openTwo({ search: "?mailbox=" + boxes[1].id, known: false });
  expect(location.search).toBe("");
  expect(rows()).toEqual(["w0"]);
  expect(tabs()).toEqual(["me@example.invalid", "*work@example.invalid"]);
  await click($('[aria-label="Add an inbox"]'));
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    url: "#google",
  });
  await click(button("Continue with Google"));
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({
    action: "start",
    access: "readonly",
  });
  // The ones linked already are still known on the way back.
  expect(localStorage.getItem("shreemail.gmail")).toBe("user_1 modify");
});

test("an inbox that could not be added says why, over the mail", async () => {
  await openTwo({ search: "?problem=cancelled" });
  expect(rows()).toEqual(["m0"]);
  expect($('[role="dialog"]').textContent).toContain("Nothing was linked");
});

test("disconnecting one inbox leaves the others open", async () => {
  const { answer, mailboxes } = await openTwo();
  await click(button("work@example.invalid"));
  await tick();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    revoked: true,
    mailboxes: [mailboxes[0]],
  });
  getGmail.mockImplementation(async (asked) =>
    answer(asked?.mailbox, [mailboxes[0]]),
  );
  await click($('header [aria-label="Settings"]'));
  await click($("#settings-tab-account"));
  await click(button("Disconnect Gmail"));
  await tick();
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({
    action: "unlink",
    mailbox: boxes[1].id,
  });
  expect(rows()).toEqual(["m0"]);
  expect(tabs()).toEqual([]);
  expect($("header").textContent).toContain("me@example.invalid");
  expect(localStorage.getItem("shreemail.gmail")).toBe("user_1 modify");
});

test("an inbox whose link has ended says so and keeps the others in reach", async () => {
  const { mailboxes } = await openTwo();
  const list = [mailboxes[0], { ...mailboxes[1], linked: false }];
  getGmail.mockImplementation(async () => ({
    available: true,
    linked: false,
    address: boxes[1].address,
    mailbox: boxes[1].id,
    mailboxes: list,
  }));
  key("2", second);
  await tick();
  expect($("h1").textContent).toBe("Link ended");
  changeGmail.mockResolvedValue({
    available: true,
    linked: false,
    url: "#google",
  });
  await click(button("Continue with Google"));
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({
    action: "start",
    access: "modify",
    mailbox: boxes[1].id,
  });
  await click(button("me@example.invalid"));
  expect(rows()).toEqual(["m0"]);
});

test("an inbox disconnected in another tab gives way to one that is left", async () => {
  const { answer, mailboxes } = await openTwo();
  getGmail.mockImplementation(async (asked) =>
    answer(asked?.mailbox, [mailboxes[0]]),
  );
  key("2", second);
  await tick();
  expect(rows()).toEqual(["m0"]);
  expect(tabs()).toEqual([]);
});

test("a message begun in an inbox disconnected elsewhere stays in reach", async () => {
  const { answer, mailboxes } = await openTwo();
  key("2", second);
  await tick();
  await write("a@example.invalid", "Mine", "Not sent yet");
  key("1", { altKey: true, code: "Digit1" });
  // The first one hears, when its next key is due, that the other is gone.
  getGmail.mockImplementation(async (asked) =>
    answer(asked?.mailbox, [mailboxes[0]]),
  );
  vi.setSystemTime(Date.now() + 3_600_000);
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(tabs()).toEqual(["*me@example.invalid", "work@example.invalid"]);
  // What is kept on the device names only what is still linked.
  const kept = JSON.parse(localStorage.getItem("shreemail.gmail.mailboxes"));
  expect(kept.list.map(({ id }) => id)).toEqual([boxes[0].id]);
  key("2", second);
  await tick();
  expect(
    $('textarea[aria-label="Message"]')?.value ?? $("textarea").value,
  ).toContain("Not sent yet");
  expect(held()).toBe(true);
});

test("an inbox with nothing unsent goes when it was disconnected elsewhere", async () => {
  const { answer, mailboxes } = await openTwo();
  key("2", second);
  await tick();
  key("1", { altKey: true, code: "Digit1" });
  getGmail.mockImplementation(async (asked) =>
    answer(asked?.mailbox, [mailboxes[0]]),
  );
  vi.setSystemTime(Date.now() + 3_600_000);
  await click($('[aria-label="Refresh"]'));
  await tick();
  expect(tabs()).toEqual([]);
  expect(rows()).toEqual(["m0"]);
});

test("two inboxes that end at once leave the third one open", async () => {
  const { mailboxes } = await openTwo();
  key("2", second);
  await tick();
  const third = {
    ...mailboxes[0],
    id: "CCCCCCCCCCCCCCCC",
    address: "c@x.invalid",
  };
  getGmail.mockImplementation(async (asked) =>
    asked?.mailbox === third.id
      ? {
          ...link,
          address: third.address,
          mailbox: third.id,
          mailboxes: [third],
        }
      : { available: true, linked: false, mailboxes: [third] },
  );
  changeGmail.mockImplementation(async () => ({
    available: true,
    linked: false,
    mailboxes: [third],
  }));
  vi.setSystemTime(Date.now() + 3_600_000);
  await click($('[aria-label="Refresh"]'));
  await tick();
  await tick(5000);
  if (button("Back to Gmail setup")) {
    await click(button("Back to Gmail setup"));
    await tick();
  }
  expect($("header").textContent).toContain("c@x.invalid");
  expect(rows()).toEqual(["m0"]);
});

test("linking an ended inbox again waits for what is unsent in another", async () => {
  const { mailboxes } = await openTwo();
  await write("a@example.invalid", "Mine", "Not sent yet");
  getGmail.mockImplementation(async () => ({
    available: true,
    linked: false,
    address: boxes[1].address,
    mailbox: boxes[1].id,
    mailboxes: [mailboxes[0], { ...mailboxes[1], linked: false }],
  }));
  key("2", second);
  await tick();
  expect(button("Continue with Google").disabled).toBe(true);
  expect($("main").textContent).toContain("still unsent");
});

test("a new inbox that does not open at first can be tried again", async () => {
  getGmail.mockRejectedValueOnce(Error("offline"));
  history.replaceState(null, "", "/gmail?mailbox=" + boxes[1].id);
  await draw();
  await act(() => import("../src/gmail/linking"));
  await tick();
  expect($("h1").textContent).toBe("Not open yet");
  getGmail.mockResolvedValue({ ...link, mailbox: boxes[1].id });
  gmail.add({ id: "m0" });
  await click(button("Try again"));
  await tick();
  expect(rows()).toEqual(["m0"]);
});

test("the list of a disconnected inbox does not stay on the device", async () => {
  localStorage.setItem(
    "shreemail.inbox",
    JSON.stringify({
      owner: "user_1",
      address: "gone@example.invalid",
      at: Date.now(),
      history: "1",
      rows: [],
    }),
  );
  await openTwo();
  expect(localStorage.getItem("shreemail.inbox")).toBeNull();
});

test("after signing out elsewhere nothing about inboxes is written again", async () => {
  await openTwo();
  localStorage.clear();
  isHere.mockReturnValue(false);
  try {
    key("2", second);
    await tick();
    expect(rows()).toEqual(["w0"]);
    expect(localStorage.getItem("shreemail.gmail.mailboxes")).toBeNull();
    expect(localStorage.getItem("shreemail.gmail")).toBeNull();
  } finally {
    isHere.mockReturnValue(true);
  }
});

test("a damaged or foreign entry about inboxes is removed", () => {
  const place = "shreemail.gmail.mailboxes";
  const list = [{ id: boxes[0].id, address: "a", access: "modify" }];
  const good = { owner: "user_1", list };
  for (const [entry, owner] of [
    [good, "user_2"],
    [good, undefined],
    [{ ...good, list: [] }, "user_1"],
    [{ ...good, list: [{ ...list[0], id: 1234567890123456 }] }, "user_1"],
  ]) {
    localStorage.setItem(place, JSON.stringify(entry));
    expect(knownMailboxes(owner)).toBeUndefined();
    expect(localStorage.getItem(place)).toBeNull();
  }
});

test("Alt and an arrow of the number block still goes back a page", async () => {
  await openTwo();
  key("ArrowDown", { altKey: true, code: "Numpad2" });
  expect(rows()).toEqual(["m0"]);
  key("2", { altKey: true, code: "Numpad2" });
  await tick();
  expect(rows()).toEqual(["w0"]);
});

test("disconnecting the last inbox leads to linking, not to one that is gone", async () => {
  await openTwo();
  // The other one loads behind it, and is disconnected on another device.
  await tick(3000);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const none = { available: true, linked: false };
  getGmail.mockResolvedValue(none);
  changeGmail.mockResolvedValue({ ...none, revoked: true });
  await click($('header [aria-label="Settings"]'));
  await click($("#settings-tab-account"));
  await click(button("Disconnect Gmail"));
  await act(() => import("../src/gmail/linking"));
  await tick();
  expect($("main").textContent).toContain("Not connected");
  expect($("main").textContent).toContain("Google access revoked");
  expect(localStorage.getItem("shreemail.gmail")).toBe("user_1 none");
  expect(localStorage.getItem("shreemail.gmail.mailboxes")).toBeNull();
});

test("the list of an inbox disconnected elsewhere is not written again", async () => {
  const { answer, mailboxes } = await openTwo();
  key("2", second);
  await tick();
  await write("a@example.invalid", "Mine", "Not sent yet");
  key("1", { altKey: true, code: "Digit1" });
  getGmail.mockImplementation(async (asked) =>
    answer(asked?.mailbox, [mailboxes[0]]),
  );
  vi.setSystemTime(Date.now() + 3_600_000);
  await click($('[aria-label="Refresh"]'));
  await tick();
  key("2", second);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  hidden.mockRestore();
  expect(localStorage.getItem("shreemail.inbox") ?? "").not.toContain(
    "work@example.invalid",
  );
});

test("an old address of a mailbox leads to linking when nothing is linked", async () => {
  getGmail.mockResolvedValue({ available: true, linked: false });
  history.replaceState(null, "", "/gmail?mailbox=" + boxes[1].id);
  await draw();
  await act(() => import("../src/gmail/linking"));
  await tick();
  expect($("main").textContent).toContain("Not connected");
});

test("a key without a place on the keyboard does no harm", async () => {
  await openTwo();
  const filled = new Event("keydown", { bubbles: true });
  expect(() => window.dispatchEvent(filled)).not.toThrow();
  expect(inboxNumber(filled)).toBe(0);
});

const press = (label, name) => key(name, { on: $(`[aria-label="${label}"]`) });
function paste(label, text) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  event.clipboardData = { getData: () => text };
  act(() => $(`[aria-label="${label}"]`).dispatchEvent(event));
  return event.defaultPrevented;
}

test("Enter, a comma or a pasted list gives each address its own box in To, Cc and Bcc", async () => {
  await open({ count: 1 });
  key("c");
  const boxes = (label) =>
    $(`[aria-label="${label}"]`).parentElement.querySelectorAll("button")
      .length;
  type('[aria-label="To"]', "a@example.invalid");
  expect(boxes("To")).toBe(0);
  press("To", "Enter");
  expect(boxes("To")).toBe(1);
  expect($('[aria-label="To"]').value).toBe("");
  // The field keeps the keyboard, for the next one.
  type('[aria-label="To"]', "b@example.invalid,");
  expect(people("To")).toEqual(["a@example.invalid", "b@example.invalid"]);
  // The comma in a name is no end.
  type('[aria-label="To"]', '"Rao, Asha"');
  expect(boxes("To")).toBe(2);
  // One already there isn't added again, and an empty field hands on.
  type('[aria-label="To"]', "A@example.invalid;");
  expect(boxes("To")).toBe(2);

  await click(button("Cc"));
  expect(document.activeElement).toBe($('[aria-label="Cc"]'));
  // One pasted address is typed as usual. A list becomes boxes at once.
  expect(paste("Cc", "c@example.invalid")).toBe(false);
  expect(
    paste(
      "Cc",
      'Dev <d@example.invalid>, "Rao, Asha" <e@example.invalid>\nf@example.invalid; g@example.invalid',
    ),
  ).toBe(true);
  expect(people("Cc")).toEqual(
    ["d", "e", "f", "g"].map((name) => name + "@example.invalid"),
  );
  await click($('[aria-label="Remove e@example.invalid"]'));
  // Backspace brings the last one back as text.
  press("Cc", "Backspace");
  expect($('[aria-label="Cc"]').value).toBe("g@example.invalid");
  expect(boxes("Cc")).toBe(2);

  await click(button("Bcc"));
  paste("Bcc", "h@example.invalid i@example.invalid");
  type('[aria-label="Subject"]', "Boxes");
  type('textarea[aria-label="Message"]', "To many.");
  await send();
  await tick(10_000);
  // What was still text in Cc went along.
  const [{ raw }] = sent();
  expect(raw).toContain("To: a@example.invalid, b@example.invalid\r\n");
  expect(raw).toContain(
    "Cc: d@example.invalid, f@example.invalid, g@example.invalid\r\n",
  );
  expect(raw).toContain("Bcc: h@example.invalid, i@example.invalid\r\n");
});

test("a wrong address is named and nothing goes out until it is corrected", async () => {
  await open({ count: 1 });
  await write("a@example.invalid, asha", "Hi", "Words");
  await send();
  expect($("form textarea")).not.toBeNull();
  expect($('[aria-label="To"]').validationMessage).toContain("“asha”");
  await click($('[aria-label="Remove asha"]'));
  expect($('[aria-label="To"]').validationMessage).toBe("");
  await send();
  await tick(10_000);
  expect(sent()).toHaveLength(1);
});

test("older pages of a search keep the order beside mail that was here before", async () => {
  const now = Date.now();
  gmail.add({ id: "here", subject: "Needles", date: now - 60_000 });
  for (let i = 0; i < 90; i++)
    gmail.add({
      id: "n" + i,
      subject: "needle",
      labels: [],
      date: now - i * 1000,
    });
  await open({ count: 0 });
  type("#gmail-search", "needle");
  await tick(500);
  for (let i = 0; i < 4 && button("Load older messages"); i++) {
    await click(button("Load older messages"));
    await tick(200);
  }
  const dates = rows().map((id) => gmail.box.get(id).date);
  expect(dates).toEqual([...dates].sort((a, b) => b - a));
  expect(new Set(rows()).size).toBe(rows().length);
});

test("search shows what is here from the first letter, and Gmail's answer once typing pauses", async () => {
  gmail.add({ id: "old", subject: "Kestrel plan", labels: [], date: 1 });
  gmail.add({
    id: "new",
    subject: "About a kestrel",
    date: Date.now() + 1000,
  });
  await open({ count: 3 });
  const asked = () =>
    gmail.asked
      .map((r) => r.url.searchParams.get("q"))
      .filter((q) => q && q !== "in:inbox");
  for (const text of ["k", "ke", "kes"]) {
    type("#gmail-search", text);
    expect(rows()).toEqual(["new"]);
    await tick(100);
  }
  expect(asked()).toEqual([]);
  await tick(300);
  expect(asked()).toEqual(["kes"]);
  expect(rows()).toEqual(["new", "old"]);
  // Enter doesn't wait, and asks no second time for the same.
  type("#gmail-search", "kest");
  act(() => $("#gmail-search").form.requestSubmit());
  await tick(0);
  expect(asked()).toEqual(["kes", "kest"]);
  act(() => $("#gmail-search").form.requestSubmit());
  await tick(500);
  expect(asked()).toEqual(["kes", "kest"]);
  // Back to one asked before: what only starts with it shows as well.
  type("#gmail-search", "kes");
  expect(rows()).toEqual(["new", "old"]);
  // A letter or two go to Gmail with Enter only.
  type("#gmail-search", "ke");
  // However long it takes: looking for new mail meanwhile isn't Enter.
  await tick(65_000);
  expect(asked()).toEqual(["kes", "kest"]);
  expect($("main").textContent).toContain("Press Enter to search");
  act(() => $("#gmail-search").form.requestSubmit());
  await tick(500);
  expect(asked()).toEqual(["kes", "kest", "ke"]);
  expect($("main").textContent).not.toContain("Press Enter to search");
  // What only Gmail understands isn't guessed at.
  type("#gmail-search", "from:sender");
  expect(rows()).toEqual([]);
  await tick(500);
  expect(rows().length).toBeGreaterThan(0);
  type("#gmail-search", "");
  expect(rows()).toEqual(["new", "m0", "m1", "m2"]);
});

test("the list of shortcuts is the same in the inbox and while writing", async () => {
  // The menu keeps the chosen command in view, which this stand-in cannot.
  Element.prototype.scrollIntoView ??= () => {};
  await open({ count: 1 });
  key("?");
  await tick();
  const list = $('[role="dialog"]').textContent;
  expect(list).toContain("A · Reply all");
  key("Escape", { on: document.activeElement });
  key("c");
  await tick();
  key("k", { ctrlKey: true, on: $("form textarea") });
  await tick();
  const all = [...document.querySelectorAll("[cmdk-item]")].find((item) =>
    item.textContent.startsWith("All keyboard shortcuts"),
  );
  await click(all);
  await tick();
  expect($('[role="dialog"]').textContent).toBe(list);
});

test("the command menu runs commands and finds mail, drafts and senders", async () => {
  Element.prototype.scrollIntoView ??= () => {};
  const day = 86400_000;
  gmail.addDraft({
    id: "plan",
    to: "asha@example.invalid",
    subject: "Budget plan",
    text: "Numbers to follow",
    date: Date.now() - 40 * day,
  });
  gmail.add({
    id: "old",
    labels: [],
    from: "Asha Rao <asha@example.invalid>",
    subject: "Budget for March",
    text: "Here it is",
    date: Date.now() - 30 * day,
  });
  await open({ count: 3 });
  const items = () =>
    [...document.querySelectorAll("[cmdk-item]")].map((i) => i.textContent);
  const item = (start) =>
    [...document.querySelectorAll("[cmdk-item]")].find((i) =>
      i.textContent.startsWith(start),
    );
  const field = "[cmdk-input]";
  const menu = async () => {
    key("k", { ctrlKey: true });
    await tick();
  };

  await menu();
  // What can be done with the message under the highlight, and its keys.
  expect($('[role="dialog"]').textContent).toContain("Subject m0");
  expect(items()).toEqual(
    expect.arrayContaining(["ArchiveE", "ComposeC", "Drafts", "Settings,"]),
  );
  // The same keys close it again.
  await menu();
  expect($('[role="dialog"]')).toBeNull();

  // Enter takes the best match, also by another word for it.
  await menu();
  type(field, "delete");
  expect(items()[0]).toBe("Move to trash#");
  type(field, "arch");
  expect(items()[0]).toBe("ArchiveE");
  key("Enter", { on: $(field) });
  await tick();
  expect($('[role="dialog"]')).toBeNull();
  expect(gmail.box.get("m0").labels).not.toContain("INBOX");
  expect(rows()).toEqual(["m1", "m2"]);

  // Mail and drafts that are not on screen come from Gmail.
  await menu();
  type(field, "budget");
  expect(item("Asha Rao")).toBeUndefined();
  await tick(400);
  expect(items().some((i) => i.startsWith("To: Asha RaoBudget plan"))).toBe(
    true,
  );
  expect(item("Asha Rao").textContent).toContain("Budget for March");

  // The highlight goes to the best match, until the person moves it.
  const lit = () => $('[cmdk-item][data-selected="true"]').textContent;
  expect(lit()).toMatch(/^To: Asha RaoBudget plan/);
  key("ArrowDown", { on: $(field) });
  expect(lit()).toMatch(/^Asha RaoBudget for March/);

  // It opens over the inbox, which is still there behind it.
  await click(item("Asha Rao"));
  await tick(200);
  expect(subject()).toBe("Budget for March");
  key("Escape");
  await tick();
  expect(rows()).toEqual(["m1", "m2"]);
  expect(chosen()).toBe("m1");

  // The draft opens to be written on. Now it is known, so it shows at once.
  await menu();
  type(field, "bud");
  await click(item("To: Asha Rao"));
  await tick(200);
  expect($('[aria-label="Subject"]').value).toBe("Budget plan");
  key("Escape", { on: $("form textarea") });
  await tick();

  await menu();
  type(field, "asha");
  await click(item("Mail from Asha Rao"));
  await tick(400);
  expect($("#gmail-search").value).toBe("from:asha@example.invalid");
  expect(rows()).toEqual(["old"]);
  await menu();
  type(field, "drafts");
  await click(item("Drafts"));
  await tick(400);
  expect(rows()).toEqual(["plan"]);
  await menu();
  type(field, "march");
  await click(item("Search all mail"));
  await tick(400);
  expect($("#gmail-search").value).toBe("march");
});

test("drafts and sent mail show names, asked for once when none is known", async () => {
  gmail.add({
    id: "wrote",
    labels: [],
    from: "Lisa Meyer <lisa@example.invalid>",
    date: Date.now() - 9e9,
  });
  const to = {
    d1: "lisa@example.invalid",
    d2: "ravi.k@example.invalid, Sender <sender@example.invalid>",
    d3: "support@emailit.co.in",
    d4: "",
  };
  Object.entries(to).forEach(([id, to], i) =>
    gmail.addDraft({ id, to, subject: id, date: Date.now() - i * 1000 }),
  );
  await open({ count: 1 });
  folder("Drafts");
  await tick();
  await tick();
  const names = () =>
    rows().map((id) => $(`#gmail-${id} span`).textContent);
  expect(names()).toEqual([
    "To: Lisa Meyer",
    "To: Ravi K, Sender",
    "To: Emailit",
    "Draft",
  ]);
  // The address is still a glance away.
  expect($("#gmail-d1 span").title).toBe("lisa@example.invalid");
  const asked = () =>
    lists().filter((r) => r.url.searchParams.get("q")?.startsWith("from:"));
  expect(asked()).toHaveLength(3);
  folder("Inbox");
  await tick();
  folder("Drafts");
  await tick();
  expect(asked()).toHaveLength(3);
});

test("a message opened from the command menu is a guest in this list, and at home in its own", async () => {
  for (const id of ["a1", "a2", "a3"])
    gmail.add({
      id,
      labels: ["UNREAD"],
      subject: `Harvest ${id}`,
      date: Date.now() - 9e9 - Number(id[1]) * 1000,
    });
  await open({ count: 2 });
  const find = async (words) => {
    key("k", { ctrlKey: true });
    await tick();
    type("[cmdk-input]", words);
    await tick(400);
    key("Enter", { on: $("[cmdk-input]") });
    await tick(200);
  };
  const labels = (id) => gmail.box.get(id).labels;

  // Reading marks it read. Trash closes it, and Undo takes that back.
  await find("harvest a1");
  expect(subject()).toBe("Harvest a1");
  expect(labels("a1")).not.toContain("UNREAD");
  key("#");
  await tick();
  expect(subject()).toBeUndefined();
  expect(labels("a1")).toContain("TRASH");
  key("z");
  await tick();
  expect(labels("a1")).not.toContain("TRASH");
  expect(rows()).toEqual(["m0", "m1"]);

  // The next message is one of this list, and it does not come back into it.
  await find("harvest a1");
  expect(subject()).toBe("Harvest a1");
  key("k");
  await tick(200);
  expect(subject()).toBe("Subject m1");
  key("Escape");
  await tick();
  expect(rows()).toEqual(["m0", "m1"]);

  // In a list that has it, it is like any other: trash goes on to the next.
  await find("harvest a1");
  key("Escape");
  await tick();
  folder("Archived");
  await tick();
  const at = rows().indexOf("a1");
  for (let i = 0; i < at; i++) key("j");
  key("Enter");
  await tick(200);
  expect(subject()).toBe("Harvest a1");
  key("#");
  await tick(200);
  expect(subject()).toBe("Harvest a2");
});

test("after a command the keys are for the mail, and a sent draft is not found again", async () => {
  gmail.addDraft({
    id: "plan",
    to: "asha@example.invalid",
    subject: "Harvest plan",
    text: "Soon",
    date: Date.now(),
  });
  await open({ count: 3 });
  const menu = async (words) => {
    key("k", { ctrlKey: true, on: document.activeElement });
    await tick();
    type("[cmdk-input]", words);
    await tick(400);
  };
  $('button[aria-label="Refresh"]').focus();
  await menu("next message");
  key("Enter", { on: $("[cmdk-input]") });
  await tick();
  expect(chosen()).toBe("m1");
  key("j", { on: document.activeElement });
  await tick();
  expect(chosen()).toBe("m2");

  await menu("harvest");
  key("Enter", { on: $("[cmdk-input]") });
  await tick(200);
  expect($('[aria-label="Subject"]').value).toBe("Harvest plan");
  type('[aria-label="Subject"]', "Harvest plan, changed");
  await act(async () => $("form").requestSubmit());
  await tick(12_000);
  expect(gmail.drafts.size).toBe(0);
  await menu("harvest");
  const titles = [...document.querySelectorAll("[cmdk-item]")].map(
    (i) => i.textContent,
  );
  expect(titles.filter((t) => t.includes("Harvest plan"))).toHaveLength(1);
  expect(titles[0]).toContain("Harvest plan, changed");
});

test("names are asked for a few times per list, and not after it is left", async () => {
  for (let i = 0; i < 40; i++)
    gmail.addDraft({
      id: `d${i}`,
      to: `person${i}@example.invalid`,
      date: Date.now() - i * 1000,
    });
  await open({ count: 1 });
  folder("Drafts");
  for (let i = 0; i < 8; i++) await tick();
  const asked = () =>
    lists().filter((r) => r.url.searchParams.get("q")?.startsWith("from:"));
  expect(asked()).toHaveLength(24);
});

test("mail an assistant asks to send is shown whole, and goes only after the person's yes", async () => {
  const mail = {
    id: "r1",
    name: "Claude",
    from: "me@example.invalid",
    status: "review",
    to: ["dana@example.invalid"],
    cc: ["sam@example.invalid"],
    bcc: [],
    subject: "Lunch",
    body: "At one?",
    files: ["plan.pdf"],
  };
  const state = {
    url: "",
    grants: [],
    events: [],
    requests: [],
    gmail: {
      available: true,
      inboxes: [{ id: "box", address: "me@example.invalid", open: true }],
      requests: [mail],
    },
  };
  useGetConnections.mockImplementation(() => ({
    data: state,
    refetch: async () => {},
  }));
  changeConnection.mockImplementation(async ({ choice }) => {
    if (choice === "send")
      state.gmail.requests = [
        {
          ...mail,
          status: "asking",
          question: {
            message: "**ShreeMail** wants to send  \n<b>Lunch</b>",
            title: "Send this email?",
            choices: [
              { id: "ALLOW_ONCE", label: "Allow once" },
              { id: "DENY_ONCE", label: "Deny" },
            ],
          },
        },
      ];
    else state.gmail.requests = [];
    return state;
  });
  await open({ count: 2 });
  await tick();
  const room = () =>
    document.documentElement.style.getPropertyValue("--asks");
  expect(room()).toBe("44px");
  // The keys still belong to the mail.
  key("j");
  await tick();
  expect(chosen()).toBe("m1");
  await click(button("Claude asks to send a mail · Review"));
  await tick();
  expect(room()).toBe("");
  const window = () => $('[role="dialog"]');
  for (const words of ["dana@", "sam@", "Lunch", "At one?", "plan.pdf"])
    expect(window().textContent).toContain(words);
  await click(button("Send"));
  await tick();
  expect(changeConnection).toHaveBeenLastCalledWith({
    action: "send",
    id: "r1",
    choice: "send",
  });
  expect(window().textContent).toContain("Google asks");
  expect(window().querySelector("strong").textContent).toBe("ShreeMail");
  expect(window().textContent).toContain("<b>Lunch</b>");
  await click(button("Allow once"));
  await tick();
  expect(changeConnection).toHaveBeenLastCalledWith({
    action: "send",
    id: "r1",
    choice: "ALLOW_ONCE",
  });
  expect(window().textContent).not.toContain("dana@");
  expect(button("Close inbox").getAttribute("aria-label")).toBe(
    "Close me@example.invalid for assistants",
  );
  useGetConnections.mockImplementation(() => ({ refetch: async () => {} }));
});
