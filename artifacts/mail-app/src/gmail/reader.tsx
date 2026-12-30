import {
  memo,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Ellipsis,
  ExternalLink,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  Reply,
  Star,
  Trash2,
} from "lucide-react";
import type { Gmail } from "./client";
import type { Attachment, Message } from "./message";
import { Assist } from "@/components/mail/assist";
import { Personal } from "@/components/mail/personal";
import { Thumb, ThumbBar } from "@/components/mail/thumb";
import { useLoaded } from "@/hooks/use-loaded";
import { letGo } from "@/lib/focus";
import { fullTime, listTime } from "@/lib/mail";
import type { MessageMenuActions } from "./menu";
import { who, written } from "./people";
import { blocks, textOf, type Body, type Piece, type Styled } from "./readable";

const loadMenu = () => import("./menu");
const control = "btn-quiet";

export const GmailReader = memo(function GmailReader({
  api,
  message,
  address,
  online,
  hurry,
  first,
  last,
  menuActions,
  menuOpen = false,
  onMenu,
  onMissing,
  onSeen,
  onBack,
  onReply,
  onAnswer,
  onStar,
  onUnread,
  onTrash,
  onFile,
  onMove,
}: {
  api: Gmail;
  message: Message;
  address: string;
  online: boolean;
  /** The person is passing by on the way to another message. */
  hurry: boolean;
  first: boolean;
  last: boolean;
  menuActions: MessageMenuActions;
  menuOpen?: boolean;
  onMenu?: (trigger: HTMLButtonElement) => void;
  /** A part of this screen did not load. */
  onMissing: () => void;
  onSeen: (message: Message) => void;
  onBack: () => void;
  onReply: () => void;
  /** Starts a reply with this text. */
  onAnswer: (text: string) => void;
  onStar: () => void;
  onUnread: () => void;
  onTrash: () => void;
  /** Archives the message, or moves it back to the inbox. */
  onFile: () => void;
  onMove: (delta: 1 | -1) => void;
}) {
  const [more, setMore] = useState(false);
  const sheet = useLoaded(loadMenu, more, () => {
    setMore(false);
    onMissing();
  });
  const has = (label: string) => message.labels.includes(label);
  return (
    <>
      <div
        className="flex flex-wrap items-center gap-1 border-b py-3 max-md:py-1.5"
        onClick={letGo}
      >
        <button
          className="icon-button mr-auto"
          aria-label="Back"
          onClick={onBack}
        >
          <ArrowLeft size={18} />
        </button>
        {api.access === "modify" && (
          // A phone has these below the message.
          <span className="contents max-md:hidden">
            <button className={control} onClick={onReply}>
              Reply
            </button>
            <button className={control} disabled={!online} onClick={onStar}>
              <Star
                size={16}
                aria-label="Star"
                className={has("STARRED") ? "fill-primary text-primary" : ""}
              />
            </button>
            <button
              className={control}
              disabled={!online}
              aria-label={has("UNREAD") ? "Mark as read" : "Mark as unread"}
              title={has("UNREAD") ? "Mark as read (U)" : "Mark as unread (U)"}
              onClick={onUnread}
            >
              {has("UNREAD") ? (
                <MailOpen size={16} aria-hidden="true" />
              ) : (
                <Mail size={16} aria-hidden="true" />
              )}
            </button>
            {!has("TRASH") && (
              <>
                <button
                  className={control}
                  disabled={!online}
                  aria-label="Move to trash"
                  title="Move to trash (#)"
                  onClick={onTrash}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
                <button className={control} disabled={!online} onClick={onFile}>
                  {has("INBOX") ? "Archive" : "Move to inbox"}
                </button>
              </>
            )}
          </span>
        )}
        {onMenu && (
          <button
            type="button"
            className={`${control} max-md:hidden`}
            aria-label="More"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="More"
            onClick={(e) => onMenu(e.currentTarget)}
          >
            <Ellipsis size={16} aria-hidden="true" />
          </button>
        )}
        <button
          className="icon-button"
          aria-label="Previous"
          disabled={first}
          onClick={() => onMove(-1)}
        >
          <ChevronUp size={17} />
        </button>
        <button
          className="icon-button"
          aria-label="Next"
          disabled={last}
          onClick={() => onMove(1)}
        >
          <ChevronDown size={17} />
        </button>
      </div>
      <Article
        key={message.id}
        api={api}
        message={message}
        address={address}
        online={online}
        hurry={hurry}
        onSeen={onSeen}
        onAnswer={onAnswer}
      />
      <ThumbBar className="-mx-4">
        {api.access === "modify" && !has("TRASH") && (
          <Thumb
            icon={has("INBOX") ? Archive : Inbox}
            label={has("INBOX") ? "Archive" : "To inbox"}
            disabled={!online}
            onClick={onFile}
          />
        )}
        {api.access === "modify" && (
          <>
            <Thumb
              icon={Star}
              label={has("STARRED") ? "Starred" : "Star"}
              filled={has("STARRED")}
              disabled={!online}
              onClick={onStar}
            />
            <Thumb icon={Reply} label="Reply" onClick={onReply} />
          </>
        )}
        <Thumb icon={Ellipsis} label="More" onClick={() => setMore(true)} />
      </ThumbBar>
      {more && sheet && (
        <sheet.MessageMoreSheet
          message={message}
          actions={menuActions}
          onClose={() => setMore(false)}
        />
      )}
    </>
  );
});

