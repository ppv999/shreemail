import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Router, Route } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Help, RemindMe, Window } from "@/components/mail/overlays";
import { SettingsWindow } from "@/components/mail/settings";
import { Swipes } from "@/components/mail/swipe";
import { SwipeHint } from "@/components/mail/thumb";
import { setReading } from "@/hooks/use-reading";
import { useSwipe } from "@/hooks/use-swipe";
import { useBack } from "@/lib/back";
import Demo from "@/pages/demo";
import Welcome from "@/pages/welcome";

let root, coarsePointer, wideScreen;
const $ = (selector) => document.querySelector(selector);
const button = (text) =>
  [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(text),
  );

function touchEvent(type, touches, { timeStamp = 0, cancelable = true } = {}) {
  const ev = new Event(type, { bubbles: true, cancelable });
  Object.defineProperty(ev, "touches", { value: touches });
  Object.defineProperty(ev, "timeStamp", { value: timeStamp });
  return ev;
}

async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 6; i++)
      await new Promise((resolve) => setImmediate(resolve));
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
  coarsePointer = true;
  wideScreen = false;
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
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
  history.replaceState(null, "", "/");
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

function SwipeHarness({
  onLeft,
  onRight,
  onRefresh,
  leftLeaves = true,
  waysFn,
}) {
  const pane = useRef(null);
  const swipes = useRef(null);
  const [items, setItems] = useState(["a", "b"]);
  useSwipe({
    pane,
    swipes,
    rows: items,
    refresh: onRefresh,
    ways:
      waysFn ??
      ((id) => ({
        left: {
          look: "archive",
          leaves: leftLeaves,
          run: () => {
            onLeft?.(id);
            if (leftLeaves) setItems((prev) => prev.filter((x) => x !== id));
          },
        },
        right: {
          look: "star",
          run: () => onRight?.(id),
        },
      })),
  });
  return (
    <div ref={pane} data-testid="pane">
      <Swipes ref={swipes} />
      {items.map((id) => (
        <button key={id} type="button" data-swipe={id} onClick={() => {}}>
          Row {id}
        </button>
      ))}
    </div>
  );
}

test("useSwipe: left swipe commits, dismisses SwipeHint and sets shreemail.swipes; right swipe settles and runs; short swipe cancels", async () => {
  const onLeft = vi.fn();
  const onRight = vi.fn();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(68);
  await act(async () =>
    root.render(
      <>
        <SwipeHarness onLeft={onLeft} onRight={onRight} />
        <SwipeHint left="Archive" right="Star" />
      </>,
    ),
  );
  expect($('[role="note"]')?.textContent).toContain("Archive");
  expect($('[role="note"]')?.textContent).toContain("Star");
  const pane = $('[data-testid="pane"]');
  const rowA = $('[data-swipe="a"]');
  const rowB = $('[data-swipe="b"]');

  // Short slow swipe does NOT trigger or dismiss hint.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 200, clientY: 50 }], {
        timeStamp: 100,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 165, clientY: 50 }], {
        timeStamp: 250,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 400 }));
  });
  await tick(30);
  expect(onLeft).not.toHaveBeenCalled();
  expect($('[role="note"]')).not.toBeNull();

  // Left swipe past arm threshold (> 34% of 360 = 122.4px) commits, removes row A, and dismisses SwipeHint.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 260, clientY: 50 }], {
        timeStamp: 500,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 240, clientY: 50 }], {
        timeStamp: 520,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 100, clientY: 50 }], {
        timeStamp: 560,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 570 }));
  });
  await tick(30);
  expect(onLeft).toHaveBeenCalledExactlyOnceWith("a");
  expect($('[data-swipe="a"]')).toBeNull();
  expect($('[role="note"]')).toBeNull();
  expect(localStorage.getItem("shreemail.swipes")).toBe("known");

  // Click immediately after swipe (< 80ms) is suppressed.
  const clickEv = new MouseEvent("click", { bubbles: true, cancelable: true });
  rowB.dispatchEvent(clickEv);
  expect(clickEv.defaultPrevented).toBe(true);

  // Right swipe arms and runs on row B while keeping row B in the list.
  await tick(100);
  act(() => {
    rowB.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 60, clientY: 50 }], {
        timeStamp: 700,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 80, clientY: 50 }], {
        timeStamp: 720,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 230, clientY: 50 }], {
        timeStamp: 760,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 770 }));
  });
  await tick(30);
  expect(onRight).toHaveBeenCalledExactlyOnceWith("b");
  expect($('[data-swipe="b"]')).not.toBeNull();
});

