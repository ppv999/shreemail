import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  cleanTrays,
  NO_TRAYS,
  normalizeAccount,
  saveable,
  withoutTrays,
  type ResolvedTray,
  type RuleNode,
  type TrayState,
} from "./tray-rule";

export type { ResolvedTray };

/** One tab above the list. A message is in the first one that it fits. */
export type TrayView = {
  /** What it shows. The Inbox has no rule: it shows all the rest. */
  tree?: RuleNode;
  query: string;
  /** The rules of the trays that come before it. */
  before: RuleNode[];
};

const KEY_PREFIX = "shreemail.trays:";
export function traysStorageKey(address: string): string {
  const norm = normalizeAccount(address);
  return norm ? KEY_PREFIX + norm : "";
}

const cache = new Map<string, { raw: string | null; state: TrayState }>();
const listeners = new Set<() => void>();

function notify() {
  for (const fn of listeners) fn();
}

function readRaw(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadTrays(address: string): TrayState {
  const key = traysStorageKey(address);
  if (!key) return NO_TRAYS;
  const raw = readRaw(key);
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.state;
  let state: TrayState = NO_TRAYS;
  if (raw) {
    try {
      state = cleanTrays(JSON.parse(raw));
    } catch {
      state = NO_TRAYS;
    }
  }
  cache.set(key, { raw, state });
  return state;
}

/** Keeps the trays in this browser, and says whether that worked. */
export function persist(address: string, state: TrayState): boolean {
  const key = traysStorageKey(address);
  if (!key) return false;
  const serialized = JSON.stringify({ v: 1, ...saveable(state) });
  let saved = true;
  try {
    localStorage.setItem(key, serialized);
  } catch {
    saved = false;
  }
  cache.set(key, { raw: saved ? serialized : readRaw(key), state });
  notify();
  return saved;
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTrays(address: string) {
  const norm = normalizeAccount(address);
  const state = useSyncExternalStore(subscribe, () =>
    norm ? loadTrays(norm) : NO_TRAYS,
  );

  useEffect(() => {
    if (!norm) return;
    const key = traysStorageKey(norm);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) {
        cache.delete(key);
        notify();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [norm]);

  const { displayedTrays, rest } = useMemo(() => {
    const before: RuleNode[] = [];
    const displayedTrays = state.trays
      .filter((t) => t.displayed)
      .map((t) => {
        const view = {
          ...t,
          query: t.query + withoutTrays(before),
          before: [...before],
        };
        before.push(t.tree);
        return view;
      });
    const rest: TrayView | null = before.length
      ? { query: "in:inbox" + withoutTrays(before), before }
      : null;
    return { displayedTrays, rest };
  }, [state.trays]);

  return {
    trays: state.trays,
    displayedTrays,
    /** The Inbox beside them: what is in none of these trays. */
    rest,
    showIcon: state.showIcon,
  };
}

/**
 * Compares the trays with those on the server while the inbox is on screen.
 * The mail comes first: this starts once a list has settled.
 */
export function useTraysInStep(
  address: string,
  open: boolean,
  settled: boolean,
) {
  const [ready, setReady] = useState(settled);
  if (settled && !ready) setReady(true);
  const run = open && ready && !!address;
  useEffect(() => {
    if (!run) return;
    let over = false;
    let stop: (() => void) | undefined;
    void import("./sync-trays").then(
      ({ keepTrays }) => {
        if (!over) stop = keepTrays(normalizeAccount(address));
      },
      // Not loaded: the trays of this browser go on, and the next visit tries.
      () => {},
    );
    return () => {
      over = true;
      stop?.();
    };
  }, [run, address]);
}
