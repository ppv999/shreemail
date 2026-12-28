import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  getMailPage,
  getGetMailPageQueryOptions,
  useGetMailPage,
  getGetMailPageQueryKey,
  useSendEmail,
  updateEmail,
  type Email,
  type EmailUpdate,
  type GetMailPageParams,
  type MailPage,
} from "@workspace/api-client-react";
import { mergePage, patchPage } from "@/lib/mail-pages";
import { canPredict } from "@/lib/read-queue";

export const inboxPrefetch = () =>
  getGetMailPageQueryOptions(
    { view: "inbox", category: "important" },
    { query: { staleTime: 15000 } },
  );
const lists = getGetMailPageQueryKey();
export function useMailbox(params: GetMailPageParams) {
  const client = useQueryClient();
  const key = getGetMailPageQueryKey(params);
  const identity = JSON.stringify(params);
  const append = useRef<string | null>(null);
  const list = useQuery({
    queryKey: key,
    enabled: params.view !== "all" || !!params.q,
    gcTime: 1800000,
    refetchInterval: 60000,
    queryFn: async ({ signal }) => {
      const cached = client.getQueryData<MailPage>(key);
      if (!cached) return getMailPage(params, { signal });
      const cursor = cached.cursor;
      if (cursor && append.current === identity) {
        const page = await getMailPage({ ...params, cursor }, { signal });
        if (!signal.aborted) append.current = null;
        return mergePage(cached, page, params, true);
      }
      let result = cached;
      let afterId: number | undefined;
      let watermark: string | undefined;
      do {
        const delta: MailPage = await getMailPage(
          { ...params, cursor, since: cached.sync, afterId },
          { signal },
        );
        watermark ??= delta.sync;
        result = mergePage(result, delta, params, false);
        afterId = delta.moreChanges;
      } while (afterId !== undefined);
      // Later delta pages may have raced edits to earlier IDs. Replay from the first cut.
      return { ...result, sync: watermark };
    },
  });
  const { refetch, isFetching, isError } = list;
  const cursor = list.data?.cursor;
  const loadMore = useCallback(() => {
    if (!cursor || isFetching || isError) return;
    append.current = identity;
    void refetch({ cancelRefetch: false });
  }, [cursor, isFetching, isError, identity, refetch]);
  // Immediate search hints come from already loaded non-trash previews only.
  const mail = useMemo(() => {
    if (params.view !== "all") return;
    const loaded = new Map<number, Email>();
    for (const [, page] of client.getQueriesData<MailPage>({
      queryKey: lists,
    })) {
      for (const row of page?.rows ?? [])
        if (row.folder !== "trash") loaded.set(row.id, row);
    }
    return [...loaded.values()].sort(
      (a, b) =>
        Date.parse(b.receivedAt) - Date.parse(a.receivedAt) || b.id - a.id,
    );
  }, [client, params.view]);
  // Lists worth having before they are asked for: the other half of the inbox
  // once this one is up, and any folder the reader is reaching for.
  // A list already held is left alone: opening it fetches only what changed.
  const warm = useCallback(
    (next: GetMailPageParams) => {
      if (client.getQueryData(getGetMailPageQueryKey(next))) return;
      void client.prefetchQuery(
        getGetMailPageQueryOptions(next, { query: { gcTime: 1800000 } }),
      );
    },
    [client],
  );
  const ready = !!list.data;
  useEffect(() => {
    if (!ready || params.view !== "inbox" || !canPredict()) return;
    const timer = window.setTimeout(() => {
      for (const category of ["important", "other"] as const)
        if (category !== params.category) warm({ view: "inbox", category });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [ready, params.view, params.category, warm]);
  return {
    mail,
    warm,
    data: list.data?.rows,
    summary: list.data?.summary,
    total: list.data?.total ?? 0,
    hasMore: !!cursor,
    loadMore,
    isError,
    refetch,
    identity,
  };
}

export function useSend() {
  const client = useQueryClient();
  return useSendEmail({
    mutation: {
      onSuccess: () => void client.invalidateQueries({ queryKey: lists }),
    },
  });
}

type ActivityPosition = { preview: Email; following: Set<number> };

// Serialize per message. Reconcile a failed write against the same watermark.
export function useApply() {
  const client = useQueryClient();
  const queues = useRef(new Map<number, Promise<Email>>());
  const reconcile = useRef(false);
  // Undo is a separate write, potentially after Trash has saved. Keep the
  // removed previews scoped to the lifetime of each cached sidebar query.
  const removed = useRef(
    new WeakMap<readonly unknown[], Map<number, ActivityPosition>>(),
  );
  return useCallback(
    async (email: Email, patch: EmailUpdate) => {
      const paint = (before: Email, after: Email) => {
        void client.cancelQueries({
          queryKey: lists,
          fetchStatus: "fetching",
          predicate: (q) => q.state.data !== undefined,
        });
        for (const [key, page] of client.getQueriesData<MailPage>({
          queryKey: lists,
        })) {
          const params = key[1] as GetMailPageParams;
          if (!page || !params) continue;
          if (params.context) {
            const index = page.rows.findIndex((row) => row.id === after.id);
            const rows = page.rows.slice();
            const positions = removed.current.get(key);
            if (index >= 0) {
              if (after.folder === "trash") {
                const hidden = positions ?? new Map<number, ActivityPosition>();
                const following = new Set(
                  rows.slice(index + 1).map((row) => row.id),
                );
                // Bulk Trash can remove later neighbours first.
                for (const [id, position] of hidden) {
                  if (!position.following.has(after.id)) following.add(id);
                }
                hidden.set(after.id, { preview: rows[index], following });
                removed.current.set(key, hidden);
                rows.splice(index, 1);
              } else {
                rows[index] = after;
              }
            } else {
              if (before.folder !== "trash" || after.folder === "trash")
                continue;
              const prior = positions?.get(after.id);
              if (!prior) continue;
              // Anchor to the next surviving row, so concurrent edits to
              // neighbouring messages are neither reverted nor duplicated.
              const next = rows.findIndex((row) => prior.following.has(row.id));
              rows.splice(next < 0 ? rows.length : next, 0, prior.preview);
            }
            if (after.folder !== "trash") positions?.delete(after.id);
            client.setQueryData(key, { ...page, rows });
          } else
            client.setQueryData(key, patchPage(page, params, before, after));
        }
      };
      const optimistic = { ...email, ...patch };
      paint(email, optimistic);
      const previous = queues.current.get(email.id);
      const request = Promise.resolve(previous)
        .catch(() => undefined)
        .then(() => updateEmail(email.id, patch));
      queues.current.set(email.id, request);
      try {
        const saved = await request;
        if (queues.current.get(email.id) === request) paint(optimistic, saved);
        return true;
      } catch {
        reconcile.current = true;
        if (queues.current.get(email.id) === request) paint(optimistic, email);
        return false;
      } finally {
        if (queues.current.get(email.id) === request)
          queues.current.delete(email.id);
        if (!queues.current.size && reconcile.current) {
          reconcile.current = false;
          void client.invalidateQueries({ queryKey: lists });
        }
      }
    },
    [client],
  );
}

// Sidebar data is independent of the visible split. Don't issue a query for
// every keystroke while the user is travelling through the list.
export function useActivity(address: string, ids: number[]) {
  const context = JSON.stringify({ address, ids });
  const [settled, setSettled] = useState(context);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(context), 150);
    return () => clearTimeout(timer);
  }, [context]);
  return useGetMailPage(
    { view: "all", context: settled },
    {
      query: {
        gcTime: 60000,
        refetchInterval: 60000,
        // Keep the panel filled while the next person's mail arrives.
        placeholderData: keepPreviousData,
      },
    },
  );
}
export function useMailFrom(address: string) {
  return (
    useGetMailPage({
      view: "all",
      context: JSON.stringify({ address, ids: [], fromOnly: true }),
    }).data?.rows ?? []
  );
}
