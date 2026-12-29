import { AllDone } from "./all-done";
import { Summary } from "./assist";
import { useLayoutEffect, useRef } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Forward,
  Inbox,
  Mail,
  MailOpen,
  Reply,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { Email, MailboxSummary } from "@workspace/api-client-react";
import { useMailFrom } from "@/hooks/use-mailbox";
import {
  can,
  fullTime,
  isReturned,
  isSnoozed,
  listTime,
  untilTime,
  type ActionId,
  type Category,
} from "@/lib/mail";
import { cn } from "@/lib/utils";
import { Key, Tip } from "./bits";
import { Thumb, ThumbBar } from "./thumb";

interface ReaderProps {
  panel: boolean;
  vip: boolean;
  onVip: () => void;
  email: Email;
  /** Only the start of the text is here; the rest is on its way. */
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  position: number;
  total: number;
  onAction: (action: ActionId, email: Email) => void;
  onMove: (step: 1 | -1) => void;
  onClose: () => void;
  onOpenOther: (email: Email) => void;
}

export function Reader({
  panel,
  vip,
  onVip,
  email,
  loading,
  failed,
  onRetry,
  position,
  total,
  onAction,
  onMove,
  onClose,
  onOpenOther,
}: ReaderProps) {
  const scroller = useRef<HTMLDivElement>(null);
  // Before the paint, so the next message never flashes at the old position.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [email.id]);

  const tool = (
    action: ActionId,
    Icon: LucideIcon,
    label: string,
    keys: string[],
    filled = false,
  ) => (
    <Tip label={label} keys={keys}>
      <button
        type="button"
        onClick={() => onAction(action, email)}
        aria-label={label}
        data-testid={`button-${action}`}
        className="icon-button"
      >
        <Icon
          className={cn("size-[19px]", filled && "fill-primary text-primary")}
          strokeWidth={1.7}
        />
      </button>
    </Tip>
  );

  return (
    <div
      className="absolute inset-0 flex bg-background"
      data-testid="pane-reader"
    >
      <article className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-[60px] shrink-0 items-center border-b pr-3 md:pr-5">
          <div className="flex w-[52px] shrink-0 justify-center md:w-[64px]">
            <Tip label="Back" keys={["esc"]}>
              <button
                type="button"
                onClick={onClose}
                aria-label="Back to list"
                data-testid="button-close-reader"
                className="icon-button"
              >
                <ArrowLeft className="size-5" strokeWidth={1.7} />
              </button>
            </Tip>
          </div>
          <div className="flex min-w-0 flex-1 items-center overflow-x-auto max-md:justify-end md:gap-1">
            {/* A phone has these four below the message. */}
            <span className="contents max-md:hidden">
              {can("done", email) && tool("done", Check, "Done", ["E"])}
              {can("inbox", email) &&
                tool(
                  "inbox",
                  Inbox,
                  isSnoozed(email)
                    ? "Return to Inbox now"
                    : "Not done, move to Inbox",
                  ["⇧", "E"],
                )}
              {can("snooze", email) &&
                tool("snooze", Clock, "Remind me", ["H"])}
              {tool(
                "star",
                Star,
                email.starred ? "Remove star" : "Star",
                ["S"],
                email.starred,
              )}
            </span>
            {tool(
              "unread",
              email.read ? Mail : MailOpen,
              email.read ? "Mark unread" : "Mark read",
              ["U"],
            )}
            {can("trash", email) && tool("trash", Trash2, "Trash", ["#"])}
          </div>
          <span
            className="hidden shrink-0 px-2 text-[14px] text-muted-foreground sm:inline"
            data-testid="text-position"
          >
            {position} of {total}
          </span>
          <Tip label="Previous" keys={["K"]}>
            <button
              type="button"
              disabled={position <= 1}
              onClick={() => onMove(-1)}
              aria-label="Previous message"
              data-testid="button-previous"
              className="icon-button"
            >
              <ChevronUp className="size-5" strokeWidth={1.7} />
            </button>
          </Tip>
          <Tip label="Next" keys={["J"]}>
            <button
              type="button"
              disabled={position >= total}
              onClick={() => onMove(1)}
              aria-label="Next message"
              data-testid="button-next"
              className="icon-button"
            >
              <ChevronDown className="size-5" strokeWidth={1.7} />
            </button>
          </Tip>
        </div>

        <div ref={scroller} className="pane-scroll min-h-0 flex-1">
          <div className="mx-auto max-w-[800px] px-5 pb-16 pt-9 md:px-10 md:pt-14">
            <h1 data-testid="text-subject" className="mail-subject break-words">
              {email.subject || "(no subject)"}
            </h1>
            <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t pt-3.5 text-[14px]">
              <p className="min-w-0 break-words">
                <span
                  className="text-[15px] font-bold"
                  data-testid="text-sender"
                >
                  {email.fromName}
                </span>
                <span className="ml-2 text-[14px] text-muted-foreground">
                  {email.fromEmail}
                </span>
                {email.fromEmail !== "you@shreemail.example" && (
                  <button
                    className="text-link ml-3 inline-flex min-h-7 items-center text-sm font-medium pointer-coarse:min-h-11"
                    aria-pressed={vip}
                    onClick={onVip}
                  >
                    {vip ? "Remove from VIP" : "Add to VIP"}
                  </button>
                )}
                <span className="ml-2 text-[14px] text-muted-foreground max-md:ml-0 max-md:block">
                  to {email.toEmail}
                </span>
              </p>
              <time
                dateTime={email.receivedAt}
                className="text-[14px] text-muted-foreground"
              >
                {fullTime(email.receivedAt)}
              </time>
            </div>
            {isSnoozed(email) && email.snoozedUntil && (
              <p
                className="mt-4 flex items-center gap-2 text-[14px] font-medium text-primary"
                data-testid="text-snoozed-until"
              >
                <Clock className="size-4" /> Back in your inbox{" "}
                {untilTime(email.snoozedUntil)}
              </p>
            )}
            {isReturned(email) && email.snoozedUntil && (
              <p
                className="mt-4 flex items-center gap-2 text-[14px] font-medium text-primary"
                data-testid="text-reminder-due"
              >
                <Clock className="size-4" /> Reminder from{" "}
                {fullTime(email.snoozedUntil)}
              </p>
            )}
            {email.folder === "sent" && (
              <p
                className="mt-4 text-[14px] text-muted-foreground"
                data-testid="text-not-delivered"
              >
                Saved to Sent. Trial messages aren’t delivered.
              </p>
            )}
            <div inert={loading}>
              <Summary key={"summary" + email.id} email={email} />
            </div>
            <div
              data-testid={loading ? undefined : "text-body"}
              className="prose-mail mt-8 max-w-[66ch] select-text whitespace-pre-wrap break-words md:text-[19px]"
            >
              {email.body}
            </div>
            {failed ? (
              <button role="alert" className="btn mt-6" onClick={onRetry}>
                Could not load message. Retry
              </button>
            ) : (
              loading && (
                <p
                  role="status"
                  className="late mt-3 text-sm text-muted-foreground"
                >
                  Loading full message…
                </p>
              )
            )}

            <div className={cn("mt-10 max-w-[680px]", loading && "invisible")}>
              <div className="flex gap-2">
                {(
                  [
                    ["reply", Reply, "Reply", "R"],
                    ["forward", Forward, "Forward", "F"],
                  ] as const
                ).map(([action, Icon, label, key]) => (
                  <Tip key={action} label={label} keys={[key]}>
                    <button
                      type="button"
                      onClick={() => onAction(action, email)}
                      data-testid={`button-${action}`}
                      className="btn-line"
                    >
                      <Icon className="size-[17px]" strokeWidth={1.7} />
                      {label}
                    </button>
                  </Tip>
                ))}
              </div>
            </div>
          </div>
        </div>
        <ThumbBar>
          {can("done", email) && (
            <Thumb
              icon={Check}
              label="Done"
              onClick={() => onAction("done", email)}
            />
          )}
          {can("inbox", email) && (
            <Thumb
              icon={Inbox}
              label="To inbox"
              onClick={() => onAction("inbox", email)}
            />
          )}
          {can("snooze", email) && (
            <Thumb
              icon={Clock}
              label="Remind me"
              onClick={() => onAction("snooze", email)}
            />
          )}
          <Thumb
            icon={Star}
            label={email.starred ? "Starred" : "Star"}
            filled={email.starred}
            onClick={() => onAction("star", email)}
          />
          <Thumb
            icon={Reply}
            label="Reply"
            onClick={() => onAction("reply", email)}
          />
        </ThumbBar>
      </article>
      {panel && <Contact email={email} onOpen={onOpenOther} />}
    </div>
  );
}

