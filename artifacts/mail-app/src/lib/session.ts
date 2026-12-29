import { useSyncExternalStore } from "react";
import { setSession, signOut } from "@workspace/api-client-react";
import { early } from "./early";
import { dropInbox, keptInbox } from "./kept";
import { forget } from "./linked";
import { forgetMailboxes, knownMailboxes } from "./mailboxes";
import { isHeld, whenHeld } from "./unsent";

// The server keeps who is signed in, behind a cookie no script can read. Beside
// it, it sets one that only names the person, so their screens are drawn at
// once. It opens nothing. Over HTTPS its name begins with __Host-, and browsers
// let nobody but this site set such a cookie.
const named =
  location.protocol === "https:"
    ? /(?:^|; )__Host-person=(\d+)/
    : /(?:^|; )person=(\d+)/;
const cookie = () => named.exec(document.cookie)?.[1];

let person = cookie();
let over = false;
let leaving = false;
const listeners = new Set<() => void>();
function listen(tell: () => void) {
  listeners.add(tell);
  return () => void listeners.delete(tell);
}
/** Whose screens this page shows. */
export const usePerson = () => useSyncExternalStore(listen, () => person);
/** Their session has ended, and only something unsent keeps their screens. */
export const useOver = () => useSyncExternalStore(listen, () => over);

/** The cookie changes behind this page when a session ends or another begins. */
function check() {
  if (leaving) return;
  const now = cookie();
  if (now !== person) {
    dropInbox();
    forgetMailboxes();
  }
  over = now !== person && isHeld();
  if (!over) {
    if (person && person !== now) forgetVisits(person);
    person = now;
  }
  listeners.forEach((tell) => tell());
}
setSession({
  current: () => cookie() === person,
  ended: check,
  asked: (url) => early(url, person),
});
whenHeld(check);
// Takes out what is kept for somebody who is no longer signed in here.
keptInbox(person);
knownMailboxes(person);
/** Whether this browser is still signed in as this person. */
export const isHere = (owner: string) => !leaving && cookie() === owner;
// Another tab signed out or in, or this one was asleep meanwhile.
window.addEventListener("storage", check);
document.addEventListener("visibilitychange", check);
window.addEventListener("pageshow", () => {
  leaving = false;
  check();
});

/** Nobody is signed in any more: tells the other tabs, and starts afresh. */
export function start() {
  leaving = true;
  forget();
  try {
    localStorage.setItem("shreemail.out", String(Date.now()));
  } catch {
    /* Storage may be blocked. */
  }
  window.location.replace(import.meta.env.BASE_URL);
}
/** Every tab keeps its own list of the messages opened in it. */
function forgetVisits(owner: string) {
  try {
    sessionStorage.removeItem("shreemail.visits:" + owner);
  } catch {
    /* Storage may be blocked. */
  }
}
/** Takes out of this browser what it keeps of one person's trial inbox. */
export function forgetTrial(owner: string) {
  forgetVisits(owner);
  try {
    localStorage.removeItem("shreemail.vip:" + owner);
  } catch {
    /* Storage may be blocked. */
  }
}
export async function leave(everywhere = false) {
  try {
    await signOut({ everywhere });
  } catch (error) {
    // Signed out already.
    if ((error as { status?: number }).status !== 401) throw error;
  }
  start();
}
