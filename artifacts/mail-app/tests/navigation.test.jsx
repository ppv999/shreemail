import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import MailPage from "@/pages/mail";
import { snippets } from "@/components/mail/writing-commands";
import { isHeld } from "@/lib/unsent";
import { reading } from "../../api-server/src/mcp/reading.ts";
import { builtIn } from "../../api-server/src/mcp/snippets.ts";

// Fixture starts after list sync. Exercise the real key handler, list window,
// React Query, generated HTTP client, reader and read-state effect together.
const fixture = vi.hoisted(() => ({ rows: [], writes: [] }));
vi.mock("@/hooks/use-mailbox", async (original) => ({
  ...(await original()),
  useMailbox: () => ({
    data: fixture.rows,
    mail: fixture.rows,
    isError: false,
    mailError: false,
  }),
  useApply: () => async (email, patch) => {
    fixture.writes.push([email.id, patch]);
    fixture.rows = fixture.rows.map((row) =>
      row.id === email.id ? { ...row, ...patch } : row,
    );
    return true;
  },
}));
const latency = 200;
/** Milliseconds this page has worked. Other programs' work does not count. */
const worked = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
};
let root, client, requests, failed, active, peak, desktop;
const cursor = () => document.querySelector('[data-current="true"]')?.id;
const body = () =>
  document.querySelector('[data-testid="text-body"]')?.textContent;
