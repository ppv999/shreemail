import { useEffect, useMemo, useRef, useState } from "react";
import { Command } from "cmdk";
import { Key } from "@/components/mail/bits";
import { INPUT, Window } from "@/components/mail/overlays";
import type { SettingsSection } from "@/components/mail/settings";
import { THEMES, useTheme } from "@/hooks/use-theme";
import { listTime } from "@/lib/mail";
import { modifier, switchKey, switchKeys } from "@/lib/shortcut-key";
import { byTouch } from "@/lib/touch";
import type { Gmail } from "./client";
import { mostMailboxes, type Inboxes } from "./mailboxes";
import { buildMenuGroups, type MessageMenuActions } from "./menu";
import type { Message } from "./message";
import { person, who } from "./people";
import { matchesWords, plain, searchWords } from "./search-words";
import type { ResolvedTray } from "./trays";
import { folders, type Folder } from "./use-gmail-list";

type Entry = {
  id: string;
  label: string;
  keys?: string[];
  /** Other words somebody may look for it with. */
  words?: string;
  run: () => void;
};

const otherWords: Record<string, string> = {
  file: "archive done move inbox unarchive",
  trash: "delete remove bin",
  "delete-draft": "discard remove trash",
  untrash: "restore undelete",
  unread: "read unread mark",
  star: "flag favorite favourite important",
  "reply-all": "respond answer everyone",
  reply: "respond answer",
  forward: "share send on",
  "find-from": "search sender",
  "open-in-gmail": "browser original",
};

/** The first few of each kind: this is for finding one, not for browsing. */
const few = 5;
const none: Message[] = [];

export type CommandMenuProps = {
  api: Gmail;
  write: boolean;
  online: boolean;
  /** The open message, or the one the highlight is on. */
  current?: Message;
  reading: boolean;
  canUndo: boolean;
  ai: boolean;
  trays: ResolvedTray[];
  inboxes?: Inboxes;
  /** Starts with the list of shortcuts. */
  help: boolean;
  actions: MessageMenuActions;
  nameOf: (address: string) => string | undefined;
  onOpen: (message: Message) => void;
  onMove: (step: 1 | -1) => void;
  onBack: () => void;
  onCompose: () => void;
  onSearch: (text?: string) => void;
  onUndo: () => void;
  onRefresh: () => void;
  onFolder: (folder: Folder) => void;
  onTray: (id: string | null) => void;
  onSettings: (section: SettingsSection) => void;
  onClose: () => void;
};

