import { act } from "react";
import { createRoot } from "react-dom/client";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import {
  assistMail,
  changeGmail,
  configureAI,
  getAISettings,
  getGmail,
  syncTrays,
} from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setReading } from "@/hooks/use-reading";
import { addTray, moveTray, removeTray, updateTray } from "@/gmail/edit-trays";
import { join, keepTrays, merge } from "@/gmail/sync-trays";
import { loadTrays, persist, traysStorageKey } from "@/gmail/trays";
import { TraysBar } from "@/gmail/trays-bar";
import { cleanTrays, parseTrayRule } from "@/gmail/tray-rule";
import GmailPage from "@/pages/gmail";
// Loads when first opened. Here beforehand, so no test waits for it.
import "@/gmail/command-menu";
import { fakeGmail } from "./fake-gmail.mjs";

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
  getAISettings: vi.fn(),
  configureAI: vi.fn(),
  assistMail: vi.fn(),
  syncTrays: vi.fn(async () => {
    throw Error("offline");
  }),
}));

let root, gmail, coarsePointer, wideScreen;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const button = (text) =>
  $$("button").find((b) => b.textContent?.trim() === text);
const rows = () => $$("button[id^='gmail-']").map((b) => b.id.slice(6));
const trayTabs = () =>
  $$('[role="tablist"][aria-label="Inbox trays"] [role="tab"]');
const lists = () => gmail.asked.filter((r) => r.path === "messages");

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 12; i++)
      await new Promise((resolve) => setImmediate(resolve));
  });
}

function key(k, { on = document.body, ...more } = {}) {
  act(() => {
    on.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: k,
        bubbles: true,
        cancelable: true,
        ...more,
      }),
    );
  });
}

function click(el) {
  act(() => {
    el.click();
  });
}