/** One message (and the rest of its conversation, loaded after its text). */
function Article({
  api,
  message,
  address,
  online,
  hurry,
  onSeen,
  onAnswer,
}: {
  api: Gmail;
  message: Message;
  address: string;
  online: boolean;
  hurry: boolean;
  onSeen: (message: Message) => void;
  onAnswer: (text: string) => void;
}) {
  const { id } = message;
  const ai = useContext(Personal);
  const [body, setBody] = useState(() => api.peek(id));
  const [problem, setProblem] = useState("");
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const [thread, setThread] = useState<Message[]>();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  // Back online, a message that did not come is asked for again.
  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  // With J or K held down, ask only for the message the person stops on.
  const [passing, setPassing] = useState(hurry);
  useEffect(() => {
    const timer = window.setTimeout(() => setPassing(false), 150);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (passing) return;
    let live = true;
    setProblem("");
    api.read(id).then(
      (text) => {
        if (live) setBody(text);
      },
      (error) => {
        if (live)
          setProblem(
            error instanceof Error ? error.message : "Gmail request failed.",
          );
      },
    );
    return () => {
      live = false;
    };
  }, [api, id, attempt, passing]);
  const shown = body !== undefined && !passing;
  const attachments = body !== undefined ? (api.attachments?.(id) ?? []) : [];
  useEffect(() => {
    if (shown && online) onSeen(message);
    // Once for each opening: a failed change must not repeat itself.
  }, [shown, online]);
  // Load the rest of the thread strictly after the opened message's own text.
  useEffect(() => {
    if (!shown || !message.thread) return;
    let live = true;
    api
      .thread(message.thread)
      .then((msgs) => {
        if (live) setThread(msgs);
      })
      .catch(() => {
        /* Never hide or delay the opened message if thread loading fails. */
      });
    return () => {
      live = false;
    };
  }, [api, message.thread, shown]);

  const text = () => `${message.subject}\n${textOf(body)}`.slice(0, 40000);
  const hasWords = body === undefined || !!textOf(body).trim();
  const inTrash = message.labels.includes("TRASH");
  const conversation = (thread ?? []).filter(
    (m) =>
      m.id === id ||
      (!m.labels.includes("DRAFT") && (inTrash || !m.labels.includes("TRASH"))),
  );
  const openPos = conversation.findIndex((m) => m.id === id);
  const before = openPos > 0 ? conversation.slice(0, openPos) : [];
  const after =
    openPos >= 0 && openPos < conversation.length - 1
      ? conversation.slice(openPos + 1)
      : [];
  const toggleItem = (itemId: string) =>
    setExpanded((prev) => ({ ...prev, [itemId]: !prev[itemId] }));

  return (
    <article className="pane-scroll mx-auto w-full max-w-3xl flex-1 break-words py-8">
      <h1 className="mail-subject">{message.subject || "(no subject)"}</h1>
      {before.length > 0 && (
        <div
          className="mt-6 border-t"
          aria-label="Earlier messages in conversation"
        >
          {before.map((m) => (
            <ThreadRow
              key={m.id}
              api={api}
              message={api.current(m)}
              online={online}
              open={!!expanded[m.id]}
              onToggle={() => toggleItem(m.id)}
              onSeen={onSeen}
            />
          ))}
        </div>
      )}
      <div
        className={
          before.length > 0 ? "mt-4 border-t pt-4" : "mt-6 border-t pt-3.5"
        }
      >
        <p className="text-sm text-muted-foreground">
          {written(message) ? `To: ${message.to}` : message.from} ·{" "}
          {fullTime(new Date(message.date).toISOString())}
          {message.cc && <span className="mt-0.5 block">Cc: {message.cc}</span>}
        </p>
        {/* Without words, as in a mail of pictures, there is nothing to say. */}
        {ai && hasWords && (
          <div onClick={letGo}>
            <Assist
              id={`gmail ${id}`}
              disabled={!shown || !online}
              text={text}
              replies={
                api.access === "modify" ? { text, pick: onAnswer } : undefined
              }
            />
          </div>
        )}
        <div className="prose-mail mt-8 max-w-[66ch] select-text">
          {body !== undefined ? (
            <Text body={body} hasAttachments={attachments.length > 0} />
          ) : (
            <div className="whitespace-pre-wrap">
              {message.snippet && `${message.snippet}…`}
              {!problem && (
                <span
                  role="status"
                  className="late block text-sm text-muted-foreground"
                >
                  Loading full message…
                </span>
              )}
            </div>
          )}
        </div>
        {problem && body === undefined && (
          <div className="mt-4 text-sm">
            <p role="alert">{problem}</p>
            <button className="btn-line mt-3" onClick={retry}>
              Try again
            </button>
          </div>
        )}
        <Attachments
          api={api}
          messageId={id}
          files={attachments}
          online={online}
        />
      </div>
      {after.length > 0 && (
        <div
          className="mt-6 border-t"
          aria-label="Later messages in conversation"
        >
          {after.map((m) => (
            <ThreadRow
              key={m.id}
              api={api}
              message={api.current(m)}
              online={online}
              open={!!expanded[m.id]}
              onToggle={() => toggleItem(m.id)}
              onSeen={onSeen}
            />
          ))}
        </div>
      )}
      <a
        className="text-link mt-9 inline-flex items-center gap-2 font-medium pointer-coarse:min-h-11"
        href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${encodeURIComponent(message.thread)}`}
        target="_blank"
        rel="noreferrer"
      >
        Open in Gmail <ExternalLink size={14} />
      </a>
    </article>
  );
}

/** One other message in the conversation, folded until clicked. */
function ThreadRow({
  api,
  message,
  online,
  open,
  onToggle,
  onSeen,
}: {
  api: Gmail;
  message: Message;
  online: boolean;
  open: boolean;
  onToggle: () => void;
  onSeen: (message: Message) => void;
}) {
  const unread = message.labels.includes("UNREAD");
  if (!open) {
    return (
      <button
        type="button"
        aria-expanded="false"
        data-thread-row={message.id}
        onClick={(e) => {
          e.currentTarget.blur();
          onToggle();
        }}
        className="flex min-h-11 w-full items-center gap-3 border-b py-3 text-left text-sm hover:bg-muted"
      >
        <span
          className={`shrink-0 max-w-[30%] truncate ${unread ? "font-bold" : "font-medium"}`}
        >
          {who(message, api.nameOf)}
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {message.snippet}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {listTime(new Date(message.date).toISOString())}
        </span>
      </button>
    );
  }
  return (
    <UnfoldedThreadMessage
      api={api}
      message={message}
      online={online}
      onCollapse={onToggle}
      onSeen={onSeen}
    />
  );
}

function UnfoldedThreadMessage({
  api,
  message,
  online,
  onCollapse,
  onSeen,
}: {
  api: Gmail;
  message: Message;
  online: boolean;
  onCollapse: () => void;
  onSeen: (message: Message) => void;
}) {
  const { id } = message;
  const [body, setBody] = useState(() => api.peek(id));
  const [problem, setProblem] = useState("");
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    let live = true;
    setProblem("");
    api.read(id).then(
      (text) => {
        if (live) setBody(text);
      },
      (error) => {
        if (live)
          setProblem(
            error instanceof Error ? error.message : "Gmail request failed.",
          );
      },
    );
    return () => {
      live = false;
    };
  }, [api, id, attempt]);

  const shown = body !== undefined;
  const attachments = body !== undefined ? (api.attachments?.(id) ?? []) : [];
  useEffect(() => {
    if (shown && online) onSeen(message);
  }, [shown, online]);

  return (
    <section data-thread-open={id} className="border-b py-4">
      <button
        type="button"
        aria-expanded="true"
        onClick={(e) => {
          e.currentTarget.blur();
          onCollapse();
        }}
        className="w-full text-left text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:py-1"
      >
        {written(message) ? `To: ${message.to}` : message.from} ·{" "}
        {fullTime(new Date(message.date).toISOString())}
        {message.cc && <span className="mt-0.5 block">Cc: {message.cc}</span>}
      </button>
      <div className="prose-mail mt-5 max-w-[66ch] select-text">
        {body !== undefined ? (
          <Text body={body} hasAttachments={attachments.length > 0} />
        ) : (
          <div className="whitespace-pre-wrap">
            {message.snippet && `${message.snippet}…`}
            {!problem && (
              <span
                role="status"
                className="late block text-sm text-muted-foreground"
              >
                Loading full message…
              </span>
            )}
          </div>
        )}
      </div>
      {problem && body === undefined && (
        <div className="mt-3 text-sm">
          <p role="alert">{problem}</p>
          <button className="btn-line mt-2" onClick={retry}>
            Try again
          </button>
        </div>
      )}
      <Attachments
        api={api}
        messageId={id}
        files={attachments}
        online={online}
      />
    </section>
  );
}

const asStyled = (piece: Piece): Styled =>
  typeof piece === "string" ? { text: piece } : piece;

const isBreakOnly = (p: Styled) =>
  !p.href &&
  !p.bold &&
  !p.italic &&
  !p.struck &&
  !p.heading &&
  !p.list &&
  /^\n+$/.test(p.text);

function trimEdgeBreaks(run: Piece[], lead: boolean, trail: boolean): Piece[] {
  if (!run.length) return run;
  const out = [...run];
  if (lead) {
    while (out.length) {
      const p = asStyled(out[0]);
      if (p.href || p.heading || p.list) break;
      const trimmed = p.text.replace(/^\n+/, "");
      if (!trimmed) out.shift();
      else {
        if (trimmed !== p.text)
          out[0] =
            typeof out[0] === "string" ? trimmed : { ...p, text: trimmed };
        break;
      }
    }
  }
  if (trail) {
    while (out.length) {
      const lastIdx = out.length - 1;
      const p = asStyled(out[lastIdx]);
      if (p.href || p.heading || p.list) break;
      let end = p.text.length;
      while (end > 0 && p.text[end - 1] === "\n") end--;
      const trimmed = end === p.text.length ? p.text : p.text.slice(0, end);
      if (!trimmed) out.pop();
      else {
        if (trimmed !== p.text)
          out[lastIdx] =
            typeof out[lastIdx] === "string"
              ? trimmed
              : { ...p, text: trimmed };
        break;
      }
    }
  }
  return out;
}

function renderSpan(piece: Styled, key: number): ReactNode {
  if (piece.struck)
    return <s key={key}>{renderSpan({ ...piece, struck: undefined }, 0)}</s>;
  if (piece.bold && piece.italic)
    return (
      <strong key={key}>
        <em>{piece.text}</em>
      </strong>
    );
  if (piece.bold) return <strong key={key}>{piece.text}</strong>;
  if (piece.italic) return <em key={key}>{piece.text}</em>;
  return piece.text;
}

function renderInline(pieces: Piece[]): ReactNode[] {
  const out: ReactNode[] = [];
  for (let i = 0; i < pieces.length;) {
    const first = asStyled(pieces[i]);
    if (first.href) {
      const href = first.href;
      let j = i + 1;
      while (j < pieces.length && asStyled(pieces[j]).href === href) j++;
      const external = /^https?:/i.test(href);
      out.push(
        <a
          key={i}
          className="mail-link"
          href={href}
          title={href}
          {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
        >
          {pieces.slice(i, j).map((p, k) => renderSpan(asStyled(p), k))}
        </a>,
      );
      i = j;
    } else {
      out.push(renderSpan(first, i));
      i++;
    }
  }
  return out;
}

const headingClass: Record<1 | 2 | 3, string> = {
  1: "mt-5 mb-2 text-[1.25em] font-semibold leading-snug tracking-tight first:mt-0",
  2: "mt-4 mb-1.5 text-[1.12em] font-semibold leading-snug first:mt-0",
  3: "mt-3 mb-1 text-[1.02em] font-semibold leading-snug first:mt-0",
};

function renderFlow(pieces: Piece[], depth = 0): ReactNode[] {
  type Segment =
    | { kind: "quote"; pieces: Piece[] }
    | { kind: "heading"; level: 1 | 2 | 3; pieces: Piece[] }
    | {
        kind: "list";
        list: "ul" | "ol";
        items: { num?: number; pieces: Piece[] }[];
      }
    | { kind: "inline"; pieces: Piece[] };

  const segments: Segment[] = [];
  for (let i = 0; i < pieces.length;) {
    const first = asStyled(pieces[i]);
    const q = first.quote ?? 0;
    if (q > depth) {
      let j = i + 1;
      while (j < pieces.length && (asStyled(pieces[j]).quote ?? 0) > depth) j++;
      segments.push({ kind: "quote", pieces: pieces.slice(i, j) });
      i = j;
      continue;
    }
    if (first.heading) {
      const level = first.heading;
      let j = i + 1;
      while (
        j < pieces.length &&
        (asStyled(pieces[j]).quote ?? 0) === depth &&
        asStyled(pieces[j]).heading === level
      )
        j++;
      segments.push({ kind: "heading", level, pieces: pieces.slice(i, j) });
      i = j;
      continue;
    }
    if (first.list) {
      const kind = first.list;
      const items: { num?: number; pieces: Piece[] }[] = [];
      let currentItem: { num?: number; pieces: Piece[] } | undefined;
      let j = i;
      while (j < pieces.length) {
        const p = asStyled(pieces[j]);
        if ((p.quote ?? 0) !== depth) break;
        if (p.list === kind) {
          if (
            !currentItem ||
            (p.item !== undefined && p.item !== currentItem.num)
          ) {
            currentItem = { num: p.item, pieces: [] };
            items.push(currentItem);
          }
          currentItem.pieces.push(pieces[j]);
          j++;
          continue;
        }
        if (
          isBreakOnly(p) &&
          p.text === "\n" &&
          j + 1 < pieces.length &&
          (asStyled(pieces[j + 1]).quote ?? 0) === depth &&
          asStyled(pieces[j + 1]).list === kind
        ) {
          currentItem = undefined;
          j++;
          continue;
        }
        break;
      }
      segments.push({ kind: "list", list: kind, items });
      i = j;
      continue;
    }
    let j = i + 1;
    while (j < pieces.length) {
      const p = asStyled(pieces[j]);
      if ((p.quote ?? 0) > depth || p.heading || p.list) break;
      j++;
    }
    segments.push({ kind: "inline", pieces: pieces.slice(i, j) });
    i = j;
  }

  /**
   * The gap between a list and what is next to it: as much as between two
   * paragraphs, but little to its own heading or a list inside it.
   */
  function near(idx: number, step: 1 | -1) {
    const next = segments[idx + step];
    const inside =
      next?.kind === "inline" &&
      next.pieces.length === 1 &&
      asStyled(next.pieces[0]).text === "\n" &&
      segments[idx + 2 * step]?.kind === "list";
    const titled =
      step < 0 &&
      (next?.kind === "heading" ||
        (next?.kind === "inline" &&
          next.pieces.every((p) => isBreakOnly(asStyled(p))) &&
          segments[idx - 2]?.kind === "heading"));
    if (step < 0) return inside ? "mt-1" : titled ? "mt-3" : "mt-[1lh]";
    return inside ? "mb-1" : "mb-[1lh]";
  }

  return segments.flatMap((seg, idx): ReactNode[] => {
    if (seg.kind === "quote") {
      return [
        <blockquote
          key={idx}
          className="my-3 border-l-2 border-border pl-4 text-muted-foreground first:mt-0"
        >
          {renderFlow(seg.pieces, depth + 1)}
        </blockquote>,
      ];
    }
    if (seg.kind === "heading") {
      const Tag = seg.level === 1 ? "h2" : seg.level === 2 ? "h3" : "h4";
      return [
        <Tag key={idx} className={headingClass[seg.level]}>
          {renderInline(seg.pieces)}
        </Tag>,
      ];
    }
    if (seg.kind === "list") {
      const Tag = seg.list;
      const start =
        Tag === "ol" && seg.items[0]?.num && seg.items[0].num > 1
          ? seg.items[0].num
          : undefined;
      return [
        <Tag
          key={idx}
          start={start}
          className={`${near(idx, -1)} ${near(idx, 1)} space-y-1 pl-6 first:mt-0 ${Tag === "ul" ? "list-disc" : "list-decimal"}`}
        >
          {seg.items.map((item, k) => (
            <li key={k} className="whitespace-pre-wrap">
              {renderInline(item.pieces)}
            </li>
          ))}
        </Tag>,
      ];
    }
    const prevIsBlock = idx > 0 && segments[idx - 1].kind !== "inline";
    const nextIsBlock =
      idx + 1 < segments.length && segments[idx + 1].kind !== "inline";
    const cleaned = trimEdgeBreaks(seg.pieces, prevIsBlock, nextIsBlock);
    if (!cleaned.length) return [];
    if (segments.length === 1)
      return [
        <div key={idx} className="whitespace-pre-wrap">
          {renderInline(cleaned)}
        </div>,
      ];
    return [
      <div key={idx} className="my-2 whitespace-pre-wrap first:mt-0">
        {renderInline(cleaned)}
      </div>,
    ];
  });
}

const Text = memo(function Text({
  body,
  hasAttachments,
}: {
  body: Body;
  hasAttachments: boolean;
}) {
  if (!body.length)
    return (
      <p className="text-muted-foreground">
        {hasAttachments
          ? "No text in this message."
          : "No text in this message. Open it in Gmail for pictures or attachments."}
      </p>
    );
  return blocks(body).map((block, i) => <div key={i}>{renderFlow(block)}</div>);
});

function formatSize(bytes: number) {
  if (!bytes) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function Attachments({
  api,
  messageId,
  files,
  online,
}: {
  api: Gmail;
  messageId: string;
  files: Attachment[];
  online: boolean;
}) {
  const [states, setStates] = useState<
    Record<number, { busy?: boolean; error?: string }>
  >({});
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  async function download(file: Attachment, index: number) {
    if (states[index]?.busy) return;
    setStates((prev) => ({ ...prev, [index]: { busy: true } }));
    try {
      const bytes = await api.attachment(messageId, file);
      if (!live.current) return;
      const blob = new Blob([bytes], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.rel = "noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setStates((prev) => ({ ...prev, [index]: {} }));
    } catch (error) {
      if (!live.current) return;
      setStates((prev) => ({
        ...prev,
        [index]: {
          error:
            error instanceof Error
              ? error.message
              : "Could not download attachment.",
        },
      }));
    }
  }

  if (!files.length) return null;
  return (
    <section
      aria-label="Attachments"
      className="mt-7 max-w-[66ch] border-t pt-4"
      onClick={letGo}
    >
      <h2 className="label mb-2 text-muted-foreground">
        {files.length === 1 ? "1 attachment" : `${files.length} attachments`}
      </h2>
      <ul className="divide-y rounded-[2px] border">
        {files.map((file, i) => {
          const st = states[i];
          const blocked = !!st?.busy || (!online && !file.data);
          return (
            <li key={`${file.id}-${i}`} className="px-3 py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => void download(file, i)}
                  className="flex min-h-[36px] min-w-0 flex-1 items-center gap-2.5 text-left text-sm disabled:opacity-60 pointer-coarse:min-h-11"
                >
                  <Paperclip
                    size={15}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {file.name}
                  </span>
                  <span
                    title={file.type}
                    className="max-w-[18ch] shrink-0 truncate text-xs text-muted-foreground max-[400px]:hidden"
                  >
                    {file.type}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatSize(file.size)}
                  </span>
                  <Download
                    size={15}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground"
                  />
                </button>
              </div>
              {st?.busy && (
                <p
                  role="status"
                  className="mt-1 pl-6 text-xs text-muted-foreground"
                >
                  Downloading…
                </p>
              )}
              {st?.error && (
                <div className="mt-1.5 flex flex-wrap items-center gap-3 pl-6 text-xs">
                  <p role="alert" className="text-destructive">
                    {st.error}
                  </p>
                  <button
                    type="button"
                    disabled={!online && !file.data}
                    onClick={() => void download(file, i)}
                    className="text-link font-medium"
                  >
                    Retry
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
