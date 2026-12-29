// Load wouter first so our history.pushState wrapper runs outside its patch.
import "wouter/use-browser-location";
import { useEffect } from "react";
import { useStable } from "./stable";
import { coarse } from "./touch";

/** From the bottom up. Going back takes away what lies on top. */
const levels = [
  "folder",
  "tray",
  "search",
  "selection",
  "message",
  "writing",
  "window",
  "detail",
] as const;
type Level = (typeof levels)[number];
type Layer = { level: number; close: () => void };
type Pending = { state: unknown; unused: string; url?: string | URL | null };

// Every open layer is one step in the browser's history, at the same address.
const layers: Layer[] = [];
const reached = () => Number(history.state?.layer) || 0;
let going = false;
let due = 0;
let guard = 0;
let pending: Pending | null = null;
let own = false;

const rawPush = history.pushState;

function push(state: unknown, unused: string, url?: string | URL | null) {
  own = true;
  try {
    return url === undefined
      ? history.pushState(state, unused)
      : history.pushState(state, unused, url);
  } finally {
    own = false;
  }
}

function replace(state: unknown, unused: string, url?: string | URL | null) {
  return url === undefined
    ? history.replaceState(state, unused)
    : history.replaceState(state, unused, url);
}

function clearGuard() {
  if (guard) {
    window.clearTimeout(guard);
    guard = 0;
  }
}

function goBack(steps: number) {
  going = true;
  clearGuard();
  // If history.go is out of bounds (no-op, no popstate), recover cleanly
  // instead of leaving `going` stuck or dropping a pending navigation.
  guard = window.setTimeout(() => {
    guard = 0;
    if (!going) return;
    going = false;
    const nav = pending;
    pending = null;
    if (nav) {
      replace(null, "");
      push(nav.state, nav.unused, nav.url);
    } else {
      replace(layers.length ? { layer: layers.length } : null, "");
    }
  }, 150);
  history.go(-steps);
}

// Following a route link while layers are open unwinds the `{ layer }` steps
// first so no dead Back steps remain and Back returns to the inbox in one step.
history.pushState = function (
  state: unknown,
  unused: string,
  url?: string | URL | null,
) {
  if (own || (state !== null && typeof state === "object" && "layer" in state))
    return url === undefined
      ? rawPush.call(this, state, unused)
      : rawPush.call(this, state, unused, url);
  if (going) {
    pending = { state, unused, url };
    return;
  }
  const now = reached();
  if (now > 0) {
    if (now === 1 && history.length > 1) return replace(state, unused, url);
    if (history.length > now) {
      pending = { state, unused, url };
      goBack(now);
      return;
    }
    replace(null, "");
  }
  return url === undefined
    ? rawPush.call(this, state, unused)
    : rawPush.call(this, state, unused, url);
};

function settle() {
  due = 0;
  if (going) return;
  const now = reached();
  if (now > layers.length) {
    const steps = now - layers.length;
    if (history.length > steps) goBack(steps);
    else replace(layers.length ? { layer: layers.length } : null, "");
  } else
    for (let layer = now + 1; layer <= layers.length; layer++)
      push({ layer }, "");
}
/** After everything that changes at the same moment. */
function later() {
  window.clearTimeout(due);
  due = window.setTimeout(settle);
}
window.addEventListener("popstate", () => {
  if (going) {
    going = false;
    clearGuard();
    if (pending) {
      const nav = pending;
      pending = null;
      const left = reached();
      if (left === 0) {
        push(nav.state, nav.unused, nav.url);
      } else if (left === 1 && history.length > 1) {
        replace(nav.state, nav.unused, nav.url);
      } else if (history.length > left) {
        pending = nav;
        goBack(left);
      } else {
        replace(null, "");
        push(nav.state, nav.unused, nav.url);
      }
      return;
    }
  } else {
    for (const { close } of layers.slice(reached()).reverse()) close();
  }
  // What did not close, as an unsaved draft, gets its step again.
  if (layers.length || reached()) later();
});

// A reload with a layer open starts with no open layers; clean up stale steps.
if (reached()) later();

/**
 * On a phone going back closes what is open, by the button or by the swipe
 * from the edge. A computer keeps the browser's own meaning of it.
 */
export function useBack(level: Level, open: boolean, close: () => void) {
  const run = useStable(close);
  useEffect(() => {
    if (!open || !coarse()) {
      if (reached() && !layers.length) later();
      return;
    }
    const layer = { level: levels.indexOf(level), close: run };
    layers.push(layer);
    layers.sort((a, b) => a.level - b.level);
    later();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      later();
    };
  }, [level, open, run]);
}
