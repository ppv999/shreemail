import { useEffect, useRef, useSyncExternalStore } from "react";

// Whoever holds something written but not sent. Until it is let go, the
// browser asks before the page closes and nobody can sign out.
const holders = new Set<object>();
const listeners = new Set<() => void>();
function warn(e: BeforeUnloadEvent) {
  e.preventDefault();
  e.returnValue = true;
}

export function hold(who: object, on: boolean) {
  if (holders.has(who) === on) return;
  if (on) holders.add(who);
  else holders.delete(who);
  if (holders.size) window.addEventListener("beforeunload", warn);
  else window.removeEventListener("beforeunload", warn);
  listeners.forEach((tell) => tell());
}
/** Gives a way to hold at once, before the next drawing would do it. */
export function useHold(on: boolean) {
  const me = useRef({}).current;
  // Two effects: letting go between two values would look like nothing is held.
  useEffect(() => hold(me, on), [me, on]);
  useEffect(() => () => hold(me, false), [me]);
  return () => hold(me, true);
}

export const isHeld = () => holders.size > 0;
/**
 * Starts the page again. Phones never ask before a page closes, so this asks
 * when something is unsent.
 */
export function restart() {
  if (isHeld()) {
    if (!confirm("A message is still unsent. Reload and lose it?")) return;
    // Or the browser would ask the same again.
    window.removeEventListener("beforeunload", warn);
  }
  window.location.reload();
}
export function whenHeld(tell: () => void) {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}
export const useHeld = () => useSyncExternalStore(whenHeld, isHeld);
