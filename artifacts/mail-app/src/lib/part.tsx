import { lazy, type ComponentType } from "react";
import { isHeld } from "./unsent";

const mark = "swift.reloaded";
/** Whether to start the page again by itself: at most once a minute. */
function mayReload() {
  if (!navigator.onLine || isHeld()) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(mark)) < 60_000)
      return false;
    sessionStorage.setItem(mark, String(Date.now()));
    return true;
  } catch {
    // Without a note of the last time it might never stop.
    return false;
  }
}

/**
 * A screen whose code comes when it is first opened. A new release removes the
 * old files, so a page from before it has to start again to find them.
 */
export function part<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
) {
  return lazy(() =>
    load().catch((): Promise<{ default: ComponentType<P> }> => {
      if (!mayReload()) return Promise.resolve({ default: Missing });
      window.location.reload();
      // The loading screen stays until the new page takes over.
      return new Promise(() => {});
    }),
  );
}

function Missing({ active = true }: { active?: boolean }) {
  if (!active) return null;
  return (
    <main
      role="alert"
      className="grid h-dvh place-content-center justify-items-center p-5 text-center"
    >
      <p>This part of Swift Mail did not load.</p>
      <button
        className="btn-line mt-4"
        onClick={() => window.location.reload()}
      >
        Try again
      </button>
    </main>
  );
}
