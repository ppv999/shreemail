import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useStable } from "@/lib/stable";
import { NotNow, type Gmail } from "./client";
import type { Message } from "./message";
import { matchesWords, searchWords } from "./search-words";
import { matchesTrayMessage, staysInTray } from "./tray-rule";
import type { TrayView } from "./trays";

export const folders = {
  Inbox: "in:inbox",
  Starred: "is:starred",
  Drafts: "in:drafts",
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
  if (folder === "Drafts") return has("DRAFT");
  if (folder === "Archived")
    return !has("INBOX") && !has("SENT") && !has("DRAFT");
  return has(
    folder === "Inbox" ? "INBOX" : folder === "Starred" ? "STARRED" : "SENT",
  );
}

/** `of` is the folder or search these messages came from. */
type Shown = { of?: string; all: Message[]; next?: string };
const nothing: Shown = { all: [] };
/** Adds what comes next. A message kept from before goes to its place in it. */
function append(old: Shown, rows: Message[]): Shown {
  const ids = new Set(rows.map((m) => m.id));
  return { ...old, all: old.all.filter((m) => !ids.has(m.id)).concat(rows) };
}
/**
 * Puts a fresh first page over the old one and keeps older pages below it,
 * unless these are to be read anew as well.
 */
function refreshed(
  old: Shown,
  { rows, next }: { rows: Message[]; next?: string },
  anew: boolean,
  open?: string,
): Shown {
  const ids = new Set(rows.map((m) => m.id));
  const end = rows.at(-1)?.date ?? 0;
  const gone = old.all.filter((m) => !ids.has(m.id));
  // Without a common message there may be a gap, so start again from here.
  const below =
    !anew && next && gone.length < old.all.length
      ? gone.filter((m) => m.date <= end)
      : [];
  const all = rows.concat(below);
  // The message being read stays, wherever it went.
  const reading = gone.find((m) => m.id === open && !below.includes(m));
  if (reading) {
    const at = all.findIndex((m) => m.date < reading.date);
    all.splice(at < 0 ? all.length : at, 0, reading);
  }
  return { of: old.of, all, next: below.length ? old.next : next };
}
/**
 * Gmail finds whole words only. Messages already here also match the start of
 * a word, so they show from the first letter on and stay beside its answer.
 */
function withKnown(api: Gmail, words: string[], shown: Shown): Shown {
  if (!words.length) return shown;
  const ids = new Set(shown.all.map((m) => m.id));
  const known = api.knownMatching(
    (m) => !ids.has(m.id) && matchesWords(words, m),
  );
  // An older page can also belong above some that were here before it.
  const all = shown.all.length
    ? shown.all.concat(known).sort((a, b) => b.date - a.date)
    : known;
  return { ...shown, all };
}
/** Whether a message already here belongs to this tab, and to none before it. */
const fitsHere = ({ tree, before }: TrayView, m: Message) =>
  (tree ? matchesTrayMessage(tree, m, "preview") : belongs("Inbox", m.labels)) &&
  !before.some((other) => matchesTrayMessage(other, m, "preview"));
const explain = (error: unknown) =>
  error instanceof Error ? error.message : "Gmail request failed.";