/** Every command of the Gmail screen, and any message or draft, by name. */
export default function CommandMenu({
  api,
  write,
  online,
  current,
  reading,
  canUndo,
  ai,
  trays,
  inboxes,
  help,
  actions,
  nameOf,
  ...on
}: CommandMenuProps) {
  const [listing, setListing] = useState(help);
  const [text, setText] = useState("");
  // The highlight is on the best match until the person moves it.
  const [chosen, setChosen] = useState("");
  const byHand = useRef(false);
  // A command is for the mail, not for the button that had the keyboard.
  const ran = useRef(false);
  function finish() {
    ran.current = true;
    on.onClose();
  }
  const [theme, setTheme] = useTheme();
  const asked = text.trim();
  const words = useMemo(() => searchWords(asked), [asked]);
  const { found, state } = useFound(api, asked, online);

  const message: Entry[] = !current
    ? []
    : [
        ...(reading || current.labels.includes("DRAFT")
          ? []
          : [
              {
                id: "open",
                label: "Open",
                keys: ["↵"],
                words: "read",
                run: () => on.onOpen(current),
              },
            ]),
        ...buildMenuGroups(current, actions)
          .flat()
          .filter((entry) => !entry.disabled)
          .map(({ id, label, shortcut, href, run }) => ({
            id,
            label,
            keys: shortcut ? [shortcut] : [],
            words: otherWords[id],
            run: () =>
              href
                ? void window.open(href, "_blank", "noopener,noreferrer")
                : run?.(),
          })),
      ];
  const mail: Entry[] = [
    ...(write
      ? [
          {
            id: "compose",
            label: "Compose",
            keys: ["C"],
            words: "new message write email",
            run: on.onCompose,
          },
        ]
      : []),
    {
      id: "search",
      label: "Search",
      keys: ["/"],
      words: "find",
      run: () => on.onSearch(),
    },
    ...(canUndo
      ? [
          {
            id: "undo",
            label: "Undo",
            keys: ["Z"],
            words: "take back",
            run: on.onUndo,
          },
        ]
      : []),
    ...(current
      ? [
          {
            id: "next",
            label: "Next message",
            keys: ["J"],
            words: "down",
            run: () => on.onMove(1),
          },
          {
            id: "previous",
            label: "Previous message",
            keys: ["K"],
            words: "up",
            run: () => on.onMove(-1),
          },
        ]
      : []),
    ...(reading
      ? [
          {
            id: "back",
            label: "Back to list",
            keys: ["esc"],
            words: "close",
            run: on.onBack,
          },
        ]
      : []),
    {
      id: "refresh",
      label: "Check for new mail",
      words: "refresh reload sync",
      run: on.onRefresh,
    },
  ];
  const places: Entry[] = [
    ...(Object.keys(folders) as Folder[]).map((name) => ({
      id: `folder-${name}`,
      label: name,
      keys: name === "Inbox" && trays.length ? ["0"] : [],
      words: `go to folder ${name === "Archived" ? "archive all done" : name === "Trash" ? "bin deleted" : ""}`,
      run: () => on.onFolder(name),
    })),
    ...trays.map((tray, i) => ({
      id: `tray-${tray.id}`,
      label: tray.name,
      keys: [String(i + 1)],
      words: "go to tray",
      run: () => on.onTray(tray.id),
    })),
    ...(inboxes && inboxes.list.length > 1
      ? inboxes.list.flatMap((box, i) =>
          box.id === inboxes.open
            ? []
            : [
                {
                  id: `inbox-${box.id}`,
                  label: box.address,
                  keys: i < 5 ? [switchKey, String(i + 1)] : [],
                  words: "switch inbox account go to",
                  run: () => inboxes.choose(box.id),
                },
              ],
        )
      : []),
  ];
  const settings: Entry[] = [
    {
      id: "settings",
      label: "Settings",
      keys: [","],
      words: "preferences appearance font text size spacing color",
      run: () => on.onSettings("appearance"),
    },
    {
      id: "trays",
      label: "Custom Trays",
      words: "settings add new edit tray split",
      run: () => on.onSettings("trays"),
    },
    ...(ai
      ? [
          {
            id: "ai",
            label: "AI settings",
            words: "key claude openai anthropic",
            run: () => on.onSettings("ai"),
          },
        ]
      : []),
    {
      id: "account",
      label: "Account",
      words: "settings sign out log out disconnect",
      run: () => on.onSettings("account"),
    },
    ...(inboxes && inboxes.list.length < mostMailboxes
      ? [
          {
            id: "add-inbox",
            label: "Add an inbox",
            words: "account another gmail link",
            run: inboxes.add,
          },
        ]
      : []),
    ...THEMES.filter(({ id }) => id !== theme).map(({ id, label }) => ({
      id: `theme-${id}`,
      label: `Theme: ${label}`,
      words: "appearance mode",
      run: () => setTheme(id),
    })),
  ];
  const shortcuts: Entry = {
    id: "shortcuts",
    label: "Keyboard shortcuts",
    keys: ["?"],
    words: "help keys",
    run: () => setListing(true),
  };

  if (listing)
    return (
      <Shortcuts
        write={write}
        several={!!inboxes && inboxes.list.length > 1}
        onClose={on.onClose}
      />
    );

  const row = ({ id, label, keys, run }: Entry) => (
    <Command.Item
      key={id}
      value={id}
      onSelect={() => {
        if (id !== "shortcuts") finish();
        run();
      }}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!keys?.length && (
        <span className="by-key flex shrink-0 gap-1">
          {keys.map((key) => (
            <Key key={key}>{key}</Key>
          ))}
        </span>
      )}
    </Command.Item>
  );
  const letter = (m: Message) => (
    <Command.Item
      key={m.id}
      value={`message-${m.id}`}
      onSelect={() => {
        finish();
        on.onOpen(m);
      }}
    >
      <span className="w-32 shrink-0 truncate font-medium md:w-40">
        {who(m, nameOf)}
      </span>
      <span className="min-w-0 flex-1 truncate">
        {m.subject || "(no subject)"}
      </span>
      <span className="shrink-0 text-[13px] text-muted-foreground">
        {listTime(new Date(m.date).toISOString())}
      </span>
    </Command.Item>
  );

  const small = asked.toLowerCase();
  const starts = ({ label }: Entry) => label.toLowerCase().startsWith(small);
  const commands = words.length
    ? [...message, ...mail, ...places, ...settings, shortcuts]
        .filter(({ label, words: more = "" }) => {
          const all = plain(`${label} ${more}`);
          return words.every((word) => all.includes(word));
        })
        .sort((a, b) => Number(starts(b)) - Number(starts(a)))
        .slice(0, 6)
    : [];
  const drafts = found.filter((m) => m.labels.includes("DRAFT")).slice(0, few);
  const letters = found
    .filter((m) => !m.labels.includes("DRAFT"))
    .slice(0, few);
  const senders = new Map<string, string>();
  if (words.length)
    for (const m of found) {
      const { name, address } = person(m.from);
      if (
        senders.size < 3 &&
        !m.labels.includes("SENT") &&
        !m.labels.includes("DRAFT") &&
        address.includes("@") &&
        !senders.has(address.toLowerCase()) &&
        words.every((word) => plain(m.from).includes(word))
      )
        senders.set(address.toLowerCase(), nameOf(address) ?? name);
    }

  // What is on offer, best first.
  const ids = asked
    ? [
        ...commands.map(({ id }) => id),
        ...[...drafts, ...letters].map(({ id }) => `message-${id}`),
        "search-all",
        ...[...senders.keys()].map((address) => `from-${address}`),
      ]
    : [...message, ...mail, ...places, ...settings, shortcuts].map(
        ({ id }) => id,
      );

  return (
    <Window
      title="Command menu"
      description="Type a command, or words from a message or draft. Press Enter to choose."
      onClose={on.onClose}
      onCloseAutoFocus={(e) => ran.current && e.preventDefault()}
      className="h-[min(520px,84dvh)] max-w-[640px]"
    >
      <Command
        label="Command menu"
        shouldFilter={false}
        loop
        value={ids.includes(chosen) ? chosen : ids[0]}
        onValueChange={(id) => {
          if (byHand.current) setChosen(id);
        }}
        onKeyDownCapture={() => {
          byHand.current = true;
        }}
        onPointerMoveCapture={() => {
          byHand.current = true;
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Command.Input
          autoFocus={!byTouch()}
          value={text}
          onValueChange={(typed) => {
            byHand.current = false;
            setChosen("");
            setText(typed);
          }}
          placeholder="Type a command or find mail"
          className={INPUT}
        />
        <Command.List className="pane-scroll min-h-0 flex-1 pb-3">
          {asked ? (
            <>
              {commands.length > 0 && (
                <Command.Group heading="Commands">
                  {commands.map(row)}
                </Command.Group>
              )}
              {drafts.length > 0 && (
                <Command.Group heading="Drafts">
                  {drafts.map(letter)}
                </Command.Group>
              )}
              {letters.length > 0 && (
                <Command.Group heading="Mail">
                  {letters.map(letter)}
                </Command.Group>
              )}
              <Command.Group heading="Search">
                {[...senders].map(([address, name]) =>
                  row({
                    id: `from-${address}`,
                    label: `Mail from ${name}`,
                    run: () => actions.onFindFrom(address),
                  }),
                )}
                {row({
                  id: "search-all",
                  label: `Search all mail for “${asked}”`,
                  run: () => on.onSearch(asked),
                })}
              </Command.Group>
              {state && (
                <p
                  role="status"
                  className="px-5 pt-3 text-[13px] text-muted-foreground"
                >
                  {state}
                </p>
              )}
            </>
          ) : (
            <>
              {message.length > 0 && (
                <Command.Group heading={current?.subject || "(no subject)"}>
                  {message.map(row)}
                </Command.Group>
              )}
              <Command.Group heading="Mail">{mail.map(row)}</Command.Group>
              <Command.Group heading="Go to">{places.map(row)}</Command.Group>
              <Command.Group heading="Settings">
                {[...settings, shortcuts].map(row)}
              </Command.Group>
            </>
          )}
        </Command.List>
      </Command>
    </Window>
  );
}

/**
 * Messages and drafts with these words, newest first. Those already here show
 * at once; Gmail is asked when the person stops typing.
 */
function useFound(api: Gmail, asked: string, online: boolean) {
  const [answer, setAnswer] = useState({
    asked: "",
    rows: none,
    failed: false,
  });
  const words = useMemo(() => searchWords(asked), [asked]);
  // Only as often as leaves room for what else is done with Gmail.
  const asks = online && asked.length > 2 && api.room();
  useEffect(() => {
    if (!asks) return;
    const stop = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .find(
          // Apart, so that many messages cannot push the drafts out.
          [`in:drafts (${asked})`, `-in:drafts (${asked})`],
          few,
          stop.signal,
        )
        .then(
          (found) => ({ rows: found.flat(), failed: false }),
          () => ({ rows: none, failed: true }),
        )
        .then((got) => {
          if (!stop.signal.aborted) setAnswer({ asked, ...got });
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [api, asked, asks]);
  const answered = answer.asked === asked;
  const found = useMemo(() => {
    const here = words.length
      ? api.knownMatching((m) => !m.report && matchesWords(words, m))
      : [];
    const ids = new Set(here.map((m) => m.id));
    const more = answered ? answer.rows.filter((m) => !ids.has(m.id)) : [];
    return here.concat(more.map(api.current)).sort((a, b) => b.date - a.date);
  }, [api, words, answered, answer]);
  return {
    found,
    state: !asked
      ? ""
      : asks && !answered
        ? "Searching Gmail…"
        : answered && answer.failed
          ? "Gmail did not answer. This is the mail already here."
          : asks && !found.length
            ? "No mail or draft with these words."
            : "",
  };
}

/** Every shortcut of the Gmail screen. */
export function Shortcuts({
  write,
  several,
  onClose,
}: {
  write: boolean;
  several: boolean;
  onClose: () => void;
}) {
  return (
    <Window
      title="Gmail shortcuts"
      description="Available keyboard shortcuts"
      onClose={onClose}
      className="max-w-md"
    >
      <div className="pane-scroll space-y-3 p-5 text-sm">
        {[
          `${modifier} K · Command menu, or writing commands while composing`,
          "? · This list",
          "J / K · Next / previous message",
          "Enter · Open",
          "Esc · Back",
          "[ / ] · Previous / next tray",
          "0 / 1–5 · Inbox / tray 1–5",
          ...(several ? [`${switchKeys} · Switch inbox`] : []),
          "/ · Search",
          ", · Settings",
          "Menu / Shift+F10 · Message menu (or Edit tray on a tray)",
          ...(write
            ? [
                "C · Compose",
                "R · Reply",
                "A · Reply all",
                "F · Forward",
                "E · Archive",
                "# · Move to trash",
                "U · Mark read or unread",
                "S · Star",
                "Z · Undo",
                `${modifier} J · Write with AI while composing`,
                `${modifier} ; · Insert snippet while writing`,
                `${modifier} Enter · Send`,
              ]
            : []),
        ].map((row) => (
          <p key={row}>{row}</p>
        ))}
      </div>
    </Window>
  );
}