test("useSwipe: respects edge Back margin, vertical scroll, fast flick, reverse cancel, multi-touch, and pull-to-refresh", async () => {
  const onLeft = vi.fn();
  const onRight = vi.fn();
  const onRefresh = vi.fn(async () => {});
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(360);
  await act(async () =>
    root.render(
      <SwipeHarness
        onLeft={onLeft}
        onRight={onRight}
        onRefresh={onRefresh}
        leftLeaves={false}
      />,
    ),
  );
  const pane = $('[data-testid="pane"]');
  const rowA = $('[data-swipe="a"]');

  // Gesture starting inside 24px edge margin is ignored for row swipe.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 12, clientY: 50 }], {
        timeStamp: 10,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 220, clientY: 50 }], {
        timeStamp: 40,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 50 }));
  });
  await tick(30);
  expect(onRight).not.toHaveBeenCalled();

  // Vertical scroll is not taken as a swipe.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 150, clientY: 200 }], {
        timeStamp: 100,
      }),
    );
    const moveEv = touchEvent("touchmove", [{ clientX: 160, clientY: 160 }], {
      timeStamp: 120,
    });
    pane.dispatchEvent(moveEv);
    expect(moveEv.defaultPrevented).toBe(false);
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 130 }));
  });
  await tick(30);
  expect(onRight).not.toHaveBeenCalled();

  // Fast flick (far > 40, speed > 0.4) commits even below arm distance.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 200, clientY: 50 }], {
        timeStamp: 200,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 185, clientY: 50 }], {
        timeStamp: 210,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 120, clientY: 50 }], {
        timeStamp: 230,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 235 }));
  });
  await tick(30);
  expect(onLeft).toHaveBeenCalledTimes(1);

  // Reversing sharply while armed cancels (hold at x=100 past 100ms window, then drag back).
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 260, clientY: 50 }], {
        timeStamp: 300,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 100, clientY: 50 }], {
        timeStamp: 330,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 100, clientY: 50 }], {
        timeStamp: 450,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 140, clientY: 50 }], {
        timeStamp: 480,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 485 }));
  });
  await tick(30);
  expect(onLeft).toHaveBeenCalledTimes(1);

  // Second finger drops the gesture without firing.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 260, clientY: 50 }], {
        timeStamp: 400,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 100, clientY: 50 }], {
        timeStamp: 430,
      }),
    );
    pane.dispatchEvent(
      touchEvent(
        "touchstart",
        [
          { clientX: 100, clientY: 50 },
          { clientX: 200, clientY: 80 },
        ],
        { timeStamp: 440 },
      ),
    );
  });
  await tick(30);
  expect(onLeft).toHaveBeenCalledTimes(1);

  // Pull down at scrollTop === 0 triggers refresh once armed (y > 64 -> far > ~130).
  pane.scrollTop = 0;
  act(() => {
    pane.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 150, clientY: 20 }], {
        timeStamp: 500,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 150, clientY: 40 }], {
        timeStamp: 520,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 150, clientY: 220 }], {
        timeStamp: 560,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 570 }));
  });
  await tick(600);
  expect(onRefresh).toHaveBeenCalledTimes(1);

  // Pull down when scrolled down does NOT trigger refresh.
  pane.scrollTop = 100;
  act(() => {
    pane.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 150, clientY: 20 }], {
        timeStamp: 1200,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 150, clientY: 220 }], {
        timeStamp: 1240,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 1250 }));
  });
  await tick(600);
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