/** One folder or search, kept up to date while the page is open. */
export function useGmailList(
  api: Gmail,
  folder: Folder,
  query: string,
  /** The query is still being typed. */
  typing: boolean,
  open: string | undefined,
  active: boolean,
  /** The tab above the Inbox, when there are trays. */
  tray?: TrayView | null,
) {
  const [shown, setShown] = useState(nothing);
  const [busy, setBusy] = useState<"" | "list" | "older" | "refresh">("list");
  const [error, setError] = useState("");
  const [held, setHeld] = useState(false);
  const [stamp, restamp] = useReducer((n: number) => n + 1, 0);
  const generation = useRef(0);
  const inflight = useRef<AbortController | null>(null);
  const reading = useRef(open);
  reading.current = open;
  // Ends the wait for the next letter.
  const entered = useRef<() => void>(undefined);
  // Whether the problem on screen may pass by itself.
  const passing = useRef(false);
  // Gmail no longer said what changed, so everything has to be read again.
  const anew = useRef(false);
  // The rows on screen are a guess: they all give way to what Gmail answers.
  const provisional = useRef(false);
  const activeTray = !query && folder === "Inbox" ? (tray ?? null) : null;
  const words = useMemo(() => searchWords(query), [query]);
  const search = query || (activeTray ? activeTray.query : folders[folder]);

  async function load(how: "list" | "older" | "refresh" | "quiet") {
    const ticket = ++generation.current;
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    const token = how === "older" ? shown.next : undefined;
    let receiving = true;
    setHeld(false);
    const live = () =>
      receiving &&
      ticket === generation.current &&
      !controller.signal.aborted;
    if (how !== "quiet") {
      setBusy(how);
      setError("");
    }
    let empty = how === "older";
    if (how === "list") {
      const last = api.recall(search);
      if (last) {
        empty = false;
        provisional.current = last.unsure;
        const { rows: all, next } = last;
        setShown(withKnown(api, words, { of: search, all, next }));
      } else if (activeTray) {
        // Show already-known INBOX messages that match this tray immediately while Gmail answers.
        const knownRows = api.knownMatching((m) =>
          fitsHere(activeTray, m),
        );
        provisional.current = knownRows.length > 0;
        empty = !provisional.current;
        setShown({ of: search, all: knownRows });
      } else if (words.length) {
        const found = withKnown(api, words, { of: search, all: [] });
        provisional.current = found.all.length > 0;
        empty = !provisional.current;
        setShown(found);
      } else {
        empty = true;
        provisional.current = false;
        setShown({ of: search, all: [] });
      }
    }
    try {
      if (how === "list" && typing) {
        // A page of new messages costs up to a sixth of what Gmail allows in a
        // minute. So a letter or two, or a lot of searching, waits for Enter.
        const wait = query.length < 3 || !api.room();
        if (wait) {
          setHeld(true);
          setBusy("");
        }
        await new Promise<void>((done) => {
          const timer = wait ? undefined : window.setTimeout(done, 300);
          entered.current = done;
          controller.signal.addEventListener("abort", () => {
            window.clearTimeout(timer);
            done();
          });
        });
        if (!live()) return;
        setHeld(false);
        setBusy(how);
      }
      if (how === "refresh" || how === "quiet") {
        const changed = await api.sync();
        // Noted even when another load has overtaken this one.
        if (changed === "all") anew.current = true;
        if (!live()) return;
        if (changed) restamp();
        // A list that could not be read last time is asked for again.
        else if (how === "quiet" && api.fresh(search)) {
          // Gmail answers, so older mail that did not come can be tried again.
          if (passing.current) setError("");
          return;
        }
      }
      const result = await api.list(
        search,
        token,
        (batch) => {
          if (empty && live()) setShown((old) => append(old, batch));
        },
        live,
        controller.signal,
        !query && folder === "Inbox" && !activeTray?.tree,
      );
      if (!live()) return;
      setError("");
      if (how === "older")
        setShown((old) =>
          withKnown(api, words, {
            ...append(old, result.rows),
            next: result.next,
          }),
        );
      else {
        const all = anew.current || provisional.current;
        anew.current = provisional.current = false;
        setShown((old) =>
          withKnown(
            api,
            words,
            refreshed(old, result, all, reading.current),
          ),
        );
      }
    } catch (e) {
      // The next quiet check tries again by itself.
      if (live() && how !== "quiet") {
        passing.current = e instanceof NotNow;
        setError(explain(e));
      }
    } finally {
      receiving = false;
      if (inflight.current === controller) inflight.current = null;
      if (ticket === generation.current) setBusy("");
    }
  }
  const run = useStable(load);
  useEffect(() => {
    if (!typing) entered.current?.();
  }, [typing]);
  useEffect(() => {
    void run("list");
    return () => {
      generation.current++;
      inflight.current?.abort();
      inflight.current = null;
    };
  }, [api, search, run]);

  const checked = useRef(Date.now());
  const check = useStable(() => {
    if (
      busy ||
      held ||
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

  const returned = useMemo(
    () => new Map(shown.all.map((m) => [m.id, m])),
    [shown],
  );
  const stays = useMemo(
    () => (now: Message, base?: Message) =>
      !!query ||
      (activeTray?.tree
        ? staysInTray(
            activeTray.tree,
            base ?? returned.get(now.id) ?? now,
            now,
          )
        : belongs(folder, now.labels)),
    [query, activeTray, folder, returned],
  );
  const last = useRef<Message[]>([]);
  const rows = useMemo(() => {
    const now = shown.all
      .map((base) => ({ base, current: api.current(base) }))
      .filter(({ base, current }) => current.id === open || stays(current, base))
      .map(({ current }) => current);
    // The same messages keep the same list, so nothing below draws again.
    return now.length === last.current.length &&
      now.every((m, i) => m === last.current[i])
      ? last.current
      : now;
  }, [api, shown, stamp, open, stays]);
  last.current = rows;

  return {
    rows,
    /** Whether a message still belongs in this folder or tray. */
    stays,
    /** The rows are those of this folder, not of the one before it. */
    settled: shown.of === search,
    busy,
    /** Gmail is asked only once the person presses Enter. */
    held,
    error,
    more: !held && !!shown.next,
    refresh: useStable(() => {
      api.invalidateLists();
      return run("refresh");
    }),
    older: useStable(() => {
      if (shown.next && !busy && !held) void run("older");
    }),
    /** Shows a change made to a message, or its undoing. */
    restamp,
  };
}
