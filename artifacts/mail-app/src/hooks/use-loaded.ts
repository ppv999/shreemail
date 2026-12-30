import { useEffect, useState } from "react";
import { useStable } from "@/lib/stable";

/**
 * Code that comes when it is first wanted, for a small piece of a screen:
 * undefined until it is here. When it does not come, `failed` closes the piece
 * and may say so, and wanting it again tries again. Whole screens use `part`.
 */
export function useLoaded<T>(
  load: () => Promise<T>,
  wanted: boolean,
  failed?: () => void,
) {
  const [loaded, setLoaded] = useState<T>();
  const fail = useStable(() => failed?.());
  const here = !!loaded;
  useEffect(() => {
    if (!wanted || here) return;
    let waiting = true;
    load().then(
      (all) => waiting && setLoaded(() => all),
      () => waiting && fail(),
    );
    return () => {
      waiting = false;
    };
  }, [load, wanted, here]);
  return loaded;
}
