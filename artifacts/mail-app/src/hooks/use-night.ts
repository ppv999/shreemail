import { useEffect } from "react";

/** Colours a phone's status bar like `.night` while such a page is open. */
export function useNight() {
  useEffect(() => {
    const bar = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    const before = bar?.content;
    if (!bar || !before) return;
    bar.content = "#171717";
    return () => {
      bar.content = before;
    };
  }, []);
}
