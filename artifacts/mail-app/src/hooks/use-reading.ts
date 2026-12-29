import { useSyncExternalStore } from "react";

const key = "shreemail.reading";
export const choices = {
  accent: ["Apricot", "Sage", "Blue", "Violet"],
  density: ["Relaxed", "Compact"],
  previews: ["Show", "Hide"],
  font: ["Serif", "Sans"],
  size: ["Standard", "Large", "Larger"],
  escape: ["Ask", "Always save as draft"],
} as const;
type Reading = { [K in keyof typeof choices]: (typeof choices)[K][number] };
function load(): Reading {
  const result: Reading = {
    accent: "Apricot",
    density: "Relaxed",
    previews: "Show",
    font: "Serif",
    size: "Standard",
    escape: "Ask",
  };
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
    for (const field of Object.keys(choices) as (keyof Reading)[]) {
      if ((choices[field] as readonly string[]).includes(stored?.[field]))
        Object.assign(result, { [field]: stored[field] });
    }
  } catch {
    /* Storage may be unavailable in a private window. */
  }
  return result;
}
let current = load();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useReading() {
  return useSyncExternalStore(subscribe, () => current);
}
export function setReading(patch: Partial<Reading>) {
  current = { ...current, ...patch };
  listeners.forEach((notify) => notify());
  try {
    const { escape, ...rest } = current;
    localStorage.setItem(
      key,
      JSON.stringify(escape === "Ask" ? rest : current),
    );
    return true;
  } catch {
    return false;
  }
}
export function useReadingAttributes() {
  const { accent, density, font, size, previews } = useReading();
  return {
    "data-accent": accent,
    "data-spacing": density,
    "data-face": font,
    "data-reading-size": size,
    "data-previews": previews,
  };
}
