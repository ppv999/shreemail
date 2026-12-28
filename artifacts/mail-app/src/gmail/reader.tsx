import { memo, useContext, useEffect, useReducer, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Star,
} from "lucide-react";
import type { Gmail, Message } from "./client";
import { Assist } from "@/components/mail/assist";
import { Personal } from "@/components/mail/personal";
import { letGo } from "@/lib/focus";
import { fullTime } from "@/lib/mail";
import { written } from "./people";
import { blocks, textOf, type Body } from "./readable";

const control = "btn-quiet";

export const GmailReader = memo(function GmailReader({
  api,
  message,
  address,
  online,
  hurry,
  first,
  last,
  onSeen,
  onBack,
  onReply,
  onAnswer,
  onStar,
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
  onSeen: (message: Message) => void;
  onBack: () => void;
  onReply: () => void;
  /** Starts a reply with this text. */
  onAnswer: (text: string) => void;
  onStar: () => void;
  /** Archives the message, or moves it back to the inbox. */
  onFile: () => void;
  onMove: (delta: 1 | -1) => void;
}) {
  const has = (label: string) => message.labels.includes(label);
  return (
    <>
      <div
        className="flex flex-wrap items-center gap-1 border-b py-3"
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
          <>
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
            {!has("TRASH") && (
              <button className={control} disabled={!online} onClick={onFile}>
                {has("INBOX") ? "Archive" : "Move to inbox"}
              </button>
            )}
          </>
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
    </>
  );
});

/** One message. Another message gets another one of these, so nothing mixes. */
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
  useEffect(() => {
    if (shown && online) onSeen(message);
    // Once for each opening: a failed change must not repeat itself.
  }, [shown, online]);
  const text = () => `${message.subject}\n${textOf(body)}`.slice(0, 40000);
  return (
    <article className="pane-scroll mx-auto w-full max-w-3xl flex-1 break-words py-8">
      <h1 className="mail-subject">{message.subject || "(no subject)"}</h1>
      <p className="mt-6 border-t pt-3.5 text-sm text-muted-foreground">
        {written(message) ? `To: ${message.to}` : message.from} ·{" "}
        {fullTime(new Date(message.date).toISOString())}
      </p>
      {/* Without words, as in a mail of pictures, there is nothing to say. */}
      {ai && body?.length !== 0 && (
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
      <div className="prose-mail mt-8 max-w-[66ch] select-text whitespace-pre-wrap">
        {body !== undefined ? (
          <Text body={body} />
        ) : (
          <>
            {message.snippet && `${message.snippet}…`}
            {!problem && (
              <span
                role="status"
                className="late block text-sm text-muted-foreground"
              >
                Loading full message…
              </span>
            )}
          </>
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
      <a
        className="text-link mt-9 inline-flex items-center gap-2 font-medium"
        href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${encodeURIComponent(message.thread)}`}
        target="_blank"
        rel="noreferrer"
      >
        Open in Gmail <ExternalLink size={14} />
      </a>
    </article>
  );
}

const Text = memo(function Text({ body }: { body: Body }) {
  if (!body.length)
    return "No text in this message. Open it in Gmail for pictures or attachments.";
  return blocks(body).map((block, i) => (
    <div key={i}>
      {block.map((piece, i) =>
        typeof piece === "string" ? (
          piece
        ) : (
          <a
            key={i}
            className="text-link"
            href={piece.href}
            title={piece.href}
            target="_blank"
            rel="noreferrer"
          >
            {piece.text}
          </a>
        ),
      )}
    </div>
  ));
});
