import { useSyncExternalStore } from "react";

// Where a finger does the work, the app speaks of swipes instead of keys. A
// tablet can have a keyboard, so the first key brings the keys back.
// index.css goes by the same two things.
const root = document.documentElement;
export const coarse = () => matchMedia("(pointer: coarse)").matches;
export const byTouch = () => coarse() && root.dataset.keys === undefined;

window.addEventListener("keydown", function used(e) {
  // Typing says nothing. A phone's own keyboard sends keys as well.
  if (
    e.target instanceof HTMLElement &&
    (e.target.isContentEditable || e.target.closest("input, textarea, select"))
  )
    return;
  root.dataset.keys = "";
  window.removeEventListener("keydown", used);
});

/**
 * A phone lays its keyboard over the page, and only the visual viewport says
 * so. Whatever has the class `screen` then ends above the keyboard.
 */
const view = window.visualViewport;
function fit() {
  if (!view || !coarse()) return;
  const field = document.activeElement;
  // Less than this are the bars of the browser, which come and go.
  if (
    field?.matches("input, textarea") &&
    root.clientHeight - view.height * view.scale > 120
  ) {
    root.style.setProperty("--seen", `${view.height * view.scale}px`);
    root.style.setProperty("--foot", "0px");
    // Safari pushes the page up until the field shows. Now that everything
    // fits, what surrounds the field scrolls by as much instead.
    const pushed = view.pageTop;
    if (pushed < 1) return;
    window.scrollTo(0, 0);
    (field.closest(".pane-scroll") ?? field).scrollBy(0, pushed);
  } else {
    root.style.removeProperty("--seen");
    root.style.removeProperty("--foot");
  }
}
view?.addEventListener("resize", fit);
// Not every keyboard says that it has gone.
window.addEventListener("focusout", () => window.setTimeout(fit, 100));

/** Whether the person has yet to hear that messages can be swiped. */
const KNOWN = "shreemail.swipes";
let unknown = true;
try {
  unknown = localStorage.getItem(KNOWN) === null;
} catch {
  /* Said once on every visit then. */
}
const told = new Set<() => void>();
export function learned() {
  if (!unknown) return;
  unknown = false;
  try {
    localStorage.setItem(KNOWN, "known");
  } catch {
    /* As above. */
  }
  told.forEach((tell) => tell());
}
export const useHint = () =>
  useSyncExternalStore(
    (tell) => {
      told.add(tell);
      return () => told.delete(tell);
    },
    () => unknown && byTouch(),
  );