function type(elOrSelector, value) {
  const field =
    typeof elOrSelector === "string" ? $(elOrSelector) : elOrSelector;
  act(() => {
    const proto = Object.getPrototypeOf(field);
    Object.getOwnPropertyDescriptor(proto, "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function selectValue(elOrSelector, value) {
  const field =
    typeof elOrSelector === "string" ? $(elOrSelector) : elOrSelector;
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value",
    ).set.call(field, value);
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function touchEvent(
  typeName,
  touches,
  { timeStamp = 0, cancelable = true } = {},
) {
  const ev = new Event(typeName, { bubbles: true, cancelable });
  Object.defineProperty(ev, "touches", { value: touches });
  Object.defineProperty(ev, "timeStamp", { value: timeStamp });
  return ev;
}

function makeLink(address = "maya@acme.com") {
  return {
    available: true,
    linked: true,
    access: "modify",
    address,
    token: "good",
    seconds: 3600,
  };
}

async function openInbox({
  address = "maya@acme.com",
  owner = "user_1",
  messages,
} = {}) {
  gmail = fakeGmail({ address });
  vi.stubGlobal("fetch", vi.fn(gmail.fetch));
  const now = Date.now();
  const list = messages ?? [
    {
      id: "m1",
      from: "Alice <alice@acme.com>",
      to: address,
      subject: "Quarterly report",
      labels: ["INBOX", "UNREAD", "STARRED"],
      attachments: [{ id: "a1", filename: "q4.pdf", data: "pdf" }],
      date: now - 1000,
    },
    {
      id: "m2",
      from: "Bob <bob@acme.com>",
      to: address,
      subject: "Standup notes",
      labels: ["INBOX", "UNREAD"],
      date: now - 2000,
    },
    {
      id: "m3",
      from: "Carol <carol@partner.org>",
      to: address,
      subject: "Invoice 42",
      labels: ["INBOX", "STARRED"],
      date: now - 3000,
    },
    {
      id: "m4",
      from: "Dave <dave@outside.org>",
      to: address,
      subject: "Newsletter",
      labels: ["INBOX"],
      date: now - 4000,
    },
  ];
  for (const m of list) gmail.add(m);
  localStorage.setItem("shreemail.gmail", `${owner} modify`);
  getGmail.mockResolvedValue(makeLink(address));
  await act(async () =>
    root.render(
      <TooltipProvider>
        <GmailPage owner={owner} active={true} />
      </TooltipProvider>,
    ),
  );
  await tick();
}

/** Shows only this tray, by its place in the settings, and opens it. */
async function just(number) {
  act(() => {
    const { trays } = loadTrays("maya@acme.com");
    for (const { id } of trays)
      updateTray("maya@acme.com", id, { displayed: false });
    if (number)
      updateTray("maya@acme.com", trays[number - 1].id, { displayed: true });
  });
  if (number) key("1");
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
  coarsePointer = false;
  wideScreen = true;
  delete document.documentElement.dataset.keys;
  vi.stubGlobal("matchMedia", (q) => ({
    matches: q.includes("pointer: coarse")
      ? coarsePointer
      : q.includes("768px")
        ? wideScreen
        : false,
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
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(400);
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  localStorage.setItem("shreemail.panel", "hidden");
  setReading({ escape: "Ask" });
  history.replaceState(null, "", "/gmail");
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
  act(() => {
    vi.advanceTimersByTime(50);
  });
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("no tray row until a tray is displayed, and nothing about trays runs when inbox starts", async () => {
  await openInbox();
  expect($('[role="tablist"][aria-label="Inbox trays"]')).toBeNull();
  expect(lists().map((r) => r.url.searchParams.get("q"))).toEqual(["in:inbox"]);

  // Pre-seed two displayed trays and reopen: still ONLY in:inbox runs on startup!
  act(() => root.unmount());
  addTray("maya@acme.com", {
    name: "Unread",
    rule: "is:unread",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "Starred",
    rule: "is:starred",
    displayed: true,
  });
  root = createRoot($("#root"));
  await openInbox();

  const tabs = trayTabs();
  expect(tabs.map((t) => t.textContent?.trim())).toEqual([
    "Inbox",
    "Unread",
    "Starred",
  ]);
  // Zero tray searches ran on inbox start. Once it is known whose mail this is,
  // the inbox leaves out what the trays show.
  expect(lists().map((r) => r.url.searchParams.get("q"))).toEqual([
    "in:inbox",
    "in:inbox -is:unread -is:starred",
  ]);
});

test("Settings > Custom Trays: presets (VIP, Team domain & gmail.com prompt, Unread, Starred, With attachments), builder/line sync, ambiguity buttons, saved style, reorder, and remove confirmation", async () => {
  await openInbox({ address: "maya@acme.com" });

  // Open Settings -> Custom Trays
  key(",");
  await tick();
  const traysTab = $('button[role="tab"][id="settings-tab-trays"]');
  expect(traysTab).not.toBeNull();
  click(traysTab);
  await tick();

  // Truthful browser-only notice
  expect(document.body.textContent).toContain("the same in all your browsers");

  // Team preset uses non-public domain automatically (acme.com)
  click(button("Team"));
  await tick();
  expect(loadTrays("maya@acme.com").trays.map((t) => [t.name, t.rule])).toEqual(
    [["Team", "from:@acme.com"]],
  );

  // VIP preset asks for addresses (newline / comma separated)
  click(button("VIP"));
  await tick();
  type("#tray-preset-vip", "alice@acme.com, bob@acme.com\ncarol@partner.org");
  click(button("Add VIP tray"));
  await tick();
  expect(loadTrays("maya@acme.com").trays[1].name).toBe("VIP");
  expect(loadTrays("maya@acme.com").trays[1].rule).toBe(
    "from:alice@acme.com | from:bob@acme.com | from:carol@partner.org",
  );

  // Add a custom tray using point-and-click, then verify rule line stays in step & ambiguity buttons work
  click(button("Add tray"));
  await tick();
  type("#tray-name", "Focus");
  type('input[aria-label="From value"]', "alice@acme.com");
  expect($("#tray-rule-line").value).toBe("from:alice@acme.com");
  expect($('[data-testid="tray-rule-summary"]').textContent).toBe(
    "Shows inbox mail from alice@acme.com.",
  );

  // Add condition (AND)
  click(button("+ Add condition"));
  const selects = $$('select[aria-label="Condition field"]');
  selectValue(selects[1], "is:unread");
  expect($("#tray-rule-line").value).toBe("from:alice@acme.com & is:unread");

  // Add alternative (OR)
  click(button("+ Add alternative"));
  const selects2 = $$('select[aria-label="Condition field"]');
  selectValue(selects2[2], "has:attachment");
  expect($("#tray-rule-line").value).toBe(
    "(from:alice@acme.com & is:unread) | has:attachment",
  );

  // Typing ambiguous mixed AND/OR without brackets refuses to guess and shows two bracket buttons
  type(
    "#tray-rule-line",
    "from:alice@acme.com | from:bob@acme.com & is:unread",
  );
  expect(document.body.textContent).toContain("mixed without brackets");
  const firstReading = $('[data-testid="disambiguate-0"]');
  const secondReading = $('[data-testid="disambiguate-1"]');
  expect(firstReading).not.toBeNull();
  expect(secondReading).not.toBeNull();
  expect(button("Save tray").disabled).toBe(true);

  // Clicking the second reading inserts brackets and becomes valid
  click(secondReading);
  expect($("#tray-rule-line").value).toBe(
    "(from:alice@acme.com | from:bob@acme.com) & is:unread",
  );
  expect(button("Save tray").disabled).toBe(false);

  // Edit line to Gmail brace style — saved line must keep the style the person typed!
  type("#tray-rule-line", "{from:alice@acme.com from:bob@acme.com}");
  click(button("Save tray"));
  await tick();
  const focus = loadTrays("maya@acme.com").trays.find(
    (t) => t.name === "Focus",
  );
  expect(focus.rule).toBe("{from:alice@acme.com from:bob@acme.com}");
  expect(focus.query).toBe(
    "in:inbox (from:alice@acme.com OR from:bob@acme.com)",
  );

  // Reorder: move Focus up
  click($('button[aria-label="Move Focus up"]'));
  await tick();
  expect(loadTrays("maya@acme.com").trays.map((t) => t.name)).toEqual([
    "Team",
    "Focus",
    "VIP",
  ]);

  // Remove asks first: Cancel keeps it, Remove deletes it
  click($('button[aria-label="Remove VIP"]'));
  await tick();
  expect(document.body.textContent).toContain("Remove “VIP”?");
  click(button("Cancel"));
  await tick();
  expect(loadTrays("maya@acme.com").trays.map((t) => t.name)).toEqual([
    "Team",
    "Focus",
    "VIP",
  ]);

  click($('button[aria-label="Remove VIP"]'));
  await tick();
  click(button("Remove"));
  await tick();
  expect(loadTrays("maya@acme.com").trays.map((t) => t.name)).toEqual([
    "Team",
    "Focus",
  ]);

  // Team preset on gmail.com asks for a domain instead of using gmail.com
  act(() => root.unmount());
  root = createRoot($("#root"));
  await openInbox({ address: "alex@gmail.com" });
  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  click(button("Team"));
  await tick();
  expect($("#tray-preset-team")).not.toBeNull();
  type("#tray-preset-team", "myteam.io");
  click(button("Add Team tray"));
  await tick();
  expect(loadTrays("alex@gmail.com").trays[0]).toMatchObject({
    name: "Team",
    rule: "from:@myteam.io",
  });
});

test("limit of 5 displayed trays disables other switches and explains why; up to 20 saved allowed", async () => {
  for (let i = 1; i <= 6; i++) {
    addTray("maya@acme.com", {
      name: `Tray ${i}`,
      rule: `subject:topic${i}`,
      displayed: i <= 5,
    });
  }
  await openInbox();

  // Only 5 custom trays + Inbox in the row
  expect(trayTabs().length).toBe(6);

  // Open Settings -> Custom Trays
  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();

  const sw6 = $('button[role="switch"][aria-label="Display Tray 6"]');
  expect(sw6.disabled).toBe(true);
  expect(sw6.getAttribute("aria-checked")).toBe("false");
  const limitId = sw6.getAttribute("aria-describedby");
  expect(limitId).toBeTruthy();
  const limitNote = document.getElementById(limitId);
  expect(limitNote?.textContent).toContain("5 trays are already displayed");
  expect(
    document.body.textContent.match(/5 trays are already displayed/g)?.length,
  ).toBe(1);

  // Turning off Tray 1 enables Tray 6's switch
  const sw1 = $('button[role="switch"][aria-label="Display Tray 1"]');
  click(sw1);
  await tick();
  expect($('button[role="switch"][aria-label="Display Tray 6"]').disabled).toBe(
    false,
  );
  click($('button[role="switch"][aria-label="Display Tray 6"]'));
  await tick();
  expect(trayTabs().map((t) => t.textContent?.trim())).toContain("Tray 6");
  expect(trayTabs().map((t) => t.textContent?.trim())).not.toContain("Tray 1");

  // No close button or counts inside any tray tab
  expect($("#tray-tab-inbox").textContent?.trim()).toBe("Inbox");
  for (const tab of trayTabs()) {
    expect(tab.querySelector("button")).toBeNull();
    expect(tab.textContent?.trim()).not.toMatch(/\(\d+\)/);
  }

  // Up to 20 saved trays allowed; 21st refused and Add tray disabled
  for (let i = 7; i <= 20; i++) {
    expect(
      addTray("maya@acme.com", {
        name: `Tray ${i}`,
        rule: `subject:topic${i}`,
        displayed: false,
      }).ok,
    ).toBe(true);
  }
  expect(
    addTray("maya@acme.com", {
      name: "Tray 21",
      rule: "is:unread",
      displayed: false,
    }).ok,
  ).toBe(false);
  await tick();
  expect(button("Add tray").disabled).toBe(true);
});

test("Show tray icon switch is on by default and hides tray icons everywhere in the row when off", async () => {
  addTray("maya@acme.com", {
    name: "Unread",
    rule: "is:unread",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "Starred",
    rule: "is:starred",
    displayed: true,
  });
  await openInbox();

  const iconPaths = () =>
    $$(
      '[role="tablist"][aria-label="Inbox trays"] svg path[d="M3 9v8.5h18V9"]',
    );
  expect(iconPaths().length).toBe(2);

  // Turn off Show tray icon in Settings
  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  const iconSwitch = $('button[role="switch"][aria-label="Show tray icon"]');
  expect(iconSwitch.getAttribute("aria-checked")).toBe("true");
  click(iconSwitch);
  await tick();
  expect(iconSwitch.getAttribute("aria-checked")).toBe("false");

  // Icons hidden in the row everywhere
  expect(iconPaths().length).toBe(0);
});

test("archive and trash remove a message from every tray and Inbox; changes sync across trays; headers reused and in-flight tray search canceled when moving on", async () => {
  const unreadRes = addTray("maya@acme.com", {
    name: "Unread",
    rule: "is:unread",
    displayed: true,
  });
  const starredRes = addTray("maya@acme.com", {
    name: "Starred",
    rule: "is:starred",
    displayed: true,
  });
  const teamRes = addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  expect(unreadRes.ok && starredRes.ok && teamRes.ok).toBe(true);

  await openInbox();
  // Inbox has what is in no tray.
  expect(rows()).toEqual(["m4"]);

  const headerCallsBefore = gmail.asked.filter(
    (r) => r.url.searchParams.get("format") === "metadata",
  ).length;

  // Open Unread tray via keyboard shortcut '1'
  key("1");
  // Known matching messages (m1, m2) appear AT ONCE before Gmail even answers!
  expect(rows()).toEqual(["m1", "m2"]);
  await tick();
  expect(rows()).toEqual(["m1", "m2"]);
  // Headers were reused from Inbox (0 new metadata fetches!)
  const headerCallsAfter = gmail.asked.filter(
    (r) => r.url.searchParams.get("format") === "metadata",
  ).length;
  expect(headerCallsAfter).toBe(headerCallsBefore);

  // Archive m1 in Unread tray -> leaves Unread, Starred, Team, AND Inbox!
  key("e");
  await tick();
  expect(rows()).toEqual(["m2"]);

  // Switch to Starred tray ('2'): m1 is gone, only m3 remains
  key("2");
  await tick();
  expect(rows()).toEqual(["m3"]);

  // Team ('3') also fits m2, but Unread comes first and has it.
  key("3");
  await tick();
  expect(rows()).toEqual([]);

  // Read, m2 leaves Unread for the next tray that it fits.
  key("1");
  await tick();
  key("u");
  await tick();
  expect(rows()).toEqual([]);
  key("3");
  await tick();
  expect(rows()).toEqual(["m2"]);

  // With a star it belongs to Starred, which comes before Team.
  key("s");
  await tick();
  key("2");
  await tick();
  expect(rows()).toEqual(["m2", "m3"]);
  key("3");
  await tick();
  expect(rows()).toEqual([]);

  // Never in Inbox, and once in the trash nowhere at all.
  key("0");
  await tick();
  expect(rows()).toEqual(["m4"]);
  key("2");
  await tick();
  key("#");
  await tick();
  expect(rows()).toEqual(["m3"]);
  key("0");
  await tick();
  expect(rows()).toEqual(["m4"]);

  // Cancel when the person moves on during a slow tray search
  const slow = Promise.withResolvers();
  let abortedSignals = 0;
  const origFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn((url, init) => {
      init?.signal?.addEventListener("abort", () => {
        abortedSignals++;
      });
      return origFetch(url, init);
    }),
  );
  gmail.refuse = ({ url }) =>
    url.searchParams.get("q")?.startsWith("in:inbox is:starred")
      ? slow.promise
      : undefined;

  key("2"); // Open Starred (will hang on slow.promise)
  await tick(10);
  key("0"); // Immediately move back to Inbox
  await tick();
  expect(abortedSignals).toBeGreaterThanOrEqual(1);
  slow.resolve(undefined);
  await tick();
  // Inbox is still shown cleanly, not overwritten by canceled Starred search
  expect(rows()).toEqual(["m4"]);
});

test("right-click, Menu key, and Shift+F10 on a tray offer Edit tray and open it in Settings; Esc returns to Inbox", async () => {
  const res = addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  await openInbox();

  const teamTab = $(`button[data-tray-id="${res.tray.id}"]`);
  expect(teamTab).not.toBeNull();

  // Switch to Team tray with ] and return to Inbox with Esc
  key("]");
  await tick();
  expect(teamTab.getAttribute("aria-selected")).toBe("true");
  key("Escape");
  await tick();
  expect($("#tray-tab-inbox").getAttribute("aria-selected")).toBe("true");

  // Right-click on Team tray opens Edit tray menu
  act(() => {
    teamTab.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 80,
      }),
    );
  });
  await tick();
  const editItem = $('[role="menuitem"]');
  expect(editItem?.textContent).toBe("Edit tray");
  click(editItem);
  await tick();

  // Settings opened directly on the tray editor for Team
  expect($('[role="dialog"]')).not.toBeNull();
  expect($("#tray-name")?.value).toBe("Team");
  expect($("#tray-rule-line")?.value).toBe("from:@acme.com");

  // First Escape leaves the editor to the list of trays; second Escape closes Settings
  key("Escape");
  await tick();
  expect($('[role="dialog"]')).not.toBeNull();
  expect($("#tray-name")).toBeNull();
  key("Escape");
  await tick();
  expect($('[role="dialog"]')).toBeNull();
  teamTab.focus();
  key("F10", { on: teamTab, shiftKey: true });
  await tick();
  expect($('[role="menuitem"]')?.textContent).toBe("Edit tray");
  key("Escape");
  await tick();

  // Test Menu (ContextMenu) key on tray tab
  teamTab.focus();
  key("ContextMenu", { on: teamTab });
  await tick();
  expect($('[role="menuitem"]')?.textContent).toBe("Edit tray");
  click($('[role="menuitem"]'));
  await tick();
  expect($("#tray-name")?.value).toBe("Team");

  // Shortcuts window lists tray keys
  key("Escape");
  await tick();
  key("Escape");
  await tick();
  key("?");
  await tick();
  expect(document.body.textContent).toContain("[ / ]");
  expect(document.body.textContent).toContain("0 / 1–5");
});

test("account separation and damaged localStorage never break the inbox", async () => {
  addTray("alice@acme.com", {
    name: "Alice VIP",
    rule: "is:starred",
    displayed: true,
  });
  addTray("bob@acme.com", {
    name: "Bob Work",
    rule: "is:unread",
    displayed: true,
  });

  // Corrupt storage for carol@acme.com
  localStorage.setItem(traysStorageKey("carol@acme.com"), "{not valid json!!!");
  expect(loadTrays("carol@acme.com").trays).toEqual([]);

  // Old/hostile/oversized JSON for dave@acme.com (includes invalid rule and >5 displayed)
  localStorage.setItem(
    traysStorageKey("dave@acme.com"),
    JSON.stringify({
      trays: [
        { id: "bad1", name: "Bad", rule: "in:anywhere", displayed: true },
        {
          id: "bad2",
          name: "TooLongName".repeat(5),
          rule: "is:unread",
          displayed: true,
        },
        ...Array.from({ length: 7 }, (_, i) => ({
          id: `ok${i}`,
          name: `Valid ${i}`,
          rule: "is:unread",
          displayed: true,
        })),
      ],
    }),
  );
  const daveState = loadTrays("dave@acme.com");
  expect(daveState.trays.length).toBe(7);
  expect(daveState.trays.filter((t) => t.displayed).length).toBe(5);

  // Open Alice's inbox: sees only Alice VIP
  await openInbox({ address: "alice@acme.com", owner: "user_a" });
  expect(trayTabs().map((t) => t.textContent?.trim())).toEqual([
    "Inbox",
    "Alice VIP",
  ]);

  // Switch to Bob's inbox: sees only Bob Work
  act(() => root.unmount());
  root = createRoot($("#root"));
  await openInbox({ address: "bob@acme.com", owner: "user_b" });
  expect(trayTabs().map((t) => t.textContent?.trim())).toEqual([
    "Inbox",
    "Bob Work",
  ]);

  // Carol with corrupted storage opens cleanly without error
  act(() => root.unmount());
  root = createRoot($("#root"));
  await openInbox({ address: "carol@acme.com", owner: "user_c" });
  expect($('[role="tablist"][aria-label="Inbox trays"]')).toBeNull();
  expect(rows().length).toBe(4);
});

test("phone (320px coarse pointer): horizontal scrolling row, 44px targets, selection kept in view, long press edits tray, Back returns to Inbox, no conflict with message swipes", async () => {
  coarsePointer = true;
  wideScreen = false;
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 320,
  });

  const t1 = addTray("maya@acme.com", {
    name: "VIP Clients",
    rule: "from:alice@acme.com",
    displayed: true,
  });
  const t2 = addTray("maya@acme.com", {
    name: "Unread",
    rule: "is:unread",
    displayed: true,
  });
  const t3 = addTray("maya@acme.com", {
    name: "Starred",
    rule: "is:starred",
    displayed: true,
  });
  expect(t1.ok && t2.ok && t3.ok).toBe(true);

  await openInbox();

  const tablist = $('[role="tablist"][aria-label="Inbox trays"]');
  expect(tablist).not.toBeNull();
  // Single horizontally scrollable row
  expect(tablist.className).toContain("overflow-x-auto");
  expect(tablist.className).toContain("flex-nowrap");

  // 44px touch targets on phone
  const tabs = trayTabs();
  expect(tabs.length).toBe(4);
  for (const tab of tabs) {
    expect(tab.className).toContain("min-h-[44px]");
  }

  // Selecting a tray scrolls it into view and pushes a Back layer
  const starredTab = $(`button[data-tray-id="${t3.tray.id}"]`);
  Element.prototype.scrollIntoView.mockClear();
  click(starredTab);
  await tick();
  expect(starredTab.getAttribute("aria-selected")).toBe("true");
  expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

  // Horizontal touch move on tray tab does NOT trigger long press or message swipes
  act(() => {
    starredTab.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 200, clientY: 80 }], {
        timeStamp: 100,
      }),
    );
    starredTab.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 160, clientY: 80 }], {
        timeStamp: 150,
      }),
    );
  });
  await tick(600);
  expect($('[role="menuitem"]')).toBeNull();
  act(() => {
    starredTab.dispatchEvent(touchEvent("touchend", [], { timeStamp: 700 }));
  });

  // Phone Back returns from tray to Inbox
  act(() => {
    history.replaceState({ layer: 0 }, "");
    window.dispatchEvent(
      new PopStateEvent("popstate", { state: { layer: 0 } }),
    );
  });
  await tick();
  expect($("#tray-tab-inbox").getAttribute("aria-selected")).toBe("true");

  // Long press (500ms without movement) on a tray opens Edit tray menu
  const vipTab = $(`button[data-tray-id="${t1.tray.id}"]`);
  act(() => {
    vipTab.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 100, clientY: 80 }], {
        timeStamp: 1000,
      }),
    );
  });
  await tick(520);
  expect($('[role="menuitem"]')?.textContent).toBe("Edit tray");
  click($('[role="menuitem"]'));
  await tick();
  expect($('[role="dialog"]')).not.toBeNull();
  expect($("#tray-name")?.value).toBe("VIP Clients");

  // Direct-open editor on phone has only one Back arrow and unwinds one step at a time
  const directBacks = $$('[role="dialog"] button[aria-label^="Back"]');
  expect(directBacks.length).toBe(1);
  expect(directBacks[0].getAttribute("aria-label")).toBe("Back to trays");
  expect(history.state).toEqual({ layer: 3 });

  act(() => {
    history.replaceState({ layer: 2 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect($("#tray-name")).toBeNull();
  expect($('[aria-label="Back to settings"]')).not.toBeNull();

  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect($('[aria-label="Back to settings"]')).toBeNull();
  expect($('[role="dialog"]')?.textContent).toContain("Appearance");

  act(() => {
    history.replaceState({ layer: 0 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect($('[role="dialog"]')).toBeNull();
});

test('stay mode keeps Gmail loose matches (subject:meeting -> Meetings moved, from:"ana rao" -> Rao, Ana) while preview stays strict', async () => {
  addTray("maya@acme.com", {
    name: "Meetings",
    rule: "subject:meeting",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "Ana",
    rule: 'from:"ana rao"',
    displayed: true,
  });

  const now = Date.now();
  await openInbox({
    messages: [
      {
        id: "m-meet",
        from: "Team <team@acme.com>",
        to: "maya@acme.com",
        subject: "Meetings moved",
        labels: ["INBOX", "UNREAD"],
        date: now - 1000,
      },
      {
        id: "m-ana",
        from: "Rao, Ana <ana@acme.com>",
        to: "maya@acme.com",
        subject: "Hello",
        labels: ["INBOX", "UNREAD"],
        date: now - 2000,
      },
    ],
  });

  // Rule subject:meeting -> Gmail returns "Meetings moved", shown and stays
  key("1");
  await tick();
  expect(rows()).toEqual(["m-meet"]);

  // Simulate Gmail returning "Rao, Ana" for from:"ana rao" (loose match that strict preview rejects)
  const origFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url, init) => {
      if (
        typeof init?.body === "string" &&
        init.body.includes("from%3A%22ana+rao%22")
      ) {
        return origFetch(url, {
          ...init,
          body: init.body.replace("from%3A%22ana+rao%22", "from%3Aana"),
        });
      }
      return origFetch(url, init);
    }),
  );

  // Switch to Ana tray: preview stays strict (not invented before Gmail answers), then Gmail returns it and it stays
  key("2");
  expect(rows()).toEqual([]);
  await tick();
  expect(rows()).toEqual(["m-ana"]);

  // Marking it read does NOT remove it (rule has no is:unread), archiving DOES remove it
  key("u");
  await tick();
  expect(rows()).toEqual(["m-ana"]);
  key("e");
  await tick();
  expect(rows()).toEqual([]);
});

test("editor: grouped values keep typed line and both suggestion buttons work; Add condition / Add alternative show quiet hint without red error", async () => {
  await openInbox();
  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  click(button("Add tray"));
  await tick();

  type("#tray-name", "Project");
  type('input[aria-label="From value"]', "ana@acme.com");
  expect(button("Save tray").disabled).toBe(false);

  // Clicking "+ Add condition" must NOT show a red error; shows quiet hint and disables Save
  click(button("+ Add condition"));
  expect($('[role="dialog"] [role="alert"]')).toBeNull();
  expect($('[role="dialog"] .text-destructive')).toBeNull();
  expect($('[data-testid="tray-rule-hint"]')?.textContent).toBeTruthy();
  expect(button("Save tray").disabled).toBe(true);

  // Remove the empty condition and click "+ Add alternative": also quiet hint, no red error, Save off
  const removeBtns = $$('button[aria-label="Remove condition"]');
  click(removeBtns[1]);
  expect(button("Save tray").disabled).toBe(false);
  click(button("+ Add alternative"));
  expect($('[role="dialog"] [role="alert"]')).toBeNull();
  expect($('[role="dialog"] .text-destructive')).toBeNull();
  expect($('[data-testid="tray-rule-hint"]')?.textContent).toBeTruthy();
  expect(button("Save tray").disabled).toBe(true);

  // Real mistake in the typed line stays red
  type("#tray-rule-line", "invoice");
  expect($('[role="dialog"] [role="alert"]')).not.toBeNull();
  expect($('[role="dialog"] .text-destructive')).not.toBeNull();

  // Mixed AND/OR inside grouped value offers two valid suggestion buttons
  type("#tray-rule-line", "from:(ana ben OR carol)");
  expect($('[role="dialog"] [role="alert"]')).not.toBeNull();
  const s0 = $('[data-testid="disambiguate-0"]');
  const s1 = $('[data-testid="disambiguate-1"]');
  expect(s0).not.toBeNull();
  expect(s1).not.toBeNull();
  click(s0);
  expect(button("Save tray").disabled).toBe(false);
  const firstVal = $("#tray-rule-line").value;

  type("#tray-rule-line", "from:(ana ben OR carol)");
  click($('[data-testid="disambiguate-1"]'));
  expect(button("Save tray").disabled).toBe(false);
  expect($("#tray-rule-line").value).not.toBe(firstVal);

  // Typed grouped value line is kept as typed on save
  type("#tray-rule-line", "from:(ana OR ben)");
  expect(button("Save tray").disabled).toBe(false);
  click(button("Save tray"));
  await tick();
  const saved = loadTrays("maya@acme.com").trays.find(
    (t) => t.name === "Project",
  );
  expect(saved?.rule).toBe("from:(ana OR ben)");
  expect(saved?.query).toBe("in:inbox (from:ana OR from:ben)");
});

test("editor Back, Escape, and window X: one step back, Discard changes? focuses Keep editing, single Back arrow on phone", async () => {
  addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });

  // Desktop: Escape and X behavior with and without changes
  await openInbox();
  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  click($('button[aria-label="Edit Team"]'));
  await tick();
  expect($("#tray-name")?.value).toBe("Team");

  // Unchanged: Escape goes one step back to list of trays, not out of Settings
  key("Escape");
  await tick();
  expect($('[role="dialog"]')).not.toBeNull();
  expect($("#tray-name")).toBeNull();
  expect(document.body.textContent).toContain("Your trays");

  // With changes: Escape asks "Discard changes?" with focus on "Keep editing"
  click($('button[aria-label="Edit Team"]'));
  await tick();
  type("#tray-name", "Team Edited");
  key("Escape");
  await tick();
  expect(document.body.textContent).toContain("Discard changes?");
  expect(document.activeElement?.textContent?.trim()).toBe("Keep editing");
  click(button("Keep editing"));
  await tick();
  expect($("#tray-name")?.value).toBe("Team Edited");

  // Window X with changes also asks "Discard changes?" with focus on "Keep editing"
  click($('[role="dialog"] button[aria-label="Close"]:not(.md\\:hidden)'));
  await tick();
  expect(document.body.textContent).toContain("Discard changes?");
  expect(document.activeElement?.textContent?.trim()).toBe("Keep editing");
  click(button("Discard"));
  await tick();
  expect($('[role="dialog"]')).toBeNull();
  expect(loadTrays("maya@acme.com").trays[0].name).toBe("Team");

  // Phone: single Back arrow while editing, Back goes to trays list (not out of Custom Trays), X asks with changes
  act(() => root.unmount());
  coarsePointer = true;
  wideScreen = false;
  root = createRoot($("#root"));
  await openInbox();

  click($('button[aria-label="Settings"]'));
  await tick();
  click(
    $$('[role="dialog"] button').find((b) =>
      b.textContent?.includes("Custom Trays"),
    ),
  );
  await tick();
  click($('button[aria-label="Edit Team"]'));
  await tick();

  // Only one Back arrow is visible on a phone while editing
  const backButtons = $$('[role="dialog"] button[aria-label^="Back"]');
  expect(backButtons.length).toBe(1);
  expect(backButtons[0].getAttribute("aria-label")).toBe("Back to trays");
  expect(history.state).toEqual({ layer: 3 });

  // Phone Back (unchanged) goes one step to the list of trays, still inside Custom Trays
  act(() => {
    history.replaceState({ layer: 2 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect($("#tray-name")).toBeNull();
  expect($('[aria-label="Back to settings"]')).not.toBeNull();
  expect(document.body.textContent).toContain("Your trays");

  // Phone Back (with changes) asks "Discard changes?" with focus on "Keep editing"
  click($('button[aria-label="Edit Team"]'));
  await tick();
  type("#tray-name", "Changed on phone");
  act(() => {
    history.replaceState({ layer: 2 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect(document.body.textContent).toContain("Discard changes?");
  expect(document.activeElement?.textContent?.trim()).toBe("Keep editing");
  click(button("Keep editing"));
  await tick();
  expect($("#tray-name")?.value).toBe("Changed on phone");

  // Phone window X with changes asks "Discard changes?" with focus on "Keep editing"
  click($('[role="dialog"] button[aria-label="Close"].md\\:hidden'));
  await tick();
  expect(document.body.textContent).toContain("Discard changes?");
  expect(document.activeElement?.textContent?.trim()).toBe("Keep editing");
  click(button("Discard"));
  await tick();
  expect($('[role="dialog"]')).toBeNull();
});

test("phone layout at 320 and 390 px: X stays on same line as field, Your trays splits name/rule and actions, single 5-trays notice with aria-describedby", async () => {
  coarsePointer = true;
  wideScreen = false;
  for (let i = 1; i <= 7; i++) {
    addTray("maya@acme.com", {
      name: `Long Tray Name ${i}`,
      rule: `from:person${i}@company.example.com`,
      displayed: i <= 5,
    });
  }

  for (const width of [320, 390]) {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    });
    await openInbox();
    click($('button[aria-label="Settings"]'));
    await tick();
    click(
      $$('[role="dialog"] button').find((b) =>
        b.textContent?.includes("Custom Trays"),
      ),
    );
    await tick();

    // "5 trays are already displayed" appears once above the list, not in every row, with aria-describedby kept
    const dialogText = $('[role="dialog"]').textContent ?? "";
    expect(dialogText.match(/5 trays are already displayed/g)?.length).toBe(1);
    const listItems = $$('[role="dialog"] ul li');
    expect(listItems.length).toBe(7);
    for (const li of listItems) {
      expect(li.textContent).not.toContain("5 trays are already displayed");
      // First line has switch + full-width name/rule; second line has arrows, Edit, Remove
      const rowWrapper = li.firstElementChild;
      expect(rowWrapper?.className).toContain("flex-col");
      expect(rowWrapper?.children.length).toBe(2);
      const firstLine = rowWrapper.children[0];
      const secondLine = rowWrapper.children[1];
      expect(firstLine.querySelector('[role="switch"]')).not.toBeNull();
      expect(firstLine.textContent).toContain("Long Tray Name");
      expect(firstLine.textContent).toContain("from:person");
      expect(
        secondLine.querySelector('button[aria-label^="Move "]'),
      ).not.toBeNull();
      expect(
        secondLine.querySelector('button[aria-label^="Edit "]'),
      ).not.toBeNull();
      expect(
        secondLine.querySelector('button[aria-label^="Remove "]'),
      ).not.toBeNull();
    }
    const sw6 = $(
      'button[role="switch"][aria-label="Display Long Tray Name 6"]',
    );
    const sw7 = $(
      'button[role="switch"][aria-label="Display Long Tray Name 7"]',
    );
    const describedById = sw6.getAttribute("aria-describedby");
    expect(describedById).toBeTruthy();
    expect(sw7.getAttribute("aria-describedby")).toBe(describedById);
    expect(document.getElementById(describedById)?.textContent).toContain(
      "5 trays are already displayed",
    );

    // Condition row in editor: X stays on the same line (flex-nowrap) as its field, input may shrink to 100px
    click($('button[aria-label="Edit Long Tray Name 1"]'));
    await tick();
    const valueInput = $('input[aria-label="From value"]');
    const removeBtn = $('button[aria-label="Remove condition"]');
    expect(valueInput.className).toContain("min-w-[100px]");
    expect(valueInput.parentElement).toBe(removeBtn.parentElement);
    expect(valueInput.parentElement?.className).toContain("flex-nowrap");

    // Flag condition also keeps X on the same line as its field
    selectValue($('select[aria-label="Condition field"]'), "is:unread");
    const flagSelect = $('select[aria-label="Condition field"]');
    const flagRemoveBtn = $('button[aria-label="Remove condition"]');
    expect(flagSelect.parentElement).toBe(flagRemoveBtn.parentElement);
    expect(flagSelect.parentElement?.className).toContain("flex-nowrap");

    act(() => root.unmount());
    root = createRoot($("#root"));
  }
});

test("empty displayed tray says Nothing in <tray name>. only after Gmail answers, not inbox empty", async () => {
  addTray("maya@acme.com", {
    name: "Urgent",
    rule: "subject:urgent",
    displayed: true,
  });
  await openInbox();

  const slow = Promise.withResolvers();
  gmail.refuse = ({ url }) =>
    url.searchParams.get("q")?.includes("subject:urgent")
      ? slow.promise
      : undefined;

  // Switch to Urgent tray while Gmail is still answering: must NOT say "Nothing in Urgent." yet
  key("1");
  expect($("main").textContent).not.toContain("Nothing in Urgent.");
  expect($("main").textContent).not.toContain("No matching messages.");
  await tick(10);
  expect($("main").textContent).not.toContain("Nothing in Urgent.");
  expect($("main").textContent).not.toContain("No matching messages.");

  // Once Gmail answers with empty results, says "Nothing in Urgent." (not inbox empty)
  slow.resolve(undefined);
  await tick();
  expect(rows()).toEqual([]);
  expect($("main").textContent).toContain("Nothing in Urgent.");
  expect($("main").textContent).not.toContain("No matching messages.");
  expect($("main").textContent).not.toContain("Nothing left to fetch.");
});

test("choosing, leaving, or editing the displayed tray rule resets draft opening, wantMore, and list position", async () => {
  const t1 = addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  expect(t1.ok).toBe(true);

  const now = Date.now();
  const messages = Array.from({ length: 12 }, (_, i) => ({
    id: `m${i}`,
    from: "Alice <alice@acme.com>",
    to: "maya@acme.com",
    subject: `Team note ${i}`,
    labels: ["INBOX", "UNREAD"],
    date: now - (i + 1) * 1000,
  }));
  // One tray at a time, so that none takes mail from another.
  await just(0);
  await openInbox({ messages });

  // Add an inbox draft that also matches Team (so openDraft can be triggered in both Inbox and Team).
  gmail.add({
    id: "in-draft",
    draftId: "d-in-draft",
    from: "Alice <alice@acme.com>",
    to: "maya@acme.com",
    subject: "Slow inbox draft",
    text: "Should not open after switch",
    labels: ["INBOX", "DRAFT"],
    date: now - 500,
  });

  // Intercept Team and Bob tray queries with a nextPageToken so any leftover wantMore would auto-load page 2.
  const realFetch = gmail.fetch;
  const pageCalls = { team: 0, edited: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      if (
        String(input).endsWith("/batch/gmail/v1") &&
        typeof init?.body === "string"
      ) {
        const match = /GET \/gmail\/v1\/users\/me\/messages\?([^\r\n]+)/.exec(
          init.body,
        );
        if (match) {
          const sp = new URLSearchParams(match[1]);
          const q = sp.get("q") ?? "";
          if (q === "in:inbox from:@acme.com") {
            pageCalls.team++;
            const tok = sp.get("pageToken") ?? "";
            const page =
              tok === ""
                ? {
                    messages: [
                      { id: "in-draft", threadId: "t-in-draft" },
                      ...messages.slice(0, 6).map((m) => ({
                        id: m.id,
                        threadId: `t-${m.id}`,
                      })),
                    ],
                    nextPageToken: "team-p2",
                  }
                : {
                    messages: messages
                      .slice(6)
                      .map((m) => ({ id: m.id, threadId: `t-${m.id}` })),
                  };
            const body = `--batch_t\r\nContent-Type: application/http\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(page)}\r\n--batch_t--`;
            return new Response(body, {
              status: 200,
              headers: { "Content-Type": "multipart/mixed; boundary=batch_t" },
            });
          }
          if (q === "in:inbox subject:note") {
            pageCalls.edited++;
            const tok = sp.get("pageToken") ?? "";
            const page =
              tok === ""
                ? {
                    messages: messages
                      .slice(0, 5)
                      .map((m) => ({ id: m.id, threadId: `t-${m.id}` })),
                    nextPageToken: "ed-p2",
                  }
                : { messages: [] };
            const body = `--batch_e\r\nContent-Type: application/http\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(page)}\r\n--batch_e--`;
            return new Response(body, {
              status: 200,
              headers: { "Content-Type": "multipart/mixed; boundary=batch_e" },
            });
          }
        }
      }
      return realFetch(input, init);
    }),
  );

  // Refresh Inbox so in-draft appears, move down, scroll down, and arm a slow draft open.
  click($('button[aria-label="Refresh"]'));
  await tick();
  for (let i = 0; i < 10; i++) key("j");
  const inboxPane = $("#gmail-in-draft").closest("section");
  inboxPane.scrollTop = 180;
  act(() => inboxPane.dispatchEvent(new Event("scroll")));

  let hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-in-draft" ? hold.promise : undefined;
  click($("#gmail-in-draft"));

  // 1. Choosing Team tray cancels the slow draft, resets scroll/selection to top, and clears wantMore.
  await just(1);
  await tick(100);
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick(100);
  expect($("form textarea")).toBeNull();
  expect(pageCalls.team).toBe(1);
  const teamPane = $("#gmail-in-draft").closest("section");
  expect(teamPane.scrollTop).toBe(0);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-in-draft");

  // 2. Editing the rule of the displayed tray resets slow draft, scroll/selection to top, and wantMore.
  for (let i = 0; i < 4; i++) key("j");
  expect($('button[aria-current="true"]')?.id).not.toBe("gmail-in-draft");
  teamPane.scrollTop = 140;
  act(() => teamPane.dispatchEvent(new Event("scroll")));
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-in-draft" ? hold.promise : undefined;
  click($("#gmail-in-draft"));

  // Edit Team's rule while it is displayed.
  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  click($('button[aria-label="Edit Team"]'));
  await tick();
  type("#tray-rule-line", "subject:note");
  click(button("Save tray"));
  await tick(100);
  key("Escape");
  await tick();
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick(100);
  expect($("form textarea")).toBeNull();
  expect(pageCalls.edited).toBe(1);
  const editedPane = $("#gmail-m0").closest("section");
  expect(editedPane.scrollTop).toBe(0);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m0");

  // 3. Leaving the tray back to Inbox resets slow draft, scroll/selection to top, and wantMore.
  const { updateTray } = await import("@/gmail/edit-trays");
  updateTray("maya@acme.com", t1.tray.id, { rule: "from:@acme.com" });
  await tick(100);
  // Arm wantMore by moving to the end of Team, and disable canPredict() so only stale wantMore could load Inbox page 2.
  for (let i = 0; i < 6; i++) key("j");
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: true },
  });
  let inboxCalls = 0;
  const prevFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      if (
        String(input).endsWith("/batch/gmail/v1") &&
        typeof init?.body === "string"
      ) {
        const match = /GET \/gmail\/v1\/users\/me\/messages\?([^\r\n]+)/.exec(
          init.body,
        );
        if (match && new URLSearchParams(match[1]).get("q") === "in:inbox") {
          inboxCalls++;
          const page = {
            messages: [
              { id: "in-draft", threadId: "t-in-draft" },
              { id: "m0", threadId: "t-m0" },
            ],
            nextPageToken: "in-p2",
          };
          const body = `--batch_i\r\nContent-Type: application/http\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(page)}\r\n--batch_i--`;
          return new Response(body, {
            status: 200,
            headers: { "Content-Type": "multipart/mixed; boundary=batch_i" },
          });
        }
      }
      return prevFetch(input, init);
    }),
  );
  // Expire the 15s in:inbox cache so leaving the tray fetches our paginated inbox page 1.
  vi.setSystemTime(Date.now() + 20_000);
  hold = Promise.withResolvers();
  gmail.refuse = ({ path }) =>
    path === "drafts/d-in-draft" ? hold.promise : undefined;
  click($("#gmail-in-draft"));

  await just(0); // Leave tray back to Inbox
  await tick(100);
  gmail.refuse = () => undefined;
  hold.resolve();
  await tick(100);
  expect($("form textarea")).toBeNull();
  expect(inboxCalls).toBe(1);
  expect($("#gmail-in-draft").closest("section").scrollTop).toBe(0);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-in-draft");
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: undefined,
  });
});

