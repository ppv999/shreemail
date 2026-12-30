import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { Plus } from "lucide-react";
import type { GmailMailbox } from "@workspace/api-client-react";
import { letGo } from "@/lib/focus";
import { switchKey } from "@/lib/shortcut-key";
import { cn } from "@/lib/utils";

/** How many mailboxes one person can link. The server has the same limit. */
export const mostMailboxes = 5;

/** What the command menu needs to change between them. */
export type Inboxes = {
  list: GmailMailbox[];
  open: string | undefined;
  choose: (id: string) => void;
  add: () => void;
};

/** The mailboxes in the top bar: one tab each, and a button to add another. */
export const Mailboxes = memo(function Mailboxes({
  list,
  open,
  onOpen,
  onMove,
  onAdd,
}: {
  list: GmailMailbox[];
  open: string | undefined;
  onOpen: (id: string) => void;
  /** Somebody dragged a tab to another place. */
  onMove: (from: number, to: number) => void;
  onAdd: () => void;
}) {
  const here = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLElement>(null);
  const several = list.length > 1;
  useLayoutEffect(() => {
    here.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [open]);
  useEffect(() => {
    if (!several) return;
    let end: (() => void) | undefined;
    let left = false;
    import("./move-tabs").then(
      ({ moveTabs }) => {
        if (!left && strip.current) end = moveTabs(strip.current, onMove);
      },
      () => {},
    );
    return () => {
      left = true;
      end?.();
    };
  }, [several, onMove]);
  return (
    <>
      {several && (
        <nav
          ref={strip}
          aria-label="Inboxes"
          onClick={letGo}
          className="flex min-w-0 items-stretch overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {list.map(({ id, address, access }, i) => (
            <button
              key={id}
              ref={id === open ? here : undefined}
              type="button"
              aria-current={id === open ? "page" : undefined}
              title={`${address} (${switchKey} ${i + 1})`}
              onClick={() => onOpen(id)}
              className={cn(
                "flex h-9 select-none max-w-[17rem] shrink-0 items-center gap-1.5 px-3 text-sm transition-colors duration-75 max-md:max-w-[38vw] pointer-coarse:h-11",
                id === open
                  ? "font-semibold shadow-[inset_0_-2px_hsl(var(--unread))]"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <span className="truncate">{address}</span>
              {access === "readonly" && (
                <span className="shrink-0 text-xs font-normal">Read only</span>
              )}
            </button>
          ))}
        </nav>
      )}
      {list.length > 0 && list.length < mostMailboxes && (
        <button
          type="button"
          className="icon-button"
          aria-label="Add an inbox"
          title="Add an inbox"
          onClick={onAdd}
        >
          <Plus size={18} strokeWidth={1.6} />
        </button>
      )}
    </>
  );
});
