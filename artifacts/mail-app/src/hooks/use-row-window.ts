import { useReading } from "./use-reading";
import {
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

// Rows kept ready above and below the screen, so the next J/K target and the
// first rows of a scroll are already there. The window moves STEP rows at a
// time, so most keystrokes and scroll frames leave the mounted rows alone.
const MARGIN = 6;
const STEP = 4;

type Dated = { date: Date; day: number };
const dated = new WeakMap<object, Dated>();
const dayOf = (d: Date) =>
  d.getFullYear() * 512 + d.getMonth() * 32 + d.getDate();
function dateOf(row: object, received: string | number) {
  let known = dated.get(row);
  if (!known) {
    const date = new Date(received);
    dated.set(row, (known = { date, day: dayOf(date) }));
  }
  return known;
}

/**
 * Window the list using the same fixed heights as the rows and date labels.
 * `received` gives a row's date and `pinned` marks rows that lead the list
 * whatever their date. With `place`, a list that is mounted again opens where
 * it was left, and new rows above the screen don't move what is on it.
 */
export function useRowWindow<T extends { id: string | number }>(
  ref: RefObject<HTMLElement | null>,
  rows: T[],
  index: number,
  dates: boolean,
  received: (row: T) => string | number,
  pinned?: (row: T) => boolean,
  place?: RefObject<number>,
) {
  const [pane, setPane] = useState(() => ({
    height: 900,
    desktop: matchMedia("(min-width:768px)").matches,
  }));
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const own = useRef(0);
  const top = place ?? own;
  const compact = useReading().density === "Compact";
  const height = (pane.desktop ? 36 : 68) + (compact ? 0 : 8);
  const layout = useMemo(() => {
    // Date grouping is hot when an optimistic read/star patch replaces the list.
    // Most mailboxes contain runs of messages from the same local calendar day.
    const today = dayOf(new Date());
    let previous = -1;
    let offset = 0;
    const positions = rows.map((row) => {
      const { date, day } = dateOf(row, received(row));
      const lead = !!pinned?.(row);
      const heading = dates && !lead && day !== today && day !== previous;
      previous = lead ? -1 : day;
      const top = offset;
      offset += height + (heading ? 40 : 0);
      return { top, heading, date };
    });
    return { positions, total: offset };
  }, [rows, dates, height, received, pinned]);

  const find = (y: number) => {
    let low = 0,
      high = rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (layout.positions[mid].top < y) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const span = (y: number) => ({
    start: Math.max(0, Math.floor((find(y) - MARGIN) / STEP) * STEP),
    end: Math.min(
      rows.length,
      Math.ceil((find(y + pane.height) + MARGIN) / STEP) * STEP,
    ),
  });
  const { start, end } = span(top.current);
  const shown = useRef({ span, start, end });
  shown.current = { span, start, end };
  const moved = () => {
    const now = shown.current;
    const next = now.span(top.current);
    return next.start !== now.start || next.end !== now.end;
  };

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scrolled = () => {
      top.current = el.scrollTop;
      // Draw the new rows in the same frame as the scroll that needs them.
      if (moved()) flushSync(redraw);
    };
    const measure = () => {
      const height = el.clientHeight,
        desktop = matchMedia("(min-width:768px)").matches;
      top.current = el.scrollTop;
      setPane((old) =>
        old.height === height && old.desktop === desktop
          ? old
          : { height, desktop },
      );
      if (moved()) redraw();
    };
    if (top.current) el.scrollTop = top.current;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      el.removeEventListener("scroll", scrolled);
      observer.disconnect();
    };
  }, [ref]);

  const drawn = useRef({ rows, positions: layout.positions });
  useLayoutEffect(() => {
    const el = ref.current;
    const old = drawn.current;
    drawn.current = { rows, positions: layout.positions };
    if (!place || !el || !top.current || old.rows === rows) return;
    let first = 0;
    while (old.positions[first + 1]?.top <= top.current) first++;
    const at = rows.findIndex((row) => row.id === old.rows[first]?.id);
    if (at < 0) return;
    const shift = layout.positions[at].top - old.positions[first].top;
    if (!shift) return;
    el.scrollTop = top.current + shift;
    top.current = el.scrollTop;
    if (moved()) redraw();
  }, [rows, layout]);

  const current = layout.positions[index];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !current) return;
    const bottom = current.top + (current.heading ? 40 : 0) + height;
    // Asking the browser where it is would lay the page out on every key.
    if (current.top < top.current) el.scrollTop = current.top;
    else if (bottom > top.current + pane.height)
      el.scrollTop = bottom - pane.height;
    else return;
    top.current = el.scrollTop;
    if (moved()) redraw();
  }, [rows[index]?.id, place ? 0 : current?.top, pane.height, height]);

  return {
    start,
    end,
    positions: layout.positions,
    height,
    before: layout.positions[start]?.top ?? 0,
    after: layout.total - (layout.positions[end]?.top ?? layout.total),
  };
}