test("a tray with few or no matches does not load page after page by itself, while scrolling or moving to the end loads older mail", async () => {
  addTray("maya@acme.com", {
    name: "Empty",
    rule: "subject:ghost",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "Sparse",
    rule: "subject:needle",
    displayed: true,
  });

  const now = Date.now();
  await openInbox({
    messages: [
      {
        id: "hit0",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "needle zero",
        labels: ["INBOX"],
        date: now - 1000,
      },
      {
        id: "hit1",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "needle one",
        labels: ["INBOX"],
        date: now - 2000,
      },
      {
        id: "hit2",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "needle two",
        labels: ["INBOX"],
        date: now - 3000,
      },
    ],
  });

  const emptyPages = new Map([
    ["", { messages: [], nextPageToken: "e2" }],
    ["e2", { messages: [], nextPageToken: "e3" }],
    ["e3", { messages: [] }],
  ]);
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
  let emptyCalls = 0;
  let sparseCalls = 0;
  const realFetch = gmail.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      if (
        String(input).endsWith("/batch/gmail/v1") &&
        typeof init?.body === "string"
      ) {
        const match = /GET \/gmail\/v1\/users\/me\/messages\?([^\r\n]+)/.exec(
          init.body,
        );
        if (match) {
          const sp = new URLSearchParams(match[1]);
          const q = sp.get("q");
          if (q === "in:inbox subject:ghost") {
            emptyCalls++;
            const page = emptyPages.get(sp.get("pageToken") ?? "") ?? {
              messages: [],
            };
            const body = `--batch_g\r\nContent-Type: application/http\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(page)}\r\n--batch_g--`;
            return new Response(body, {
              status: 200,
              headers: { "Content-Type": "multipart/mixed; boundary=batch_g" },
            });
          }
          if (q === "in:inbox subject:needle -subject:ghost") {
            sparseCalls++;
            const page = sparsePages.get(sp.get("pageToken") ?? "") ?? {
              messages: [],
            };
            const body = `--batch_n\r\nContent-Type: application/http\r\nContent-ID: <response-0>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(page)}\r\n--batch_n--`;
            return new Response(body, {
              status: 200,
              headers: { "Content-Type": "multipart/mixed; boundary=batch_n" },
            });
          }
        }
      }
      return realFetch(input, init);
    }),
  );

  // Use the inbox first so used.current is true and canPredict()/api.room() are both true.
  key("j");

  // 1. Tray with NO matches on page 1 does NOT keep loading pages 2 and 3 by itself.
  key("1");
  await tick(300);
  expect(emptyCalls).toBe(1);
  expect(rows()).toEqual([]);

  // 2. Tray with FEW matches (1 hit) does NOT load page 2 by itself.
  key("2");
  await tick(300);
  expect(sparseCalls).toBe(1);
  expect(rows()).toEqual(["hit0"]);

  // Clicking "Load older messages" loads page 2 (0 hits) and stops — does NOT auto-load page 3.
  click(button("Load older messages"));
  await tick(300);
  expect(sparseCalls).toBe(2);
  expect(rows()).toEqual(["hit0"]);

  // Scrolling to the end loads page 3 (hit1) and stops — does NOT auto-load page 4.
  const pane = $("#gmail-hit0").parentElement;
  act(() => pane.dispatchEvent(new Event("scroll")));
  await tick(300);
  expect(sparseCalls).toBe(3);
  expect(rows()).toEqual(["hit0", "hit1"]);

  // Moving to the end with J loads page 4 (hit2).
  key("j");
  await tick(300);
  expect(sparseCalls).toBe(4);
  expect(rows()).toEqual(["hit0", "hit1", "hit2"]);
});

