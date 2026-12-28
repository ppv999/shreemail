import { useCallback, useEffect, useRef, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getGetEmailQueryOptions,
  type Email,
} from "@workspace/api-client-react";
import { canPredict, createReadQueue } from "@/lib/read-queue";
import { predict } from "@/lib/prediction";

const options = (id: number) =>
  getGetEmailQueryOptions(id, {
    query: { staleTime: 300000, gcTime: 300000, retry: false },
  });
export function useReadAhead(rows: Email[], index: number, opened?: Email) {
  const client = useQueryClient();
  const direction = useRef<1 | -1>(1);
  const hover = useRef<number | undefined>(undefined);
  const full = useQuery({
    ...options(opened?.id ?? -1),
    enabled: !!opened?.truncated,
  });
  const queue = useMemo(
    () =>
      createReadQueue<number>((id) => {
        const query = options(id);
        const status = client.getQueryState(query.queryKey);
        if (
          status?.status === "error" ||
          status?.fetchStatus === "fetching" ||
          (status?.dataUpdatedAt && Date.now() - status.dataUpdatedAt < 300000)
        )
          return;
        return client.prefetchQuery(query);
      }),
    [client],
  );
  useEffect(() => {
    const run = () =>
      queue.plan(predict(rows, index, direction.current).map((e) => e.id));
    const resume = () => {
      if (canPredict()) run();
      else queue.clear();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    const ticket = window.requestIdleCallback?.(run, { timeout: 50 });
    const timer = ticket === undefined ? window.setTimeout(run, 16) : undefined;
    return () => {
      if (ticket !== undefined) window.cancelIdleCallback(ticket);
      window.clearTimeout(timer);
      window.clearTimeout(hover.current);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      queue.clear();
    };
  }, [rows, index, queue]);
  const anticipate = useCallback(
    (email?: Email) => {
      window.clearTimeout(hover.current);
      queue.point();
      if (email?.truncated)
        hover.current = window.setTimeout(() => queue.point(email.id), 40);
    },
    [queue],
  );

  // Flags and receipt state always come from the current list, not an older prefetch.
  const message = !opened?.truncated
    ? opened
    : full.data
      ? { ...opened, body: full.data.body, truncated: false }
      : undefined;
  return {
    direction,
    anticipate,
    message,
    error: full.isError,
    retry: full.refetch,
  };
}
