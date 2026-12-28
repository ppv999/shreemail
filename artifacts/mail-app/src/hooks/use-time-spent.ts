import { useEffect } from "react";
import { addTime } from "@workspace/api-client-react";

const step = 5; // seconds

/**
 * Counts the time somebody uses the app and tells the server, for the admin
 * page. It counts while the page is visible and was touched in the last two
 * minutes.
 */
export function useTimeSpent(person?: string) {
  useEffect(() => {
    if (!person) return;
    let seconds = 0,
      due = 10,
      touched = Date.now();
    function send() {
      const spent = seconds;
      if (!spent) return;
      seconds = 0;
      due = 60;
      // Goes out even when the page is closing.
      addTime({ seconds: spent }, { keepalive: true }).catch(() => {
        seconds = Math.min(600, seconds + spent);
      });
    }
    const touch = () => void (touched = Date.now());
    const hide = () => document.visibilityState === "hidden" && send();
    const timer = setInterval(() => {
      if (
        document.visibilityState === "hidden" ||
        Date.now() - touched > 120_000
      )
        return;
      seconds = Math.min(600, seconds + step);
      if (seconds >= due) send();
    }, step * 1000);
    const signs = ["pointerdown", "pointermove", "keydown", "scroll"];
    for (const sign of signs)
      window.addEventListener(sign, touch, { passive: true, capture: true });
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearInterval(timer);
      for (const sign of signs)
        window.removeEventListener(sign, touch, { capture: true });
      document.removeEventListener("visibilitychange", hide);
    };
  }, [person]);
}