test("undo of Trash inside a tray puts the message back when it still fits, and keeps it out when it no longer fits", async () => {
  addTray("maya@acme.com", {
    name: "Unread",
    rule: "is:unread",
    displayed: true,
  });
  await openInbox();

  // Open Unread tray: m1 and m2 match.
  key("1");
  await tick();
  expect(rows()).toEqual(["m1", "m2"]);

  // Trash m1 -> leaves Unread tray.
  key("#");
  await tick();
  expect(rows()).toEqual(["m2"]);
  expect(gmail.box.get("m1").labels).toContain("TRASH");
  expect(gmail.box.get("m1").labels).not.toContain("INBOX");

  // Undo -> puts m1 back in Unread tray (INBOX restored, still UNREAD).
  click($$("button").find((b) => b.textContent?.includes("Undo")));
  await tick();
  expect(rows()).toEqual(["m1", "m2"]);
  expect(gmail.box.get("m1").labels).toContain("INBOX");
  expect(gmail.box.get("m1").labels).not.toContain("TRASH");

  // Move back to m1, trash it again; if it was marked read before Undo, it returns to Inbox but stays out of Unread.
  key("k");
  key("#");
  await tick();
  expect(rows()).toEqual(["m2"]);
  gmail.relabel("m1", [], ["UNREAD"]);
  click($$("button").find((b) => b.textContent?.includes("Undo")));
  await tick();
  expect(rows()).toEqual(["m2"]);
  expect(gmail.box.get("m1").labels).toContain("INBOX");
  expect(gmail.box.get("m1").labels).not.toContain("TRASH");
  expect(gmail.box.get("m1").labels).not.toContain("UNREAD");
});

