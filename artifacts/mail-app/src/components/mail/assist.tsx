import {
  Personal,
  Replies,
  Setup,
  Trouble,
  useAI,
  useProvider,
} from "./personal";
import { useContext, useMemo, useRef, useState } from "react";
import { AlignLeft, PenLine, X, ArrowUp } from "lucide-react";
import type { Email } from "@workspace/api-client-react";
import { byTouch } from "@/lib/touch";
const chip =
  "rounded-[2px] bg-secondary px-3 py-1.5 text-sm font-medium text-foreground transition-colors duration-75 hover:bg-foreground hover:text-background disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:px-3.5";
/** Escape is heard only where the keyboard is. */
const focus = (element: HTMLElement | null) => element?.focus();
export function Writer({
  source,
  apply,
  close,
}: {
  source: {
    body: string;
    start: number;
    end: number;
    quote: string;
    subject: string;
  };
  apply: (body: string) => void;
  close: () => void;
}) {
  const [prompt, set] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const ai = useAI();
  const provider = useProvider();
  const { body, start, end, quote, subject } = source;
  // Everything selected is the draft itself, and need not be paid for twice.
  const selected = end > start && end - start < body.length;
  const text = useMemo(
    () =>
      JSON.stringify({
        subject,
        // The newest words of a long exchange come first, and say enough.
        quotedContext: quote.slice(0, 6000),
        draft: body,
        editOnly: selected ? body.slice(start, end) : undefined,
      }),
    [source],
  );
  // The server takes no more than this at once.
  const long = text.length > 42_000;
  if (!provider || long)
    return (
      <div
        ref={focus}
        tabIndex={-1}
        className="flex justify-between gap-4 py-3 outline-none"
      >
        {long ? "This draft is too long for AI." : <Setup />}
        <button type="button" className="btn-quiet shrink-0" onClick={close}>
          Close writer
        </button>
      </div>
    );
  function run(instruction: string) {
    if (ai.isPending || !instruction.trim()) return;
    set(instruction);
    ai.ask({ mode: "write", instruction, text });
  }
  /**
   * Its button rests while AI writes. The keyboard stays here meanwhile, and
   * that of a phone goes away.
   */
  function press(instruction: string) {
    box.current?.focus();
    run(instruction);
  }
  return (
    <div
      ref={box}
      tabIndex={-1}
      className="my-4 border-2 border-foreground bg-popover p-3 outline-none"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          (byTouch() ? press : run)(prompt);
        }
      }}
    >
      <div className="flex items-center gap-2">
        <PenLine size={16} />
        <input
          autoFocus
          value={prompt}
          readOnly={ai.isPending}
          onChange={(e) => set(e.target.value)}
          maxLength={1500}
          className="min-w-0 flex-1 bg-transparent py-1 outline-none read-only:text-muted-foreground"
          placeholder={
            selected
              ? "How should this selection change?"
              : "Describe what to write or edit…"
          }
        />
        <button
          type="button"
          aria-label="Generate"
          className={chip}
          disabled={!prompt.trim() || ai.isPending}
          onClick={() => press(prompt)}
        >
          <ArrowUp size={16} />
        </button>
        <button
          type="button"
          aria-label="Close writer"
          className="icon-button"
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>
      {body.trim() && (
        <div className="mt-3 flex flex-wrap gap-1">
          {["Polish writing", "Fix grammar", "Shorten", "Make warmer"].map(
            (a) => (
              <button
                type="button"
                key={a}
                className={chip}
                disabled={ai.isPending}
                onClick={() => press(a)}
              >
                {a}
              </button>
            ),
          )}
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Uses {provider} with this draft, subject and quoted message.
      </p>
      <div aria-live="polite">
        {ai.isPending ? (
          "Writing…"
        ) : ai.error ? (
          <Trouble error={ai.error} />
        ) : (
          ai.data && (
            <>
              <p className="prose-mail my-4 whitespace-pre-wrap break-words">
                {ai.data.text}
              </p>
              <button
                type="button"
                className="btn max-md:sticky max-md:bottom-0"
                onClick={() =>
                  apply(
                    selected
                      ? body.slice(0, start) + ai.data!.text + body.slice(end)
                      : ai.data!.text,
                  )
                }
              >
                {selected ? "Replace selection" : "Use draft"}
              </button>
            </>
          )
        )}
      </div>
    </div>
  );
}
/** What AI does for a message in the trial inbox. */
export function Summary({ email }: { email: Email }) {
  const ctx = useContext(Personal);
  if (!useProvider())
    return (
      <div className="mt-3 text-sm">
        <Setup />
      </div>
    );
  return (
    <Assist
      id={`trial ${email.id}`}
      text={() => email.subject + "\n" + email.body}
      replies={
        ctx?.reply && email.folder !== "trash"
          ? {
              text: () => String(email.id),
              pick: (text) => ctx.reply?.(email, text),
            }
          : undefined
      }
    />
  );
}
/** Two things AI does for a message, each only when it is pressed. */
export function Assist({
  id,
  text,
  replies,
  disabled,
}: {
  /** Names the message, so that its answers are kept for this visit. */
  id: string;
  text: () => string;
  /** Nothing to suggest where nobody can reply. */
  replies?: { text: () => string; pick: (reply: string) => void };
  disabled?: boolean;
}) {
  const ai = useAI(id + " summary");
  const provider = useProvider();
  return (
    <section className="mt-3.5 border-b pb-3.5 text-sm">
      <button
        type="button"
        className="text-link flex items-center gap-2 font-medium"
        disabled={disabled || ai.isPending}
        data-reader-ai="summary"
        title={`Summarize subject and body with ${provider ?? "your own AI key"}`}
        onClick={() =>
          ai.data ? ai.clear() : ai.ask({ mode: "summary", text: text() })
        }
      >
        <AlignLeft size={15} />
        {ai.isPending
          ? "Summarizing…"
          : ai.data
            ? "Hide AI summary"
            : "Summarize with AI"}
      </button>
      <div aria-live="polite">
        {ai.error ? (
          <Trouble error={ai.error} />
        ) : (
          ai.data && (
            <p className="prose-mail mt-3 max-w-[62ch] whitespace-pre-wrap border-l-4 border-foreground pl-4">
              {ai.data.text}
            </p>
          )
        )}
      </div>
      {replies && <Replies id={id} disabled={disabled} {...replies} />}
    </section>
  );
}
