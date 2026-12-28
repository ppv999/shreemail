import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Undo2 } from "lucide-react";

const delay = 10_000;
type Entry<T> = {
  id: number;
  value: T;
  deadline: number;
  state: "waiting" | "sending" | "cancelled" | "failed";
};

// Each send has its own deadline. Countdown rendering never drives delivery.
export function useOutbox<T>({
  deliver,
  restore,
  blocked = false,
}: {
  deliver: (value: T) => Promise<void>;
  restore: (value: T) => boolean;
  blocked?: boolean;
}) {
  const [entries, setEntries] = useState<Entry<T>[]>([]);
  const timers = useRef(new Map<number, number>());
  const next = useRef(0);
  const handlers = useRef({ deliver, restore });
  useLayoutEffect(() => {
    handlers.current = { deliver, restore };
  });
  const remove = (id: number) =>
    setEntries((all) => all.filter((item) => item.id !== id));
  const mark = (id: number, state: Entry<T>["state"]) =>
    setEntries((all) =>
      all.map((item) => (item.id === id ? { ...item, state } : item)),
    );
  useLayoutEffect(() => {
    const active = timers.current;
    if (blocked)
      setEntries((all) =>
        all.map((item) =>
          item.state === "waiting" ? { ...item, state: "cancelled" } : item,
        ),
      );
    return () => {
      active.forEach((timer) => window.clearTimeout(timer));
      active.clear();
    };
  }, [blocked]);
  useEffect(() => {
    if (!entries.length) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [entries.length]);
  function queue(value: T) {
    if (blocked) return;
    const id = ++next.current;
    const item: Entry<T> = {
      id,
      value,
      deadline: Date.now() + delay,
      state: "waiting",
    };
    setEntries((all) => [...all, item]);
    const timer = window.setTimeout(async () => {
      if (!timers.current.delete(id)) return;
      mark(id, "sending");
      try {
        await handlers.current.deliver(value);
        remove(id);
      } catch {
        mark(id, "failed");
      }
    }, delay);
    timers.current.set(id, timer);
  }
  function undo(item: Entry<T>) {
    if (item.state === "sending") return;
    if (item.state === "waiting") {
      const timer = timers.current.get(item.id);
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timers.current.delete(item.id);
      mark(item.id, "cancelled");
    }
    if (handlers.current.restore(item.value)) remove(item.id);
  }
  return { entries, queue, undo };
}

function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="tabular-nums">
      {Math.max(1, Math.ceil((deadline - now) / 1000))}s
    </span>
  );
}

export function SendBar<T>({
  outbox,
  label,
  trial = false,
  editing = false,
}: {
  outbox: ReturnType<typeof useOutbox<T>>;
  label: (value: T) => string;
  trial?: boolean;
  editing?: boolean;
}) {
  if (!outbox.entries.length) return null;
  return (
    <div
      className="pane-scroll max-h-[28dvh] shrink-0 border-t bg-popover text-popover-foreground"
      aria-label="Outbox"
      role="region"
    >
      {outbox.entries
        .slice()
        .reverse()
        .map((item) => {
          const waiting = item.state === "waiting";
          const sending = item.state === "sending";
          const failed = item.state === "failed";
          return (
            <div
              key={item.id}
              className="mx-auto flex min-h-14 max-w-3xl items-center gap-3 px-4 py-1 text-sm"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 font-semibold">
                  <span role={failed ? "alert" : "status"}>
                    {waiting
                      ? trial
                        ? "Saving to Sent in"
                        : "Sending in"
                      : sending
                        ? trial
                          ? "Saving…"
                          : "Sending…"
                        : failed
                          ? trial
                            ? "Save failed"
                            : "Check Sent before retrying"
                          : "Send cancelled"}
                  </span>
                  {waiting && <Countdown deadline={item.deadline} />}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {label(item.value)}
                </div>
              </div>
              {!sending && (
                <button
                  type="button"
                  className="btn-line shrink-0"
                  disabled={!waiting && editing}
                  onClick={() => outbox.undo(item)}
                >
                  {waiting ? (
                    <>
                      <Undo2 size={16} aria-hidden="true" />
                      Undo
                    </>
                  ) : (
                    "Edit draft"
                  )}
                </button>
              )}
            </div>
          );
        })}
    </div>
  );
}