test("phone Back inside a tray closes an open message before closing the tray", async () => {
  coarsePointer = true;
  wideScreen = false;
  addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  await openInbox();

  // Open Team tray (layer 1), then open m1 inside the tray (layer 2).
  click(trayTabs()[1]);
  await tick();
  expect(trayTabs()[1].getAttribute("aria-selected")).toBe("true");
  expect(history.state).toEqual({ layer: 1 });

  click($("#gmail-m1"));
  await tick();
  expect($("h1")?.textContent).toBe("Quarterly report");
  expect(history.state).toEqual({ layer: 2 });

  // First phone Back closes ONLY the message, staying inside Team tray.
  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect($("h1")).toBeNull();
  expect(trayTabs()[1].getAttribute("aria-selected")).toBe("true");

  // Second phone Back closes the tray and returns to Inbox.
  act(() => {
    history.replaceState({ layer: 0 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect($("#tray-tab-inbox").getAttribute("aria-selected")).toBe("true");
});

test("review 1: editing rule, hiding, or removing displayed tray while reading closes reader without opening or marking another message read; rename/reorder keeps state; choosing tray resets once", async () => {
  const t1 = addTray("maya@acme.com", {
    name: "Team",
    rule: "from:alice@acme.com",
    displayed: true,
  });
  const t2 = addTray("maya@acme.com", {
    name: "Starred",
    rule: "is:starred",
    displayed: true,
  });
  expect(t1.ok && t2.ok).toBe(true);

  const now = Date.now();
  await openInbox({
    messages: [
      {
        id: "m-unread-top",
        from: "Carol <carol@partner.org>",
        to: "maya@acme.com",
        subject: "Must stay unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 500,
      },
      {
        id: "m-alice-1",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "Alice first",
        labels: ["INBOX", "UNREAD"],
        date: now - 1000,
      },
      {
        id: "m-alice-2",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "Alice second",
        labels: ["INBOX"],
        date: now - 2000,
      },
      {
        id: "m-bob",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 3000,
      },
    ],
  });

  // Choosing a tray resets once, not twice (GmailList mounts once, ResizeObserver.observe called once).
  const observeSpy = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = observeSpy;
      unobserve() {}
      disconnect() {}
    },
  );
  key("1");
  await tick();
  expect(observeSpy).toHaveBeenCalledTimes(1);
  expect(rows()).toEqual(["m-alice-1", "m-alice-2"]);

  // Open m-alice-2 in Team tray.
  key("j");
  key("Enter");
  await tick();
  expect($("h1")?.textContent).toBe("Alice second");

  // Renaming the displayed tray or changing its order must NOT close the open message.
  act(() => {
    updateTray("maya@acme.com", t1.tray.id, { name: "Team Renamed" });
  });
  await tick();
  expect($("h1")?.textContent).toBe("Alice second");
  act(() => {
    moveTray("maya@acme.com", t1.tray.id, 1);
  });
  await tick();
  expect($("h1")?.textContent).toBe("Alice second");

  // Also on the list: rename and reorder must NOT reset highlight or scrollTop.
  key("Escape");
  await tick();
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-alice-2");
  const listPane = $("#gmail-m-alice-2").closest("section");
  listPane.scrollTop = 90;
  act(() => listPane.dispatchEvent(new Event("scroll")));
  act(() => {
    updateTray("maya@acme.com", t1.tray.id, { name: "Team Again" });
    moveTray("maya@acme.com", t1.tray.id, -1);
  });
  await tick();
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-alice-2");
  expect($("#gmail-m-alice-2").closest("section").scrollTop).toBe(90);

  // Open m-alice-2 again, then edit the tray's rule while the new list arrives late.
  key("Enter");
  await tick();
  expect($("h1")?.textContent).toBe("Alice second");

  const lateRuleList = Promise.withResolvers();
  gmail.refuse = ({ url }) =>
    url.searchParams.get("q")?.includes("from:bob@acme.com")
      ? lateRuleList.promise
      : undefined;

  act(() => {
    updateTray("maya@acme.com", t1.tray.id, { rule: "from:bob@acme.com" });
  });
  await tick(10);
  // Reader closed immediately; m-bob is NOT opened or marked read.
  expect($("article")).toBeNull();
  expect(gmail.box.get("m-bob").labels).toContain("UNREAD");

  // Even after the new list arrives late, m-bob stays closed and unread at top of list.
  gmail.refuse = () => undefined;
  lateRuleList.resolve(undefined);
  await tick(200);
  expect($("article")).toBeNull();
  expect(rows()).toEqual(["m-bob"]);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-bob");
  expect(gmail.box.get("m-bob").labels).toContain("UNREAD");

  // Open m-bob, then hide the displayed tray while Inbox arrives late.
  key("Enter");
  await tick();
  expect($("h1")?.textContent).toBe("Bob unread");
  vi.setSystemTime(Date.now() + 20_000);
  const lateInbox1 = Promise.withResolvers();
  gmail.refuse = ({ url }) =>
    url.searchParams.get("q") === "in:inbox" ? lateInbox1.promise : undefined;

  act(() => {
    updateTray("maya@acme.com", t1.tray.id, { displayed: false });
  });
  await tick(10);
  expect($("article")).toBeNull();
  expect(gmail.box.get("m-unread-top").labels).toContain("UNREAD");

  gmail.refuse = () => undefined;
  lateInbox1.resolve(undefined);
  await tick(200);
  expect($("article")).toBeNull();
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-unread-top");
  expect(gmail.box.get("m-unread-top").labels).toContain("UNREAD");

  // Re-display Team tray, select it, open m-bob, then remove the tray while Inbox arrives late.
  act(() => {
    updateTray("maya@acme.com", t1.tray.id, { displayed: true });
  });
  await tick();
  key("1");
  await tick();
  key("Enter");
  await tick();
  expect($("h1")?.textContent).toBe("Bob unread");

  vi.setSystemTime(Date.now() + 20_000);
  const lateInbox2 = Promise.withResolvers();
  gmail.refuse = ({ url }) =>
    url.searchParams.get("q") === "in:inbox" ? lateInbox2.promise : undefined;

  act(() => {
    removeTray("maya@acme.com", t1.tray.id);
  });
  await tick(10);
  expect($("article")).toBeNull();
  expect(gmail.box.get("m-unread-top").labels).toContain("UNREAD");

  gmail.refuse = () => undefined;
  lateInbox2.resolve(undefined);
  await tick(200);
  expect($("article")).toBeNull();
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-unread-top");
  expect(gmail.box.get("m-unread-top").labels).toContain("UNREAD");
});

test("review 2: OR trays compare asReturned vs now across list, advanceIfLeaves, swipe leaves, Undo, loose matches, label/attachment, and open message stays open", async () => {
  addTray("maya@acme.com", {
    name: "AliceOrStar",
    rule: "from:alice@acme.com | is:starred",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "AliceOrUnread",
    rule: "from:alice@acme.com | is:unread",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "MeetOrStar",
    rule: "subject:meeting | is:starred",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "WorkOrStar",
    rule: "label:Work | is:starred",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "UnreadOnly",
    rule: "is:unread",
    displayed: true,
  });

  const now = Date.now();
  // One tray at a time, so that none takes mail from another.
  await just(0);
  await openInbox({
    messages: [
      {
        id: "m-bob-star",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob starred",
        labels: ["INBOX", "STARRED"],
        date: now - 1000,
      },
      {
        id: "m-bob-unread",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 2000,
      },
      {
        id: "m-alice",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "From Alice",
        labels: ["INBOX"],
        date: now - 3000,
      },
      {
        id: "m-meet",
        from: "Team <team@acme.com>",
        to: "maya@acme.com",
        subject: "Meetings moved",
        labels: ["INBOX"],
        date: now - 4000,
      },
      {
        id: "m-work-star",
        from: "Dan <dan@acme.com>",
        to: "maya@acme.com",
        subject: "Work task",
        labels: ["INBOX", "STARRED", "Label_work"],
        date: now - 5000,
      },
    ],
  });

  // 1. "from:alice | is:starred": unstarring bob leaves and advances selection to next row.
  await just(1);
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-alice", "m-work-star"]);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-bob-star");
  key("s");
  await tick();
  expect(rows()).toEqual(["m-alice", "m-work-star"]);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-alice");

  // Re-star m-bob-star in Inbox and test phone swipe right -> leaves + Undo brings it back!
  await just(0);
  await tick();
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-bob-star");
  key("s");
  await tick();
  coarsePointer = true;
  await just(1);
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-alice", "m-work-star"]);

  const bobRow = $("#gmail-m-bob-star");
  const pane = bobRow.closest("section");
  vi.spyOn(pane, "clientWidth", "get").mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(68);
  act(() => {
    bobRow.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 40, clientY: 20 }], {
        timeStamp: 100,
      }),
    );
    bobRow.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 240, clientY: 20 }], {
        timeStamp: 150,
      }),
    );
    bobRow.dispatchEvent(touchEvent("touchend", [], { timeStamp: 200 }));
  });
  // `way.leaves` is true, so useSwipe immediately spawns the leaving ghost.
  expect($(".ghost")).not.toBeNull();
  await tick(300);
  // Swiped right to unstar: leaves tray and offers Undo.
  expect(rows()).toEqual(["m-alice", "m-work-star"]);
  const undoBtn = $$("button").find((b) => b.textContent?.includes("Undo"));
  expect(undoBtn).toBeTruthy();
  click(undoBtn);
  await tick();
  // Undo brings m-bob-star right back!
  expect(rows()).toEqual(["m-bob-star", "m-alice", "m-work-star"]);
  coarsePointer = false;

  // 2. "from:alice | is:unread": opening unread bob keeps it open until Escape, then it leaves!
  await just(2);
  await tick();
  expect(rows()).toEqual(["m-bob-unread", "m-alice"]);
  key("Enter");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob unread");
  expect(gmail.box.get("m-bob-unread").labels).not.toContain("UNREAD");
  // Leaving the message drops it from the tray.
  key("Escape");
  await tick();
  expect(rows()).toEqual(["m-alice"]);

  // Restore UNREAD on m-bob-unread in Inbox, verify `u` removes it and advances, and refusal restores it.
  await just(0);
  await tick();
  key("j");
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-bob-unread");
  key("u");
  await tick();
  await just(2);
  await tick();
  expect(rows()).toEqual(["m-bob-unread", "m-alice"]);
  gmail.refuse = ({ method }) => (method === "POST" ? 400 : undefined);
  key("u");
  // Optimistically leaves immediately and advances to m-alice.
  expect(rows()).toEqual(["m-alice"]);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-alice");
  await tick();
  // Refusal restores UNREAD -> comes back into the tray!
  expect(rows()).toEqual(["m-bob-unread", "m-alice"]);
  gmail.refuse = () => undefined;

  // 3. "subject:meeting | is:starred": "Meetings moved" (not starred) is shown and stays.
  await just(3);
  await tick();
  expect(rows()).toContain("m-meet");

  // 4. "label:Work | is:starred": unstarring stays (and swipe sets leaves: false, no .ghost).
  coarsePointer = true;
  await just(4);
  await tick();
  expect(rows()).toContain("m-work-star");
  const workRow = $("#gmail-m-work-star");
  const workPane = workRow.closest("section");
  vi.spyOn(workPane, "clientWidth", "get").mockReturnValue(360);
  act(() => {
    workRow.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 40, clientY: 20 }], {
        timeStamp: 500,
      }),
    );
    workRow.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 240, clientY: 20 }], {
        timeStamp: 550,
      }),
    );
    workRow.dispatchEvent(touchEvent("touchend", [], { timeStamp: 600 }));
  });
  expect($(".ghost")).toBeNull();
  await tick(300);
  expect(rows()).toContain("m-work-star");
  expect(gmail.box.get("m-work-star").labels).not.toContain("STARRED");
  coarsePointer = false;

  // 5. Plain "is:unread": opening an unread message keeps it open until the person leaves it.
  await just(5);
  await tick();
  expect(rows()).toEqual(["m-bob-unread"]);
  key("Enter");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob unread");
  expect(gmail.box.get("m-bob-unread").labels).not.toContain("UNREAD");
  key("Escape");
  await tick();
  expect(rows()).toEqual([]);
});

