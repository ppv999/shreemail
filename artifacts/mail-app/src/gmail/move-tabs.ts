/** How long a finger rests on a tab before it moves the tab, not the strip. */
const rest = 300;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Lets somebody drag the tabs of a strip into another order. The strip itself
 * only changes when the tab is let go: `onMove` hears from where to where.
 */
export function moveTabs(
  strip: HTMLElement,
  onMove: (from: number, to: number) => void,
) {
  /** Ends what is going on, without moving anything. */
  let stop: (() => void) | undefined;
  let dragging = false;

  function press(down: PointerEvent) {
    const tabs = [...strip.children] as HTMLElement[];
    const from = tabs.findIndex((tab) => tab.contains(down.target as Node));
    if (!down.isPrimary) return stop?.();
    if (down.button || from < 0 || tabs.length < 2) return;
    stop?.();
    const tab = tabs[from];
    const finger = down.pointerType === "touch";
    const places = tabs.map((one) => one.getBoundingClientRect());
    const own = places[from];
    const scrolled = strip.scrollLeft;
    let x = down.clientX;
    let to = from;
    let frame = 0;
    let back = false;
    const timer = finger ? window.setTimeout(begin, rest) : 0;
    const ending = new AbortController();
    const on = { signal: ending.signal, capture: true };

    function begin() {
      // The tab can have gone while the finger rested on it.
      if (!tab.isConnected) return stop?.();
      dragging = true;
      // Moves over a message, which is a page of its own, are heard as well.
      tab.setPointerCapture?.(down.pointerId);
      tab.style.cssText =
        "position:relative;z-index:1;background:hsl(var(--secondary));cursor:grabbing";
      if (!still())
        for (const one of tabs)
          if (one !== tab) one.style.transition = "transform 150ms ease-out";
      draw();
    }
    function draw() {
      // Near an end of the strip, the tabs beyond it come into view.
      const { left, right } = strip.getBoundingClientRect();
      if (back) strip.scrollLeft = scrolled;
      else if (x < left + 24) strip.scrollLeft -= 6;
      else if (x > right - 24) strip.scrollLeft += 6;
      const by = Math.min(
        Math.max(
          x - down.clientX + strip.scrollLeft - scrolled,
          places[0].left - own.left,
        ),
        places[places.length - 1].right - own.right,
      );
      tab.style.transform = `translateX(${by}px)`;
      // It takes the place of each tab whose middle its own edge has passed.
      const middle = (n: number) => (places[n].left + places[n].right) / 2;
      to = from;
      while (to > 0 && own.left + by < middle(to - 1)) to--;
      while (to < tabs.length - 1 && own.right + by > middle(to + 1)) to++;
      tabs.forEach((one, n) => {
        if (n === from) return;
        const aside =
          n > from && n <= to
            ? -own.width
            : n < from && n >= to
              ? own.width
              : 0;
        one.style.transform = aside ? `translateX(${aside}px)` : "";
      });
      frame = requestAnimationFrame(draw);
    }
    stop = () => {
      stop = undefined;
      dragging = false;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      ending.abort();
      for (const one of tabs) one.style.cssText = "";
    };
    function drop() {
      if (!dragging) return stop?.();
      // The click that follows is the end of the move, not a wish to open it.
      const skip = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
      };
      window.addEventListener("click", skip, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", skip, true));
      cancelAnimationFrame(frame);
      draw();
      if (back) to = from;
      const { left } = tab.getBoundingClientRect();
      stop?.();
      // The strip can have changed meanwhile.
      const same = tabs.every((one, n) => strip.children[n] === one);
      if (to !== from && same) onMove(from, to);
      // From where it was let go, it slides into its place.
      requestAnimationFrame(() => {
        const by = left - tab.getBoundingClientRect().left;
        if (by && !still())
          tab.animate?.(
            [{ transform: `translateX(${by}px)` }, { transform: "none" }],
            { duration: 120, easing: "ease-out" },
          );
      });
    }
    window.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId !== down.pointerId) return;
        // Let go outside the window, where nobody could hear it.
        if (!finger && !e.buttons) return stop?.();
        if (back) return;
        x = e.clientX;
        if (dragging) return;
        const far = Math.hypot(x - down.clientX, e.clientY - down.clientY);
        if (far < 5) return;
        if (finger) stop?.();
        else begin();
      },
      on,
    );
    window.addEventListener(
      "pointerup",
      (e) => {
        if (e.pointerId === down.pointerId) drop();
      },
      on,
    );
    window.addEventListener("pointercancel", () => stop?.(), on);
    window.addEventListener("blur", () => stop?.(), on);
    window.addEventListener(
      "keydown",
      (e) => {
        if (!dragging) return;
        // Escape puts it back. No other key does anything meanwhile.
        e.preventDefault();
        e.stopPropagation();
        if (e.key !== "Escape") return;
        back = true;
        x = down.clientX;
      },
      on,
    );
  }
  /** Once a tab is held, the finger neither scrolls nor opens a menu. */
  const hold = (e: Event) => {
    if (dragging && e.cancelable) e.preventDefault();
  };
  strip.addEventListener("pointerdown", press);
  strip.addEventListener("touchmove", hold, { passive: false });
  strip.addEventListener("contextmenu", hold);
  return () => {
    stop?.();
    strip.removeEventListener("pointerdown", press);
    strip.removeEventListener("touchmove", hold);
    strip.removeEventListener("contextmenu", hold);
  };
}
