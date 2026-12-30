import { memo, useEffect, useRef, type RefObject } from "react";
import { Paperclip, Star, Trash2 } from "lucide-react";
import { Swipes } from "@/components/mail/swipe";
import { useRowWindow } from "@/hooks/use-row-window";
import { useSwipe, type Ways } from "@/hooks/use-swipe";
import { listTime } from "@/lib/mail";
import { coarse } from "@/lib/touch";
import type { Message } from "./message";
import { toWhom, who } from "./people";

const received = (m: Message) => m.date;

export const GmailList = memo(function GmailList({
  rows,
  index,
  place,
  busy,
  settled = true,
  held,
  more,
  failed,
  emptyText,
  nameOf,
  point,
  onOpen,
  onContextMenu,
  onDeleteDraft,
  onOlder,
  onNearEnd,
  onScroll,
  ways,
  onRefresh,
}: {
  rows: Message[];
  index: number;
  /** Where the list was scrolled to, kept while a message is open. */
  place: RefObject<number>;
  busy: string;
  settled?: boolean;
  /** A search that waits for Enter before it goes to Gmail. */
  held?: boolean;
  more: boolean;
  failed: boolean;
  emptyText?: string;
  nameOf?: (address: string) => string | undefined;
  point: (id?: string) => void;
  onOpen: (message: Message) => void;
  onContextMenu?: (message: Message, x: number, y: number) => void;
  onDeleteDraft?: (message: Message) => void;
  onOlder: () => void;
  onNearEnd: () => void;
  onScroll: (atEnd: boolean) => void;
  /** What a finger can do with a message, one action to each side. */
  ways: (message: Message) => Ways;
  onRefresh: () => Promise<unknown>;
}) {
  const scroller = useRef<HTMLElement>(null);
  const swipes = useRef<HTMLDivElement>(null);
  useSwipe({
    pane: scroller,
    swipes,
    rows,
    refresh: onRefresh,
    ways(id) {
      const message = rows.find((m) => m.id === id);
      return message && ways(message);
    },
  });
  const range = useRowWindow(
    scroller,
    rows,
    index,
    false,
    received,
    undefined,
    place,
  );
  const near = range.end === rows.length || index >= rows.length - 12;
  useEffect(() => {
    if (near) onNearEnd();
  }, [near, rows.length, index, more, busy, failed, onNearEnd]);
  return (
    <section
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        const total = rows.length * range.height;
        onScroll(el.scrollTop + el.clientHeight >= total - range.height * 8);
      }}
      className="pane-scroll relative min-w-0 flex-1 overflow-x-hidden [overflow-anchor:none] max-md:pb-24"
    >
      <Swipes ref={swipes} />
      <div aria-hidden style={{ height: range.before }} />
      {rows.slice(range.start, range.end).map((m, i) => (
        <Row
          key={m.id}
          message={m}
          current={range.start + i === index}
          height={range.height}
          nameOf={nameOf}
          point={point}
          onOpen={onOpen}
          onContextMenu={onContextMenu}
          onDeleteDraft={onDeleteDraft}
        />
      ))}
      <div aria-hidden style={{ height: range.after }} />
      {held ? (
        <p className="p-4 text-muted-foreground md:px-8">
          Press Enter to search all of Gmail.
        </p>
      ) : busy === "list" && !rows.length ? (
        <Waiting />
      ) : busy === "list" || busy === "older" ? (
        <p role="status" className="late p-4 md:px-8">
          Loading Gmail…
        </p>
      ) : more ? (
        <button className="btn-quiet" onClick={onOlder}>
          Load older messages
        </button>
      ) : !rows.length && !failed && !busy && settled ? (
        <p className="p-4 md:px-8">{emptyText ?? "No matching messages."}</p>
      ) : null}
    </section>
  );
});

/** The same bars as the trial inbox. Quick loads finish before they show. */
function Waiting() {
  return (
    <div className="late">
      <p role="status" className="sr-only">
        Loading Gmail…
      </p>
      {[58, 74, 49, 66, 81, 55, 70, 46].map((width) => (
        <div
          key={width}
          className="mail-wait flex h-[68px] items-center px-4 md:h-9 md:px-8"
        >
          <div className="w-[120px] shrink-0 md:w-[228px]">
            <div className="h-2 bg-secondary" style={{ width: `${width}%` }} />
          </div>
          <div
            className="h-2 bg-secondary"
            style={{ width: `${width - 20}%` }}
          />
        </div>
      ))}
    </div>
  );
}

const Row = memo(function Row({
  message: m,
  current,
  height,
  nameOf,
  point,
  onOpen,
  onContextMenu,
  onDeleteDraft,
}: {
  message: Message;
  current: boolean;
  height: number;
  nameOf?: (address: string) => string | undefined;
  point: (id?: string) => void;
  onOpen: (message: Message) => void;
  onContextMenu?: (message: Message, x: number, y: number) => void;
  onDeleteDraft?: (message: Message) => void;
}) {
  const unread = m.labels.includes("UNREAD");
  const isDraft = m.labels.includes("DRAFT");
  const handleContext = onContextMenu
    ? (e: React.MouseEvent) => {
        if (coarse() || !window.matchMedia("(min-width: 768px)").matches)
          return;
        e.preventDefault();
        onContextMenu(m, e.clientX, e.clientY);
      }
    : undefined;
  const rowButton = (
    <button
      id={`gmail-${m.id}`}
      data-swipe={isDraft ? undefined : m.id}
      onPointerEnter={() => point(m.id)}
      onPointerLeave={() => point()}
      onFocus={() => point(m.id)}
      onBlur={() => point()}
      onContextMenu={handleContext}
      onClick={(e) => {
        e.currentTarget.blur();
        onOpen(m);
      }}
      aria-current={current}
      style={{ height }}
      className={`mail-row grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-4 gap-y-0.5 px-4 text-left text-[14px] md:grid-cols-[min(19vw,212px)_minmax(0,1fr)_auto] md:px-8 ${isDraft && onDeleteDraft ? "pr-2 md:pr-2" : "w-full"} ${current ? "mail-current" : "hover:bg-muted"}`}
    >
      <span
        title={toWhom(m)}
        className={`truncate ${unread ? "font-bold" : "font-medium"}`}
      >
        {m.labels.includes("STARRED") && (
          <Star
            size={13}
            aria-label="Starred"
            className="mr-1.5 inline fill-current align-[-1px]"
          />
        )}
        {who(m, nameOf)}
      </span>
      <span
        className={`order-last col-span-2 truncate md:order-none md:col-span-1 ${unread ? "font-semibold" : ""}`}
      >
        {m.subject || "(no subject)"}{" "}
        <span className="mail-preview ml-2 font-normal text-muted-foreground">
          {m.snippet}
        </span>
      </span>
      <span className="text-[13px] text-muted-foreground">
        {m.hasAttachments && (
          <Paperclip
            size={13}
            aria-label="Has attachments"
            className="mr-1.5 inline align-[-2px]"
          />
        )}
        {listTime(new Date(m.date).toISOString())}
      </span>
    </button>
  );
  if (isDraft && onDeleteDraft) {
    return (
      <div
        className={`flex items-center ${current ? "mail-current" : "hover:bg-muted"}`}
        style={{ height }}
      >
        {rowButton}
        <button
          type="button"
          className="icon-button mr-2 shrink-0 md:mr-6"
          aria-label="Delete draft"
          title="Delete draft"
          onClick={(e) => {
            e.stopPropagation();
            e.currentTarget.blur();
            onDeleteDraft(m);
          }}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
    );
  }
  return rowButton;
});
