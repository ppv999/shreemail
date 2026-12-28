import { act, Profiler } from "react";
import { createRoot } from "react-dom/client";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { changeGmail, getGmail } from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import GmailPage from "@/pages/gmail";
import { fakeGmail } from "./fake-gmail.mjs";

// The real page, inbox and Gmail client together. Only the two servers they
// talk to are played: Swift Mail's own answers here, and Gmail by a stand-in.
const signOut = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut }) }));
vi.mock("@workspace/api-client-react", async (original) => ({
  ...(await original()),
  getGmail: vi.fn(),
  changeGmail: vi.fn(),
}));

let root, gmail, draws;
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
function key(key) {
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}
const click = (element) => act(async () => element.click());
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
  localStorage.setItem("swift.gmail", "user_1 modify");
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
        this.cb();
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(360);
  localStorage.clear();
  localStorage.setItem("swift.panel", "hidden");
  history.replaceState(null, "", "/gmail");
  gmail = fakeGmail();
  vi.stubGlobal("fetch", vi.fn(gmail.fetch));
  getGmail.mockReset();
  changeGmail.mockReset();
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
  localStorage.setItem("swift.gmail", "user_1 modify");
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
  expect(document.title).toBe("Gmail · Swift Mail");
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

test("links in a message open outside Swift Mail and tell the site nothing", async () => {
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
  expect(localStorage.getItem("swift.gmail")).toBe("user_1 none");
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

test("coming back from Google finishes the link once and opens the mail", async () => {
  gmail.add({ id: "m0" });
  history.replaceState(null, "", "/gmail?link=finish");
  changeGmail.mockResolvedValue(link);
  await draw();
  await tick();
  expect(changeGmail).toHaveBeenCalledExactlyOnceWith({ action: "finish" });
  expect(location.search).toBe("");
  expect(rows()).toEqual(["m0"]);
  expect(localStorage.getItem("swift.gmail")).toBe("user_1 modify");
});

test.each([
  ["expired", "Start again"],
  ["cancelled", "Nothing was linked"],
])("coming back %s explains what happened", async (result, words) => {
  history.replaceState(null, "", "/gmail?link=" + result);
  getGmail.mockResolvedValue({ available: true, linked: false });
  await draw();
  await tick();
  expect($("main").textContent).toContain(words);
  expect(location.search).toBe("");
  expect(changeGmail).not.toHaveBeenCalled();
});

test("a link that could not be finished says why and can be started again", async () => {
  history.replaceState(null, "", "/gmail?link=finish");
  changeGmail.mockRejectedValue(
    Object.assign(Error("HTTP 409"), {
      data: { error: "Tick the Gmail box on Google's page." },
    }),
  );
  getGmail.mockResolvedValue({ available: true, linked: false });
  await draw();
  await tick();
  expect($("main").textContent).toContain("Tick the Gmail box");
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
  expect(localStorage.getItem("swift.gmail")).toBe("user_1 none");
});

test("a waiting message is still sent after going to another screen", async () => {
  await open({ count: 1 });
  key("c");
  type('[aria-label="To"]', "alex@example.invalid");
  type('[aria-label="Subject"]', "Plan");
  type('textarea[aria-label="Message"]', "Tomorrow at ten.");
  await act(async () => $("form textarea").form.requestSubmit());
  // Leaving the account while it waits would lose it.
  expect(button("Sign out").disabled).toBe(true);
  await draw(false);
  expect($("main")).toBeNull();
  // Its shortcuts must not reach a screen that is not there.
  key("c");
  await tick(10_000);
  const sent = [...gmail.box.values()].filter((m) => m.raw);
  expect(sent).toHaveLength(1);
  expect(sent[0].raw).toMatch(/^To: alex@example.invalid/);
  await draw(true);
  expect(rows()).toEqual(["m0"]);
});

test("typing a message does not draw the page again, and nothing typed is lost", async () => {
  await open({ count: 1 });
  key("r");
  expect($("form h1").textContent).toBe("Reply");
  expect($('[aria-label="To"]').value).toBe("sender@example.invalid");
  expect($('[aria-label="Subject"]').value).toBe("Re: Subject m0");
  draws = 0;
  type('textarea[aria-label="Message"]', "Thank you.");
  expect(draws).toBe(0);
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  gmail.add({ id: "new", date: Date.now() + 1 });
  await tick(30_000);
  expect($('textarea[aria-label="Message"]').value).toBe("Thank you.");
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await click(button("Discard"));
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