function Contact({
  email,
  onOpen,
}: {
  email: Email;
  onOpen: (email: Email) => void;
}) {
  const address = email.folder === "sent" ? email.toEmail : email.fromEmail;
  const mail = useMailFrom(address);
  const name = email.folder === "sent" ? mail[0]?.fromName : email.fromName;
  const recent = mail.filter((e) => e.id !== email.id).slice(0, 5);

  return (
    <aside
      aria-label="Contact"
      data-testid="panel-contact"
      className="pane-scroll hidden w-[24vw] max-w-[340px] shrink-0 border-l px-6 pb-8 pt-5 lg:block"
    >
      <h2
        className="display break-words text-[23px]"
        data-testid="text-contact-name"
      >
        {name ?? address}
      </h2>
      {name && (
        <p
          className="mt-1.5 select-text break-words text-[14px] text-muted-foreground"
          data-testid="text-contact-email"
        >
          {address}
        </p>
      )}
      {recent.length > 0 && (
        <>
          <h3 className="label mt-9 border-t pt-3">Recent mail</h3>
          <ul className="-mx-3 mt-1">
            {recent.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => onOpen(e)}
                  data-testid={`button-recent-${e.id}`}
                  className="flex w-full items-baseline gap-3 rounded-[2px] px-3 py-2 text-left text-[14px] transition-colors duration-75 hover:bg-muted"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {e.subject || "(no subject)"}
                  </span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {listTime(e.receivedAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </aside>
  );
}

export function ZeroState({
  category,
  summary,
  onCategory,
}: {
  category: Category;
  summary?: MailboxSummary;
  onCategory: (category: Category) => void;
}) {
  const other: Category = category === "important" ? "other" : "important";
  const left =
    (other === "other" ? summary?.otherCount : summary?.importantCount) ?? 0;
  const name = (c: Category) => (c === "important" ? "Important" : "Other");
  return (
    <AllDone title={left > 0 ? `${name(category)} is clear.` : undefined}>
      <p>
        {left > 0
          ? `${left} ${left === 1 ? "message is" : "messages are"} still waiting in ${name(other)}.`
          : "Every message has been dealt with."}
      </p>
      {left > 0 && (
        <button
          type="button"
          onClick={() => onCategory(other)}
          data-testid="button-other-split"
          className="btn"
        >
          Go to {name(other)} <Key>Tab</Key>
        </button>
      )}
    </AllDone>
  );
}