test("back.ts: closes layers from top to bottom on coarse pointer, restores refused layer, and ignores fine pointer", async () => {
  const events = [];
  let refuseWriting = true;
  function Layers({ open }) {
    // Mounted out of order intentionally to verify level sorting.
    useBack("detail", open.detail, () => events.push("detail"));
    useBack("message", open.message, () => events.push("message"));
    useBack("window", open.window, () => events.push("window"));
    useBack("writing", open.writing, () => {
      events.push("writing");
      if (!refuseWriting) open.closeWriting?.();
    });
    return null;
  }

  const pushSpy = vi.spyOn(history, "pushState");
  let state = { message: true, window: true, detail: true, writing: false };
  const render = () => act(() => root.render(<Layers open={state} />));
  await render();
  await tick();
  expect(history.state).toEqual({ layer: 3 });

  // First popstate -> layer 2 -> closes ONLY "detail".
  act(() => {
    history.replaceState({ layer: 2 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(events).toEqual(["detail"]);
  state = { ...state, detail: false };
  await render();
  await tick();

  // Second popstate -> layer 1 -> closes ONLY "window".
  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(events).toEqual(["detail", "window"]);
  state = { ...state, window: false };
  await render();
  await tick();

  // If a layer refuses to close (e.g. unsaved draft), its history step is re-pushed.
  state = { message: true, window: false, detail: false, writing: true };
  await render();
  await tick();
  expect(history.state).toEqual({ layer: 2 });
  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(events.at(-1)).toBe("writing");
  await tick();
  expect(history.state).toEqual({ layer: 2 });

  // Clean up all layers and let history.go settle in jsdom.
  state = { message: false, window: false, detail: false, writing: false };
  await render();
  await tick(50);

  // Fine pointer: useBack does not push history state.
  coarsePointer = false;
  pushSpy.mockClear();
  state = { message: true, window: true, detail: false, writing: false };
  await render();
  await tick(50);
  expect(pushSpy).not.toHaveBeenCalled();
});

test("phone Settings sheet lists four sections with state; tap opens, Back returns to list, Back again closes", async () => {
  const onClose = vi.fn();
  const reload = vi.fn(async () => {});
  const aiState = {
    available: true,
    active: "openai",
    openai: true,
    anthropic: false,
    responses: false,
    followups: false,
    gmail: true,
    models: [],
  };
  function Host() {
    const [open, setOpen] = useState(true);
    if (!open) return null;
    return (
      <SettingsWindow
        mode="gmail"
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        ai={{ state: aiState, failed: false, reload }}
        account={{
          address: "me@example.invalid",
          kind: "Gmail",
          gmail: {
            pending: false,
            online: true,
            signOut: vi.fn(),
            disconnect: vi.fn(),
          },
        }}
      />
    );
  }
  await act(async () => root.render(<Host />));
  await tick();

  const dlg = () => $('[role="dialog"]');
  // On phone (< 768px), opens on the 4-section list with each section's state.
  expect(dlg().querySelector('[role="tablist"]')).toBeNull();
  expect(dlg().textContent).toContain("Appearance");
  expect(dlg().textContent).toContain("AI");
  expect(dlg().textContent).toContain("OpenAI");
  expect(dlg().textContent).toContain("Writing");
  expect(dlg().textContent).toContain("Ask");
  expect(dlg().textContent).toContain("Account");
  expect(dlg().textContent).toContain("me@example.invalid");
  expect(history.state).toEqual({ layer: 1 });

  // Tapping Writing opens the section detail and pushes the detail Back layer.
  await act(async () => button("Writing").click());
  await tick();
  expect($('[aria-label="Back to settings"]')).not.toBeNull();
  expect(dlg().textContent).toContain("Leaving a message you are writing");
  expect(dlg().textContent).not.toContain("Escape");
  expect(history.state).toEqual({ layer: 2 });

  // First browser Back returns to the section list without closing Settings.
  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect(onClose).not.toHaveBeenCalled();
  expect($('[aria-label="Back to settings"]')).toBeNull();
  expect(dlg().textContent).toContain("Appearance");

  // Second browser Back closes Settings.
  act(() => {
    history.replaceState(null, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("phone Settings opened directly on AI goes Back to list, then Back to close", async () => {
  const onClose = vi.fn();
  function Host() {
    const [open, setOpen] = useState(true);
    if (!open) return null;
    return (
      <SettingsWindow
        initial="ai"
        mode="gmail"
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        ai={{
          state: {
            available: true,
            active: "none",
            openai: false,
            anthropic: false,
            responses: false,
            followups: false,
            gmail: false,
            models: [],
          },
          failed: false,
          reload: async () => {},
        }}
        account={{ address: "me@example.invalid", kind: "Gmail" }}
      />
    );
  }
  await act(async () => root.render(<Host />));
  await tick();
  expect($('[role="dialog"]').textContent).toContain("Your AI provider");
  expect(history.state).toEqual({ layer: 2 });

  // Tap UI Back button -> returns to section list showing "No key added" and trims history layer.
  await act(async () => $('[aria-label="Back to settings"]').click());
  await tick(50);
  expect($('[role="dialog"]').textContent).toContain("No key added");
  expect(onClose).not.toHaveBeenCalled();

  // Browser Back closes Settings.
  act(() => {
    history.replaceState(null, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick(50);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect($('[role="dialog"]')).toBeNull();
});

test("touch sheets: RemindMe avoids auto-focusing input, Help shows Swipes, Welcome footer Sign in does not wrap", async () => {
  const onClose = vi.fn();
  const sampleEmail = {
    id: 1,
    subject: "Launch",
    fromName: "Alex",
    fromEmail: "alex@example.invalid",
    toEmail: "me@example.invalid",
    body: "Hello",
    folder: "inbox",
    category: "important",
    read: true,
    starred: false,
    snoozedUntil: null,
    receivedAt: new Date().toISOString(),
  };
  await act(async () =>
    root.render(
      <RemindMe emails={[sampleEmail]} onPick={vi.fn()} onClose={onClose} />,
    ),
  );
  await tick();
  expect(document.activeElement).not.toBe($('[data-testid="input-remind"]'));

  await act(async () => root.render(<Help onClose={onClose} />));
  await tick();
  expect($('[role="dialog"]').textContent).toContain("Swipes");
  expect($('[role="dialog"]').textContent).toContain("Swipe left");

  // Narrow desktop windows (like "Save as draft?" with max-w-sm) drop their max-width on phone sheets.
  await act(async () =>
    root.render(
      <Window
        title="Save as draft?"
        description="Save this message as a Gmail draft or discard it."
        onClose={onClose}
        className="max-w-sm"
      >
        <p>Body</p>
      </Window>,
    ),
  );
  await tick();
  expect($('[role="dialog"]').className).toContain("max-md:max-w-none");

  const { hook } = memoryLocation({ path: "/" });
  await act(async () =>
    root.render(
      <Router hook={hook}>
        <Route path="/" component={Welcome} />
      </Router>,
    ),
  );
  const footerSignIn = $('footer a[href="/sign-in"]');
  expect(footerSignIn.className).toContain("whitespace-nowrap");
  expect(footerSignIn.className).toContain("min-h-11");
});

test("useSwipe: second finger during swipe suppresses clicks until all fingers lift plus pause, then normal taps work", async () => {
  const onLeft = vi.fn();
  const clicked = vi.fn();
  const selected = vi.fn();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(360);
  function TapHarness() {
    const pane = useRef(null);
    const swipes = useRef(null);
    useSwipe({
      pane,
      swipes,
      rows: ["a", "b"],
      ways: (id) => ({
        left: { look: "archive", run: () => onLeft(id) },
      }),
    });
    return (
      <div ref={pane} data-testid="pane">
        <Swipes ref={swipes} />
        <div data-swipe="a">
          <button type="button" data-testid="open-a" onClick={() => clicked("a")}>
            Row a
          </button>
        </div>
        <div data-swipe="b">
          <button
            type="button"
            data-testid="select-b"
            onClick={() => selected("b")}
          >
            Select b
          </button>
          <button type="button" data-testid="open-b" onClick={() => clicked("b")}>
            Row b
          </button>
        </div>
      </div>
    );
  }
  await act(async () => root.render(<TapHarness />));
  const pane = $('[data-testid="pane"]');
  const rowA = $('[data-swipe="a"]');
  const openB = $('[data-testid="open-b"]');
  const selectB = $('[data-testid="select-b"]');

  // Finger 1 starts a swipe on Row A, then finger 2 touches during the swipe.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 260, clientY: 50 }], {
        timeStamp: 100,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 160, clientY: 50 }], {
        timeStamp: 130,
      }),
    );
    openB.dispatchEvent(
      touchEvent(
        "touchstart",
        [
          { clientX: 160, clientY: 50 },
          { clientX: 180, clientY: 120 },
        ],
        { timeStamp: 140 },
      ),
    );
  });
  expect(onLeft).not.toHaveBeenCalled();

  // Even past 80ms while fingers are still down, clicks cannot open or select.
  await tick(200);
  const clickWhileDown = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
  });
  openB.dispatchEvent(clickWhileDown);
  const selectWhileDown = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
  });
  selectB.dispatchEvent(selectWhileDown);
  expect(clickWhileDown.defaultPrevented).toBe(true);
  expect(selectWhileDown.defaultPrevented).toBe(true);
  expect(clicked).not.toHaveBeenCalled();
  expect(selected).not.toHaveBeenCalled();

  // One finger lifts (1 still down): click is still blocked.
  act(() => {
    pane.dispatchEvent(
      touchEvent("touchend", [{ clientX: 160, clientY: 50 }], {
        timeStamp: 350,
      }),
    );
  });
  await tick(150);
  const clickOneLeft = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
  });
  openB.dispatchEvent(clickOneLeft);
  expect(clickOneLeft.defaultPrevented).toBe(true);
  expect(clicked).not.toHaveBeenCalled();

  // All fingers lift: clicks stay blocked for the 80ms pause.
  act(() => {
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 510 }));
  });
  await tick(30);
  const clickDuringPause = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
  });
  openB.dispatchEvent(clickDuringPause);
  expect(clickDuringPause.defaultPrevented).toBe(true);
  expect(clicked).not.toHaveBeenCalled();

  // Right after the pause, a normal tap opens normally.
  await tick(60);
  act(() => {
    openB.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 180, clientY: 120 }], {
        timeStamp: 610,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 630 }));
    openB.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
  expect(clicked).toHaveBeenCalledExactlyOnceWith("b");
});

