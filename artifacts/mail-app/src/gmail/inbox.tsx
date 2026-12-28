import { SendBar, useOutbox } from "@/components/mail/outbox";
import { modifier } from "@/lib/shortcut-key";
import {
  WritingCommands,
  type WritingMode,
} from "@/components/mail/writing-commands";
import { GmailActivity } from "./activity";
import { Window } from "@/components/mail/overlays";
import type { Theme } from "@/hooks/use-theme";
import { useReadingAttributes } from "@/hooks/use-reading";
import { GmailReadingMenu } from "@/components/mail/reading-settings";
import { useGmailAhead } from "./use-gmail-ahead";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Star,
  PenLine,
  ExternalLink,
} from "lucide-react";
import type { Gmail, Message } from "./client";
import { listTime } from "@/lib/mail";
import { Mark } from "@/components/mail/bits";

const folders = {
  Inbox: "in:inbox",
  Starred: "is:starred",
  Sent: "in:sent",
  Archived: "-in:inbox -in:sent -in:drafts",
  Trash: "in:trash",
};
const control = "btn-quiet";
const primary = "btn";
type Draft = { to: string; subject: string; text: string; reply?: Message };
export default function GmailInbox({
  theme,
  onTheme,
  api,
  expired,
  address,
  close,
  disconnect,
}: {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  expired: boolean;
  api: Gmail;
  address: string;
  close: () => void;
  disconnect: () => Promise<void>;
}) {
  const readingAttributes = useReadingAttributes();
  const write = api.access === "modify";
  const [rows, setRows] = useState<Message[]>([]),
    [index, setIndex] = useState(0),
    [reading, setReading] = useState(false);
  const [content, setContent] = useState<{ id: string; text: string }>();
  const [folder, setFolder] = useState<keyof typeof folders>("Inbox");
  const [input, setInput] = useState(""),
    [query, setQuery] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const [mode, setMode] = useState<WritingMode>(null);
  const [commands, setCommands] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [page, setPage] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false),
    [saving, setSaving] = useState(false);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const current = rows[index];
  const id = current?.id;
  const { direction, point } = useGmailAhead(
    api,
    rows,
    index,
    reading,
    online && !expired && !draft,
  );
  const bodyText =
    reading && id
      ? content?.id === id
        ? content.text
        : api.peek?.(id)
      : undefined;
  const generation = useRef(0);
  const seen = useRef("");
  const refresh = () => {
    api.invalidateLists?.();
    setReading(false);
    setRevision((r) => r + 1);
  };
  // A delayed send must not close a different message opened during the wait.
  const viewRef = useRef<string | null>(null);
  viewRef.current = reading || draft || expired ? null : folder;
  const outbox = useOutbox<Draft>({
    blocked: expired || !write || !online,
    async deliver(message) {
      await api.send(message.to, message.subject, message.text, message.reply);
      setNotice("Sent through Gmail.");
      api.invalidateLists?.();
      if (viewRef.current === "Sent") setRevision((r) => r + 1);
    },
    restore(message) {
      if (draft) return false;
      setError("");
      setNotice("");
      setCommands(false);
      submitting.current = false;
      setDraft(message);
      return true;
    },
  });
  const hasPending = outbox.entries.length > 0;
  const submitting = useRef(false);
  function problem(e: unknown) {
    setError(e instanceof Error ? e.message : "Gmail request failed.");
  }
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  useEffect(() => {
    if (!draft) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);
  async function load(token?: string) {
    const ticket = ++generation.current;
    setLoading(true);
    setError("");
    if (!token) {
      setRows([]);
      setIndex(0);
      setPage(undefined);
    }
    let receiving = true;
    const live = () => receiving && ticket === generation.current;
    const append = (batch: Message[]) => {
      if (!live()) return;
      setRows((old) => {
        const existing = new Set(old.map((m) => m.id));
        return old.concat(batch.filter((m) => !existing.has(m.id)));
      });
    };
    let delivered = 0;
    try {
      const result = await api.list(
        query || folders[folder],
        token,
        (batch) => {
          delivered += batch.length;
          append(batch);
        },
        live,
      );
      if (!live()) return;
      if (!delivered) append(result.rows);
      setPage(result.next);
    } catch (e) {
      if (ticket === generation.current) problem(e);
    } finally {
      receiving = false;
      if (ticket === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [folder, query, revision]);
  async function change(add: string[], remove: string[]) {
    if (!write || !current || saving || !online) return;
    setSaving(true);
    setError("");
    const ticket = generation.current;
    try {
      const result = await api.labels(current.id, add, remove);
      if (ticket !== generation.current) return;
      const gone =
        !query &&
        ((folder === "Inbox" && remove.includes("INBOX")) ||
          (folder === "Starred" && remove.includes("STARRED")) ||
          (folder === "Archived" && add.includes("INBOX")));
      if (gone) {
        setRows((old) => old.filter((row) => row.id !== current.id));
        setIndex((i) => Math.max(0, Math.min(i, rows.length - 2)));
        if (rows.length === 1) setReading(false);
      } else
        setRows((old) =>
          old.map((row) =>
            row.id === current.id
              ? { ...row, labels: result.labelIds ?? [] }
              : row,
          ),
        );
    } catch (e) {
      problem(e);
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    if (!reading || !id) {
      seen.current = "";
      return;
    }
    let live = true;
    setError("");
    if (api.peek?.(id) !== undefined) {
      void api.read(id);
      return;
    }
    setContent(undefined);
    api
      .read(id)
      .then((text) => {
        if (live) setContent({ id, text });
      })
      .catch((e) => {
        if (live) problem(e);
      });
    return () => {
      live = false;
    };
  }, [reading, id, revision]);
  useEffect(() => {
    if (
      reading &&
      current &&
      bodyText !== undefined &&
      write &&
      current.labels.includes("UNREAD") &&
      !saving &&
      online &&
      seen.current !== id
    ) {
      seen.current = current.id;
      void change([], ["UNREAD"]);
    }
  }, [reading, id, bodyText, saving, online]);
  useEffect(() => {
    if (!reading)
      document
        .getElementById(`gmail-${id}`)
        ?.scrollIntoView({ block: "nearest" });
  }, [id, reading]);
  function move(delta: 1 | -1) {
    if (!rows[index + delta]) return;
    direction.current = delta;
    setIndex(index + delta);
  }
  function compose(reply?: Message) {
    if (!write) return;
    const recipient = reply?.reply ?? "";
    submitting.current = false;
    setDraft({
      reply,
      to: recipient.match(/<([^<>]+)>/)?.[1] ?? recipient,
      subject: reply
        ? /^re:/i.test(reply.subject)
          ? reply.subject
          : "Re: " + reply.subject
        : "",
      text: "",
    });
    setError("");
    setNotice("");
  }
  function star() {
    if (current?.labels.includes("STARRED")) void change([], ["STARRED"]);
    else void change(["STARRED"], []);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !expired &&
        !draft &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k"
      ) {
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
        (e.target as HTMLElement)?.closest?.("input,textarea,select,button")
      )
        return;
      if (expired) return;
      if (e.repeat && !["j", "k", "ArrowDown", "ArrowUp"].includes(e.key))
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
          if (current) setReading(true);
          break;
        case "Escape":
          setReading(false);
          break;
        case "s":
          star();
          break;
        case "e":
          if (current?.labels.includes("INBOX")) void change([], ["INBOX"]);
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
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  if (expired) {
    const unsent = [
      ...(draft ? [draft] : []),
      ...outbox.entries.map((item) => item.value),
    ];
    return (
      <main className="pane-scroll mx-auto h-dvh max-w-xl p-8">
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
          className={primary}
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
  return (
    <main {...readingAttributes} className="flex h-dvh flex-col px-4 md:px-8">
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
        <header className="ink -mx-4 flex flex-wrap items-center gap-2 px-4 py-3 md:-mx-8 md:px-8">
          <Mark className="mr-1 h-5 w-7" />
          <span className="sr-only">Swift Mail</span>
          <span className="mr-auto min-w-0 truncate text-sm">
            {address} · {write ? "Gmail" : "Read only"}
          </span>
          <GmailReadingMenu theme={theme} setTheme={onTheme} />
          <button
            disabled={hasPending || !!draft || saving}
            className={control}
            onClick={close}
          >
            Sign out
          </button>
          <button
            disabled={hasPending || !!draft || saving || !online}
            className={control}
            onClick={() => {
              if (confirm("Revoke Google access for Swift Mail?"))
                void disconnect().catch(problem);
            }}
          >
            Disconnect
          </button>
        </header>
      )}
      {!online && (
        <p role="status" className="py-3">
          Offline. Only messages already in memory are available.
        </p>
      )}
      {error && (
        <p role="alert" className="py-2 text-destructive">
          {error}{" "}
          {!draft && (
            <button className="underline" onClick={refresh}>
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
        <form
          ref={form}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.defaultPrevented || mode) return;
            if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              const fields = e.currentTarget.querySelectorAll<
                HTMLInputElement | HTMLTextAreaElement
              >("input,textarea");
              fields[fields[0] === e.target ? 1 : 2]?.focus();
            }
          }}
          className="flex mx-auto min-h-0 w-full max-w-[800px] flex-1 flex-col gap-1 py-8"
          onSubmit={(e) => {
            e.preventDefault();
            if (saving || !online || !write || submitting.current) return;
            submitting.current = true;
            outbox.queue(draft);
            setError("");
            setNotice("");
            setMode(null);
            setDraft(undefined);
          }}
        >
          <h1 className="display mb-3 text-[28px]">
            {draft.reply ? "Reply" : "New message"}
          </h1>
          <input
            required
            type="email"
            autoFocus={!draft.reply}
            aria-label="To"
            disabled={saving}
            className="border-b bg-transparent py-3 outline-none focus:border-foreground"
            placeholder="To"
            value={draft.to}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
          />
          <input
            aria-label="Subject"
            disabled={saving}
            className="border-b bg-transparent py-3 outline-none focus:border-foreground"
            placeholder="Subject"
            maxLength={300}
            value={draft.subject}
            onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
          />
          <textarea
            required
            disabled={saving}
            autoFocus={!!draft.reply}
            aria-label="Message"
            className="prose-mail mx-auto min-h-24 w-full max-w-[62ch] flex-1 resize-none bg-transparent py-5 outline-none"
            placeholder="Write a message…"
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button className={primary} disabled={saving || !online}>
              {saving ? "Sending…" : "Send via Gmail"}
            </button>
            <button
              type="button"
              className={control}
              disabled={saving}
              onClick={() => {
                if (!draft.text || confirm("Discard this draft?"))
                  setDraft(undefined);
              }}
            >
              Discard
            </button>
            <WritingCommands
              form={form}
              mode={mode}
              setMode={setMode}
              busy={saving}
              insert={(text) => setDraft({ ...draft, text })}
            />
          </div>
        </form>
      ) : reading && current ? (
        <>
          <div className="flex flex-wrap items-center gap-1 border-b py-3">
            <button
              className="icon-button mr-auto"
              aria-label="Back"
              onClick={() => setReading(false)}
            >
              <ArrowLeft size={18} />
            </button>
            {write && (
              <>
                <button
                  className={control}
                  disabled={saving}
                  onClick={() => compose(current)}
                >
                  Reply
                </button>
                <button
                  className={control}
                  disabled={saving || !online}
                  onClick={star}
                >
                  <Star
                    size={16}
                    aria-label="Star"
                    className={
                      current.labels.includes("STARRED")
                        ? "fill-primary text-primary"
                        : ""
                    }
                  />
                </button>
                {!current.labels.includes("TRASH") && (
                  <button
                    className={control}
                    disabled={!online || saving}
                    onClick={() =>
                      current.labels.includes("INBOX")
                        ? change([], ["INBOX"])
                        : change(["INBOX"], [])
                    }
                  >
                    {current.labels.includes("INBOX")
                      ? "Archive"
                      : "Move to inbox"}
                  </button>
                )}
              </>
            )}
            <button
              className="icon-button"
              aria-label="Previous"
              disabled={!index}
              onClick={() => move(-1)}
            >
              <ChevronUp size={17} />
            </button>
            <button
              className="icon-button"
              aria-label="Next"
              disabled={!rows[index + 1]}
              onClick={() => move(1)}
            >
              <ChevronDown size={17} />
            </button>
          </div>
          <article
            key={id}
            className="pane-scroll mx-auto w-full max-w-3xl flex-1 break-words py-8"
          >
            <h1 className="mail-subject">
              {current.subject || "(no subject)"}
            </h1>
            <p className="mb-8 mt-6 border-t pt-3.5 text-sm text-muted-foreground">
              {current.from} · {new Date(current.date).toLocaleString()}
            </p>
            <div className="prose-mail max-w-[66ch] select-text whitespace-pre-wrap">
              {bodyText !== undefined ? (
                bodyText ||
                "No plain-text version. Open Gmail for formatted mail or attachments."
              ) : error ? (
                ""
              ) : current.snippet ? (
                <>
                  {current.snippet}…
                  <span
                    role="status"
                    className="block text-sm text-muted-foreground"
                  >
                    Loading full message…
                  </span>
                </>
              ) : (
                "Loading…"
              )}
            </div>
            <a
              className="text-link mt-9 inline-flex items-center gap-2 font-medium"
              href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${encodeURIComponent(current.thread)}`}
              target="_blank"
              rel="noreferrer"
            >
              Open in Gmail <ExternalLink size={14} />
            </a>
          </article>
        </>
      ) : (
        <>
          <div className="flex h-16 shrink-0 items-center gap-3 border-b">
            <select
              aria-label="Folder"
              className="display h-10 bg-background text-[22px]"
              value={folder}
              onChange={(e) => {
                setFolder(e.target.value as keyof typeof folders);
                setQuery("");
                setInput("");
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
                setQuery(input.trim());
                (document.activeElement as HTMLElement)?.blur();
              }}
            >
              <input
                id="gmail-search"
                type="search"
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  if (!e.target.value) setQuery("");
                }}
                placeholder="Search all Gmail"
                className="min-w-0 flex-1 rounded-[2px] bg-muted px-3 py-2"
              />
            </form>
            <button
              className="icon-button"
              disabled={loading || !online}
              aria-label="Refresh"
              onClick={refresh}
            >
              <RefreshCw size={17} />
            </button>
            {write && (
              <button
                className="icon-button"
                aria-label="Compose"
                onClick={() => compose()}
              >
                <PenLine size={18} />
              </button>
            )}
          </div>
          <div className="-mx-4 flex min-h-0 flex-1 md:-mx-8">
            <section className="pane-scroll min-w-0 flex-1">
              {rows.map((m, i) => (
                <button
                  key={m.id}
                  id={`gmail-${m.id}`}
                  onPointerEnter={() => point(m.id)}
                  onPointerLeave={() => point()}
                  onFocus={() => point(m.id)}
                  onBlur={() => point()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setIndex(i);
                    setReading(true);
                  }}
                  aria-current={index === i}
                  className={`mail-row grid h-[68px] w-full grid-cols-[minmax(0,1fr)_auto] content-center items-center gap-x-4 gap-y-0.5 px-4 text-left text-[14px] md:h-9 md:grid-cols-[min(19vw,212px)_minmax(0,1fr)_auto] md:px-8 ${index === i ? "mail-current" : "hover:bg-muted"}`}
                >
                  <span
                    className={`truncate ${m.labels.includes("UNREAD") ? "font-bold" : "font-medium"}`}
                  >
                    {m.labels.includes("STARRED") && (
                      <Star
                        size={13}
                        aria-label="Starred"
                        className="mr-1.5 inline fill-current align-[-1px]"
                      />
                    )}
                    {m.from}
                  </span>
                  <span
                    className={`order-last col-span-2 truncate md:order-none md:col-span-1 ${m.labels.includes("UNREAD") ? "font-semibold" : ""}`}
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
              ))}
              {loading ? (
                <p role="status" className="p-4 md:px-8">
                  Loading Gmail…
                </p>
              ) : page ? (
                <button className={control} onClick={() => load(page)}>
                  Load older messages
                </button>
              ) : !rows.length && !error ? (
                <p className="p-4 md:px-8">No matching messages.</p>
              ) : null}
            </section>
            {folder === "Inbox" && !query && (
              <GmailActivity
                api={api}
                rows={rows}
                address={address}
                open={(i) => {
                  setIndex(i);
                  setReading(true);
                }}
              />
            )}
          </div>
        </>
      )}
      <SendBar
        outbox={outbox}
        editing={!!draft}
        label={(item) => [item.to, item.subject].filter(Boolean).join(" · ")}
      />
    </main>
  );
}
