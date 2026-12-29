import { modifier } from "@/lib/shortcut-key";
import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { format } from "date-fns";
import type { Email } from "@workspace/api-client-react";
import { THEMES, type Theme } from "@/hooks/use-theme";
import { useBack } from "@/lib/back";
import { can, isSnoozed, VIEWS, type ActionId, type View } from "@/lib/mail";
import { suggestReminders } from "@/lib/remind";
import { byTouch } from "@/lib/touch";
import { cn } from "@/lib/utils";
import { Key } from "./bits";

/** In the middle of a screen. On a phone it comes up from below. */
export function Window({
  title,
  description,
  onClose,
  onEscapeKeyDown,
  className,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  className?: string;
  children: ReactNode;
}) {
  useBack("window", true, onClose);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-background/75" />
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-3 max-md:bottom-auto max-md:h-[var(--seen,100dvh)] max-md:items-end max-md:p-0">
          <Dialog.Content
            className={cn(
              "window pop-in sheet pointer-events-auto relative flex max-h-[84dvh] w-full flex-col overflow-hidden rounded-[2px] bg-popover text-popover-foreground outline-none max-md:max-h-[88%] max-md:max-w-none",
              className,
            )}
            onEscapeKeyDown={onEscapeKeyDown}
            onOpenAutoFocus={(e) => {
              if (!byTouch()) return;
              // In a field it would bring up the keyboard over the choices.
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus();
            }}
          >
            <Dialog.Title className="label shrink-0 truncate px-5 pt-4 max-md:pb-1 max-md:pr-16 max-md:pt-[17px]">
              {title}
            </Dialog.Title>
            <Dialog.Description className="sr-only">
              {description}
            </Dialog.Description>
            {children}
            <Dialog.Close
              aria-label="Close"
              className="icon-button absolute right-2 top-1.5 md:hidden"
            >
              <X size={20} strokeWidth={1.7} />
            </Dialog.Close>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const INPUT =
  "h-[60px] shrink-0 border-b-2 border-foreground bg-transparent px-5 text-[24px] font-bold tracking-[-0.025em] outline-none placeholder:font-medium placeholder:text-muted-foreground";

export function RemindMe({
  emails,
  onPick,
  onClose,
}: {
  emails: Email[];
  onPick: (date: Date) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const options = suggestReminders(text);
  const subject =
    emails.length === 1
      ? emails[0].subject || "(no subject)"
      : `${emails.length} messages`;

  return (
    <Window
      title={`Remind me: ${subject}`}
      description="Choose or type a time. The message returns to your inbox then."
      onClose={onClose}
      className="h-[min(420px,84dvh)] max-w-[600px]"
    >
      <Command
        label="Remind me"
        shouldFilter={false}
        loop
        className="flex min-h-0 flex-1 flex-col"
      >
        <Command.Input
          autoFocus={!byTouch()}
          value={text}
          onValueChange={setText}
          placeholder={
            byTouch()
              ? "Or type: fri 9am"
              : "Try: tomorrow, 3d, next week, fri 9am"
          }
          data-testid="input-remind"
          className={INPUT}
        />
        <Command.List className="pane-scroll min-h-0 flex-1 py-2">
          <Command.Empty className="px-5 py-4 text-muted-foreground">
            That isn't a time ahead of now. Try "2 hours", "mon 10am" or "12
            jan".
          </Command.Empty>
          {options.map((option, i) => (
            <Command.Item
              key={option.label}
              value={option.label}
              onSelect={() => onPick(option.date)}
              data-testid={`option-remind-${i}`}
            >
              <span className="flex-1">{option.label}</span>
              <span className="text-[14px] text-muted-foreground">
                {format(option.date, "EEE d MMM, HH:mm")}
              </span>
            </Command.Item>
          ))}
        </Command.List>
      </Command>
    </Window>
  );
}

export interface PaletteHandlers {
  onAction: (action: ActionId) => void;
  onOpen: () => void;
  onMove: (step: 1 | -1) => void;
  onSelect: () => void;
  onClearSelection: () => void;
  onBack: () => void;
  onView: (view: View) => void;
  onSplit: () => void;
  onWrite?: () => void;
  onReaderAI?: (action: "summary" | "replies") => void;
  onCompose: () => void;
  onSearch: () => void;
  onUndo: () => void;
  onHelp: () => void;
  onSettings: () => void;
  onMenu: () => void;
  onTool?: (tool: "drafts" | "ask" | "ai") => void;
  onTheme: (theme: Theme) => void;
  onClose: () => void;
}

interface Entry {
  label: string;
  keys?: string[];
  words?: string[];
  note?: string;
  run: () => void;
}

export function Palette({
  targets,
  reading,
  selecting,
  inboxList,
  canUndo,
  theme,
  ...on
}: PaletteHandlers & {
  /** What an action would apply to: the open message, selection or current row. */
  targets: Email[];
  reading: boolean;
  selecting: boolean;
  inboxList: boolean;
  canUndo: boolean;
  theme: Theme;
}) {
  const some = (action: ActionId) => targets.some((e) => can(action, e));
  const act = (action: ActionId) => () => on.onAction(action);
  const one = targets.length === 1;

  const message: (Entry | false)[] = [
    !reading &&
      one &&
      !selecting && { label: "Open", keys: ["↵"], run: on.onOpen },
    some("done") && {
      label: "Mark Done",
      keys: ["E"],
      words: ["archive"],
      run: act("done"),
    },
    some("inbox") && {
      label: "Mark Not Done",
      keys: ["⇧", "E"],
      words: ["move to inbox", "unarchive", "cancel reminder"],
      note: targets.every(isSnoozed) ? "Cancels the reminder" : undefined,
      run: act("inbox"),
    },
    some("snooze") && {
      label: "Remind Me",
      keys: ["H"],
      words: ["snooze", "later"],
      run: act("snooze"),
    },
    one && { label: "Reply", keys: ["R"], run: act("reply") },
    one && reading && { label: "Reply All", keys: ["↵"], run: act("reply") },
    one && { label: "Forward", keys: ["F"], run: act("forward") },
    targets.length > 0 && {
      label: targets.every((e) => e.starred) ? "Remove Star" : "Star",
      keys: ["S"],
      run: act("star"),
    },
    targets.length > 0 && {
      label: targets.some((e) => e.read) ? "Mark Unread" : "Mark Read",
      keys: ["U"],
      run: act("unread"),
    },
    some("trash") && {
      label: "Move to Trash",
      keys: ["#"],
      words: ["delete"],
      run: act("trash"),
    },
    !reading &&
      targets.length > 0 && {
        label: "Select or Deselect",
        keys: ["X"],
        run: on.onSelect,
      },
    selecting && {
      label: "Clear Selection",
      keys: ["esc"],
      run: on.onClearSelection,
    },
  ];

  const mail: (Entry | false)[] = [
    !!on.onWrite && {
      label: "Write with AI",
      words: ["draft", "assistant"],
      run: on.onWrite,
    },
    {
      label: "Compose",
      keys: ["C"],
      words: ["new message", "write"],
      run: on.onCompose,
    },
    { label: "Search", keys: ["/"], words: ["find"], run: on.onSearch },
    canUndo && { label: "Undo", keys: ["Z"], run: on.onUndo },
    targets.length > 0 && {
      label: "Next Message",
      keys: ["J"],
      run: () => on.onMove(1),
    },
    targets.length > 0 && {
      label: "Previous Message",
      keys: ["K"],
      run: () => on.onMove(-1),
    },
    reading && { label: "Back to List", keys: ["esc"], run: on.onBack },
    inboxList && {
      label: "Switch Split",
      keys: ["Tab"],
      words: ["important", "other"],
      run: on.onSplit,
    },
    !!on.onReaderAI && {
      label: "AI Summary",
      words: ["summarize"],
      run: () => on.onReaderAI?.("summary"),
    },
    !!on.onReaderAI &&
      targets[0]?.folder !== "trash" && {
        label: "Suggest replies",
        words: ["ai", "reply"],
        run: () => on.onReaderAI?.("replies"),
      },
    !!on.onTool && {
      label: "Ask Inbox",
      words: ["ai", "question"],
      run: () => on.onTool?.("ask"),
    },
    !!on.onTool && {
      label: "Drafts",
      words: ["saved", "automatic"],
      run: () => on.onTool?.("drafts"),
    },
    !!on.onTool && {
      label: "AI Settings",
      words: ["claude", "openai", "anthropic", "key"],
      run: () => on.onTool?.("ai"),
    },
    !!on.onTool && {
      label: "Connected assistants",
      words: ["mcp", "claude", "chatgpt", "approve"],
      run: () => on.onTool?.("ai"),
    },
    {
      label: "Settings",
      keys: [","],
      words: ["appearance", "theme", "account", "preferences"],
      run: on.onSettings,
    },
    { label: "Open Folder List", keys: ["←"], words: ["menu"], run: on.onMenu },
    {
      label: "Keyboard Shortcuts",
      keys: ["?"],
      words: ["help"],
      run: on.onHelp,
    },
  ];

  const row = ({ label, keys = [], words, note, run }: Entry) => (
    <Command.Item
      key={label}
      value={label}
      keywords={words}
      onSelect={run}
      data-testid={`command-${label.toLowerCase().replace(/\s+/g, "-")}`}
    >
      <span className="flex-1">{label}</span>
      {note && (
        <span className="text-[13px] text-muted-foreground">{note}</span>
      )}
      <span className="flex gap-1 text-muted-foreground">
        {keys.map((k) => (
          <Key key={k}>{k}</Key>
        ))}
      </span>
    </Command.Item>
  );
  const rows = (entries: (Entry | false)[]) =>
    entries.filter((e): e is Entry => !!e).map(row);

  return (
    <Window
      title="Command menu"
      description="Type to find a command, then press Enter."
      onClose={on.onClose}
      className="h-[min(540px,84dvh)] max-w-[600px]"
    >
      <Command
        label="Command menu"
        loop
        className="flex min-h-0 flex-1 flex-col"
      >
        <Command.Input
          autoFocus={!byTouch()}
          placeholder="Type a command"
          data-testid="input-command"
          className={INPUT}
        />
        <Command.List className="pane-scroll min-h-0 flex-1 scroll-py-2 py-2">
          <Command.Empty className="px-5 py-4 text-muted-foreground">
            No command by that name.
          </Command.Empty>
          {targets.length > 0 && (
            <Command.Group
              heading={
                one
                  ? targets[0].subject || "(no subject)"
                  : `${targets.length} selected`
              }
            >
              {rows(message)}
            </Command.Group>
          )}
          <Command.Group heading="Mail">{rows(mail)}</Command.Group>
          <Command.Group heading="Go to">
            {VIEWS.map((v) =>
              row({
                label: `Go to ${v.label}`,
                keys: ["G", v.chord.toUpperCase()],
                run: () => on.onView(v.id),
              }),
            )}
          </Command.Group>
          <Command.Group heading="Theme">
            {THEMES.map((t) =>
              row({
                label: `${t.label} Theme`,
                note: t.id === theme ? "Current" : undefined,
                run: () => on.onTheme(t.id),
              }),
            )}
          </Command.Group>
        </Command.List>
      </Command>
    </Window>
  );
}

const HELP: { title: string; rows: [string[], string][] }[] = [
  {
    title: "Act",
    rows: [
      [["E"], "Done"],
      [["⇧", "E"], "Not done"],
      [["H"], "Remind me"],
      [["S"], "Star"],
      [["U"], "Read or unread"],
      [["#"], "Trash"],
      [["X"], "Select"],
      [["Z"], "Undo"],
    ],
  },
  {
    title: "Move",
    rows: [
      [["J", "↓"], "Next message"],
      [["K", "↑"], "Previous message"],
      [["↵"], "Open"],
      [["esc"], "Back"],
      [["Tab"], "Next split"],
      [["⇧", "Tab"], "Previous split"],
      [["←"], "Folder list"],
    ],
  },
  {
    title: "Write and find",
    rows: [
      [["C"], "Compose"],
      [["R"], "Reply"],
      [["↵"], "Reply, in a message"],
      [["F"], "Forward"],
      [[modifier, "↵"], "Send"],
      [[modifier, "J"], "Write with AI while composing"],
      [[modifier, ";"], "Insert snippet while writing"],
      [["/"], "Search"],
      [[","], "Settings"],
      [[modifier, "K"], "Command menu"],
      [["?"], "This list"],
    ],
  },
  {
    title: "Go to",
    rows: VIEWS.map((v) => [["G", v.chord.toUpperCase()], v.label]),
  },
];

const SWIPES: (typeof HELP)[number]["rows"] = [
  [["Swipe left"], "Done"],
  [["Swipe right"], "Remind me"],
  [["Pull down"], "Check for new mail"],
  [["Tap beside the name"], "Select"],
  [["Swipe from the edge"], "Back"],
];

export function Help({
  onClose,
  gmail = false,
}: {
  onClose: () => void;
  gmail?: boolean;
}) {
  if (byTouch())
    return (
      <Window
        title="Swipes"
        description="What a finger does in this inbox."
        onClose={onClose}
        className="max-w-[480px]"
      >
        <dl className="pane-scroll px-5 pb-5 pt-2">
          {SWIPES.map(([how, what]) => (
            <div
              key={what}
              className="flex min-h-[50px] items-center justify-between gap-4 border-t py-2 first:border-t-0"
            >
              <dt className="font-medium">{what}</dt>
              <dd className="text-right text-muted-foreground">{how}</dd>
            </div>
          ))}
        </dl>
      </Window>
    );
  return (
    <Window
      title="Keyboard shortcuts"
      description="Shortcuts for this inbox."
      onClose={onClose}
      className="max-w-[720px]"
    >
      <div
        className="pane-scroll grid gap-x-14 gap-y-7 px-5 pb-7 pt-4 outline-none sm:grid-cols-2"
        tabIndex={0}
      >
        {(gmail
          ? HELP.map((group) => ({
              ...group,
              rows: group.rows
                .filter(([keys]) =>
                  [
                    "C",
                    "R",
                    "F",
                    `${modifier} J`,
                    `${modifier} ;`,
                    `${modifier} ↵`,
                    `${modifier} K`,
                    "J ↓",
                    "K ↑",
                    "S",
                    "E",
                    "U",
                    "#",
                    "Z",
                    "/",
                    ",",
                    "↵",
                    "esc",
                  ].includes(keys.join(" ")),
                )
                .filter(([, label]) => !label.startsWith("Reply,")),
            })).filter((group) => group.rows.length)
          : HELP
        ).map((group) => (
          <section key={group.title}>
            <h3 className="label mb-1.5 border-b-2 border-foreground pb-2">
              {group.title}
            </h3>
            <dl>
              {group.rows.map(([keys, label]) => (
                <div
                  key={label}
                  className="flex h-[30px] items-center justify-between"
                >
                  <dt>{label}</dt>
                  <dd className="flex gap-1 text-muted-foreground">
                    {keys.map((k) => (
                      <Key key={k}>{k}</Key>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Window>
  );
}
