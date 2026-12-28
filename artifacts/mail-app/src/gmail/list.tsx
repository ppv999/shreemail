import { memo, useEffect, useRef, type RefObject } from "react";
import { Star } from "lucide-react";
import { useRowWindow } from "@/hooks/use-row-window";
import { listTime } from "@/lib/mail";
import type { Message } from "./client";
import { who } from "./people";

const received = (m: Message) => m.date;

export const GmailList = memo(function GmailList({
  rows,
  index,
  place,
  busy,
  more,
  failed,
  point,
  onOpen,
  onOlder,
  onNearEnd,
  onScroll,
}: {
  rows: Message[];
  index: number;
  /** Where the list was scrolled to, kept while a message is open. */
  place: RefObject<number>;
  busy: string;
  more: boolean;
  failed: boolean;
  point: (id?: string) => void;
  onOpen: (message: Message) => void;
  onOlder: () => void;
  onNearEnd: () => void;
  onScroll: () => void;
}) {
  const scroller = useRef<HTMLElement>(null);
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
  }, [near, rows.length, index, busy, failed, onNearEnd]);
  return (
    <section
      ref={scroller}
      onScroll={onScroll}
      className="pane-scroll min-w-0 flex-1 [overflow-anchor:none]"
    >
      <div aria-hidden style={{ height: range.before }} />
      {rows.slice(range.start, range.end).map((m, i) => (
        <Row
          key={m.id}
          message={m}
          current={range.start + i === index}
          height={range.height}
          point={point}
          onOpen={onOpen}
        />
      ))}
      <div aria-hidden style={{ height: range.after }} />
      {busy === "list" && !rows.length ? (
        <Waiting />
      ) : busy === "list" || busy === "older" ? (
        <p role="status" className="late p-4 md:px-8">
          Loading Gmail…
        </p>
      ) : more ? (
        <button className="btn-quiet" onClick={onOlder}>
          Load older messages
        </button>
      ) : !rows.length && !failed ? (
        <p className="p-4 md:px-8">No matching messages.</p>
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
  point,
  onOpen,
}: {
  message: Message;
  current: boolean;
  height: number;
  point: (id?: string) => void;
  onOpen: (message: Message) => void;
}) {
  const unread = m.labels.includes("UNREAD");
  return (
    <button
      id={`gmail-${m.id}`}
      onPointerEnter={() => point(m.id)}
      onPointerLeave={() => point()}
      onFocus={() => point(m.id)}
      onBlur={() => point()}
      onClick={(e) => {
        e.currentTarget.blur();
        onOpen(m);
      }}
      aria-current={current}
      style={{ height }}
      className={`mail-row grid w-full grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-4 gap-y-0.5 px-4 text-left text-[14px] md:grid-cols-[min(19vw,212px)_minmax(0,1fr)_auto] md:px-8 ${current ? "mail-current" : "hover:bg-muted"}`}
    >
      <span className={`truncate ${unread ? "font-bold" : "font-medium"}`}>
        {m.labels.includes("STARRED") && (
          <Star
            size={13}
            aria-label="Starred"
            className="mr-1.5 inline fill-current align-[-1px]"
          />
        )}
        {who(m)}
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
        {listTime(new Date(m.date).toISOString())}
      </span>
    </button>
  );
});