test("review 3: clicking a tray tab with a mouse blurs it so J still works, while keyboard focus stays on the tab", async () => {
  const res = addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  expect(res.ok).toBe(true);
  await openInbox();

  const teamTab = $(`button[data-tray-id="${res.tray.id}"]`);
  const inboxTab = $("#tray-tab-inbox");

  // Real mouse click (focuses button then dispatches click with detail: 1).
  act(() => {
    teamTab.focus();
    teamTab.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    );
  });
  await tick();
  expect(teamTab.getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).not.toBe(teamTab);

  // J works right away after the mouse click.
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m1");
  key("j", { on: document.activeElement });
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m2");

  // Keyboard focus on the tab bar stays on the tab (Tab + ArrowRight / keyboard click detail: 0).
  act(() => {
    inboxTab.focus();
  });
  key("ArrowRight", { on: inboxTab });
  await tick();
  expect(document.activeElement).toBe(teamTab);

  act(() => {
    teamTab.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }),
    );
  });
  expect(document.activeElement).toBe(teamTab);
});

test("review 4: switching Settings sections after Edit tray clears editTrayId", async () => {
  const res = addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  expect(res.ok).toBe(true);
  await openInbox();

  const teamTab = $(`button[data-tray-id="${res.tray.id}"]`);

  // Right-click -> Edit tray opens TrayEditor.
  act(() => {
    teamTab.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 60,
      }),
    );
  });
  await tick();
  click($('[role="menuitem"]'));
  await tick();
  expect($("#tray-name")?.value).toBe("Team");

  // Switch to Appearance, then back to Custom Trays -> shows trays list, NOT TrayEditor.
  click($('button[role="tab"][id="settings-tab-appearance"]'));
  await tick();
  expect($("#tray-name")).toBeNull();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  expect($("#tray-name")).toBeNull();
  expect(document.body.textContent).toContain("Your trays");

  // Repeat with dirty edits + Discard -> still clears editTrayId.
  key("Escape");
  await tick();
  act(() => {
    teamTab.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 60,
      }),
    );
  });
  await tick();
  click($('[role="menuitem"]'));
  await tick();
  type("#tray-name", "Team Dirty");
  click($('button[role="tab"][id="settings-tab-appearance"]'));
  await tick();
  click(button("Discard"));
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();
  expect($("#tray-name")).toBeNull();
  expect(document.body.textContent).toContain("Your trays");
});

test("review 5: blocked or full localStorage warns plainly and never reports Saved in Custom Trays Settings", async () => {
  addTray("maya@acme.com", {
    name: "Team",
    rule: "from:@acme.com",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "Starred",
    rule: "is:starred",
    displayed: true,
  });
  await openInbox();

  key(",");
  await tick();
  click($('button[role="tab"][id="settings-tab-trays"]'));
  await tick();

  const warnText =
    "This browser did not save the change. It lasts until you reload.";
  const setItemSpy = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

  // 1. Show tray icon toggle
  click($('button[role="switch"][aria-label="Show tray icon"]'));
  await tick();
  expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(warnText);

  // 2. Display switch
  click($('button[role="switch"][aria-label="Display Team"]'));
  await tick();
  expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(warnText);

  // 3. Move down
  click($('button[aria-label="Move Team down"]'));
  await tick();
  expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(warnText);

  // 4. Edit and save tray -> never says "Saved"
  click($('button[aria-label="Edit Team"]'));
  await tick();
  type("#tray-name", "Team Edited");
  click(button("Save tray"));
  await tick();
  expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(warnText);
  expect($('[role="dialog"]').textContent).not.toContain('Saved "Team Edited"');

  // 5. Add preset -> never says "Added" or "Saved"
  click(button("Unread"));
  await tick();
  expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(warnText);
  expect($('[role="dialog"]').textContent).not.toContain('Added "Unread"');

  // 6. Remove tray -> never says "Removed" or "Saved"
  click($('button[aria-label="Remove Starred"]'));
  await tick();
  click(button("Remove"));
  await tick();
  expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(warnText);
  expect($('[role="dialog"]').textContent).not.toContain('Removed "Starred"');

  setItemSpy.mockRestore();
});

test("review 6: bad tray ids in localStorage are dropped while valid ones stay, and TraysBar keeps Inbox ref separate from tray ids", async () => {
  localStorage.setItem(
    traysStorageKey("maya@acme.com"),
    JSON.stringify({
      v: 1,
      showIcon: true,
      trays: [
        { id: "__inbox__", name: "Hijack", rule: "is:unread", displayed: true },
        { id: "inbox", name: "AlsoBad", rule: "is:unread", displayed: true },
        { id: "bad id", name: "SpaceBad", rule: "is:unread", displayed: true },
        {
          id: "tray-good1",
          name: "Good",
          rule: "is:starred",
          displayed: true,
        },
      ],
    }),
  );

  const loaded = loadTrays("maya@acme.com");
  expect(loaded.trays.map((t) => t.id)).toEqual(["tray-good1"]);

  // Direct TraysBar check: even if a tray prop has id "__inbox__", Home/ArrowLeft and scrollIntoView target #tray-tab-inbox.
  const parsed = parseTrayRule("is:starred");
  expect(parsed.ok).toBe(true);
  const onSelect = vi.fn();
  const scrollTargets = [];
  Element.prototype.scrollIntoView = vi.fn(function () {
    scrollTargets.push(this);
  });

  await act(async () => {
    root.render(
      <TraysBar
        trays={[
          {
            id: "__inbox__",
            name: "Sneaky",
            rule: "is:starred",
            displayed: true,
            tree: parsed.tree,
            query: "in:inbox is:starred",
          },
        ]}
        activeTrayId={null}
        showIcon={true}
        onSelect={onSelect}
        onEditTray={() => {}}
      />,
    );
  });

  const inboxTab = $("#tray-tab-inbox");
  const sneakyTab = $('button[data-tray-id="__inbox__"]');
  expect(scrollTargets).toContain(inboxTab);
  expect(scrollTargets).not.toContain(sneakyTab);

  act(() => {
    sneakyTab.focus();
  });
  key("Home", { on: sneakyTab });
  expect(onSelect).toHaveBeenCalledWith(null);
  expect(document.activeElement).toBe(inboxTab);
});

