// Both modifiers work; show the one printed on the user's keyboard.
export const modifier =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ? "⌘"
    : "Ctrl";

const mac = modifier === "⌘";
/** Goes before the number of an inbox. */
export const switchKey = mac ? "⌥" : "Alt";
export const switchKeys = mac ? "⌥ 1–5 or ⌃ 1–5" : "Alt 1–5";
/**
 * The number of the inbox somebody asks for, 0 for none. Option and a number
 * types a sign on a Mac, so in a field only Control counts there. Elsewhere
 * browsers use Control and a number for their own tabs.
 */
export function inboxNumber(e: KeyboardEvent) {
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
  if (!digit || e.repeat || e.metaKey || e.shiftKey || e.isComposing) return 0;
  // Without Num Lock those keys are arrows, and Alt with one goes back a page.
  if (e.code.startsWith("Numpad") && e.key !== digit) return 0;
  // Option on its own, never AltGr, which types signs on many keyboards.
  const field = (e.target as HTMLElement | null)?.closest?.(
    "input,textarea,select,[contenteditable]",
  );
  const alt = e.altKey && !e.ctrlKey && !field && !e.getModifierState?.("AltGraph");
  const control = mac && e.ctrlKey && !e.altKey;
  return alt || control ? Number(digit) : 0;
}