const tick = async (ms) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
function key(key) {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
}
function mount(count = 10, owner = "") {
  fixture.rows = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    folder: "inbox",
    category: "important",
    fromName: `Sender ${i}`,
    fromEmail: `mail${i}@example.invalid`,
    toEmail: "me@example.invalid",
    subject: `Subject ${i + 1}`,
    body: "preview",
    read: false,
    starred: false,
    snoozedUntil: null,
    truncated: true,
    receivedAt: new Date(
      Date.now() - Math.floor(i / 10) * 86400000,
    ).toISOString(),
  }));
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <MailPage owner={owner} />
        </TooltipProvider>
      </QueryClientProvider>,
    ),
  );
  expect(cursor()).toBe("message-1");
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
  sessionStorage.clear();
  localStorage.removeItem("shreemail.readerPanel");
  localStorage.setItem("shreemail.panel", "hidden");
  fixture.writes = [];
  requests = [];
  failed = new Set();
  active = peak = 0;
  desktop = true;
  vi.stubGlobal("matchMedia", (q) => ({
    matches: q.includes("768px") && desktop,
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
  vi.stubGlobal("requestIdleCallback", (fn) => setTimeout(fn, 10));
  vi.stubGlobal("cancelIdleCallback", clearTimeout);
  vi.stubGlobal("fetch", async (input, init) => {
    const path = new URL(input, location.href).pathname;
    const id = Number(path.match(/^\/api\/emails\/(\d+)$/)?.[1]);
    if (!id || init.method !== "GET")
      throw Error(`Unexpected request: ${path}`);
    requests.push(id);
    active++;
    peak = Math.max(active, peak);
    await new Promise((resolve) => setTimeout(resolve, latency));
    active--;
    if (failed.has(id))
      return Response.json({ error: "temporary failure" }, { status: 503 });
    return Response.json({
      ...fixture.rows[id - 1],
      body: `Full ${id}`,
      truncated: false,
    });
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each([true, false])(
  "5,000 messages: J/K move synchronously across dates and scroll boundaries (desktop=%s)",
  async (wide) => {
    desktop = wide;
    mount(5000);
    await tick(11);
    const times = [];
    let mounted = 0;
    for (let i = 0; i < 80; i++) {
      const start = worked();
      key(i < 40 ? "j" : "k");
      expect(cursor()).toBe(`message-${i < 40 ? i + 2 : 80 - i}`);
      times.push(worked() - start);
      mounted = Math.max(
        mounted,
        document.querySelectorAll("[data-row]").length,
      );
      if (i === 39)
        expect(
          document.querySelector('[role="listbox"]').parentElement.scrollTop,
        ).toBe(41 * (wide ? 44 : 76) + 4 * 40 - 360);
    }
    expect(
      document.querySelector('[role="listbox"]').parentElement.scrollTop,
    ).toBe(0);
    const p95 = times.sort((a, b) => a - b)[75];
    console.log(
      `${wide ? "Desktop" : "Mobile"}: J/K p95 ${p95.toFixed(1)}ms, peak ${mounted} rows mounted`,
    );
    expect(p95).toBeLessThan(75);
    expect(mounted).toBeLessThanOrEqual(wide ? 30 : 26);
    expect(fixture.writes).toEqual([]);
    expect(requests).toHaveLength(3);
  },
);

test("scrolling never shows a gap, and small steps are drawn between frames", async () => {
  mount(5000);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  const list = document.querySelector('[role="listbox"]');
  const pane = list.parentElement;
  const drawn = () => {
    const from = parseFloat(list.firstElementChild.style.height);
    const rows = [...list.children].slice(1, -1);
    const height = (el) => (el.hasAttribute("data-row") ? 44 : 40);
    return [from, rows.reduce((sum, el) => sum + height(el), from)];
  };
  const scroll = (top) => {
    const before = String(drawn());
    pane.scrollTop = top;
    pane.dispatchEvent(new Event("scroll"));
    // This is what the browser would paint for this frame.
    const [from, to] = drawn();
    expect(from).toBeLessThanOrEqual(top);
    expect(to).toBeGreaterThanOrEqual(top + 360);
    return String([from, to]) !== before;
  };
  expect(scroll(300)).toBe(false);
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  expect(drawn()[1]).toBeGreaterThan(300 + 360 + 8 * 44);
  for (const top of [20000, 19000, 150000, 0]) expect(scroll(top)).toBe(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

test("only the row pointed at or being read carries buttons", async () => {
  mount(40);
  const buttons = () =>
    [...document.querySelectorAll('[data-testid^="button-row-star-"]')].map(
      (button) => Number(button.dataset.testid.slice(16)),
    );
  const point = (type) =>
    act(() => {
      document
        .getElementById("message-4")
        .dispatchEvent(new MouseEvent(type, { bubbles: true }));
    });
  expect(buttons()).toEqual([1]);
  point("pointerover");
  expect(buttons()).toEqual([1, 4]);
  await act(async () =>
    document.querySelector('[data-testid="button-row-star-4"]').click(),
  );
  expect(fixture.writes).toEqual([[4, { starred: true }]]);
  point("pointerout");
  expect(buttons()).toEqual([1]);
});

test("prefetch is capped during fast navigation and pointer dwell; reversal predicts earlier rows", async () => {
  mount(40);
  await tick(11);
  expect(requests).toEqual([1, 2, 3]);
  for (let i = 0; i < 8; i++) {
    key("j");
    await tick(11);
  }
  act(() =>
    document
      .getElementById("message-10")
      .dispatchEvent(new MouseEvent("pointerover", { bubbles: true })),
  );
  await tick(60);
  expect(requests).toHaveLength(3);
  expect(peak).toBe(3);
  await tick(60);
  key("k");
  await tick(11);
  expect(requests.slice(3)).toEqual([8, 7, 6]);
  expect(peak).toBe(3);
  expect(fixture.writes).toEqual([]);
});

test("opening an in-flight message reuses the request, then cached J/K renders instantly", async () => {
  mount();
  await tick(11);
  key("Enter");
  expect(body()).toBeUndefined();
  expect(fixture.writes).toEqual([]);
  await tick(latency + 5);
  expect(body()).toBe("Full 1");
  key("j");
  expect(body()).toBe("Full 2");
  key("k");
  expect(body()).toBe("Full 1");
  expect(requests).toEqual([1, 2, 3]);
  expect(fixture.writes.map(([id]) => id)).toEqual([1, 2]);
});

test("skipped and failed reads stay unread; explicit retry marks only the displayed body", async () => {
  failed.add(2);
  mount();
  await tick(11);
  key("Enter");
  key("j");
  await tick(latency + 5);
  expect(body()).toBeUndefined();
  expect(fixture.writes).toEqual([]);
  const retry = document.querySelector("[role=alert]");
  expect(retry?.textContent).toContain("Retry");
  await tick(1000);
  expect(requests.filter((id) => id === 2)).toHaveLength(1);
  failed.clear();
  act(() => retry.click());
  await tick(latency + 5);
  expect(body()).toBe("Full 2");
  expect(fixture.writes).toEqual([[2, { read: true }]]);
});

test("hidden tabs skip warming; leaving a slow message never marks it read", async () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  mount();
  await tick(500);
  expect(requests).toEqual([]);
  key("Enter");
  await tick(10);
  key("Escape");
  await tick(latency + 5);
  expect(body()).toBeUndefined();
  expect(requests).toEqual([1]);
  expect(fixture.writes).toEqual([]);
});

test("the reader defaults to focus and remembers its own details preference", async () => {
  localStorage.removeItem("shreemail.panel");
  mount();
  await tick(latency + 20);
  const contact = () => document.querySelector('[data-testid="panel-contact"]');
  const details = () => document.querySelector('[aria-label="Mail details"]');
  const toggle = () =>
    act(() => document.querySelector('button[aria-label$=" details"]').click());
  expect(details()).toBeTruthy();
  key("Enter");
  expect(body()).toBe("Full 1");
  expect(contact()).toBeNull();
  toggle();
  expect(contact()).toBeTruthy();
  expect(localStorage.getItem("shreemail.readerPanel")).toBe("visible");
  key("Escape");
  toggle();
  expect(details()).toBeNull();
  key("Enter");
  expect(contact()).toBeTruthy();
  key("Escape");
  expect(details()).toBeNull();
});

test("reading preferences persist and changing density keeps the cursor visible", async () => {
  mount(200);
  for (let i = 0; i < 14; i++) key("j");
  const click = async (el) => {
    expect(el).toBeTruthy();
    await act(async () => el.click());
    await tick(10);
  };
  await click(document.querySelector('[aria-label="Settings"]'));
  for (const name of ["Compact", "Sans", "Large", "Hide"]) {
    const button = Array.from(
      document.querySelectorAll("[role=dialog] button"),
    ).find((b) => b.textContent === name);
    await click(button);
    expect(button.getAttribute("aria-pressed")).toBe("true");
  }
  const row = document.getElementById("message-15");
  expect(row.style.height).toBe("36px");
  expect(cursor()).toBe(row.id);
  expect(
    row.closest(
      "[data-face=Sans][data-previews=Hide][data-reading-size=Large]",
    ),
  ).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("shreemail.reading"))).toEqual({
    accent: "Apricot",
    density: "Compact",
    font: "Sans",
    size: "Large",
    previews: "Hide",
  });
});

test("reply and forward use the full composer; snippets insert at the caret and Escape preserves the draft", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  mount();
  await tick(latency + 20);
  key("r");
  await tick(10);
  const area = () => document.querySelector("[data-testid=input-body]");
  expect(area()?.closest("form")?.dataset.testid).toBe("form-reply");
  expect(area().closest("article")).toBeNull();
  expect(document.querySelector("[name=requestReceipt]")).toBeNull();
  expect(document.querySelector("form select")).toBeNull();
  const shortcut = async (k, metaKey = true) => {
    await act(async () =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: k,
          metaKey,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    await tick(40);
  };
  await shortcut("k");
  expect(document.querySelector("[role=dialog]")?.textContent).toContain(
    "Write with AI",
  );
  await shortcut("k");
  await shortcut(";");
  const action = [...document.querySelectorAll("[cmdk-item]")].find((e) =>
    e.textContent.includes("Acknowledge"),
  );
  expect(action).toBeTruthy();
  await act(async () => action.click());
  await tick(60);
  expect(area().value).toContain("Thanks for the update");
  area().focus();
  await shortcut("Escape", false);
  expect(area()).toBeFalsy();
  key("r");
  expect(area().value).toContain("Thanks for the update");
  await shortcut("j");
  expect(document.querySelector("[aria-label=Generate]")).toBeTruthy();
  await shortcut("Escape", false);
  area().focus();
  await shortcut("Escape", false);
  key("f");
  expect(area()?.closest("form")?.dataset.testid).toBe("form-forward");
});

test("when saturated, refill at the last cursor even if the user stops moving", async () => {
  mount(50);
  await tick(11);
  for (let i = 0; i < 15; i++) key("j");
  await tick(15);
  expect(requests).toEqual([1, 2, 3]);
  await tick(250);
  expect(requests).toEqual([1, 2, 3, 16, 17, 18]);
  await tick(210);
  expect(fixture.writes).toEqual([]);
  key("Enter");
  expect(body()).toBe("Full 16");
  key("j");
  expect(body()).toBe("Full 17");
  expect(peak).toBe(3);
});

test("local search filters immediately, without the server debounce clock", async () => {
  mount(50);
  key("/");
  await tick(1);
  const field = document.querySelector("[data-testid=input-search]");
  const input = (value) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      ).set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  input("Subject 44");
  expect(cursor()).toBe("message-44");
  input("Sender 23");
  expect(cursor()).toBe("message-24");
  expect(document.querySelector("#message-44")).toBeNull();
  expect(requests).toEqual([]);
});

async function mountGmail({
  deferred = false,
  access = "readonly",
  list,
} = {}) {
  const { default: GmailInbox } = await import("@/gmail/inbox");
  const rows = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    labels: ["INBOX", "UNREAD"],
    date: Date.now(),
    snippet: "preview",
    from: "Sender",
    subject: "Email " + i,
  }));
  const cached = new Map();
  const pending = new Map();
  // As in the Gmail client, repeated opens share an in-flight request.
  const read = vi.fn((id) => {
    if (cached.has(id)) return Promise.resolve(cached.get(id));
    if (!pending.has(id)) {
      const request = Promise.withResolvers();
      pending.set(id, request);
      request.promise.then(
        (text) => {
          cached.set(id, text);
          pending.delete(id);
        },
        () => pending.delete(id),
      );
      if (!deferred) request.resolve("Ready " + id);
      return request.promise;
    }
    return pending.get(id).promise;
  });
  const api = {
    access,
    send: vi.fn(),
    list: list ?? (async () => ({ rows })),
    peek: (id) => cached.get(id),
    has: (id) => cached.has(id) || pending.has(id),
    read,
    labels: vi.fn(async () => {}),
    current: (message) => message,
    room: () => true,
    recall: () => undefined,
    knownMatching: () => [],
    sync: async () => false,
    invalidateLists() {},
  };
  Element.prototype.scrollIntoView = vi.fn();
  const close = vi.fn();
  const render = (expired) =>
    act(async () =>
      root.render(
        <TooltipProvider>
          <GmailInbox
            api={api}
            address="user@example.invalid"
            expired={expired}
            close={close}
          />
        </TooltipProvider>,
      ),
    );
  await render(false);
  return { api, cached, pending, close, expire: () => render(true) };
}

test("Gmail expiry keeps the unsent draft copyable after cancelling discard", async () => {
  const { api, close, expire } = await mountGmail({ access: "modify" });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  key("c");
  const to = "alex@example.invalid";
  const subject = "Final review";
  const message = "Hi Alex,\n\nPlease check the last page.\nThanks!";
  for (const [label, value] of [
    ["To", to],
    ["Subject", subject],
    ["Message", message],
  ]) {
    const field = document.querySelector(`form [aria-label="${label}"]`);
    act(() => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        "value",
      ).set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  await expire();
  const expectDraft = () => {
    expect(document.querySelector("main h1").textContent).toBe(
      "Gmail session ended",
    );
    const draft = document.querySelector(
      'textarea[aria-label="Unsaved draft"]',
    );
    expect(draft.readOnly).toBe(true);
    expect(draft.disabled).toBe(false);
    expect(draft.closest("[hidden]")).toBeNull();
    draft.select();
    expect(draft.value.slice(draft.selectionStart, draft.selectionEnd)).toBe(
      `${to}\n${subject}\n\n${message}`,
    );
    expect(document.querySelector("form")).toBeNull();
  };
  expectDraft();
  const back = document.querySelector("main button");
  expect(back.textContent).toBe("Back to Gmail setup");
  act(() => back.click());
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    "Leave and discard this draft?",
  );
  expect(close).not.toHaveBeenCalled();
  expectDraft();
  expect(api.send).not.toHaveBeenCalled();
  expect(api.labels).not.toHaveBeenCalled();
});

async function mountPagedGmail() {
  const pages = [];
  await mountGmail({
    list(query, token, batch, live) {
      const request = Promise.withResolvers();
      // Deliver even obsolete callbacks to exercise the inbox's own guards.
      pages.push({ query, token, batch, live, ...request });
      return request.promise;
    },
  });
  return pages;
}

const gmailRow = (id) => ({
  id,
  subject: id,
  from: "Sender",
  snippet: "preview",
  labels: ["INBOX", "SENT"],
  date: Date.now(),
});
const gmailIds = () =>
  [...document.querySelectorAll("button[id^='gmail-']")].map((row) => row.id);
const olderMessages = () =>
  [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Load older messages",
  );

async function searchGmail(value) {
  const field = document.querySelector("#gmail-search");
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    field.form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
}

test("Gmail ignores late older messages and keeps the new search's page token", async () => {
  const pages = await mountPagedGmail();
  const inbox = pages[0];
  expect(inbox.query).toBe("in:inbox");
  await act(async () =>
    inbox.resolve({ rows: [gmailRow("first")], next: "inbox-2" }),
  );
  act(() => olderMessages().click());
  const older = pages[1];
  expect(older).toMatchObject({ query: "in:inbox", token: "inbox-2" });
  act(() => older.batch([gmailRow("partial")]));
  expect(gmailIds()).toEqual(["gmail-first", "gmail-partial"]);

  await searchGmail("  invoices  ");
  const search = pages[2];
  expect(search).toMatchObject({ query: "invoices", token: undefined });
  expect(older.live()).toBe(false);
  expect(gmailIds()).toEqual([]);
  const match = gmailRow("match");
  act(() => search.batch([match]));
  expect(gmailIds()).toEqual(["gmail-match"]);
  await act(async () => search.resolve({ rows: [match], next: "search-2" }));
  act(() => older.batch([gmailRow("late")]));
  await act(async () =>
    older.resolve({ rows: [gmailRow("obsolete")], next: "inbox-3" }),
  );
  expect(gmailIds()).toEqual(["gmail-match"]);
  act(() => olderMessages().click());
  expect(pages[3]).toMatchObject({ query: "invoices", token: "search-2" });
  await act(async () => pages[3].resolve({ rows: [gmailRow("another")] }));
  expect(gmailIds()).toEqual(["gmail-match", "gmail-another"]);
  expect(olderMessages()).toBeUndefined();
});

test("Gmail keeps a folder loading through a stale search error and ignores late first pages", async () => {
  const pages = await mountPagedGmail();
  await searchGmail("receipts");
  const [inbox, search] = pages;
  expect(search.query).toBe("receipts");
  act(() => search.batch([gmailRow("receipt")]));
  expect(gmailIds()).toEqual(["gmail-receipt"]);
  const folder = document.querySelector('select[aria-label="Folder"]');
  act(() => {
    folder.value = "Sent";
    folder.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const sent = pages[2];
  expect(sent).toMatchObject({ query: "in:sent", token: undefined });
  expect(document.querySelector("#gmail-search").value).toBe("");
  expect(search.live()).toBe(false);
  expect(gmailIds()).toEqual([]);
  const current = gmailRow("sent");
  act(() => sent.batch([current]));
  await act(async () => search.reject(Error("Stale search error")));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(document.querySelector('[role="status"]').textContent).toContain(
    "Loading Gmail",
  );
  expect(gmailIds()).toEqual(["gmail-sent"]);
  await act(async () => sent.resolve({ rows: [current] }));
  await act(async () =>
    inbox.resolve({ rows: [gmailRow("late")], next: "old-token" }),
  );
  expect(gmailIds()).toEqual(["gmail-sent"]);
  expect(document.querySelector('[role="status"]')).toBeNull();
  expect(olderMessages()).toBeUndefined();
});

test("Gmail warmed next and previous messages appear synchronously without writes", async () => {
  const { api, cached } = await mountGmail();
  await tick(40);
  expect([...cached.keys()]).toEqual(["0", "1", "2"]);
  key("Enter");
  expect(document.querySelector("article").textContent).toContain("Ready 0");
  key("j");
  expect(document.querySelector("article").textContent).toContain("Ready 1");
  key("k");
  expect(document.querySelector("article").textContent).toContain("Ready 0");
  expect(api.labels).not.toHaveBeenCalled();
});

test("Gmail rapid J/K keeps the latest selection through late bodies and errors", async () => {
  const { api, pending } = await mountGmail({ deferred: true });
  const selected = () => document.querySelector('[aria-current="true"]')?.id;
  const subject = () => document.querySelector("article h1")?.textContent;
  const text = () => document.querySelector("article .prose-mail")?.textContent;
  for (const [shortcut, id] of [
    ["j", 1],
    ["j", 2],
    ["k", 1],
  ]) {
    key(shortcut);
    expect(selected()).toBe(`gmail-${id}`);
  }
  key("Enter");
  expect(subject()).toBe("Email 1");
  for (const [shortcut, id] of [
    ["j", 2],
    ["j", 3],
    ["j", 4],
    ["k", 3],
  ]) {
    key(shortcut);
    expect(subject()).toBe(`Email ${id}`);
    expect(text()).toContain("Loading full message");
  }
  // At this pace the messages passed by are not asked for.
  expect([...pending.keys()]).toEqual(["1", "2"]);
  await tick(150);
  expect([...pending.keys()].sort()).toEqual(["1", "2", "3", "4"]);
  await act(async () => pending.get("2").resolve("Skipped 2"));
  expect(text()).toContain("Loading full message");
  await act(async () => pending.get("3").resolve("Current 3"));
  expect(text()).toBe("Current 3");
  await act(async () => pending.get("1").resolve("Skipped 1"));
  await act(async () => pending.get("4").reject(Error("Late failure")));
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(subject()).toBe("Email 3");
  expect(text()).toBe("Current 3");
  key("Escape");
  expect(selected()).toBe("gmail-3");
  expect(api.labels).not.toHaveBeenCalled();
});

test("Gmail read-only access blocks automatic read, star and archive writes", async () => {
  const { api, pending } = await mountGmail({ deferred: true });
  key("s");
  key("e");
  key("Enter");
  await act(async () => pending.get("0").resolve("Unread message"));
  expect(document.querySelector("article").textContent).toContain(
    "Unread message",
  );
  expect(document.querySelector('[aria-label="Star"]')).toBeNull();
  key("s");
  key("e");
  key("Escape");
  expect(document.getElementById("gmail-0").getAttribute("aria-current")).toBe(
    "true",
  );
  expect(api.labels).not.toHaveBeenCalled();
});

test("Data Saver suppresses background bodies without blocking explicit opens", async () => {
  const old = Object.getOwnPropertyDescriptor(navigator, "connection");
  Object.defineProperty(navigator, "connection", {
    value: { saveData: true },
    configurable: true,
  });
  try {
    mount();
    await tick(500);
    expect(requests).toEqual([]);
    key("Enter");
    expect(requests).toEqual([1]);
    await tick(220);
    expect(body()).toBe("Full 1");
    expect(requests).toEqual([1]);
  } finally {
    if (old) Object.defineProperty(navigator, "connection", old);
    else delete navigator.connection;
  }
});

test("accent swatches update the inbox and preview without moving the cursor", async () => {
  mount();
  const selected = cursor();
  await act(async () =>
    document.querySelector('[aria-label="Settings"]').click(),
  );
  await tick(10);
  for (const accent of ["Sage", "Blue", "Violet", "Apricot"]) {
    const option = document.querySelector(
      `input[name=accent][value=${accent}]`,
    );
    await act(async () => option.click());
    expect(option.checked).toBe(true);
    expect(
      document.querySelectorAll("input[name=accent]:checked"),
    ).toHaveLength(1);
    expect(
      document.getElementById(selected).closest("[data-accent]").dataset.accent,
    ).toBe(accent);
    expect(
      document.querySelector("fieldset .mail-current").closest("[data-accent]")
        .dataset.accent,
    ).toBe(accent);
    expect(JSON.parse(localStorage.getItem("shreemail.reading")).accent).toBe(
      accent,
    );
    expect(cursor()).toBe(selected);
  }
});

const outbox = () => document.querySelector('[aria-label="Outbox"]');
function typeDraft(gmail, subject = "Review") {
  key("c");
  for (const [selector, value] of [
    [
      gmail ? '[aria-label="To"]' : "[data-testid=input-to]",
      "alex@example.invalid",
    ],
    [gmail ? '[aria-label="Subject"]' : "[data-testid=input-subject]", subject],
    ['textarea[aria-label="Message"]', "First line\nSecond line"],
  ]) {
    const field = document.querySelector(`form ${selector}`);
    act(() => {
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(field),
        "value",
      ).set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}
async function submitDraft() {
  await act(async () =>
    document.querySelector("form textarea").form.requestSubmit(),
  );
}

test.each([true, false])(
  "Undo Send waits 10 seconds and restores the draft without a write (Gmail=%s)",
  async (gmail) => {
    let send;
    if (gmail) {
      send = (await mountGmail({ access: "modify" })).api.send;
    } else {
      mount();
      send = vi.fn();
      vi.stubGlobal("fetch", async (input, init) => {
        if (init.method !== "POST") return Response.json(fixture.rows[0]);
        send(JSON.parse(init.body));
        return Response.json(fixture.rows[0]);
      });
    }
    typeDraft(gmail);
    await submitDraft();
    expect(outbox().textContent).toContain("10s");
    expect(outbox().textContent).toContain("alex@example.invalid");
    expect(outbox().querySelector("button").textContent).toBe("Undo");
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    await tick(9000);
    expect(outbox().textContent).toContain("1s");
    await tick(999);
    expect(send).not.toHaveBeenCalled();
    act(() => outbox().querySelector("button").click());
    expect(outbox()).toBeNull();
    expect(document.querySelector("form").innerHTML).toContain(
      "alex@example.invalid",
    );
    expect(
      document.querySelector(
        gmail ? '[aria-label="Subject"]' : "[data-testid=input-subject]",
      ).value,
    ).toBe("Review");
    expect(document.querySelector("form textarea").value).toBe(
      "First line\nSecond line",
    );
    await tick(10001);
    expect(send).not.toHaveBeenCalled();
    await submitDraft();
    await tick(9999);
    expect(send).not.toHaveBeenCalled();
    await tick(1);
    expect(send).toHaveBeenCalledTimes(1);
    if (gmail)
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "alex@example.invalid",
          subject: "Review",
          text: "First line\nSecond line",
        }),
      );
    else
      expect(send).toHaveBeenCalledWith({
        toEmail: "alex@example.invalid",
        subject: "Review",
        body: "First line\nSecond line",
      });
    await tick(11000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(outbox()).toBeNull();
  },
);

test("expiring Gmail during Undo Send prevents delivery and preserves a copy", async () => {
  const { api, expire } = await mountGmail({ access: "modify" });
  typeDraft(true);
  await submitDraft();
  await tick(5000);
  await expire();
  await tick(10000);
  expect(api.send).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-label="Unsaved draft"]').value).toBe(
    "alex@example.invalid\nReview\n\nFirst line\nSecond line",
  );
});

test("overlapping Gmail sends have independent undo windows", async () => {
  const { api } = await mountGmail({ access: "modify" });
  typeDraft(true, "First");
  await submitDraft();
  await tick(4000);
  typeDraft(true, "Second");
  await submitDraft();
  expect(outbox().querySelectorAll("button")).toHaveLength(2);
  await tick(6000);
  expect(api.send).toHaveBeenCalledTimes(1);
  expect(api.send.mock.calls[0][0].subject).toBe("First");
  act(() => outbox().querySelector("button").click());
  await tick(6000);
  expect(api.send).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[aria-label="Subject"]').value).toBe("Second");
});

test("keyboard reply Undo Send restores the editable text and original quote", async () => {
  mount();
  await tick(latency + 20);
  key("r");
  await tick(10);
  const area = document.querySelector("[data-testid=input-body]");
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    ).set.call(area, "Reply text");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    area.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(outbox().textContent).toContain("10s");
  await tick(4000);
  act(() => outbox().querySelector("button").click());
  await tick(20);
  expect(
    document.querySelector("[data-testid=form-reply] textarea").value,
  ).toBe("Reply text");
  act(() =>
    document.querySelector("[data-testid=button-toggle-quote]").click(),
  );
  expect(
    document.querySelector("[data-testid=text-quote]").textContent,
  ).toContain("Full 1");
});

