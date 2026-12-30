import { syncTrays } from "@workspace/api-client-react";
import {
  cleanTrays,
  saveable,
  type ResolvedTray,
  type TrayState,
} from "./tray-rule";
import { loadTrays, persist, subscribe } from "./trays";

// The server keeps the trays too, so that they are the same in every browser
// and an assistant can change them. What is in this browser shows at once. This
// file, loaded after the mail, brings the two together.

const KEY = "shreemail.trays-synced:";
/** What this browser and the server last agreed on. */
type Agreed = { mailbox: string; version: number; state: TrayState };
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const sameState = (a: TrayState, b: TrayState) =>
  same(saveable(a), saveable(b));

// For a browser that did not keep it. What it kept before is out of date then.
const held = new Map<string, Agreed>();

function agreed(address: string): Agreed | undefined {
  const last = held.get(address);
  if (last) return last;
  try {
    const kept = JSON.parse(localStorage.getItem(KEY + address)!);
    return { ...kept, state: cleanTrays(kept.saved) };
  } catch {
    return undefined;
  }
}
function agree(address: string, now: Agreed) {
  const { mailbox, version, state } = now;
  held.delete(address);
  try {
    localStorage.setItem(
      KEY + address,
      JSON.stringify({ mailbox, version, saved: saveable(state) }),
    );
  } catch {
    held.set(address, now);
  }
}

/**
 * Changes made on both sides since `base`. A tray changed on both is kept as it
 * is here. One that was deleted on one side and changed on the other stays.
 */
export function merge(
  base: TrayState,
  mine: TrayState,
  theirs: TrayState,
): TrayState {
  if (sameState(mine, base)) return theirs;
  if (sameState(theirs, base)) return mine;
  const find = (state: TrayState, id: string) =>
    state.trays.find((tray) => tray.id === id);
  const order = (state: TrayState) => state.trays.map(({ id }) => id);
  const [first, second] = same(order(mine), order(base))
    ? [theirs, mine]
    : [mine, theirs];
  const trays = [...new Set([...order(first), ...order(second)])].flatMap(
    (id): ResolvedTray[] => {
      const [was, here, there] = [base, mine, theirs].map((s) => find(s, id));
      const kept = same(here, was)
        ? there
        : (here ?? (same(there, was) ? undefined : there));
      return kept ? [kept] : [];
    },
  );
  return cleanTrays({
    showIcon: mine.showIcon === base.showIcon ? theirs.showIcon : mine.showIcon,
    trays,
  });
}

/**
 * Both sides when there is nothing they agreed on: the first time in this
 * browser, or after the mailbox was linked anew. What the server has counts, and
 * what only this browser has comes after it.
 */
export function join(mine: TrayState, theirs: TrayState): TrayState {
  const only = mine.trays.filter(
    (here) =>
      !theirs.trays.some(
        (there) =>
          there.id === here.id ||
          (there.name === here.name && there.rule === here.rule),
      ),
  );
  return cleanTrays({ ...theirs, trays: [...theirs.trays, ...only] });
}

/** Brings both sides together, unless this inbox is no longer on screen. */
async function bring(address: string, here: () => boolean) {
  for (let tries = 0; tries < 4; tries++) {
    const found = await syncTrays({ address });
    if (!here()) return;
    const theirs = cleanTrays(found.saved);
    const last = agreed(address);
    const mine = loadTrays(address);
    const next = !found.version
      ? mine
      : last?.mailbox === found.mailbox && last.version <= found.version
        ? merge(last.state, mine, theirs)
        : join(mine, theirs);
    const { mailbox } = found;
    let { version } = found;
    if (!sameState(next, theirs)) {
      try {
        const saved = await syncTrays({
          address,
          version,
          saved: saveable(next),
        });
        version = saved.version;
      } catch (error) {
        // Changed there in the meantime: start again from that.
        if ((error as { status?: number }).status === 409) continue;
        throw error;
      }
      if (!here()) return;
    }
    agree(address, { mailbox, version, state: next });
    // Somebody can have changed a tray here while the server was answering. That
    // change goes on top of what came from there, and up on the next round.
    const now = loadTrays(address);
    const both = merge(mine, now, next);
    if (!sameState(both, now)) persist(address, both);
    if (sameState(both, next)) return;
  }
}

/** Tabs of one browser share what they keep, so they take turns. */
async function inTurn(name: string, job: () => Promise<void>) {
  try {
    await navigator.locks.request(name, job);
  } catch (error) {
    // No locks in an old browser, or where storage is blocked. Nothing is
    // shared there either.
    if (navigator.locks && (error as Error).name !== "SecurityError")
      throw error;
    await job();
  }
}

/** Keeps the trays of the open inbox in step until the answer is called. */
export function keepTrays(address: string) {
  let open = true,
    running = false,
    again = false;
  let timer: number | undefined;
  async function run() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    do {
      again = false;
      try {
        await inTurn(KEY + address, () => bring(address, () => open));
      } catch {
        // Offline, or the session has ended. The next look tries again.
      }
    } while (again && open);
    running = false;
  }
  const soon = (wait: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(run, wait);
  };
  const look = () => {
    if (!document.hidden) soon(200);
  };
  const changed = () => {
    const last = agreed(address);
    if (!last || !sameState(loadTrays(address), last.state)) soon(500);
  };
  const stop = subscribe(changed);
  window.addEventListener("focus", look);
  window.addEventListener("online", look);
  document.addEventListener("visibilitychange", look);
  void run();
  return () => {
    open = false;
    window.clearTimeout(timer);
    stop();
    window.removeEventListener("focus", look);
    window.removeEventListener("online", look);
    document.removeEventListener("visibilitychange", look);
  };
}
