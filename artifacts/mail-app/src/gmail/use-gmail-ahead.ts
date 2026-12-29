import { useEffect, useMemo, useRef } from "react";
import { canPredict, createReadQueue } from "@/lib/read-queue";
import { useStable } from "@/lib/stable";
import type { Gmail } from "./client";
import type { Message } from "./message";

export function useGmailAhead(
  api: Gmail,
  rows: Message[],
  index: number,
  reading: boolean,
  enabled: boolean,
) {
  const direction = useRef<1 | -1>(1);
  const queue = useMemo(
    () =>
      createReadQueue<string>((id) =>
        api.has(id) || !api.room() ? undefined : api.read(id, true),
      ),
    [api],
  );
  const hover = useRef<number | undefined>(undefined);
  const point = useStable((id?: string) => {
    window.clearTimeout(hover.current);
    queue.point();
    if (enabled && id && canPredict())
      hover.current = window.setTimeout(() => queue.point(id), 40);
  });
  useEffect(() => {
    if (!enabled || !rows[index]) return;
    const run = () => {
      if (!canPredict()) {
        queue.clear();
        return;
      }
      const step = direction.current;
      const ids = new Set<string>();
      const add = (m?: Message) => {
        if (m && ids.size < 3) ids.add(m.id);
      };
      if (!reading) add(rows[index]);
      add(rows[index + step]);
      for (let d = 1; d <= 12; d++) {
        const m = rows[index + step * d];
        if (!m) break;
        if (m.labels.includes("UNREAD")) {
          add(m);
          break;
        }
      }
      add(rows[index + step * 2]);
      add(rows[index - step]);
      queue.plan([...ids]);
    };
    const timer = window.setTimeout(run, 35);
    document.addEventListener("visibilitychange", run);
    return () => {
      document.removeEventListener("visibilitychange", run);
      window.clearTimeout(timer);
      window.clearTimeout(hover.current);
      queue.clear();
    };
  }, [queue, index, rows, reading, enabled]);
  return { direction, point };
}