test("Gmail send failures leave a recoverable draft without automatic retries", async () => {
  const { api } = await mountGmail({ access: "modify" });
  api.send.mockRejectedValueOnce(new Error("Delivery uncertain"));
  typeDraft(true);
  await submitDraft();
  await tick(10000);
  expect(outbox().textContent).toContain("Check Sent");
  act(() => outbox().querySelector("button").click());
  expect(document.querySelector("form textarea").value).toBe(
    "First line\nSecond line",
  );
  await tick(20000);
  expect(api.send).toHaveBeenCalledTimes(1);
});

test("landing page opens the five-message demo and all advertised controls work without mail requests", async () => {
  const { default: Welcome } = await import("@/pages/welcome");
  const { default: Demo } = await import("@/pages/demo");
  const { Router, Route } = await import("wouter");
  const { memoryLocation } = await import("wouter/memory-location");
  const { hook } = memoryLocation({ path: "/" });
  const network = vi.spyOn(globalThis, "fetch");
  await act(async () =>
    root.render(
      <Router hook={hook}>
        <Route path="/" component={Welcome} />
        <Route path="/demo" component={Demo} />
      </Router>,
    ),
  );
  const click = async (selector) =>
    act(async () => document.querySelector(selector).click());
  const count = () => document.querySelectorAll("li button").length;
  const subject = () => document.querySelector("article h3").textContent;
  expect(
    document.querySelector("[data-testid=link-sign-in]").getAttribute("href"),
  ).toBe("/sign-in");
  expect(
    document
      .querySelector("[data-testid=link-open-gmail]")
      .getAttribute("href"),
  ).toBe("/sign-in");
  await click("[data-testid=link-demo]");
  expect(count()).toBe(5);
  const first = subject();
  key("j");
  expect(subject()).not.toBe(first);
  key("k");
  expect(subject()).toBe(first);
  await click("[data-testid=button-trial-3]");
  const selected = subject();
  expect(selected).not.toBe(first);
  key("e");
  expect(count()).toBe(4);
  key("z");
  expect(subject()).toBe(selected);
  for (let i = 0; i < 5; i++) await click("[data-testid=button-trial-key-e]");
  expect(count()).toBe(0);
  await click("[data-testid=button-trial-key-z]");
  expect(count()).toBe(1);
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((b) => b.textContent === "Reset demo")
      .click(),
  );
  expect(count()).toBe(5);
  expect(subject()).toBe(first);
  key("e");
  await click("header a");
  await click("[data-testid=link-demo]");
  expect(count()).toBe(5);
  // Demo has one Settings gear button and comma shortcut, showing only what works there.
  const gear = document.querySelector('header [aria-label="Settings"]');
  expect(gear).not.toBeNull();
  key(",");
  const dlg = document.querySelector('[role="dialog"]');
  expect(dlg).not.toBeNull();
  expect(dlg.textContent).toContain("Accent color");
  expect(dlg.textContent).not.toContain("Message previews");
  expect(dlg.textContent).not.toContain("Leaving a message you are writing");
  expect(dlg.textContent).not.toContain("Your AI provider");
  expect(dlg.querySelector('[role="tablist"]')).toBeNull();
  act(() => {
    dlg.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

test("signed-in trial saves, reopens and restores a draft on Undo; disabled AI points to setup", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const fallback = global.fetch;
  let saved;
  let writes = 0;
  vi.stubGlobal("fetch", async (input, init) => {
    const path = new URL(input, location.href).pathname;
    if (path === "/api/ai/settings")
      return Response.json({
        available: false,
        active: "none",
        responses: false,
        followups: false,
        models: [],
      });
    if (path === "/api/drafts") {
      if (init.method === "GET") return Response.json([saved]);
      saved = {
        ...JSON.parse(init.body),
        id: "94263de0-ecc1-4e5a-9e33-c57347e1ff00",
        version: 1,
        generated: false,
      };
      return Response.json(saved);
    }
    if (path === "/api/emails" && init.method === "POST") writes++;
    return fallback(input, init);
  });
  const click = async (text) => {
    const button = [...document.querySelectorAll("button,[cmdk-item]")].find(
      (e) => e.textContent === text,
    );
    expect(button, text).toBeTruthy();
    await act(async () => button.click());
    await tick(40);
  };
  const words = (value) => {
    const field = document.querySelector("form textarea");
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  mount(10, "fixture");
  await tick(250);
  expect(isHeld()).toBe(false);
  typeDraft(false, "Personal test");
  // No reload takes it along unasked, until it is saved.
  expect(isHeld()).toBe(true);
  await click("Save draft");
  expect(isHeld()).toBe(false);
  expect(saved.body).toContain("Second line");
  expect(document.querySelector("form textarea")).toBeNull();
  await act(async () =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await tick(40);
  await click("Drafts");
  const subject = [...document.querySelectorAll("[role=dialog] strong")].find(
    (el) => el.textContent === "Personal test",
  );
  expect(subject).toBeTruthy();
  await act(async () => subject.click());
  await tick(40);
  expect(document.querySelector("form textarea").value).toBe(saved.body);
  // A saved draft is held while it differs from what is saved.
  expect(isHeld()).toBe(false);
  words(`${saved.body} More`);
  expect(isHeld()).toBe(true);
  words(saved.body);
  expect(isHeld()).toBe(false);
  words(`${saved.body} More`);
  await submitDraft();
  await tick(9999);
  await click("Undo");
  expect(document.querySelector("form textarea").value).toBe(
    `${saved.body} More`,
  );
  // What comes back differs from the start, before anything is typed.
  expect(isHeld()).toBe(true);
  words(saved.body);
  expect(isHeld()).toBe(false);
  expect(writes).toBe(0);
  await act(async () =>
    document.querySelector("form textarea").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "j",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await tick(40);
  await click("Set up AI in Settings");
  expect(document.querySelector("[role=dialog]").textContent).toContain(
    "secure key storage",
  );
  expect(document.querySelector("input[type=password]")).toBeNull();
});

test("connected assistants shows exact trial send, countdown, cancellation and revocation", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const fallback = global.fetch;
  const actions = [];
  const state = {
    url: "https://shreemail.example/api/mcp",
    preview: true,
    grants: [
      {
        id: "grant",
        name: "Claude",
        scopes: ["mail.read", "mail.drafts", "mail.send"],
        expires: new Date(Date.now() + 100000).toISOString(),
      },
    ],
    requests: [
      {
        id: "request",
        name: "Claude",
        action: "send",
        address: "sample@example.invalid",
        body: "Review this exact version",
        subject: "Request 1",
        status: "review",
        deadline: new Date(Date.now() + 60000).toISOString(),
      },
    ],
    events: [],
    profile: { version: 1, vip: [], reading: {}, snippets: [] },
  };
  vi.stubGlobal("fetch", async (input, init) => {
    const path = new URL(input, location.href).pathname;
    if (path === "/api/assistants") return Response.json(state);
    if (path === "/api/assistants/change") {
      const { action, id } = JSON.parse(init.body);
      actions.push([action, id]);
      if (action === "approve") {
        state.requests[0].status = "waiting";
        state.requests[0].deadline = new Date(Date.now() + 10000).toISOString();
      }
      if (action === "cancel") state.requests = [];
      if (action === "revoke") state.grants = [];
      return Response.json(state);
    }
    if (path === "/api/ai/settings")
      return Response.json({ available: false, active: "none" });
    return fallback(input, init);
  });
  const click = async (text) => {
    const el = [...document.querySelectorAll("button")].find((b) =>
      b.textContent.includes(text),
    );
    expect(el, text).toBeTruthy();
    await act(async () => el.click());
    await tick(70);
  };
  mount(10, "fixture-connector");
  await tick(300);
  await click("Review assistant requests");
  const modal = () => document.querySelector("[role=dialog]");
  expect(modal().textContent).toContain("sample@example.invalid");
  expect(modal().textContent).toContain("Review this exact version");
  expect(modal().querySelector('input[aria-label="MCP URL"]').value).toBe(
    state.url,
  );
  await click("Approve ·");
  expect(modal().textContent).toContain("Saving in");
  await tick(5000);
  expect(modal().textContent).toContain("5s");
  await click("Undo");
  expect(modal().textContent).not.toContain("Review this exact version");
  await click("Revoke");
  expect(modal().textContent).toContain("No active connections");
  expect(actions).toEqual([
    ["approve", "request"],
    ["cancel", "request"],
    ["revoke", "grant"],
  ]);
});

test("how a person reads is sent in a form the server accepts", async () => {
  const fallback = global.fetch;
  const state = {
    url: "https://shreemail.example/api/mcp",
    preview: true,
    grants: [],
    requests: [],
    events: [],
    profile: { version: 0, vip: [], reading: {}, snippets: [] },
  };
  const sent = [];
  vi.stubGlobal("fetch", async (input, init) => {
    const path = new URL(input, location.href).pathname;
    if (path === "/api/assistants") return Response.json(state);
    if (path === "/api/assistants/change") {
      const change = JSON.parse(init.body);
      sent.push(change);
      if (!reading.safeParse(change.reading).success)
        return Response.json({ error: "Invalid request." }, { status: 400 });
      state.profile = { ...state.profile, ...change, version: 1 };
      return Response.json(state);
    }
    return fallback(input, init);
  });
  mount(10, "fixture-reading");
  await tick(300);
  await tick(1000);
  expect(sent.length).toBe(1);
  expect(reading.parse(sent[0].reading).accent).toBe("Apricot");
  expect(document.body.textContent).not.toContain("could not sync");
});

test("the page and assistants offer the same snippets", () => {
  expect(snippets.map(([name, text]) => ({ name, text }))).toEqual(builtIn);
});