test("useSwipe play(): cancelled animations clean up .swipe, .ghost, and data-swiping exactly once", async () => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(68);
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(360);
  const animations = [];
  HTMLElement.prototype.animate = vi.fn(function () {
    const deferred = Promise.withResolvers();
    // Prevent unhandled rejection before .then attaches in tests.
    const anim = {
      el: this,
      finished: deferred.promise,
      resolve: () => deferred.resolve(),
      cancel: () => deferred.reject(new DOMException("cancelled", "AbortError")),
    };
    animations.push(anim);
    return anim;
  });

  const onLeft = vi.fn();
  await act(async () => root.render(<SwipeHarness onLeft={onLeft} />));
  const pane = $('[data-testid="pane"]');
  const rowA = $('[data-swipe="a"]');

  // 1. Short swipe -> settle animation is cancelled -> cleans up .swipe and data-swiping once.
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 200, clientY: 50 }], {
        timeStamp: 100,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 165, clientY: 50 }], {
        timeStamp: 250,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 400 }));
  });
  const under1 = pane.querySelector(".swipe:not([hidden])");
  expect(under1).not.toBeNull();
  expect(rowA.dataset.swiping).toBeDefined();
  const removeSpy1 = vi.spyOn(under1, "remove");
  expect(animations.length).toBeGreaterThanOrEqual(1);
  animations.at(-1).cancel();
  await tick();
  expect(pane.querySelector(".swipe:not([hidden])")).toBeNull();
  expect(rowA.dataset.swiping).toBeUndefined();
  expect(removeSpy1).toHaveBeenCalledTimes(1);

  // 2. Full left swipe -> row leaves -> under animation cancelled -> cleans up .swipe and .ghost once.
  animations.length = 0;
  act(() => {
    rowA.dispatchEvent(
      touchEvent("touchstart", [{ clientX: 260, clientY: 50 }], {
        timeStamp: 500,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 240, clientY: 50 }], {
        timeStamp: 520,
      }),
    );
    pane.dispatchEvent(
      touchEvent("touchmove", [{ clientX: 100, clientY: 50 }], {
        timeStamp: 560,
      }),
    );
    pane.dispatchEvent(touchEvent("touchend", [], { timeStamp: 570 }));
  });
  await tick(30);
  expect(onLeft).toHaveBeenCalledExactlyOnceWith("a");
  const under2 = pane.querySelector(".swipe:not([hidden])");
  const ghost2 = pane.querySelector(".ghost");
  expect(under2).not.toBeNull();
  expect(ghost2).not.toBeNull();
  const removeUnder2 = vi.spyOn(under2, "remove");
  const removeGhost2 = vi.spyOn(ghost2, "remove");
  const underAnim = animations.find((a) => a.el === under2);
  expect(underAnim).toBeDefined();
  underAnim.cancel();
  await tick();
  expect(pane.querySelector(".swipe:not([hidden])")).toBeNull();
  expect(pane.querySelector(".ghost")).toBeNull();
  expect(removeUnder2).toHaveBeenCalledTimes(1);
  expect(removeGhost2).toHaveBeenCalledTimes(1);
  delete HTMLElement.prototype.animate;
});

