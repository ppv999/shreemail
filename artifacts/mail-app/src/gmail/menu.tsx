import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink } from "lucide-react";
import { Key } from "@/components/mail/bits";
import { Window } from "@/components/mail/overlays";
import type { Message } from "./message";
import { sender, senderAddress } from "./people";

export type MenuEntry = {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  href?: string;
  run?: () => void;
};

export type MessageMenuActions = {
  write: boolean;
  online: boolean;
  address: string;
  onReply: (message: Message) => void;
  onReplyAll: (message: Message) => void;
  onForward: (message: Message) => void;
  onFile: (message: Message) => void;
  onTrash: (message: Message) => void;
  onUntrash: (message: Message) => void;
  onToggleUnread: (message: Message) => void;
  onToggleStar: (message: Message) => void;
  onFindFrom: (address: string) => void;
  onOpenDraft?: (message: Message) => void;
  onDeleteDraft?: (message: Message) => void;
};

export function gmailMessageUrl(address: string, message: Message) {
  const hash = message.labels.includes("DRAFT")
    ? `drafts/${encodeURIComponent(message.id)}`
    : `all/${encodeURIComponent(message.thread)}`;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#${hash}`;
}

export function buildMenuGroups(
  message: Message,
  actions: MessageMenuActions,
): MenuEntry[][] {
  const { write, online, address } = actions;
  const has = (label: string) => message.labels.includes(label);
  const gmailUrl = gmailMessageUrl(address, message);

  if (has("DRAFT")) {
    const groups: MenuEntry[][] = [];
    if (write) {
      const first: MenuEntry[] = [];
      if (actions.onOpenDraft)
        first.push({
          id: "open-draft",
          label: "Continue draft",
          shortcut: "↵",
          run: () => actions.onOpenDraft!(message),
        });
      if (actions.onDeleteDraft)
        first.push({
          id: "delete-draft",
          label: "Delete draft",
          shortcut: "#",
          disabled: !online,
          run: () => actions.onDeleteDraft!(message),
        });
      if (first.length) groups.push(first);
    }
    groups.push([
      {
        id: "open-in-gmail",
        label: "Open in Gmail",
        href: gmailUrl,
      },
    ]);
    return groups;
  }

  const groups: MenuEntry[][] = [];
  if (write) {
    groups.push([
      {
        id: "reply",
        label: "Reply",
        shortcut: "R",
        run: () => actions.onReply(message),
      },
      {
        id: "reply-all",
        label: "Reply all",
        shortcut: "A",
        run: () => actions.onReplyAll(message),
      },
      {
        id: "forward",
        label: "Forward",
        shortcut: "F",
        run: () => actions.onForward(message),
      },
    ]);
    const manage: MenuEntry[] = [];
    if (has("TRASH")) {
      manage.push({
        id: "untrash",
        label: "Move to inbox",
        disabled: !online,
        run: () => actions.onUntrash(message),
      });
    } else {
      manage.push({
        id: "file",
        label: has("INBOX") ? "Archive" : "Move to inbox",
        shortcut: has("INBOX") ? "E" : undefined,
        disabled: !online,
        run: () => actions.onFile(message),
      });
      manage.push({
        id: "trash",
        label: "Move to trash",
        shortcut: "#",
        disabled: !online,
        run: () => actions.onTrash(message),
      });
    }
    manage.push({
      id: "unread",
      label: has("UNREAD") ? "Mark as read" : "Mark as unread",
      shortcut: "U",
      disabled: !online,
      run: () => actions.onToggleUnread(message),
    });
    manage.push({
      id: "star",
      label: has("STARRED") ? "Remove star" : "Star",
      shortcut: "S",
      disabled: !online,
      run: () => actions.onToggleStar(message),
    });
    groups.push(manage);
  }

  const fromAddr = senderAddress(message);
  if (fromAddr) {
    const fromName = sender(message);
    groups.push([
      {
        id: "find-from",
        label: `Find mail from ${fromName}`,
        run: () => actions.onFindFrom(fromAddr),
      },
    ]);
  }

  groups.push([
    {
      id: "open-in-gmail",
      label: "Open in Gmail",
      href: gmailUrl,
    },
  ]);

  return groups;
}

