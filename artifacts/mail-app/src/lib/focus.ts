import type { MouseEvent } from "react";

/**
 * After a click the keyboard belongs to the mail again, or the next Space would
 * press the same button for another message. Whoever tabbed to it stays there.
 */
export function letGo(e: MouseEvent) {
  const focused = document.activeElement;
  if (e.detail && focused instanceof HTMLButtonElement) focused.blur();
}
