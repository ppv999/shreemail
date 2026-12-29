/**
 * Keeps the app's files in the browser of somebody who signed in (src/sw.js),
 * once the page has nothing better to do.
 */
export function keepApp() {
  if (!import.meta.env.VITE_KEEP_APP || !("serviceWorker" in navigator)) return;
  const start = () =>
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" })
      // A private window can refuse. The app then opens as it always did.
      .catch(() => {});
  const timer = setTimeout(start, 5000);
  return () => clearTimeout(timer);
}