test("phone Settings below 768 px moves focus to Back button on section enter and back to section button on return", async () => {
  await act(async () =>
    root.render(
      <SettingsWindow
        mode="gmail"
        onClose={vi.fn()}
        ai={{
          state: {
            available: true,
            active: "none",
            openai: false,
            anthropic: false,
            responses: false,
            followups: false,
            gmail: false,
            models: [],
          },
          failed: false,
          reload: async () => {},
        }}
        account={{ address: "me@example.invalid", kind: "Gmail" }}
      />,
    ),
  );
  await tick();

  // Entering Writing moves focus to its Back button.
  await act(async () => button("Writing").click());
  await tick();
  const backBtn = $('[aria-label="Back to settings"]');
  expect(backBtn).not.toBeNull();
  expect(document.activeElement).toBe(backBtn);

  // Going back via UI button returns focus to the Writing section button.
  await act(async () => backBtn.click());
  await tick(50);
  expect(document.activeElement).toBe(button("Writing"));

  // Entering Account and going back via phone Back returns focus to Account button.
  await act(async () => button("Account").click());
  await tick(50);
  expect(document.activeElement).toBe($('[aria-label="Back to settings"]'));
  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await tick(50);
  expect(document.activeElement).toBe(button("Account"));
});

test("back.ts: reload with a layer open cleans up stale steps without a dead Back step", async () => {
  // Simulate history before reload: /welcome -> /gmail -> {layer:1} -> {layer:2}.
  history.replaceState(null, "", "/welcome");
  history.pushState(null, "", "/gmail");
  history.pushState({ layer: 1 }, "", "/gmail");
  history.pushState({ layer: 2 }, "", "/gmail");
  expect(history.state).toEqual({ layer: 2 });

  // Simulate a fresh page reload by re-importing back.ts with stale { layer: 2 }.
  vi.resetModules();
  await import("@/lib/back");
  await tick(20);
  expect(location.pathname).toBe("/gmail");
  expect(history.state).toBeNull();

  // One Back step goes straight to /welcome (no dead Back step).
  history.back();
  await tick(20);
  expect(location.pathname).toBe("/welcome");
});

