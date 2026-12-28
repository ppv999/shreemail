import { Setup, Replies, useProvider, problem as failure } from "./personal";
import { useState } from "react";
import { AlignLeft, PenLine, X, ArrowUp } from "lucide-react";
import { useAssistMail, type Email } from "@workspace/api-client-react";
const chip =
  "rounded-[2px] bg-secondary px-3 py-1.5 text-sm font-medium text-foreground transition-colors duration-75 hover:bg-foreground hover:text-background disabled:pointer-events-none disabled:opacity-50";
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
  const ai = useAssistMail();
  const provider = useProvider();
  if (!provider)
    return (
      <div className="flex justify-between py-3">
        <Setup />
        <button type="button" className="btn-quiet" onClick={close}>
          Close writer
        </button>
      </div>
    );
  const { body, start, end, quote, subject } = source;
  const selected = end > start;
  function run(instruction: string) {
    if (ai.isPending || !instruction.trim()) return;
    set(instruction);
    ai.mutate({
      data: {
        mode: "write",
        instruction,
        text: JSON.stringify({
          subject,
          quotedContext: quote,
          draft: body,
          editOnly: selected ? body.slice(start, end) : undefined,
        }),
      },
    });
  }
  return (
    <div
      className="my-4 border-2 border-foreground bg-popover p-3"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          run(prompt);
        }
      }}
    >
      <div className="flex items-center gap-2">
        <PenLine size={16} />
        <input
          autoFocus
          value={prompt}
          disabled={ai.isPending}
          onChange={(e) => set(e.target.value)}
          maxLength={1500}
          className="min-w-0 flex-1 bg-transparent py-1 outline-none"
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
          onClick={() => run(prompt)}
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
                onClick={() => run(a)}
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
        {ai.isPending
          ? "Writing…"
          : ai.isError
            ? failure(ai.error)
            : ai.data && (
                <>
                  <p className="prose-mail my-4 whitespace-pre-wrap break-words">
                    {ai.data.text}
                  </p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      apply(
                        selected
                          ? body.slice(0, start) +
                              ai.data.text +
                              body.slice(end)
                          : ai.data.text,
                      )
                    }
                  >
                    {selected ? "Replace selection" : "Use draft"}
                  </button>
                </>
              )}
      </div>
    </div>
  );
}
export function Summary({ email }: { email: Email }) {
  const ai = useAssistMail();
  const provider = useProvider();
  if (!provider)
    return (
      <div className="mt-3 text-sm">
        <Setup />
      </div>
    );
  return (
    <section className="mt-3.5 border-b pb-3.5 text-sm">
      <button
        type="button"
        className="text-link flex items-center gap-2 font-medium"
        disabled={ai.isPending}
        data-reader-ai="summary"
        title={`Summarize subject and body with ${provider}`}
        onClick={() =>
          ai.data
            ? ai.reset()
            : ai.mutate({
                data: {
                  mode: "summary",
                  text: email.subject + "\n" + email.body,
                },
              })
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
        {ai.isError
          ? failure(ai.error)
          : ai.data && (
              <p className="prose-mail mt-3 max-w-[62ch] whitespace-pre-wrap border-l-4 border-foreground pl-4">
                {ai.data.text}
              </p>
            )}
      </div>
      <Replies email={email} />
    </section>
  );
}