test("review 19.1: open unread message in Unread tray and OR tray advances or closes on Archive/Trash, Undo restores, Star stays open, and U matches Inbox", async () => {
  addTray("maya@acme.com", {
    name: "Unread",
    rule: "is:unread",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "AliceOrUnread",
    rule: "from:alice@acme.com | is:unread",
    displayed: true,
  });

  const now = Date.now();
  // One tray at a time, so that none takes mail from another.
  await just(0);
  await openInbox({
    messages: [
      {
        id: "u1",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob first unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 1000,
      },
      {
        id: "u2",
        from: "Carol <carol@acme.com>",
        to: "maya@acme.com",
        subject: "Carol second unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 2000,
      },
      {
        id: "a1",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "Alice unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 3000,
      },
      {
        id: "u3",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob third unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 4000,
      },
    ],
  });

  // --- Unread tray (is:unread) ---
  await just(1);
  await tick();
  expect(rows()).toEqual(["u1", "u2", "a1", "u3"]);

  // Open u1: onSeen marks it read while keeping it open.
  key("Enter");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob first unread");
  expect(gmail.box.get("u1").labels).not.toContain("UNREAD");

  // Starring and unstarring after onSeen leave it open.
  key("s");
  await tick();
  expect($("h1")?.textContent).toBe("Bob first unread");
  expect(gmail.box.get("u1").labels).toContain("STARRED");
  key("s");
  await tick();
  expect($("h1")?.textContent).toBe("Bob first unread");
  expect(gmail.box.get("u1").labels).not.toContain("STARRED");

  // Marking unread by key while reading returns to list with u1 unread & selected (same as Inbox).
  key("u");
  await tick();
  expect($("article")).toBeNull();
  expect(gmail.box.get("u1").labels).toContain("UNREAD");
  expect(rows()).toEqual(["u1", "u2", "a1", "u3"]);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-u1");

  // Re-open u1 -> onSeen marks read -> touch Archive button advances to u2, and Undo restores INBOX.
  coarsePointer = true;
  delete document.documentElement.dataset.keys;
  click($("#gmail-u1"));
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob first unread");
  expect(gmail.box.get("u1").labels).not.toContain("UNREAD");
  click(button("Archive"));
  await tick(200);
  expect($("h1")?.textContent).toBe("Carol second unread");
  expect(gmail.box.get("u1").labels).not.toContain("INBOX");
  click($$("button").find((b) => b.textContent?.includes("Undo")));
  await tick();
  expect(gmail.box.get("u1").labels).toContain("INBOX");
  coarsePointer = false;

  // u2 is now open and marked read by onSeen -> Move to trash (#) advances to a1; Undo restores INBOX & clears TRASH.
  expect(gmail.box.get("u2").labels).not.toContain("UNREAD");
  key("#");
  await tick(200);
  expect($("h1")?.textContent).toBe("Alice unread");
  expect(gmail.box.get("u2").labels).toContain("TRASH");
  key("z");
  await tick();
  expect(gmail.box.get("u2").labels).not.toContain("TRASH");
  expect(gmail.box.get("u2").labels).toContain("INBOX");

  // Archive a1 (now read) advances to last message u3; archiving u3 (last) closes the reader.
  expect(gmail.box.get("a1").labels).not.toContain("UNREAD");
  key("e");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob third unread");
  expect(gmail.box.get("u3").labels).not.toContain("UNREAD");
  key("e");
  await tick(200);
  expect($("article")).toBeNull();
  expect(gmail.box.get("u3").labels).not.toContain("INBOX");

  // Restore all messages to INBOX + UNREAD for the next checks.
  for (const id of ["u1", "u2", "a1", "u3"]) {
    gmail.relabel(id, ["INBOX", "UNREAD"], ["TRASH"]);
  }

  // Test Move to trash on the LAST message in Unread tray closes the reader, and Undo restores INBOX.
  await just(0);
  await tick();
  // Refresh Inbox so restored labels sync.
  click($('button[aria-label="Refresh"]'));
  await tick();
  // Mark u1, u2, a1 read so only u3 is in Unread tray.
  gmail.relabel("u1", [], ["UNREAD"]);
  gmail.relabel("u2", [], ["UNREAD"]);
  gmail.relabel("a1", [], ["UNREAD"]);
  click($('button[aria-label="Refresh"]'));
  await tick();

  await just(1);
  await tick();
  expect(rows()).toEqual(["u3"]);
  key("Enter");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob third unread");
  expect(gmail.box.get("u3").labels).not.toContain("UNREAD");
  key("#");
  await tick(200);
  expect($("article")).toBeNull();
  expect(gmail.box.get("u3").labels).toContain("TRASH");
  key("z");
  await tick();
  expect(gmail.box.get("u3").labels).not.toContain("TRASH");
  expect(gmail.box.get("u3").labels).toContain("INBOX");

  // --- OR tray (from:alice@acme.com | is:unread) ---
  gmail.relabel("u1", ["INBOX", "UNREAD"], ["TRASH"]);
  gmail.relabel("a1", ["INBOX", "UNREAD"], ["TRASH"]);
  gmail.relabel("u3", ["INBOX", "UNREAD"], ["TRASH"]);
  await just(0);
  await tick();
  click($('button[aria-label="Refresh"]'));
  await tick();

  await just(2);
  await tick();
  expect(rows()).toEqual(["u1", "a1", "u3"]);

  // Open Bob's unread u1 -> onSeen marks read (no longer matches OR rule, kept open only via open === id).
  key("Enter");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob first unread");
  expect(gmail.box.get("u1").labels).not.toContain("UNREAD");

  // Star & unstar leave it open.
  key("s");
  await tick();
  expect($("h1")?.textContent).toBe("Bob first unread");
  key("s");
  await tick();
  expect($("h1")?.textContent).toBe("Bob first unread");

  // Mark as unread by key returns to list with u1 still in OR tray and selected.
  key("u");
  await tick();
  expect($("article")).toBeNull();
  expect(gmail.box.get("u1").labels).toContain("UNREAD");
  expect(rows()).toEqual(["u1", "a1", "u3"]);
  expect($('button[aria-current="true"]')?.id).toBe("gmail-u1");

  // Re-open u1 -> onSeen marks read -> Archive (e) advances to a1!
  key("Enter");
  await tick(200);
  expect(gmail.box.get("u1").labels).not.toContain("UNREAD");
  key("e");
  await tick(200);
  expect($("h1")?.textContent).toBe("Alice unread");
  expect(gmail.box.get("u1").labels).not.toContain("INBOX");

  // On a1 (Alice, still matches from:alice after onSeen), Move to trash (#) advances to u3; Undo brings a1 back into the OR tray!
  key("#");
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob third unread");
  expect(gmail.box.get("a1").labels).toContain("TRASH");
  key("z");
  await tick();
  expect(gmail.box.get("a1").labels).not.toContain("TRASH");
  expect(gmail.box.get("a1").labels).toContain("INBOX");

  // u3 is now open and read by onSeen; trash it while a1 is back in the tray -> moves to a1 (previous row), then trash a1 -> closes last!
  expect($("h1")?.textContent).toBe("Bob third unread");
  key("#");
  await tick(200);
  expect($("h1")?.textContent).toBe("Alice unread");
  key("#");
  await tick(200);
  expect($("article")).toBeNull();
  // Undo brings a1 back into the OR tray list immediately.
  key("z");
  await tick();
  expect(rows()).toEqual(["a1"]);

  // Also check Mark as read by key (U) while reading BEFORE onSeen finishes (body fetch held pending).
  gmail.relabel("u1", ["INBOX", "UNREAD"], ["TRASH"]);
  gmail.relabel("u3", ["INBOX", "UNREAD"], ["TRASH"]);
  await just(0);
  await tick();
  click($('button[aria-label="Refresh"]'));
  await tick();
  // Open fresh unread message in Unread tray with body fetch held so it is still UNREAD while open.
  const holdRead = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path.startsWith("messages/") && url.searchParams.get("format") === "full"
      ? holdRead.promise
      : undefined;
  // Clear cached bodies by testing with fresh message u2 (never opened with full fetch after relabel? u2 was opened earlier; add a brand new unread message).
  gmail.add({
    id: "fresh1",
    from: "Bob <bob@acme.com>",
    to: "maya@acme.com",
    subject: "Fresh unread 1",
    labels: ["INBOX", "UNREAD"],
    date: now - 500,
  });
  gmail.add({
    id: "fresh2",
    from: "Bob <bob@acme.com>",
    to: "maya@acme.com",
    subject: "Fresh unread 2",
    labels: ["INBOX", "UNREAD"],
    date: now - 600,
  });
  click($('button[aria-label="Refresh"]'));
  await tick();

  // In Unread tray, open fresh1 while body is still loading (UNREAD still set); pressing U marks read and advances to fresh2.
  await just(1);
  await tick();
  expect(rows()[0]).toBe("fresh1");
  click($("#gmail-fresh1"));
  await tick(50);
  expect($("h1")?.textContent).toBe("Fresh unread 1");
  expect(gmail.box.get("fresh1").labels).toContain("UNREAD");
  key("u");
  await tick(50);
  expect(gmail.box.get("fresh1").labels).not.toContain("UNREAD");
  expect($("h1")?.textContent).toBe("Fresh unread 2");

  // In OR tray, open fresh2 while body is still loading (UNREAD still set); pressing U marks read and advances to u1.
  key("Escape");
  await tick();
  await just(2);
  await tick();
  expect(rows()[0]).toBe("fresh2");
  click($("#gmail-fresh2"));
  await tick(50);
  expect($("h1")?.textContent).toBe("Fresh unread 2");
  expect(gmail.box.get("fresh2").labels).toContain("UNREAD");
  key("u");
  await tick(50);
  expect(gmail.box.get("fresh2").labels).not.toContain("UNREAD");
  expect($("h1")?.textContent).toBe("Bob first unread");

  // In Inbox, pressing U while body is loading marks read and leaves it open.
  gmail.add({
    id: "fresh3",
    from: "Bob <bob@acme.com>",
    to: "maya@acme.com",
    subject: "Fresh unread 3",
    labels: ["INBOX", "UNREAD"],
    date: now - 400,
  });
  key("Escape");
  await tick();
  await just(0);
  await tick();
  click($('button[aria-label="Refresh"]'));
  await tick();
  click($("#gmail-fresh3"));
  await tick(50);
  expect($("h1")?.textContent).toBe("Fresh unread 3");
  expect(gmail.box.get("fresh3").labels).toContain("UNREAD");
  key("u");
  await tick(50);
  expect(gmail.box.get("fresh3").labels).not.toContain("UNREAD");
  expect($("h1")?.textContent).toBe("Fresh unread 3");

  gmail.refuse = () => undefined;
  holdRead.resolve(undefined);
  await tick();

  // Finally verify Archive on the last open Bob unread message in the OR tray closes the reader.
  key("Escape");
  await tick();
  gmail.relabel("a1", [], ["INBOX"]);
  gmail.relabel("u1", [], ["UNREAD"]);
  gmail.relabel("u3", ["INBOX", "UNREAD"], ["TRASH"]);
  click($('button[aria-label="Refresh"]'));
  await tick();
  await just(2);
  await tick();
  expect(rows()).toEqual(["u3"]);
  click($("#gmail-u3"));
  await tick(200);
  expect($("h1")?.textContent).toBe("Bob third unread");
  expect(gmail.box.get("u3").labels).not.toContain("UNREAD");
  key("e");
  await tick(200);
  expect($("article")).toBeNull();
  expect(gmail.box.get("u3").labels).not.toContain("INBOX");
});

