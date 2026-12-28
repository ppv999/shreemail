import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useStable } from "@/lib/stable";
import type { Gmail, Message } from "./client";

export const folders = {
  Inbox: "in:inbox",
  Starred: "is:starred",
  Sent: "in:sent",
  Archived: "-in:inbox -in:sent -in:drafts",
  Trash: "in:trash",
};
export type Folder = keyof typeof folders;
/** A message leaves its folder the moment its labels say so. */
export function belongs(folder: Folder, labels: string[]) {
  const has = (label: string) => labels.includes(label);
  if (folder === "Trash") return has("TRASH");
  if (has("TRASH") || has("SPAM")) return false;
  if (folder === "Archived") return !has("INBOX");
  return has(
    folder === "Inbox" ? "INBOX" : folder === "Starred" ? "STARRED" : "SENT",
  );
}

type Shown = { all: Message[]; next?: string };
const nothing: Shown = { all: [] };
function append(old: Shown, rows: Message[]): Shown {
  const ids = new Set(old.all.map((m) => m.id));
  const added = rows.filter((m) => !ids.has(m.id));
  return added.length ? { ...old, all: old.all.concat(added) } : old;
}
/** Puts a fresh first page over the old one and keeps older pages below it. */
function refreshed(old: Shown, rows: Message[], next?: string, open?: string) {
  const ids = new Set(rows.map((m) => m.id));
  const end = rows.at(-1)?.date ?? 0;
  const gone = old.all.filter((m) => !ids.has(m.id));
  // Without a common message there may be a gap, so start again from here.
  const below =
    next && gone.length < old.all.length
      ? gone.filter((m) => m.date <= end)
      : [];
  const all = rows.concat(below);
  // The message being read stays, wherever it went.
  const reading = gone.find((m) => m.id === open && !below.includes(m));
  if (reading) {
    const at = all.findIndex((m) => m.date < reading.date);
    all.splice(at < 0 ? all.length : at, 0, reading);
  }
  return { all, next: below.length ? old.next : next };
}
const explain = (error: unknown) =>
  error instanceof Error ? error.message : "Gmail request failed.";

/** One folder or search, kept up to date while the page is open. */
export function useGmailList(
  api: Gmail,
  folder: Folder,
  query: string,
  open: string | undefined,
  active: boolean,
) {
  const [shown, setShown] = useState(nothing);
  const [busy, setBusy] = useState<"" | "list" | "older" | "refresh">("list");
  const [error, setError] = useState("");
  const [stamp, restamp] = useReducer((n: number) => n + 1, 0);
  const generation = useRef(0);
  const reading = useRef(open);
  reading.current = open;
  const search = query || folders[folder];

  async function load(how: "list" | "older" | "refresh" | "quiet") {
    const ticket = ++generation.current;
    const token = how === "older" ? shown.next : undefined;
    let receiving = true;
    const live = () => receiving && ticket === generation.current;
    if (how !== "quiet") {
      setBusy(how);
      setError("");
    }
    let empty = how === "older";
    if (how === "list") {
      const last = api.recall(search);
      empty = !last;
      setShown(last ? { all: last.rows, next: last.next } : nothing);
    }
    try {
      if (how === "refresh" || how === "quiet") {
        const changed = await api.sync();
        if (!live()) return;
        if (changed) restamp();
        else if (how === "quiet") return;
      }
      const result = await api.list(
        search,
        token,
        (batch) => {
          if (empty && live()) setShown((old) => append(old, batch));
        },
        live,
      );
      if (!live()) return;
      setShown((old) =>
        how === "older"
          ? { ...append(old, result.rows), next: result.next }
          : refreshed(old, result.rows, result.next, reading.current),
      );
    } catch (e) {
      // The next quiet check tries again by itself.
      if (live() && how !== "quiet") setError(explain(e));
    } finally {
      receiving = false;
      if (ticket === generation.current) setBusy("");
    }
  }
  const run = useStable(load);
  useEffect(() => {
    void run("list");
    return () => {
      generation.current++;
    };
  }, [api, search, run]);

  const checked = useRef(Date.now());
  const check = useStable(() => {
    if (
      busy ||
      document.hidden ||
      !navigator.onLine ||
      Date.now() - checked.current < 10_000
    )
      return;
    checked.current = Date.now();
    void run("quiet");
  });
  useEffect(() => {
    if (!active) return;
    check();
    const timer = window.setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [active, check]);

  const last = useRef<Message[]>([]);
  const rows = useMemo(() => {
    const now = shown.all
      .map(api.current)
      .filter((m) => query || m.id === open || belongs(folder, m.labels));
    // The same messages keep the same list, so nothing below draws again.
    return now.length === last.current.length &&
      now.every((m, i) => m === last.current[i])
      ? last.current
      : now;
  }, [api, shown, stamp, folder, query, open]);
  last.current = rows;

  return {
    rows,
    busy,
    error,
    more: !!shown.next,
    refresh: useStable(() => {
      api.invalidateLists();
      void run("refresh");
    }),
    older: useStable(() => {
      if (shown.next && !busy) void run("older");
    }),
    /** Shows a change made to a message, or its undoing. */
    restamp,
  };
}
