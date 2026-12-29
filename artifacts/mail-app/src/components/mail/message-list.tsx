import { useRowWindow } from "@/hooks/use-row-window";
import { useSwipe, type Ways } from "@/hooks/use-swipe";
import { Swipes } from "./swipe";
import { useEffect, Fragment, memo, useRef, useState } from "react";
import { format, isYesterday } from "date-fns";
import { Check, Clock, Star, type LucideIcon } from "lucide-react";
import type { Email } from "@workspace/api-client-react";
import {
  can,
  correspondent,
  isSnoozed,
  listTime,
  untilTime,
  isReturned,
  placeOf,
  viewLabel,
  type ActionId,
  type View,
} from "@/lib/mail";
import { useStable } from "@/lib/stable";
import { byTouch } from "@/lib/touch";
import { cn } from "@/lib/utils";

/** Why there is nothing here, and how to change that by key or by finger. */
const EMPTY: Record<View, [string, key?: string, touch?: string]> = {
  inbox: ["No messages here."],
  starred: [
    "No starred messages.",
    "Press S on anything worth keeping close.",
    "Open a message worth keeping close and tap its star.",
  ],
  snoozed: [
    "No reminders.",
    "Press H on a message to bring it back later.",
    "Swipe a message right to bring it back later.",
  ],
  sent: ["Nothing sent yet.", "Press C to write something."],
  done: [
    "Nothing marked done yet.",
    "Press E on a message when you are finished with it.",
    "Swipe a message left when you are finished with it.",
  ],
  trash: ["Trash is empty."],
};
function empty(view: View) {
  const [text, key, touch] = EMPTY[view];
  return (
    <>
      {text}
      {key && <span className="by-key"> {key}</span>}
      {touch && <span className="by-touch"> {touch}</span>}
    </>
  );
}

interface Props {
  loadMore?: () => void;
  anticipate: (email?: Email) => void;
  view: View;
  emails: Email[];
  index: number;
  selected: ReadonlySet<number>;
  searching: boolean;
  loading: boolean;
  error: boolean;
  activeQuery: string;
  onSelect: (email: Email) => void;
  onOpen: (email: Email) => void;
  onAction: (action: ActionId, email: Email) => void;
  onRetry: () => void;
  onRefresh?: () => Promise<unknown>;
}

const received = (email: Email) => email.receivedAt;

