import { memo, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { PenLine, RefreshCw } from "lucide-react";
import { Mark } from "@/components/mail/bits";
import { SendBar, useOutbox } from "@/components/mail/outbox";
import { Window } from "@/components/mail/overlays";
import { GmailReadingMenu } from "@/components/mail/reading-settings";
import { useReadingAttributes } from "@/hooks/use-reading";
import { useTheme } from "@/hooks/use-theme";
import { letGo } from "@/lib/focus";
import { canPredict } from "@/lib/read-queue";
import { modifier } from "@/lib/shortcut-key";
import { useStable } from "@/lib/stable";
import { hold } from "@/lib/unsent";
import { GmailActivity } from "./activity";
import type { Gmail, Message } from "./client";
import { GmailCompose, type Draft } from "./compose";
import { GmailList } from "./list";
import { answerTo } from "./people";
import { textOf } from "./readable";
import { GmailReader } from "./reader";
import { useGmailAhead } from "./use-gmail-ahead";
import { belongs, folders, useGmailList, type Folder } from "./use-gmail-list";

const control = "btn-quiet";
/** Whether something would be lost with this draft. */
const written = ({ reply, to, subject, text }: Draft) =>
  !!(text.trim() || (!reply && (to || subject)));

export default function GmailInbox({
  api,
  active = true,
  expired,
  address,
  close,
  signOut,
  disconnect,
}: {
  api: Gmail;
  /** False while another screen of the app is open. Pending sends carry on. */
  active?: boolean;
  expired: boolean;
  address: string;
  close: () => void;
  signOut: () => Promise<void>;
  disconnect: () => Promise<void>;
}) {
  const readingAttributes = useReadingAttributes();
  const [, go] = useLocation();
  const write = api.access === "modify";
  const [folder, setFolder] = useState<Folder>("Inbox");
  const [query, setQuery] = useState("");
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [commands, setCommands] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  // The choice follows its message when new mail moves it down the list.
  const [chosen, choose] = useState<{ id?: string; at: number }>({ at: 0 });
  const list = useGmailList(
    api,
    folder,
    query,
    reading ? chosen.id : undefined,
    active && !expired,
  );
  const { rows } = list;
  const found = rows.findIndex((m) => m.id === chosen.id);
  const index =
    found < 0 ? Math.max(0, Math.min(chosen.at, rows.length - 1)) : found;
  const current = rows[index] as Message | undefined;
  // Once shown, the highlight belongs to a message and not to a place in the
  // list. New mail then never slips under the next key.
  const here = list.settled ? current?.id : undefined;
  useEffect(() => {
    if (here && here !== chosen.id) choose({ id: here, at: index });
  }, [here, chosen.id]);

  const { direction, point } = useGmailAhead(
    api,
    rows,
    index,
    reading,
    active && online && !expired && !draft,
  );
  /** What is written now, without drawing the page for every key. */
  const writing = useRef<Draft>(undefined);
  const place = useRef(0);
  const moved = useRef({ at: 0, hurry: false });
  // Older mail loads by itself once the person is on the way to it.
  const used = useRef(false);

  const outbox = useOutbox<Draft>({
    blocked: expired || !write || !online,
    async deliver(message) {
      await api.send(message.to, message.subject, message.text, message.reply);
      setNotice("Sent through Gmail.");
      if (folder === "Sent" && !query) list.refresh();
    },
    restore(message) {
      if (draft) return false;
      edit(message);
      return true;
    },
  });
  const pending = outbox.entries.length > 0;

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  useEffect(() => () => hold(writing, false), []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const problem = (e: unknown) =>
    setError(e instanceof Error ? e.message : "Gmail request failed.");
  function show(next: Folder, search: string) {
    setFolder(next);
    setQuery(search);
    setError("");
    choose({ at: 0 });
    place.current = 0;
    direction.current = 1;
  }
  function open(message: Message) {
    moved.current = { at: 0, hurry: false };
    choose({ id: message.id, at: rows.indexOf(message) });
    setReading(true);
  }
  function move(delta: 1 | -1) {
    const next = rows[index + delta];
    if (!next) return;
    used.current = true;
    const now = Date.now();
    moved.current = { at: now, hurry: now - moved.current.at < 150 };
    direction.current = delta;
    choose({ id: next.id, at: index + delta });
  }
  /** The change shows at once. If Gmail refuses, it is undone and explained. */
  function change(message: Message, add: string[], remove: string[]) {
    if (!write || !online) return;
    setError("");
    const job = api.labels(message.id, add, remove, message);
    const leaves =
      !query &&
      belongs(folder, message.labels) &&
      !belongs(folder, api.current(message).labels);
    if (leaves && message.id === current?.id) {
      const after = rows[index + 1];
      const next = after ?? rows[index - 1];
      choose({ id: next?.id, at: after ? index : index - 1 });
      if (!next) setReading(false);
    }
    list.restamp();
    job.catch(problem).finally(list.restamp);
  }
  function star() {
    if (!current) return;
    if (current.labels.includes("STARRED")) change(current, [], ["STARRED"]);
    else change(current, ["STARRED"], []);
  }
  function file() {
    if (!current) return;
    if (current.labels.includes("INBOX")) change(current, [], ["INBOX"]);
    else change(current, ["INBOX"], []);
  }
  function keep(message: Draft) {
    writing.current = message;
    hold(writing, written(message));
  }
  function edit(message: Draft) {
    keep(message);
    setDraft(message);
    setCommands(false);
    setError("");
    setNotice("");
  }
  function compose(reply?: Message, text = "") {
    if (!write) return;
    edit({
      reply,
      to: reply ? answerTo(reply) : "",
      subject: reply
        ? /^re:/i.test(reply.subject)
          ? reply.subject
          : "Re: " + reply.subject
        : "",
      text,
    });
  }
  function done() {
    writing.current = undefined;
    hold(writing, false);
    setDraft(undefined);
  }
  function send(message: Draft) {
    const taken = outbox.queue(message);
    if (taken) done();
    else
      setError(
        write
          ? "Not sent. Check your connection and try again."
          : "Not sent. Gmail is now linked as read only.",
      );
    return taken;
  }

  const key = useStable((e: KeyboardEvent) => {
    // Escape has closed a window in front. The message behind it stays open.
    if (!active || expired || e.defaultPrevented) return;
    // Another window than the one with the shortcuts has the keyboard.
    if (!commands && document.querySelector('[role="dialog"]')) return;
    if (!draft && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setCommands((v) => !v);
      return;
    }
    if (
      draft ||
      document.querySelector('[role="dialog"]') ||
      e.isComposing ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      (e.target as HTMLElement)?.closest?.("input,textarea,select,button") ||
      (e.repeat && !["j", "k", "ArrowDown", "ArrowUp"].includes(e.key))
    )
      return;
    switch (e.key) {
      case "j":
      case "ArrowDown":
        move(1);
        break;
      case "k":
      case "ArrowUp":
        move(-1);
        break;
      case "Enter":
        if (current) open(current);
        break;
      case "Escape":
        setReading(false);
        break;
      case "s":
        star();
        break;
      case "e":
        if (current?.labels.includes("INBOX")) file();
        break;
      case "r":
        if (current) compose(current);
        break;
      case "c":
        compose();
        break;
      case "/":
        document.getElementById("gmail-search")?.focus();
        break;
      default:
        return;
    }
    used.current = true;
    e.preventDefault();
  });
  useEffect(() => {
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [key]);

  const seen = useStable((message: Message) => {
    if (message.labels.includes("UNREAD")) change(message, [], ["UNREAD"]);
  });
  const openMessage = useStable(open);
  const moveBy = useStable(move);
  const back = useStable(() => setReading(false));
  const reply = useStable(() => compose(current));
  const answer = useStable((text: string) => compose(current, text));
  const starIt = useStable(star);
  const fileIt = useStable(file);
  const newMessage = useStable(() => compose());
  const changeList = useStable(show);
  const nearEnd = useStable(() => {
    if (!used.current || list.busy || list.error) return;
    // Three before the end this is no guess any more, and there is still time.
    if (index >= rows.length - 4 || (canPredict() && api.room())) list.older();
  });
  // The list asks for itself. With a message open, going on from one to the
  // next must not end where the list was read to.
  const ending = reading && index >= rows.length - 12;
  useEffect(() => {
    if (ending) nearEnd();
  }, [ending, index, rows.length, list.busy, list.error]);
  const scrolled = useStable(() => {
    used.current = true;
  });
  const leave = useStable((how: () => Promise<void>) => {
    how().catch(problem);
  });

  const label = ({ to, subject }: Draft) =>
    [to, subject].filter(Boolean).join(" · ");
  if (!active)
    // On another screen, what is on its way can still be seen and stopped.
    return pending ? (
      <div className="order-last shrink-0">
        <SendBar
          outbox={{
            ...outbox,
            undo(item) {
              outbox.undo(item);
              go("/gmail");
            },
          }}
          editing={!!draft}
          label={label}
        />
      </div>
    ) : null;
  if (expired) {
    const unsent = [
      ...(writing.current ? [writing.current] : []),
      ...outbox.entries.map((item) => item.value),
    ];
    return (
      <main className="pane-scroll mx-auto h-dvh w-full max-w-xl p-8">
        <h1 className="display text-[34px]">Gmail session ended</h1>
        <p className="my-4">
          Reconnect to continue.
          {unsent.length > 0 &&
            " Copy unsaved text before leaving this screen. Check Sent before retrying any pending delivery."}
        </p>
        {unsent.map((draft, index) => (
          <textarea
            key={index}
            readOnly
            aria-label="Unsaved draft"
            className="mb-4 h-64 w-full bg-muted p-3"
            value={`${draft.to}\n${draft.subject}\n\n${draft.text}`}
          />
        ))}
        <button
          className="btn"
          onClick={() => {
            if (
              !unsent.length ||
              confirm(
                unsent.length === 1
                  ? "Leave and discard this draft?"
                  : "Leave and discard these drafts?",
              )
            )
              close();
          }}
        >
          Back to Gmail setup
        </button>
      </main>
    );
  }
  const trouble = error || list.error;
  return (
    <main
      {...readingAttributes}
      className="flex h-dvh min-h-0 flex-col px-4 md:px-8"
    >
      {commands && (
        <Window
          title="Gmail shortcuts"
          description="Available keyboard shortcuts"
          onClose={() => setCommands(false)}
          className="max-w-md"
        >
          <div className="pane-scroll space-y-3 p-5 text-sm">
            {[
              "J / K · Next / previous message",
              "Enter · Open",
              "Esc · Back",
              "/ · Search",
              ...(write
                ? [
                    "C · Compose",
                    "R · Reply",
                    "E · Archive",
                    "S · Star",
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
      )}
      {!draft && (
        <Top
          address={address}
          write={write}
          online={online}
          pending={pending}
          leave={leave}
          signOut={signOut}
          disconnect={disconnect}
        />
      )}
      {!online && (
        <p role="status" className="py-3">
          Offline. Only messages already in memory are available.
        </p>
      )}
      {trouble && (
        <p role="alert" className="py-2 text-destructive">
          {trouble}{" "}
          {!draft && (
            <button
              className="underline"
              onClick={() => {
                setError("");
                setReading(false);
                list.refresh();
              }}
            >
              Refresh inbox
            </button>
          )}
        </p>
      )}
      {notice && (
        <p role="status" className="py-2 text-primary">
          {notice}
        </p>
      )}
      {draft ? (
        <GmailCompose
          draft={writing.current ?? draft}
          quote={() =>
            draft.reply ? textOf(api.peek(draft.reply.id)).slice(0, 6000) : ""
          }
          online={online}
          onChange={keep}
          onSend={send}
          onDiscard={done}
        />
      ) : reading && current ? (
        <GmailReader
          api={api}
          message={current}
          address={address}
          online={online}
          hurry={moved.current.hurry}
          first={!index}
          last={index === rows.length - 1}
          onSeen={seen}
          onBack={back}
          onReply={reply}
          onAnswer={answer}
          onStar={starIt}
          onFile={fileIt}
          onMove={moveBy}
        />
      ) : (
        <>
          <Bar
            folder={folder}
            query={query}
            write={write}
            blocked={!!list.busy || !online}
            show={changeList}
            onRefresh={list.refresh}
            onCompose={newMessage}
          />
          <div className="-mx-4 flex min-h-0 flex-1 md:-mx-8">
            <GmailList
              key={`${folder} ${query}`}
              rows={rows}
              index={index}
              place={place}
              busy={list.busy}
              more={list.more}
              failed={!!list.error}
              point={point}
              onOpen={openMessage}
              onOlder={list.older}
              onNearEnd={nearEnd}
              onScroll={scrolled}
            />
            {folder === "Inbox" && !query && (
              <GmailActivity
                api={api}
                rows={rows}
                address={address}
                open={openMessage}
              />
            )}
          </div>
        </>
      )}
      <SendBar outbox={outbox} editing={!!draft} label={label} />
    </main>
  );
}

const Top = memo(function Top({
  address,
  write,
  online,
  pending,
  leave,
  signOut,
  disconnect,
}: {
  address: string;
  write: boolean;
  online: boolean;
  /** A message is waiting to be sent, so the way out is closed. */
  pending: boolean;
  leave: (how: () => Promise<void>) => void;
  signOut: () => Promise<void>;
  disconnect: () => Promise<void>;
}) {
  const [theme, setTheme] = useTheme();
  const kind = write ? "Gmail" : "Read only";
  const button = `${control} shrink-0 max-md:px-2`;
  return (
    <header className="ink -mx-4 flex items-center gap-1 px-4 py-2 dark:border-b md:-mx-8 md:gap-2 md:px-8">
      <Link
        href="/inbox"
        title="Trial inbox"
        aria-label="Trial inbox"
        className="mr-1 shrink-0"
      >
        <Mark className="size-8" />
      </Link>
      <span className="mr-auto min-w-0 truncate text-sm">
        {address || kind}
        {address && <span className="max-md:hidden"> · {kind}</span>}
      </span>
      <GmailReadingMenu theme={theme} setTheme={setTheme} />
      <button
        disabled={pending}
        className={button}
        onClick={() => leave(signOut)}
      >
        Sign out
      </button>
      <button
        disabled={pending || !online}
        className={button}
        onClick={() => {
          if (confirm("Revoke Google access for ShreeMail?")) leave(disconnect);
        }}
      >
        Disconnect
      </button>
    </header>
  );
});

const Bar = memo(function Bar({
  folder,
  query,
  write,
  blocked,
  show,
  onRefresh,
  onCompose,
}: {
  folder: Folder;
  query: string;
  write: boolean;
  blocked: boolean;
  show: (folder: Folder, query: string) => void;
  onRefresh: () => void;
  onCompose: () => void;
}) {
  const [input, setInput] = useState(query);
  return (
    <div
      className="flex h-14 shrink-0 items-center gap-3 border-b"
      onClick={letGo}
    >
      <select
        aria-label="Folder"
        className="display h-10 bg-background text-[22px]"
        value={folder}
        onChange={(e) => {
          setInput("");
          show(e.target.value as Folder, "");
          e.target.blur();
        }}
      >
        {Object.keys(folders).map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
      <form
        className="flex min-w-0 flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() !== query) show(folder, input.trim());
          (document.activeElement as HTMLElement)?.blur();
        }}
      >
        <input
          id="gmail-search"
          type="search"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (!e.target.value && query) show(folder, "");
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            // Back to the list, where J and K move again.
            e.preventDefault();
            setInput("");
            if (query) show(folder, "");
            e.currentTarget.blur();
          }}
          placeholder="Search all Gmail"
          className="min-w-0 flex-1 rounded-[2px] bg-muted px-3 py-2"
        />
      </form>
      <button
        className="icon-button"
        disabled={blocked}
        aria-label="Refresh"
        onClick={onRefresh}
      >
        <RefreshCw size={17} />
      </button>
      {write && (
        <button
          className="icon-button"
          aria-label="Compose"
          onClick={onCompose}
        >
          <PenLine size={18} />
        </button>
      )}
    </div>
  );
});
