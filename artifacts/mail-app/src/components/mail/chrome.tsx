import { modifier } from "@/lib/shortcut-key";
import { Link } from "wouter";
import { memo, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  ArrowLeft,
  Check,
  Clock,
  Command,
  Ellipsis,
  Settings,
  PanelRight,
  Inbox,
  Keyboard,
  Mail,
  MailOpen,
  Menu,
  PenLine,
  Search,
  Send,
  Star,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Email, MailboxSummary } from "@workspace/api-client-react";
import { useBack } from "@/lib/back";
import {
  can,
  VIEWS,
  viewLabel,
  type ActionId,
  type Category,
  type View,
} from "@/lib/mail";
import { cn } from "@/lib/utils";
import { Key, Mark, Tip } from "./bits";

const ICONS = {
  inbox: Inbox,
  starred: Star,
  snoozed: Clock,
  sent: Send,
  done: Check,
  trash: Trash2,
};

function IconButton({
  icon: Icon,
  label,
  keys,
  onClick,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  keys?: string[];
  onClick: () => void;
  testId: string;
}) {
  return (
    <Tip label={label} keys={keys}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        data-testid={testId}
        className="icon-button"
      >
        <Icon className="size-5" strokeWidth={1.7} />
      </button>
    </Tip>
  );
}

export const Rail = memo(function Rail({
  onInbox,
  onPalette,
  onSettings,
  panel,
  togglePanel,
  showPanel,
}: {
  onInbox: () => void;
  onPalette: () => void;
  onSettings: () => void;
  panel: boolean;
  togglePanel: () => void;
  showPanel: boolean;
}) {
  return (
    <aside
      aria-label="Tools"
      className="ink flex h-[50px] shrink-0 items-center gap-1 px-3 dark:border-b md:h-[54px] md:px-6"
    >
      <Tip label="Inbox" keys={["G", "I"]}>
        <button
          aria-label="ShreeMail inbox"
          data-testid="button-mail"
          className="flex items-center gap-2 text-foreground transition-opacity hover:opacity-80 pointer-coarse:min-h-11"
          onClick={onInbox}
        >
          <Mark className="size-7 md:size-8" />
          <span className="display text-[16px] md:text-[18px]">ShreeMail</span>
        </button>
      </Tip>
      <span className="ml-2 mr-auto border-l border-current/30 pl-3 text-[12px] text-muted-foreground md:ml-4 md:pl-4 md:text-[13px]">
        Trial<span className="hidden min-[420px]:inline"> inbox</span>
      </span>
      <Tip label="Commands and AI" keys={[modifier, "K"]}>
        <button
          aria-label="Commands and AI"
          data-testid="button-palette"
          className="flex h-9 items-center gap-2 px-2 pointer-coarse:h-11 pointer-coarse:px-3 text-[13px] text-muted-foreground hover:text-foreground md:mr-3"
          onClick={onPalette}
        >
          <Command size={16} strokeWidth={1.8} className="by-key" />
          <Ellipsis size={22} strokeWidth={1.8} className="by-touch" />
          <span className="hidden md:inline">Commands</span>
        </button>
      </Tip>
      {showPanel && (
        <Tip label={panel ? "Hide details" : "Show details"}>
          <button
            className="icon-button max-lg:hidden"
            aria-expanded={panel}
            aria-label={panel ? "Hide details" : "Show details"}
            onClick={togglePanel}
          >
            <PanelRight size={17} />
          </button>
        </Tip>
      )}
      <Tip label="Settings" keys={[","]}>
        <button
          type="button"
          className="icon-button"
          onClick={onSettings}
          aria-label="Settings"
        >
          <Settings size={18} strokeWidth={1.6} />
        </button>
      </Tip>
    </aside>
  );
});

function Bar({ lead, children }: { lead: ReactNode; children: ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center border-b pr-2 md:pr-4">
      <div className="flex w-[52px] shrink-0 justify-center md:w-[64px]">
        {lead}
      </div>
      {children}
    </header>
  );
}