test("review 19.2: recall preserves asReturned labels so OR trays do not resurrect removed items and no list shows old labels online or offline", async () => {
  addTray("maya@acme.com", {
    name: "AliceOrStar",
    rule: "from:alice@acme.com | is:starred",
    displayed: true,
  });
  addTray("maya@acme.com", {
    name: "AliceOrUnread",
    rule: "from:alice@acme.com | is:unread",
    displayed: true,
  });

  const now = Date.now();
  // One tray at a time, so that none takes mail from another.
  await just(0);
  await openInbox({
    messages: [
      {
        id: "m-bob-star",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob starred",
        labels: ["INBOX", "STARRED", "UNREAD"],
        date: now - 1000,
      },
      {
        id: "m-bob-unread",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Bob unread",
        labels: ["INBOX", "UNREAD"],
        date: now - 2000,
      },
      {
        id: "m-alice",
        from: "Alice <alice@acme.com>",
        to: "maya@acme.com",
        subject: "From Alice",
        labels: ["INBOX"],
        date: now - 3000,
      },
      {
        id: "m-trashed",
        from: "Bob <bob@acme.com>",
        to: "maya@acme.com",
        subject: "Old trash",
        labels: ["TRASH", "UNREAD"],
        date: now - 4000,
      },
      {
        id: "m-draft",
        draftId: "d-1",
        from: "maya@acme.com",
        to: "bob@acme.com",
        subject: "Draft note",
        labels: ["DRAFT"],
        date: now - 5000,
      },
    ],
  });

  // 1. Prime pages cache for OR trays, Starred, Trash, Drafts, and a Search.
  await just(1); // AliceOrStar
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-alice"]);

  await just(2); // AliceOrUnread
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-bob-unread", "m-alice"]);

  selectValue('select[aria-label="Folder"]', "Starred");
  await tick();
  expect(rows()).toEqual(["m-bob-star"]);

  selectValue('select[aria-label="Folder"]', "Trash");
  await tick();
  expect(rows()).toEqual(["m-trashed"]);

  selectValue('select[aria-label="Folder"]', "Drafts");
  await tick();
  expect(rows()).toEqual(["m-draft"]);

  selectValue('select[aria-label="Folder"]', "Inbox");
  await tick();
  type("#gmail-search", "from:bob@acme.com");
  act(() => {
    $("#gmail-search").form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-bob-unread"]);

  // Clear search back to Inbox.
  await just(0);
  type("#gmail-search", "");
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-bob-unread", "m-alice"]);

  // 2. Mutate labels in Inbox: unstar and mark read m-bob-star, mark read m-bob-unread, star m-alice.
  expect($('button[aria-current="true"]')?.id).toBe("gmail-m-bob-star");
  key("s"); // unstar m-bob-star
  key("u"); // mark m-bob-star read
  key("j");
  key("u"); // mark m-bob-unread read
  key("j");
  key("s"); // star m-alice
  await tick();

  // 3. Revisit OR tray 1 (AliceOrStar) while fresh Gmail list is held pending (online slow refresh):
  // m-bob-star must NOT flash back in from recall!
  const holdOrStar = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path === "messages" && url.searchParams.get("q")?.includes("is:starred")
      ? holdOrStar.promise
      : undefined;
  await just(1);
  await tick(20);
  expect(rows()).toEqual(["m-alice"]);
  // m-alice also shows its NEW star icon immediately.
  expect($("#gmail-m-alice svg.lucide-star")).not.toBeNull();
  gmail.refuse = () => undefined;
  holdOrStar.resolve(undefined);
  await tick();
  expect(rows()).toEqual(["m-alice"]);

  // 4. Revisit Starred while fresh fetch is held pending: unstarred m-bob-star must not appear!
  const holdStarred = Promise.withResolvers();
  gmail.refuse = ({ path, url }) =>
    path === "messages" && url.searchParams.get("q") === "is:starred"
      ? holdStarred.promise
      : undefined;
  selectValue('select[aria-label="Folder"]', "Starred");
  await tick(20);
  expect(rows()).toEqual([]);
  gmail.refuse = () => undefined;
  holdStarred.resolve(undefined);
  await tick();
  expect(rows()).toEqual(["m-alice"]);

  // 5. Untrash m-trashed from Trash (leaves Trash), then delete m-draft from Drafts.
  selectValue('select[aria-label="Folder"]', "Trash");
  await tick();
  expect(rows()).toEqual(["m-trashed"]);
  // Mark m-trashed read, then open context menu and move to inbox (untrash).
  key("u");
  await tick();
  expect($("#gmail-m-trashed span").className).not.toContain("font-bold");
  key("F10", { shiftKey: true });
  await tick();
  const moveInboxItem = [...$$('[role="menuitem"]')].find((el) =>
    el.textContent?.includes("Move to inbox"),
  );
  click(moveInboxItem);
  await tick();
  expect(rows()).toEqual([]);

  // Delete m-draft from Drafts (forgetDraft drops cached in:drafts page).
  selectValue('select[aria-label="Folder"]', "Drafts");
  await tick();
  expect(rows()).toEqual(["m-draft"]);
  key("#");
  await tick();
  click(button("Delete draft"));
  await tick();
  expect(rows()).toEqual([]);

  // 6. Go OFFLINE: fresh list fetches fail, so every view relies on api.recall!
  const origOnLine = Object.getOwnPropertyDescriptor(
    Navigator.prototype,
    "onLine",
  );
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    get: () => false,
  });
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
  gmail.refuse = () => {
    throw new TypeError("offline");
  };

  await just(0);
  // Switch to Inbox -> then OR tray 2 (AliceOrUnread): m-bob-star and m-bob-unread stay GONE offline!
  selectValue('select[aria-label="Folder"]', "Inbox");
  await tick();
  // Inbox shows updated labels: m-bob-star and m-bob-unread are NOT bold (read), m-alice IS starred.
  expect($("#gmail-m-bob-star span").className).not.toContain("font-bold");
  expect($("#gmail-m-bob-star svg.lucide-star")).toBeNull();
  expect($("#gmail-m-bob-unread span").className).not.toContain("font-bold");
  expect($("#gmail-m-alice svg.lucide-star")).not.toBeNull();

  await just(2); // AliceOrUnread offline
  await tick();
  expect(rows()).toEqual(["m-alice"]);

  await just(1); // AliceOrStar offline
  await tick();
  expect(rows()).toEqual(["m-alice"]);

  // Search offline: m-bob-star and m-bob-unread show NEW read & unstarred labels (never old labels).
  type("#gmail-search", "from:bob@acme.com");
  act(() => {
    $("#gmail-search").form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
  await tick();
  expect(rows()).toEqual(["m-bob-star", "m-bob-unread"]);
  expect($("#gmail-m-bob-star span").className).not.toContain("font-bold");
  expect($("#gmail-m-bob-star svg.lucide-star")).toBeNull();
  expect($("#gmail-m-bob-unread span").className).not.toContain("font-bold");

  // Trash offline: untrashed m-trashed does NOT reappear.
  selectValue('select[aria-label="Folder"]', "Trash");
  await tick();
  expect(rows()).toEqual([]);

  // Drafts offline: deleted m-draft does NOT reappear.
  selectValue('select[aria-label="Folder"]', "Drafts");
  await tick();
  expect(rows()).toEqual([]);

  // Starred offline: only m-alice (not unstarred m-bob-star).
  selectValue('select[aria-label="Folder"]', "Starred");
  await tick();
  expect(rows()).toEqual(["m-alice"]);

  if (origOnLine)
    Object.defineProperty(Navigator.prototype, "onLine", origOnLine);
  else delete navigator.onLine;
  gmail.refuse = () => undefined;
});

const saved = (...trays) => ({
  showIcon: true,
  trays: trays.map(([id, name, rule, displayed = true]) => ({
    id,
    name,
    rule,
    displayed,
  })),
});
const names = (state) => state.trays.map((t) => t.name);

test("changes on both sides come together, tray by tray", () => {
  const one = ["a", "Ana", "from:ana@acme.com"],
    two = ["b", "Bills", "subject:bill"],
    three = ["c", "New", "is:unread"];
  const base = cleanTrays(saved(one, two));
  const at = (...trays) => cleanTrays(saved(...trays));
  // Only one side changed.
  expect(names(merge(base, base, at(two)))).toEqual(["Bills"]);
  expect(names(merge(base, at(two), base))).toEqual(["Bills"]);
  // Made there, renamed here.
  const mine = at(["a", "Ana B", one[2]], two);
  expect(names(merge(base, mine, at(one, two, three)))).toEqual([
    "Ana B",
    "Bills",
    "New",
  ]);
  // Deleted here and there, each another one.
  expect(names(merge(base, at(one), at(two)))).toEqual([]);
  // Deleted there but changed here: it stays.
  expect(names(merge(base, mine, at(two)))).toEqual(["Bills", "Ana B"]);
  // Moved there while one was renamed here.
  expect(names(merge(base, mine, at(two, one)))).toEqual(["Bills", "Ana B"]);
  // Nothing agreed on: the server counts, and the same tray made twice is one.
  const both = join(
    at(["a", "Old", one[2]], three, ["e", "Mine", "is:starred"]),
    at(two, one, ["d", three[1], three[2]]),
  );
  expect(names(both)).toEqual(["Bills", "Ana", "New", "Mine"]);
});

test("trays go to the server and come back from it", async () => {
  const address = "sync@acme.com";
  const server = { mailbox: "box", version: 0, saved: saved() };
  let clash = false;
  vi.mocked(syncTrays).mockImplementation(async (body) => {
    expect(body.address).toBe(address);
    if (body.saved) {
      if (clash) {
        clash = false;
        server.version++;
        server.saved = saved(...server.saved.trays.map(Object.values), [
          "z",
          "Late",
          "is:starred",
        ]);
      }
      if (body.version !== server.version)
        throw Object.assign(Error(), { status: 409 });
      server.version++;
      server.saved = body.saved;
    }
    return { ...server };
  });
  const added = addTray(address, { name: "Mine", rule: "is:unread" });
  let stop = keepTrays(address);
  await tick(10);
  expect(names(server.saved)).toEqual(["Mine"]);
  expect(server.version).toBe(1);

  // An assistant adds one. It is here when the person looks again.
  server.version++;
  server.saved = saved(...server.saved.trays.map(Object.values), [
    "x",
    "Bank",
    "from:@bank.com",
  ]);
  window.dispatchEvent(new Event("focus"));
  await tick(300);
  expect(names(loadTrays(address))).toEqual(["Mine", "Bank"]);
  expect(server.version).toBe(2);

  // Renamed here while something was added there at the same moment.
  clash = true;
  updateTray(address, added.tray.id, { name: "Unread" });
  await tick(600);
  expect(names(loadTrays(address))).toEqual(["Unread", "Bank", "Late"]);
  expect(names(server.saved)).toEqual(["Unread", "Bank", "Late"]);

  // Added here while the answer to an earlier change was on its way, which
  // also brings something new from there. Nothing gets lost.
  let answer;
  const before = vi.mocked(syncTrays).getMockImplementation();
  vi.mocked(syncTrays).mockImplementation(async (body) => {
    const reply = await before(body);
    if (body.saved && !answer) await new Promise((r) => (answer = r));
    return reply;
  });
  server.version++;
  server.saved = saved(...server.saved.trays.map(Object.values), [
    "w",
    "There",
    "subject:there",
  ]);
  updateTray(address, added.tray.id, { name: "Unread!" });
  await tick(600);
  expect(answer).toBeTruthy();
  const extra = addTray(address, { name: "Here", rule: "subject:here" });
  answer();
  await tick(600);
  for (const state of [loadTrays(address), server.saved])
    expect(names(state)).toEqual(["Unread!", "Bank", "Late", "Here", "There"]);
  removeTray(address, "w");
  removeTray(address, extra.tray.id);
  updateTray(address, added.tray.id, { name: "Unread" });
  await tick(600);
  expect(names(server.saved)).toEqual(["Unread", "Bank", "Late"]);

  // The browser is full: what they agreed on last still counts.
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const brief = addTray(address, { name: "Brief", rule: "subject:brief" });
  await tick(600);
  expect(names(server.saved)).toContain("Brief");
  server.version++;
  server.saved = {
    ...server.saved,
    trays: server.saved.trays.filter((t) => t.id !== brief.tray.id),
  };
  window.dispatchEvent(new Event("focus"));
  await tick(300);
  expect(names(server.saved)).toEqual(["Unread", "Bank", "Late"]);
  expect(names(loadTrays(address))).toEqual(["Unread", "Bank", "Late"]);
  full.mockRestore();
  window.dispatchEvent(new Event("focus"));
  await tick(300);
  persist(address, loadTrays(address));
  await tick(600);

  // Deleted while offline: gone there too, once it is back.
  stop();
  removeTray(address, "x");
  await tick(600);
  expect(names(server.saved)).toContain("Bank");
  stop = keepTrays(address);
  await tick(10);
  expect(names(server.saved)).toEqual(["Unread", "Late"]);

  // The inbox was linked anew, so the server knows nothing: all goes back up.
  Object.assign(server, { version: 0, saved: saved() });
  window.dispatchEvent(new Event("focus"));
  await tick(300);
  expect(names(server.saved)).toEqual(["Unread", "Late"]);
  const calls = vi.mocked(syncTrays).mock.calls.length;
  await tick(5000);
  expect(vi.mocked(syncTrays).mock.calls.length).toBe(calls);
  stop();
});