test("phone Settings below 768 px keeps focus right with Custom Trays and the tray editor", async () => {
  const { addTray } = await import("@/gmail/edit-trays");
  const added = addTray("me@example.invalid", {
    name: "Team",
    rule: "from:@example.invalid",
    displayed: true,
  });
  expect(added.ok).toBe(true);

  await act(async () =>
    root.render(
      <SettingsWindow
        mode="gmail"
        onClose={vi.fn()}
        trays={{ address: "me@example.invalid", displayedCount: 1 }}
        account={{ address: "me@example.invalid", kind: "Gmail" }}
      />,
    ),
  );
  await tick();

  // Opening Custom Trays puts focus on its Back button.
  await act(async () => button("Custom Trays").click());
  await tick();
  const backToSettings = $('[aria-label="Back to settings"]');
  expect(backToSettings).not.toBeNull();
  expect(document.activeElement).toBe(backToSettings);

  // Opening the tray editor does not re-focus Back or move focus to the section list.
  const editBtn = $('[aria-label="Edit Team"]');
  act(() => {
    editBtn.focus();
    editBtn.click();
  });
  await tick();
  const backToTrays = $('[aria-label="Back to trays"]');
  expect(backToTrays).not.toBeNull();
  expect(document.activeElement).not.toBe(backToTrays);
  expect(button("Custom Trays")).toBeUndefined();

  // Leaving the tray editor via Cancel does not move focus to Back to settings or section list.
  const cancelBtn = button("Cancel");
  act(() => {
    cancelBtn.focus();
    cancelBtn.click();
  });
  await tick();
  expect($('[aria-label="Back to settings"]')).not.toBeNull();
  expect(document.activeElement).not.toBe($('[aria-label="Back to settings"]'));

  // Leaving the tray editor with unsaved changes keeps focus on Keep editing.
  await act(async () => $('[aria-label="Edit Team"]').click());
  await tick();
  const nameField = $("#tray-name");
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    ).set.call(nameField, "Team Updated");
    nameField.dispatchEvent(new Event("input", { bubbles: true }));
    nameField.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => $('[aria-label="Back to trays"]').click());
  await tick();
  expect(document.activeElement?.textContent?.trim()).toBe("Keep editing");
  await act(async () => button("Discard").click());
  await tick();
  expect($('[aria-label="Back to settings"]')).not.toBeNull();

  // Going back from Custom Trays returns focus to the Custom Trays button in the list.
  await act(async () => $('[aria-label="Back to settings"]').click());
  await tick(50);
  expect(document.activeElement).toBe(button("Custom Trays"));
});