export function MessageContextMenu({
  message,
  x,
  y,
  align = "left",
  trigger,
  actions,
  onClose,
}: {
  message: Message;
  x: number;
  y: number;
  align?: "left" | "right";
  trigger?: HTMLElement | null;
  actions: MessageMenuActions;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const groups = buildMenuGroups(message, actions);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const maxX = Math.max(pad, window.innerWidth - rect.width - pad);
    const maxY = Math.max(pad, window.innerHeight - rect.height - pad);
    const left = align === "right" ? x - rect.width : x;
    setPos({
      left: Math.min(Math.max(pad, left), maxX),
      top: Math.min(Math.max(pad, y), maxY),
    });
  }, [x, y, align, message.id]);

  useEffect(() => {
    const el = menuRef.current;
    const first = el?.querySelector<HTMLElement>(
      '[role="menuitem"]:not([disabled])',
    );
    (first ?? el)?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Home" ||
        e.key === "End"
      ) {
        const el = menuRef.current;
        if (!el) return;
        const items = [
          ...el.querySelectorAll<HTMLElement>(
            '[role="menuitem"]:not([disabled])',
          ),
        ];
        if (!items.length) return;
        e.preventDefault();
        e.stopPropagation();
        const cur = items.indexOf(document.activeElement as HTMLElement);
        let next = 0;
        if (e.key === "ArrowDown")
          next = cur < 0 ? 0 : (cur + 1) % items.length;
        else if (e.key === "ArrowUp")
          next = cur <= 0 ? items.length - 1 : cur - 1;
        else if (e.key === "Home") next = 0;
        else next = items.length - 1;
        items[next]?.focus();
      }
    };
    const onPointerDown = (e: Event) => {
      if (
        menuRef.current &&
        e.target instanceof Node &&
        !menuRef.current.contains(e.target) &&
        !(trigger && trigger.contains(e.target))
      ) {
        onClose();
      }
    };
    const close = () => onClose();
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose, trigger]);

  const itemClass =
    "flex w-full items-center justify-between gap-4 px-3.5 py-2 text-left text-[14px] hover:bg-secondary focus:bg-secondary focus:outline-none disabled:opacity-40";

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Message actions"
      tabIndex={-1}
      style={{ left: pos.left, top: pos.top }}
      className="window pop-in fixed z-[60] min-w-[232px] max-w-[320px] rounded-[2px] bg-popover py-1 text-popover-foreground outline-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {groups.map((group, gi) => (
        <div key={gi} className={gi > 0 ? "mt-1 border-t pt-1" : ""}>
          {group.map((entry) =>
            entry.href ? (
              <a
                key={entry.id}
                role="menuitem"
                href={entry.href}
                target="_blank"
                rel="noreferrer"
                className={itemClass}
                onClick={() => onClose()}
              >
                <span className="truncate">{entry.label}</span>
                <ExternalLink
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground"
                />
              </a>
            ) : (
              <button
                key={entry.id}
                type="button"
                role="menuitem"
                disabled={entry.disabled}
                className={itemClass}
                onClick={() => {
                  onClose();
                  entry.run?.();
                }}
              >
                <span className="truncate">{entry.label}</span>
                {entry.shortcut && (
                  <Key className="text-muted-foreground">{entry.shortcut}</Key>
                )}
              </button>
            ),
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function MessageMoreSheet({
  message,
  actions,
  onClose,
}: {
  message: Message;
  actions: MessageMenuActions;
  onClose: () => void;
}) {
  const groups = buildMenuGroups(message, actions);
  const line =
    "flex min-h-[52px] w-full items-center justify-between gap-3 border-t px-5 text-left text-base font-medium active:bg-secondary disabled:opacity-40";

  return (
    <Window
      title={message.subject || "(no subject)"}
      description="Message actions"
      onClose={onClose}
    >
      <div className="pane-scroll mt-3 pb-2">
        {groups.map((group, gi) => (
          <div key={gi} className={gi > 0 ? "border-t-2 border-border" : ""}>
            {group.map((entry) =>
              entry.href ? (
                <a
                  key={entry.id}
                  href={entry.href}
                  target="_blank"
                  rel="noreferrer"
                  className={line}
                  onClick={() => onClose()}
                >
                  <span className="truncate">{entry.label}</span>
                  <ExternalLink
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground"
                  />
                </a>
              ) : (
                <button
                  key={entry.id}
                  type="button"
                  disabled={entry.disabled}
                  className={line}
                  onClick={() => {
                    onClose();
                    entry.run?.();
                  }}
                >
                  <span className="truncate">{entry.label}</span>
                  {entry.shortcut && (
                    <Key className="text-muted-foreground">
                      {entry.shortcut}
                    </Key>
                  )}
                </button>
              ),
            )}
          </div>
        ))}
      </div>
    </Window>
  );
}
