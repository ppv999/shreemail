import { modifier } from "@/lib/shortcut-key";
import { WritingCommands, type WritingMode } from "./writing-commands";
import { Writer } from "./assist";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowLeft, Ellipsis } from "lucide-react";
import { useBack } from "@/lib/back";
import type { Draft } from "@/lib/mail";
import { hold } from "@/lib/unsent";
import { cn } from "@/lib/utils";
import { Tip } from "./bits";

interface Props {
  startWithAI?: boolean;
  persist?: (
    draft: Draft,
    action: "save" | "copy" | "discard",
  ) => Promise<void>;
  kind: "new" | "reply" | "forward";
  initial: Draft;
  /** What would still be there without this composer. */
  saved: Draft;
  /** Added below what you write when the message is saved. */
  quote?: string;
  onChange: (draft: Draft) => void;
  onClose: () => void;
  onDiscard: () => void;
  onQueue: (draft: Draft) => void;
}

type Field = keyof Draft;
type Problems = Partial<Record<Field, string>>;
const FIELDS: Field[] = ["toEmail", "subject", "body"];
// The same address rule the server applies.
const ADDRESS =
  /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;

function check(draft: Draft, kind: Props["kind"], quote: string): Problems {
  const to = draft.toEmail.trim();
  return {
    toEmail: !to
      ? "Add a recipient."
      : ADDRESS.test(to)
        ? undefined
        : "That is not a complete email address.",
    subject:
      draft.subject.length > 300
        ? "Keep the subject under 300 characters."
        : undefined,
    body:
      draft.body.length > 19990 - quote.length
        ? "This message is too long to save. Shorten it."
        : kind !== "forward" && !draft.body.trim()
          ? "Write a message first."
          : undefined,
  };
}

