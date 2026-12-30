import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Gmail } from "./client";
import type { Message } from "./message";
import { unnamed } from "./people";

/**
 * Names for addresses the person writes to. Most are known from mail already
 * here. For the rest, the newest message from that address has it.
 */
export function useNames(api: Gmail, rows: Message[], may: boolean) {
  const [learned, note] = useReducer((n: number) => n + 1, 0);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!may || !api.room()) return;
    const missing = [
      ...new Set(rows.slice(0, 50).flatMap((m) => unnamed(m, api.nameOf))),
    ]
      .filter((address) => !asked.current.has(address))
      .slice(0, 8);
    if (!missing.length) return;
    missing.forEach((address) => asked.current.add(address));
    api
      .find(
        missing.map((address) => `from:${address}`),
        1,
      )
      .then(note, () => {
        // Without an answer the part before the @ stays.
      });
  }, [api, rows, may, learned]);
  // A new function when there are new names, so the rows are drawn again.
  return useCallback((address: string) => api.nameOf(address), [api, learned]);
}
