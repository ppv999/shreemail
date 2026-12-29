import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Look } from "@/components/mail/swipe";
import { useStable } from "@/lib/stable";
import { learned } from "@/lib/touch";

export type Swipe = {
  look: Look;
  run: () => void;
  /** The message leaves this list, so its row goes with the finger. */
  leaves?: boolean;
};
/** What a row can do. Without an answer for one way it does not move there. */
export type Ways = { left?: Swipe; right?: Swipe };

// The finger shows where it is going before anything follows it.
const SLOP = 9;
// From the edge of the screen a phone goes back. That gesture stays its own.
const EDGE = 24;
const EASE = "cubic-bezier(0.2, 0.9, 0.3, 1)";
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Runs on the phone's own compositor, so it stays smooth while React works. */
function play(
  element: HTMLElement,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
  then?: () => void,
) {
  if (!element.animate || still()) return void then?.();
  const running = element.animate(frames, options);
  if (!then) return;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    then();
  };
  running.finished.then(finish, finish);
}
const across = (x: number | string) => ({
  transform: `translate3d(${typeof x === "number" ? x + "px" : x},0,0)`,
});
/** Slower and slower the further it is pulled. */
const pulled = (y: number) => 92 * (1 - Math.exp(-y / 110));

type Hold = {
  x: number;
  y: number;
  /** Named by data-swipe. Without one only pulling the list down counts. */
  row: HTMLElement | null;
  top: boolean;
  /** The finger is ours, and the browser no longer scrolls with it. */
  taken?: boolean;
  side?: 1 | -1;
  way?: Swipe;
  under?: HTMLElement;
  /** How far the row or the list has come. */
  far: number;
  armed: boolean;
  /** The last few places of the finger, for how fast it was let go. */
  trail: [time: number, at: number][];
};
/** Pixels a millisecond. A finger that rested before it left has none. */
function speedOf(trail: Hold["trail"], now: number) {
  const [time, at] = trail.at(-1)!;
  if (now - time > 60) return 0;
  // A busy phone reports few places, so the one before always counts.
  const [before, from] = trail.find(
    ([t], i) => time - t < 100 || i >= trail.length - 2,
  )!;
  return (at - from) / Math.max(1, time - before);
}
type Leaving = {
  row: HTMLElement;
  under: HTMLElement;
  ghost: HTMLElement;
  /** What came next in the list, and where it was. */
  next?: { name: string; top: number };
};
const nameOf = (element: HTMLElement) =>
  element.dataset.swipe ?? element.dataset.heading ?? "";

/**
 * Moves rows with the finger: one action to each side, nothing hidden behind a
 * longer swipe or a wait. Pulling the top of the list down refreshes it.
 *
 * It listens to touch, not to the size or the name of the device, and writes
 * the movement straight to the row. React hears of it only when a swipe counts.
 */