export function Composer({
  startWithAI,
  persist,
  kind,
  initial,
  saved,
  quote = "",
  onChange,
  onClose,
  onDiscard,
  onQueue,
}: Props) {
  const [busy, wait] = useState(false);
  const [warning, warn] = useState("");
  const [conflict, setConflict] = useState(false);
  const submitted = useRef(false);
  const [mode, setMode] = useState<WritingMode>(null);
  const [showQuote, setShowQuote] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [source, setSource] = useState<{
    body: string;
    start: number;
    end: number;
    quote: string;
    subject: string;
  } | null>(null);
  // The inputs keep the text, so typing never re-renders the message.
  const [start] = useState(initial);
  const values = useRef(start);
  const inputs = useRef<
    Partial<Record<Field, HTMLInputElement | HTMLTextAreaElement | null>>
  >({});
  const height = useRef<HTMLDivElement>(null);
  const tried = useRef(false);
  const [errors, setErrors] = useState<Problems>({});

  // What is saved nowhere is held, or a reload would take it along unasked.
  const keep = () =>
    hold(
      values,
      FIELDS.some((name) => values.current[name] !== saved[name]),
    );
  useEffect(() => {
    keep();
    return () => hold(values, false);
  }, []);

  const setFocus = (name: Field) => inputs.current[name]?.focus();
  function changed(name: Field, value: string, validate = tried.current) {
    values.current = { ...values.current, [name]: value };
    keep();
    if (name === "body" && height.current)
      height.current.textContent = `${value}\n`;
    if (validate) {
      const problem = check(values.current, kind, quote)[name];
      setErrors((old) =>
        old[name] === problem ? old : { ...old, [name]: problem },
      );
    }
    onChangeRef.current(values.current);
  }
  function setBody(body: string) {
    if (inputs.current.body) inputs.current.body.value = body;
    changed("body", body, true);
  }
  const field = (name: Field) => ({
    name,
    defaultValue: start[name],
    ref: (el: HTMLInputElement | HTMLTextAreaElement | null) => {
      inputs.current[name] = el;
    },
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      changed(name, e.target.value),
    "aria-invalid": !!errors[name],
  });

  useEffect(() => {
    if (startWithAI) {
      startWriting();
      return;
    }
    setFocus(kind === "reply" ? "body" : "toEmail");
  }, [kind]);

  function startWriting() {
    const area = formRef.current?.querySelector("textarea");
    setSource({
      body: values.current.body,
      subject: values.current.subject,
      quote,
      start: area?.selectionStart ?? 0,
      end: area?.selectionEnd ?? 0,
    });
  }
  async function finish(action: "save" | "copy" | "discard") {
    if (!persist || busy || submitted.current) return;
    wait(true);
    try {
      await persist(values.current, action);
    } catch (error) {
      setConflict((error as { status?: number }).status === 409);
      warn(
        (error as { data?: { error?: string } }).data?.error ||
          "Could not save changes. Your text is still here.",
      );
      wait(false);
    }
  }
  const back = () => (persist ? void finish("save") : onClose());
  useBack("writing", true, back);
  useBack("window", !!source, () => {
    setSource(null);
    setFocus("body");
  });
  function submit(e: { preventDefault: () => void }) {
    e.preventDefault();
    tried.current = true;
    const found = check(values.current, kind, quote);
    setErrors(found);
    const first = FIELDS.find((name) => found[name]);
    if (first) {
      setFocus(first);
      return;
    }
    if (submitted.current || source || busy) return;
    submitted.current = true;
    onQueue({ ...values.current, toEmail: values.current.toEmail.trim() });
  }

  const problem = errors.toEmail ?? errors.subject ?? errors.body;

  const input =
    "min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground";
  const text =
    "col-start-1 row-start-1 w-full min-w-0 max-w-[62ch] break-words prose-mail";

  const fields = (
    <>
      <label
        className={cn(
          "flex h-[52px] shrink-0 items-center border-b transition-colors duration-75 focus-within:border-foreground",
        )}
      >
        <span className="w-[72px] text-muted-foreground">To</span>
        <input
          {...field("toEmail")}
          type="email"
          autoComplete="off"
          spellCheck={false}
          data-testid="input-to"
          className={input}
        />
      </label>
      <label
        className={cn(
          "flex h-[52px] shrink-0 items-center border-b transition-colors duration-75 focus-within:border-foreground",
        )}
      >
        <span className="w-[72px] text-muted-foreground">Subject</span>
        <input
          {...field("subject")}
          autoComplete="off"
          data-testid="input-subject"
          className={cn(input, "text-lg font-semibold tracking-tight")}
        />
      </label>
      {/* The hidden copy sets the height, so the page scrolls, not the field. */}
      <div
        className={cn(
          "grid pt-3",

          "flex-1 min-h-[140px]",
        )}
      >
        <div
          ref={height}
          aria-hidden="true"
          className={cn(text, "invisible whitespace-pre-wrap")}
        >
          {`${start.body}\n`}
        </div>
        <textarea
          {...field("body")}
          readOnly={!!source}
          aria-label="Message"
          placeholder={kind === "forward" ? "Add a note" : "Write your message"}
          data-testid="input-body"
          className={cn(
            text,
            "resize-none overflow-hidden bg-transparent p-0 outline-none placeholder:text-muted-foreground",
          )}
        />
      </div>
      <div className={"pb-3"}>
        {source ? (
          <Writer
            source={source}
            close={() => {
              setSource(null);
              setFocus("body");
            }}
            apply={(body) => {
              setBody(body);
              setSource(null);
              setFocus("body");
            }}
          />
        ) : null}
      </div>
      {quote && (
        <div className={"pb-2"}>
          <Tip
            label={showQuote ? "Hide quoted text" : "Show quoted text"}
            side="right"
          >
            <button
              type="button"
              onClick={() => setShowQuote((v) => !v)}
              aria-expanded={showQuote}
              aria-label="Quoted text"
              data-testid="button-toggle-quote"
              className="grid h-8 w-9 place-items-center rounded-full bg-secondary text-muted-foreground hover:text-foreground pointer-coarse:size-11"
            >
              <Ellipsis className="size-4" />
            </button>
          </Tip>
          {showQuote && (
            <div
              data-testid="text-quote"
              className="prose-mail mt-3 whitespace-pre-wrap break-words border-l-2 pl-4 text-muted-foreground"
            >
              {quote}
            </div>
          )}
        </div>
      )}
    </>
  );

  const footer = (
    <footer className="shrink-0 border-t pb-5 pt-3 max-md:py-2">
      {problem && (
        <p
          role="alert"
          data-testid="status-compose-error"
          className="pb-3 text-[14px] font-medium text-destructive"
        >
          {problem}
        </p>
      )}
      {warning && (
        <p role="alert" className="mb-2 text-sm">
          {warning}{" "}
          {conflict && (
            <button
              type="button"
              className="text-link"
              onClick={() => finish("copy")}
            >
              Save as copy
            </button>
          )}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Tip label="Send" keys={[modifier, "↵"]} side="top">
          <button
            type="submit"
            disabled={!!source}
            data-testid="button-send"
            className="btn !px-7"
          >
            Send
          </button>
        </Tip>
        <div className="flex min-w-0 flex-1 justify-center">
          <WritingCommands
            busy={!!source}
            form={formRef}
            mode={mode}
            setMode={setMode}
            insert={setBody}
            write={startWriting}
          />
        </div>
        {persist && (
          // On a phone the arrow back does the same.
          <button
            className="btn-quiet max-md:hidden"
            type="button"
            disabled={!!source || busy}
            onClick={back}
          >
            {busy ? "Saving…" : "Save draft"}
          </button>
        )}
        <button
          type="button"
          onClick={
            persist
              ? () => {
                  if (confirm("Discard this draft and its changes?"))
                    void finish("discard");
                }
              : onDiscard
          }
          data-testid="button-discard"
          className="btn-quiet max-sm:ml-auto"
        >
          Discard
        </button>
      </div>
    </footer>
  );

  return (
    <form
      inert={busy}
      ref={formRef}
      onSubmit={submit}
      noValidate
      data-testid={`form-${kind}`}
      onKeyDown={(e) => {
        if (e.defaultPrevented || mode || e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          setFocus(e.target.name === "toEmail" ? "subject" : "body");
          return;
        }
        if (source && e.key === "Escape") {
          e.preventDefault();
          setSource(null);
          setFocus("body");
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          back();
        }
      }}
      className="absolute inset-0 flex flex-col bg-background"
    >
      <div className="flex h-[60px] shrink-0 items-center border-b">
        <div className="flex w-[52px] shrink-0 justify-center md:w-[64px]">
          <Tip label="Back, keep draft" keys={["esc"]}>
            <button
              type="button"
              onClick={back}
              aria-label="Back, keep draft"
              data-testid="button-close-compose"
              className="icon-button"
            >
              <ArrowLeft className="size-5" strokeWidth={1.7} />
            </button>
          </Tip>
        </div>
        <h1 className="min-w-0 truncate text-[18px] font-semibold tracking-tight sm:text-[21px]">
          {kind === "new"
            ? "New message"
            : kind === "reply"
              ? "Reply"
              : "Forward"}
        </h1>
        <span
          data-testid="text-compose-notice"
          className="ml-auto shrink-0 pl-2 pr-3 text-[13px] text-muted-foreground sm:pr-5"
        >
          <span className="sm:hidden">Trial · Not sent</span>
          <span className="hidden sm:inline">
            Trial inbox · Saves to Sent without delivery
          </span>
        </span>
      </div>
      <div className="pane-scroll min-h-0 flex-1">
        <div className="mx-auto flex min-h-full max-w-[800px] flex-col px-5 pb-2 pt-4 md:px-10 md:pt-8">
          {fields}
        </div>
      </div>
      <div className="mx-auto w-full max-w-[800px] px-5 md:px-10">{footer}</div>
    </form>
  );
}
