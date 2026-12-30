import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import type { Gmail } from "./client";
import type { Message } from "./message";
import { unnamed } from "./people";

/** Addresses asked about at once, and how often for one folder or search. */
const some = 8;
const mostRounds = 3;

/**
 * Names for addresses the person writes to. Most are known from mail already
 * here. For the rest, the newest message from that address has it.
 */
export function useNames(
  api: Gmail,
  view: string,
  rows: Message[],
  may: boolean,
) {
  const [learned, note] = useReducer((n: number) => n + 1, 0);
  const asked = useMemo(() => new Set<string>(), [api]);
  const looking = useRef<AbortController>(undefined);
  const rounds = useRef(0);
  useEffect(() => {
    rounds.current = 0;
    return () => {
      looking.current?.abort();
      looking.current = undefined;
    };
  }, [api, view]);
  useEffect(() => {
    if (!may || looking.current || rounds.current >= mostRounds) return;
    if (!api.room()) return;
    const missing = [
      ...new Set(rows.slice(0, 50).flatMap((m) => unnamed(m, api.nameOf))),
    ]
      .filter((address) => !asked.has(address))
      .slice(0, some);
    if (!missing.length) return;
    rounds.current++;
    missing.forEach((address) => asked.add(address));
    const stop = (looking.current = new AbortController());
    api
      .find(
        missing.map((address) => `from:${address}`),
        1,
        stop.signal,
      )
      .then(
        () => !stop.signal.aborted,
        () => false,
      )
      .then((answered) => {
        if (looking.current === stop) looking.current = undefined;
        if (answered) note();
        // The name made of the address stays, until this list opens again.
        else missing.forEach((address) => asked.delete(address));
      });
  }, [api, rows, may, learned]);
  // A new function when there are new names, so the rows are drawn again.
  return useCallback((address: string) => api.nameOf(address), [api, learned]);
}