test("back.ts: closes message before tray, and tray before folder", async () => {
  const closed = [];
  function Layers({ open }) {
    // Mounted out of order intentionally to verify level sorting.
    useBack("folder", open.folder, () => closed.push("folder"));
    useBack("message", open.message, () => closed.push("message"));
    useBack("tray", open.tray, () => closed.push("tray"));
    return null;
  }

  let state = { folder: true, tray: true, message: true };
  const render = () => act(() => root.render(<Layers open={state} />));
  await render();
  await tick();
  expect(history.state).toEqual({ layer: 3 });

  act(() => {
    history.replaceState({ layer: 2 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(closed).toEqual(["message"]);
  state = { ...state, message: false };
  await render();
  await tick();

  act(() => {
    history.replaceState({ layer: 1 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(closed).toEqual(["message", "tray"]);
  state = { ...state, tray: false };
  await render();
  await tick();

  act(() => {
    history.replaceState({ layer: 0 }, "");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(closed).toEqual(["message", "tray", "folder"]);
});

test("Demo: narrow non-touch windows show sender on a two-line row in both densities without clipping", async () => {
  coarsePointer = false;
  const { hook } = memoryLocation({ path: "/demo" });
  try {
    for (const [density, desktopHeight] of [
      ["Relaxed", "lg:h-[52px]"],
      ["Compact", "lg:h-10"],
    ]) {
      act(() => setReading({ density }));
      await act(async () =>
        root.render(
          <Router hook={hook}>
            <Route path="/demo" component={Demo} />
          </Router>,
        ),
      );
      await tick();

      const row = $('[data-testid="button-trial-1"]');
      expect(row).not.toBeNull();
      const rowClasses = row.className.split(/\s+/);
      expect(rowClasses).toContain("max-lg:h-16");
      expect(rowClasses).toContain("max-lg:content-center");
      expect(rowClasses).toContain("max-lg:gap-y-0");
      expect(rowClasses).toContain(desktopHeight);
      expect(rowClasses).toContain("lg:grid-cols-[150px_minmax(0,1fr)_auto]");
      // No unprefixed or md: height may compete with max-lg:h-16 below lg.
      for (const bad of [
        "h-9",
        "h-10",
        "h-11",
        "md:h-10",
        "md:h-[52px]",
        "pointer-coarse:max-lg:h-16",
      ]) {
        expect(rowClasses).not.toContain(bad);
      }

      const [sender, subject] = row.querySelectorAll("span");
      expect(sender.textContent).toBe("Ines Marchetti");
      expect(sender.className.split(/\s+/)).not.toContain("hidden");
      const subjectClasses = subject.className.split(/\s+/);
      expect(subjectClasses).toContain("max-lg:order-last");
      expect(subjectClasses).toContain("max-lg:col-span-2");
      expect(subjectClasses).not.toContain("pointer-coarse:max-lg:order-last");

      const listClasses = row.closest("ul").parentElement.className.split(/\s+/);
      expect(listClasses).toContain("max-lg:min-h-80");
      expect(listClasses).toContain("lg:min-h-[260px]");
      expect(listClasses).not.toContain("md:min-h-[260px]");
      expect(listClasses).not.toContain("pointer-coarse:max-lg:min-h-80");
    }
  } finally {
    act(() => setReading({ density: "Relaxed" }));
  }
});