export const ListHeader = memo(function ListHeader({
  vip,
  onVip,
  onView,
  view,
  category,
  summary,
  onSearch,
  onCategory,
  onMenu,
  onCompose,
}: {
  view: View;
  onView: (view: View) => void;
  vip: boolean;
  onVip: () => void;
  category: Category;
  summary?: MailboxSummary;
  onSearch: () => void;
  onCategory: (category: Category) => void;
  onMenu: () => void;
  onCompose: () => void;
}) {
  const tabs: { id: Category; label: string; count?: number }[] = [
    { id: "important", label: "Important", count: summary?.importantCount },
    { id: "other", label: "Other", count: summary?.otherCount },
  ];

  return (
    <Bar
      lead={
        <Tip label="Folders" keys={["←"]}>
          <button
            type="button"
            onClick={onMenu}
            aria-label="Open folder list"
            data-testid="button-menu"
            className="icon-button"
          >
            <Menu className="size-[21px]" strokeWidth={1.6} />
          </button>
        </Tip>
      }
    >
      {view === "inbox" ? (
        <div
          role="tablist"
          aria-label="Inbox split"
          className="flex min-w-0 flex-1 items-center gap-2.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] sm:gap-3.5 md:gap-6"
        >
          {tabs.map((tab) => {
            const active = !vip && tab.id === category;
            const button = (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onCategory(tab.id)}
                data-testid={`tab-${tab.id}`}
                className={cn(
                  "display flex h-10 items-center gap-1.5 text-[15px] transition-colors duration-75 pointer-coarse:h-11 md:text-[19px]",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
                <span
                  data-testid={`text-count-${tab.id}`}
                  className="self-start pt-1.5 text-[12px] font-semibold tracking-normal [font-stretch:100%]"
                >
                  {tab.count || ""}
                </span>
              </button>
            );
            return active ? (
              button
            ) : (
              <Tip key={tab.id} label={`Go to ${tab.label}`} keys={["Tab"]}>
                {button}
              </Tip>
            );
          })}
          <button
            className="display hidden h-10 items-center gap-1.5 text-[19px] text-muted-foreground transition-colors duration-75 hover:text-foreground md:flex"
            onClick={() => onView("starred")}
          >
            Starred{" "}
            <small className="self-start pt-1.5 text-[12px] font-semibold tracking-normal [font-stretch:100%]">
              {summary?.starredCount || ""}
            </small>
          </button>
          <button
            role="tab"
            aria-selected={vip}
            className={cn(
              "display h-10 text-[15px] transition-colors duration-75 pointer-coarse:h-11 md:text-[19px]",
              !vip && "text-muted-foreground hover:text-foreground",
            )}
            onClick={onVip}
          >
            VIP
          </button>
        </div>
      ) : (
        <h1
          className="display min-w-0 flex-1 truncate py-1 text-[22px]"
          data-testid="text-view-title"
        >
          {viewLabel(view)}
        </h1>
      )}
      <span className="contents max-md:hidden">
        <IconButton
          icon={PenLine}
          label="Compose"
          keys={["C"]}
          onClick={onCompose}
          testId="button-compose-header"
        />
      </span>
      <IconButton
        icon={Search}
        label="Search"
        keys={["/"]}
        onClick={onSearch}
        testId="button-search"
      />
    </Bar>
  );
});

export function SelectionHeader({
  emails,
  onAction,
  onClear,
}: {
  emails: Email[];
  onAction: (action: ActionId) => void;
  onClear: () => void;
}) {
  const allStarred = emails.every((e) => e.starred);
  const anyRead = emails.some((e) => e.read);
  const tools: {
    id: ActionId;
    icon: LucideIcon;
    label: string;
    keys: string[];
  }[] = [
    { id: "done", icon: Check, label: "Done", keys: ["E"] },
    { id: "inbox", icon: Inbox, label: "Not done", keys: ["⇧", "E"] },
    { id: "snooze", icon: Clock, label: "Remind me", keys: ["H"] },
    {
      id: "star",
      icon: Star,
      label: allStarred ? "Remove star" : "Star",
      keys: ["S"],
    },
    {
      id: "unread",
      icon: anyRead ? Mail : MailOpen,
      label: anyRead ? "Mark unread" : "Mark read",
      keys: ["U"],
    },
    { id: "trash", icon: Trash2, label: "Trash", keys: ["#"] },
  ];
  return (
    <Bar
      lead={
        <IconButton
          icon={X}
          label="Clear selection"
          keys={["esc"]}
          onClick={onClear}
          testId="button-clear-selection"
        />
      }
    >
      <p
        className="display min-w-0 flex-1 truncate py-1 text-[22px]"
        aria-live="polite"
        data-testid="text-selected-count"
      >
        {emails.length}
        <span className="max-md:sr-only"> selected</span>
      </p>
      {tools
        .filter((t) => emails.some((e) => can(t.id, e)))
        .map((t) => (
          <IconButton
            key={t.id}
            icon={t.icon}
            label={t.label}
            keys={t.keys}
            onClick={() => onAction(t.id)}
            testId={`button-selection-${t.id}`}
          />
        ))}
    </Bar>
  );
}

export function SearchHeader({
  query,
  matches,
  searchStatus,
  inputRef,
  onQuery,
  onKeyDown,
  onClose,
}: {
  query: string;
  matches: number | null;
  searchStatus?: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onQuery: (q: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  onClose: () => void;
}) {
  return (
    <Bar
      lead={
        <IconButton
          icon={ArrowLeft}
          label="Close search"
          keys={["esc"]}
          onClick={onClose}
          testId="button-close-search"
        />
      }
    >
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Search all mail"
        aria-label="Search all mail"
        data-testid="input-search"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-[18px] font-bold tracking-[-0.025em] outline-none placeholder:font-medium placeholder:text-muted-foreground sm:text-[22px]"
      />
      {searchStatus && (
        <span role="status" className="shrink-0 text-xs text-muted-foreground">
          {searchStatus}
        </span>
      )}
      {matches !== null && (
        <span
          className="shrink-0 pl-3 text-[13px] text-muted-foreground"
          aria-live="polite"
          data-testid="text-match-count"
        >
          {matches} {matches === 1 ? "match" : "matches"}
        </span>
      )}
    </Bar>
  );
}

export function Drawer({
  gmail,
  view,
  summary,
  onView,
  onHelp,
  onTool,
  onClose,
}: {
  view: View;
  summary?: MailboxSummary;
  /** The name of the way to Gmail. Left out in the public demo. */
  gmail?: string;
  onView: (view: View) => void;
  onHelp: () => void;
  onTool?: (tool: "drafts" | "ask") => void;
  onClose: () => void;
}) {
  useBack("window", true, onClose);
  const counts: Partial<Record<View, number>> = {
    inbox: summary?.inboxUnread,
    starred: summary?.starredCount,
    snoozed: summary?.snoozedCount,
  };

  const step = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      onClose();
      return;
    }
    const by =
      e.key === "ArrowDown" || e.key === "j"
        ? 1
        : e.key === "ArrowUp" || e.key === "k"
          ? -1
          : 0;
    if (!by || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
    const at = buttons.findIndex((b) => b === document.activeElement);
    buttons[(at + by + buttons.length) % buttons.length]?.focus();
  };

  const row =
    "group flex h-11 w-full shrink-0 items-center gap-4 px-6 text-left text-[15px] transition-colors duration-75 hover:bg-foreground hover:text-background focus-visible:outline-offset-[-2px]";

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-background/60" />
        <Dialog.Content
          onKeyDown={step}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (e.currentTarget instanceof HTMLElement)
              e.currentTarget
                .querySelector<HTMLElement>('[aria-current="page"]')
                ?.focus();
          }}
          data-testid="drawer-menu"
          className="window slide-in pane-scroll fixed inset-y-0 left-0 z-50 flex w-[min(360px,88vw)] flex-col bg-popover pb-[max(1.25rem,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] pt-[max(1.25rem,env(safe-area-inset-top))] text-popover-foreground outline-none"
        >
          <Dialog.Title className="display px-6 pb-6 text-[28px]">
            Mail
          </Dialog.Title>
          <Dialog.Description className="sr-only">
            Folders and shortcuts.
          </Dialog.Description>
          <nav aria-label="Folders" className="border-t-2 border-foreground">
            {VIEWS.map(({ id, label, chord }) => {
              const Icon = ICONS[id];
              const active = id === view;
              return (
                <Tip
                  key={id}
                  label={label}
                  keys={["G", chord.toUpperCase()]}
                  side="right"
                >
                  <button
                    type="button"
                    onClick={() => onView(id)}
                    aria-current={active ? "page" : undefined}
                    data-testid={`button-view-${id}`}
                    className={cn(
                      row,
                      "border-b text-[17px] font-semibold",
                      active && "bg-foreground text-background",
                    )}
                  >
                    <Icon className="size-[18px]" strokeWidth={1.8} />
                    <span className="flex-1">{label}</span>
                    {!!counts[id] && (
                      <span
                        className="text-[14px] font-medium"
                        data-testid={`text-count-${id}`}
                      >
                        {counts[id]}
                      </span>
                    )}
                  </button>
                </Tip>
              );
            })}
            {onTool && (
              <>
                <button className={row} onClick={() => onTool("drafts")}>
                  Drafts
                </button>
                <button className={row} onClick={() => onTool("ask")}>
                  Ask Inbox
                </button>
              </>
            )}
          </nav>
          <div className="mt-5">
            <Link href="/notices" className={row}>
              Trial terms and privacy
            </Link>
            {gmail && (
              <Link href="/gmail" data-testid="link-add-gmail" className={row}>
                <Mail size={18} strokeWidth={1.8} />
                {gmail}
              </Link>
            )}
            <button
              type="button"
              onClick={onHelp}
              data-testid="button-help"
              className={row}
            >
              <Keyboard className="size-[18px]" strokeWidth={1.8} />
              <span className="flex-1">
                <span className="by-touch">Swipes</span>
                <span className="by-key">Shortcuts</span>
              </span>
              <Key>?</Key>
            </button>
          </div>
          <div className="mt-auto px-6 pt-8 text-[13px] leading-relaxed text-muted-foreground">
            <p data-testid="text-sample-mailbox">
              Your trial inbox uses sample messages. Send saves a copy to Sent
              without delivering it.
            </p>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Appears after G, while the app waits for the second key. */
export function ChordHint({ view }: { view: View }) {
  return (
    <div
      role="status"
      data-testid="status-chord"
      className="window pop-in fixed bottom-5 left-1/2 z-50 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap items-center gap-x-5 gap-y-2 rounded-[2px] bg-popover px-5 py-3 text-[14px]"
    >
      <span className="text-muted-foreground">Go to</span>
      {VIEWS.map((v) => (
        <span
          key={v.id}
          className={cn(
            "flex items-center gap-2",
            v.id === view && "font-bold",
          )}
        >
          <Key>{v.chord.toUpperCase()}</Key>
          {v.label}
        </span>
      ))}
    </div>
  );
}
