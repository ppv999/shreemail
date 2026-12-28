import { useReading } from "./use-reading";
import { useLayoutEffect, useMemo, useState, type RefObject } from "react";

import type { Email } from "@workspace/api-client-react";
import { isReturned } from "@/lib/mail";

// Window the list using the same fixed heights as the rows and date labels.
// Overscan keeps nearby J/K targets mounted before the cursor reaches them.
export function useRowWindow(
  ref: RefObject<HTMLDivElement | null>,
  mail: Email[],
  index: number,
  dates: boolean,
) {
  const [box, setBox] = useState({
    top: 0,
    height: 900,
    desktop: matchMedia("(min-width:768px)").matches,
  });
  const compact = useReading().density === "Compact";
  const height = (box.desktop ? 36 : 68) + (compact ? 0 : 8);
  const layout = useMemo(() => {
    // Date grouping is hot when an optimistic read/star patch replaces the list.
    // Most mailboxes contain runs of messages from the same local calendar day.
    const day = (d: Date) =>
      d.getFullYear() * 512 + d.getMonth() * 32 + d.getDate();
    const today = day(new Date());
    let previous = -1;
    let offset = 0;
    const positions = mail.map((email) => {
      const date = new Date(email.receivedAt);
      const stamp = day(date);
      const returned = isReturned(email);
      const heading =
        dates && !returned && stamp !== today && stamp !== previous;
      previous = returned ? -1 : stamp;
      const top = offset;
      offset += height + (heading ? 40 : 0);
      return { top, heading, date };
    });
    return { positions, total: offset };
  }, [mail, dates, height]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      const top = el.scrollTop,
        height = el.clientHeight,
        desktop = matchMedia("(min-width:768px)").matches;
      setBox((old) =>
        old.top === top && old.height === height && old.desktop === desktop
          ? old
          : { top, height, desktop },
      );
    };
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    el.addEventListener("scroll", sync, { passive: true });
    return () => {
      el.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, [ref]);
  const current = layout.positions[index];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !current) return;
    const bottom = current.top + (current.heading ? 40 : 0) + height;
    if (current.top < el.scrollTop) el.scrollTop = current.top;
    else if (bottom > el.scrollTop + el.clientHeight)
      el.scrollTop = bottom - el.clientHeight;
    else return;
    setBox((prev) => ({ ...prev, top: el.scrollTop }));
  }, [mail[index]?.id, current?.top, box.height, height]);
  const find = (y: number) => {
    let low = 0,
      high = mail.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (layout.positions[mid].top < y) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  const start = Math.max(0, find(box.top) - 10),
    end = Math.min(mail.length, find(box.top + box.height) + 10);
  return {
    start,
    end,
    positions: layout.positions,
    height,
    before: layout.positions[start]?.top ?? 0,
    after: layout.total - (layout.positions[end]?.top ?? layout.total),
  };
}
