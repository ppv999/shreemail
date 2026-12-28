import { useCallback, useRef } from "react";

/** A callback that keeps its identity, so memoised children can skip work. */
export function useStable<A extends unknown[], R>(run: (...args: A) => R) {
  const latest = useRef(run);
  latest.current = run;
  return useCallback((...args: A) => latest.current(...args), []);
}