export function useSwipe({
  pane,
  swipes,
  rows,
  ways,
  refresh,
}: {
  pane: RefObject<HTMLElement | null>;
  swipes: RefObject<HTMLElement | null>;
  /** Another list means that a row has gone, and the gap can close. */
  rows: unknown;
  ways: (id: string) => Ways | undefined;
  refresh?: () => Promise<unknown>;
}) {
  const find = useStable(ways);
  const renew = useStable(() => refresh?.());
  const pullable = useRef(false);
  pullable.current = !!refresh;
  const leaving = useRef(new Set<Leaving>());

  const parts = (list: HTMLElement) => [
    ...list.querySelectorAll<HTMLElement>("[data-swipe], [data-heading]"),
  ];
  /** The rows below move up over the place that has become empty. */
  useLayoutEffect(() => {
    const list = pane.current!;
    for (const gone of leaving.current) {
      if (gone.row.isConnected) continue;
      leaving.current.delete(gone);
      const { next, under, ghost } = gone;
      const all = parts(list);
      const at = next ? all.findIndex((el) => nameOf(el) === next.name) : -1;
      const by = at < 0 ? 0 : next!.top - all[at].offsetTop;
      const options = {
        duration: 180,
        // By then the row that goes has nearly left.
        delay: 90,
        easing: EASE,
        fill: "backwards" as const,
      };
      const end = list.scrollTop + list.clientHeight;
      if (by > 0)
        for (const element of all.slice(at)) {
          if (element.offsetTop > end) break;
          play(
            element,
            [{ transform: `translateY(${by}px)` }, { transform: "none" }],
            // Together with one that is still closing the gap above it.
            {
              ...options,
              composite: element.getAnimations?.().length ? "add" : "replace",
            },
          );
        }
      play(
        under,
        by > 0
          ? [{ clipPath: "inset(0)" }, { clipPath: `inset(0 0 ${by}px)` }]
          : [{ opacity: 1 }, { opacity: 0 }],
        { ...options, fill: "both" },
        () => {
          under.remove();
          ghost.remove();
        },
      );
    }
  }, [rows]);

  useLayoutEffect(() => {
    const list = pane.current!;
    const lane = swipes.current!;
    const puller = lane.querySelector<HTMLElement>(".pull")!;
    let hold: Hold | undefined;
    let swiped = 0;
    let muted = false;
    let count = 0;
    let renewing = false;

    function start(e: TouchEvent) {
      // A second finger zooms, or came by accident. Either way this one ends.
      if (hold || e.touches.length > 1) return drop(false, e.touches.length);
      muted = false;
      const { clientX: x, clientY: y } = e.touches[0];
      // Zoomed in, a finger moves the page.
      if ((window.visualViewport?.scale ?? 1) > 1.01) return;
      const inside = x > EDGE && x < window.innerWidth - EDGE;
      hold = {
        x,
        y,
        row: inside
          ? (e.target as Element).closest<HTMLElement>("[data-swipe]")
          : null,
        top: pullable.current && !renewing && list.scrollTop <= 0,
        far: 0,
        armed: false,
        trail: [[e.timeStamp, 0]],
      };
    }
    /** Decides what the finger wants. False leaves it to the browser. */
    function take(held: Hold, dx: number, dy: number) {
      if (Math.abs(dy) > Math.abs(dx) * 0.8) return held.top && dy > 0;
      const side = dx > 0 ? 1 : -1;
      const { row } = held;
      const way =
        row && find(row.dataset.swipe!)?.[side > 0 ? "right" : "left"];
      if (!way) return false;
      const under = lane
        .querySelector<HTMLElement>(`[data-look="${way.look}"][hidden]`)!
        .cloneNode(true) as HTMLElement;
      under.hidden = false;
      under.dataset.side = side > 0 ? "right" : "left";
      under.style.height = row.offsetHeight + "px";
      lane.append(under);
      row.dataset.swiping = String(++count);
      Object.assign(held, { side, way, under });
      return true;
    }
    function arm(held: Hold, armed: boolean) {
      if (armed === held.armed) return;
      held.armed = armed;
      (held.under ?? puller).toggleAttribute("data-armed", armed);
      // Android only. Browsers complain before the first tap on a page.
      if (armed && navigator.userActivation?.hasBeenActive)
        navigator.vibrate?.(8);
    }
    function move(e: TouchEvent) {
      if (!hold) return;
      if (e.touches.length > 1) return drop(false, e.touches.length);
      const { clientX, clientY } = e.touches[0];
      const dx = clientX - hold.x;
      const dy = clientY - hold.y;
      if (!hold.taken) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
        if (!e.cancelable || !take(hold, dx, dy)) {
          hold = undefined;
          return;
        }
        hold.taken = true;
      }
      // Without this Safari ends a slow sideways move by itself.
      if (e.cancelable) e.preventDefault();
      const { side, row, under } = hold;
      if (side && !row!.isConnected) {
        // Gone meanwhile, as when it was archived somewhere else.
        under!.remove();
        hold = undefined;
        return;
      }
      hold.trail.push([e.timeStamp, side ? dx * side : dy]);
      if (hold.trail.length > 6) hold.trail.shift();
      hold.far = Math.max(0, (side ? dx * side : dy) - SLOP);
      if (side) {
        arm(hold, hold.far > Math.min(132, list.clientWidth * 0.34));
        row!.style.transform = across(hold.far * side).transform;
        // New mail above can have moved the row meanwhile.
        under!.style.top = row!.offsetTop + "px";
      } else {
        const y = pulled(hold.far);
        arm(hold, y > 64);
        puller.style.transform = `translateY(${y}px)`;
        puller.style.opacity = String(Math.min(1, y / 48));
      }
    }
    function end(e: TouchEvent) {
      const held = hold;
      hold = undefined;
      if (muted) {
        if (e.touches.length === 0) {
          muted = false;
          swiped = Date.now();
        }
        return;
      }
      if (!held?.taken) return;
      if (!held.side) return void pull(held.armed);
      if (e.touches.length > 0) muted = true;
      else swiped = Date.now();
      const speed = speedOf(held.trail, e.timeStamp);
      if (held.armed ? speed > -0.3 : speed > 0.4 && held.far > 40)
        finish(held, speed);
      else settle(held);
    }
    function drop(counts: boolean, remaining: number) {
      const held = hold;
      hold = undefined;
      if (held?.taken) {
        if (remaining > 0) muted = true;
        else {
          muted = false;
          swiped = Date.now();
        }
      } else if (muted && remaining === 0) {
        muted = false;
        swiped = Date.now();
      }
      if (!held?.taken) return;
      if (!held.side) return void pull(false);
      if (counts && held.armed) finish(held, 0);
      else settle(held);
    }
    // The phone took the finger away. What was far enough had been decided.
    const cancel = (e: TouchEvent) => drop(true, e.touches.length);
    /** Back to its place. */
    function settle({ row, under, side, far }: Hold) {
      const mine = row!.dataset.swiping;
      row!.style.transform = "";
      play(
        row!,
        [across(far * side!), across(0)],
        { duration: 200, easing: EASE },
        () => {
          // Unless a finger has it again.
          if (row!.dataset.swiping === mine) delete row!.dataset.swiping;
          under!.remove();
        },
      );
    }
    function finish(held: Hold, speed: number) {
      const { row, under, side, far } = held;
      const way = held.way!;
      under!.dataset.armed = "";
      learned();
      // The first picture of what follows goes out before React starts.
      window.setTimeout(way.run, 16);
      if (!way.leaves) return settle(held);
      const all = parts(list);
      const after = all[all.indexOf(row!) + 1];
      const ghost = row!.cloneNode(true) as HTMLElement;
      for (const element of [ghost, ...ghost.querySelectorAll("[id]")])
        element.removeAttribute("id");
      delete ghost.dataset.swipe;
      ghost.classList.add("ghost");
      ghost.style.top = row!.offsetTop + "px";
      lane.append(ghost);
      row!.style.visibility = "hidden";
      const width = list.clientWidth;
      play(
        ghost,
        [across(far * side!), across(width * side!)],
        {
          // As fast as it was thrown, within what an eye can follow.
          duration: Math.min(
            170,
            Math.max(90, (width - far) / Math.max(speed, 1.6)),
          ),
          easing: "ease-out",
          fill: "forwards",
        },
        () => (ghost.style.visibility = "hidden"),
      );
      const gone: Leaving = {
        row: row!,
        under: under!,
        ghost,
        next: after && { name: nameOf(after), top: after.offsetTop },
      };
      leaving.current.add(gone);
      window.setTimeout(() => {
        // The message stayed after all, so its row comes back.
        if (!leaving.current.delete(gone)) return;
        ghost.remove();
        row!.style.visibility = "";
        settle({ ...held, far: width });
      }, 700);
    }
    async function pull(armed: boolean) {
      const from = puller.style.transform;
      const away = { transform: "translateY(0)", opacity: 0 };
      const back = (then: () => void, at: Keyframe) =>
        play(puller, [at, away], { duration: 180, easing: "ease-in" }, then);
      const rest = () => {
        puller.style.transform = puller.style.opacity = "";
        puller.removeAttribute("data-armed");
        puller.removeAttribute("data-busy");
      };
      if (!armed) return back(rest, { transform: from, opacity: 1 });
      renewing = true;
      puller.dataset.busy = "";
      const here = "translateY(62px)";
      puller.style.transform = here;
      puller.style.opacity = "1";
      play(puller, [{ transform: from }, { transform: here }], {
        duration: 160,
        easing: EASE,
      });
      // Long enough to be seen, even where nothing has changed.
      await Promise.allSettled([
        renew(),
        new Promise((done) => window.setTimeout(done, 500)),
      ]);
      renewing = false;
      back(rest, { transform: here, opacity: 1 });
    }
    /** The finger that moved a row does not open it as well. */
    function click(e: MouseEvent) {
      if (!muted && Date.now() - swiped > 80) return;
      e.preventDefault();
      e.stopPropagation();
    }

    list.addEventListener("touchstart", start, { passive: true });
    list.addEventListener("touchmove", move, { passive: false });
    list.addEventListener("touchend", end);
    list.addEventListener("touchcancel", cancel);
    list.addEventListener("click", click, true);
    return () => {
      list.removeEventListener("touchstart", start);
      list.removeEventListener("touchmove", move);
      list.removeEventListener("touchend", end);
      list.removeEventListener("touchcancel", cancel);
      list.removeEventListener("click", click, true);
    };
  }, []);
}