export const MessageList = memo(function MessageList({
  loadMore,
  anticipate,
  view,
  emails,
  index,
  selected,
  searching,
  loading,
  error,
  activeQuery,
  onSelect,
  onOpen,
  onAction,
  onRetry,
  onRefresh,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const swipes = useRef<HTMLDivElement>(null);
  const currentId = emails[index]?.id;

  const range = useRowWindow(
    scroller,
    emails,
    index,
    !searching && view !== "snoozed",
    received,
    isReturned,
  );
  useEffect(() => {
    if (range.end === emails.length || index >= emails.length - 12)
      loadMore?.();
  }, [range.end, emails.length, index, loadMore]);
  useSwipe({
    pane: scroller,
    swipes,
    rows: emails,
    refresh: onRefresh,
    ways(id): Ways | undefined {
      const email = emails.find((e) => String(e.id) === id);
      if (!email) return;
      const way = (action: ActionId, look: "done" | "inbox" | "later") =>
        can(action, email)
          ? { look, run: () => onAction(action, email) }
          : undefined;
      const away = way("done", "done") ?? way("inbox", "inbox");
      return {
        // A search and the starred messages keep what is done.
        left: away && { ...away, leaves: !searching && view !== "starred" },
        right: way("snooze", "later"),
      };
    },
  });
  /** A finger beside the name selects. Once one is, so does every tap. */
  const press = useStable((email: Email, x: number) =>
    byTouch() && (x < 40 || selected.size > 0)
      ? onSelect(email)
      : onOpen(email),
  );
  // Lines up with the header text, past the unread gutter.
  const message = "max-w-[56ch] pl-[34px] pr-6 pt-3 md:pl-[64px]";

  return (
    <div
      ref={scroller}
      className="pane-scroll relative min-h-0 flex-1 overflow-x-hidden pb-6 max-md:pb-24"
    >
      <Swipes ref={swipes} />
      {error && emails.length === 0 ? (
        <div className={message} role="alert" data-testid="status-list-error">
          <p className="display text-[24px]">Your mail didn't load.</p>
          <p className="mt-3 text-muted-foreground">
            The mailbox server didn't answer. Check that it is running.
          </p>
          <button
            type="button"
            onClick={onRetry}
            data-testid="button-retry"
            className="btn mt-5"
          >
            Try again
          </button>
        </div>
      ) : loading ? (
        <div aria-label="Loading messages" data-testid="status-loading">
          {[58, 74, 49, 66, 81, 55, 70, 46].map((w, i) => (
            <div
              key={i}
              className="mail-wait flex h-[68px] items-center pl-[34px] pr-7 md:h-9 md:pl-[64px]"
            >
              <div className="w-[120px] shrink-0 md:w-[228px]">
                <div className="h-2 bg-secondary" style={{ width: `${w}%` }} />
              </div>
              <div
                className="h-2 bg-secondary"
                style={{ width: `${w - 20}%` }}
              />
            </div>
          ))}
        </div>
      ) : emails.length === 0 ? (
        <p
          data-testid="status-empty"
          className={cn(message, "leading-relaxed text-muted-foreground")}
        >
          {activeQuery
            ? `Nothing matches "${activeQuery}". Trash is not searched.`
            : empty(view)}
        </p>
      ) : (
        <div
          role="listbox"
          aria-multiselectable
          tabIndex={0}
          aria-label={
            searching ? "Search results" : `${viewLabel(view)} messages`
          }
          aria-activedescendant={currentId ? `message-${currentId}` : undefined}
          className="outline-none"
        >
          <div aria-hidden style={{ height: range.before }} />
          {emails.slice(range.start, range.end).map((email, relative) => {
            const i = relative + range.start;
            const { date, heading } = range.positions[i];
            return (
              <Fragment key={email.id}>
                {heading && (
                  <div
                    role="presentation"
                    data-heading={date.toDateString()}
                    className="label flex h-10 items-end pb-1.5 pl-[34px] text-muted-foreground md:pl-16"
                  >
                    {isYesterday(date) ? "Yesterday" : format(date, "MMMM do")}
                  </div>
                )}
                <Row
                  key={email.id}
                  height={range.height}
                  email={email}
                  current={i === index}
                  checked={selected.has(email.id)}
                  place={searching ? placeOf(email) : null}
                  anticipate={anticipate}
                  onSelect={onSelect}
                  onOpen={press}
                  onAction={onAction}
                />
              </Fragment>
            );
          })}
          <div aria-hidden style={{ height: range.after }} />
        </div>
      )}
      {error && emails.length > 0 && (
        <button className={message} onClick={onRetry}>
          Could not load updates. Retry
        </button>
      )}
    </div>
  );
});

const Row = memo(function Row({
  height,
  anticipate,
  email,
  current,
  checked,
  place,
  onSelect,
  onOpen,
  onAction,
}: {
  anticipate: (email?: Email) => void;
  email: Email;
  height: number;
  current: boolean;
  checked: boolean;
  place: string | null;
  onSelect: (email: Email) => void;
  /** Says as well how far from the start of the row it was pressed. */
  onOpen: (email: Email, x: number) => void;
  onAction: (action: ActionId, email: Email) => void;
}) {
  // The buttons are only there for the row being pointed at or read. Building
  // them for every row was most of the work of scrolling.
  const [pointed, setPointed] = useState(false);
  const quick = (
    action: ActionId,
    Icon: LucideIcon,
    label: string,
    key: string,
  ) => (
    <button
      title={`${label} (${key})`}
      type="button"
      tabIndex={-1}
      aria-label={label}
      data-testid={`button-row-${action}-${email.id}`}
      onClick={(e) => {
        e.stopPropagation();
        onAction(action, email);
      }}
      className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors duration-75 hover:bg-foreground/10 hover:text-foreground"
    >
      <Icon
        className={cn(
          "size-[17px]",
          action === "star" && email.starred && "fill-current text-primary",
        )}
        strokeWidth={1.8}
      />
    </button>
  );

  return (
    <div
      id={`message-${email.id}`}
      role="option"
      aria-selected={checked}
      data-current={current}
      onPointerEnter={(e) => {
        // They are for a mouse. A finger only means that this one may open.
        if (e.pointerType !== "touch") setPointed(true);
        anticipate(email);
      }}
      onPointerLeave={() => {
        setPointed(false);
        anticipate();
      }}
      data-row
      data-swipe={email.id}
      style={{ height }}
      data-testid={`row-email-${email.id}`}
      onClick={(e) =>
        onOpen(email, e.clientX - e.currentTarget.getBoundingClientRect().left)
      }
      className={cn(
        "mail-row group relative grid grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-4 gap-y-0.5 pl-[34px] pr-5 md:text-[14px] md:min-h-0 md:grid-cols-[min(19vw,212px)_minmax(0,1fr)_auto] md:pl-16 md:pr-6",
        checked && !current && "bg-accent",
        current ? "mail-current" : !checked && "hover:bg-muted",
      )}
    >
      {(isReturned(email) || !email.read) && !checked && (
        <span
          className={cn(
            "absolute left-[14px] top-[20px] size-[9px] rounded-full md:left-[42px] md:top-1/2 md:-translate-y-1/2 md:group-hover:hidden md:group-focus-within:hidden",
            isReturned(email) ? "border-2 border-foreground" : "bg-unread",
          )}
          data-testid={`status-${isReturned(email) ? "reminder" : "unread"}-${email.id}`}
        >
          <span className="sr-only">
            {isReturned(email) ? "Reminder" : "Unread"}
          </span>
        </span>
      )}
      {(checked || pointed) && (
        <button
          title={checked ? "Deselect (X)" : "Select (X)"}
          type="button"
          tabIndex={-1}
          aria-label={checked ? "Deselect" : "Select"}
          aria-pressed={checked}
          data-testid={`button-row-select-${email.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(email);
          }}
          className={cn(
            "absolute left-0.5 top-2 size-8 pointer-coarse:size-11 md:left-[30px] place-items-center md:top-1/2 md:-translate-y-1/2",
            checked ? "grid" : "hidden md:group-hover:grid",
          )}
        >
          <span
            className={cn(
              "grid size-4 place-items-center rounded-[2px] border",
              checked
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input",
            )}
          >
            {checked && <Check className="size-3" strokeWidth={3} />}
          </span>
        </button>
      )}

      <span
        className={cn("truncate", email.read ? "font-medium" : "font-bold")}
      >
        {correspondent(email)}
      </span>
      <p className="order-last col-span-2 min-w-0 truncate text-muted-foreground md:order-none md:col-span-1">
        {place && (
          <span className="mr-2.5 rounded-[2px] bg-secondary px-1.5 py-0.5 text-[13px] text-foreground">
            {place}
          </span>
        )}
        <span className={cn("text-foreground", !email.read && "font-semibold")}>
          {email.subject || "(no subject)"}
        </span>
        <span className="mail-preview ml-3">
          {email.body.replace(/\s+/g, " ").slice(0, 260)}
        </span>
      </p>
      <div className="mail-tools flex items-center justify-end md:min-w-[104px]">
        <div className="flex items-center gap-3 text-[13px] text-muted-foreground md:group-hover:hidden md:group-focus-within:hidden">
          {email.starred && (
            <Star
              className="size-[15px] fill-primary text-primary"
              aria-label="Starred"
            />
          )}
          <span className="whitespace-nowrap">
            {isSnoozed(email) && email.snoozedUntil
              ? untilTime(email.snoozedUntil)
              : listTime(email.receivedAt)}
          </span>
        </div>
        {(current || pointed) && (
          <div className="row-actions -mr-2 hidden md:group-hover:flex md:group-focus-within:flex">
            {can("done", email) && quick("done", Check, "Done", "E")}
            {can("snooze", email) && quick("snooze", Clock, "Remind me", "H")}
            {quick("star", Star, email.starred ? "Remove star" : "Star", "S")}
          </div>
        )}
      </div>
    </div>
  );
});
