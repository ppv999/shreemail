import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { X } from "lucide-react";
import { readRecipients, singleAddress } from "./message";

/**
 * Who a message goes to. Enter, a comma or leaving the field puts what was
 * typed into a box of its own. What is still being typed counts as well.
 */
export function Recipients({
  label,
  start,
  input,
  required,
  autoFocus,
  onChange,
  children,
}: {
  label: string;
  /** The addresses it opens with, separated by commas. */
  start: string;
  input: RefObject<HTMLInputElement | null>;
  required?: boolean;
  autoFocus?: boolean;
  /** Hears every change, as addresses separated by commas. */
  onChange: (value: string) => void;
  children?: ReactNode;
}) {
  const [boxes, setBoxes] = useState(() => [...new Set(readRecipients(start))]);
  const [text, setText] = useState("");
  const list = useId();
  const now = useRef({ boxes, text });

  function set(boxes: string[], text = "") {
    now.current = { boxes, text };
    setBoxes(boxes);
    setText(text);
    input.current?.setCustomValidity("");
    onChange([...boxes, ...readRecipients(text)].join(", "));
  }
  /** Turns all of it into boxes. An address already there isn't added again. */
  function box(raw: string) {
    const all = [...now.current.boxes];
    for (const one of readRecipients(raw))
      if (!all.some((had) => had.toLowerCase() === one.toLowerCase()))
        all.push(one);
    set(all);
  }
  return (
    <div
      className="flex items-start gap-2 border-b focus-within:border-foreground"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).closest("button,input")) return;
        e.preventDefault();
        input.current?.focus();
      }}
    >
      <span
        aria-hidden
        className="my-1.5 leading-9 text-muted-foreground pointer-coarse:leading-11"
      >
        {label}
      </span>
      <div className="flex min-w-0 flex-1 cursor-text flex-wrap items-center gap-x-1.5">
        {boxes.map((one, i) => (
          <span
            key={one}
            className={`my-1.5 flex min-w-0 max-w-full items-center rounded-[2px] bg-secondary pl-2 text-[15px] ${singleAddress.test(one) ? "" : "text-destructive underline"}`}
          >
            <span className="truncate">{one}</span>
            {!singleAddress.test(one) && (
              <span className="sr-only"> is not an email address</span>
            )}
            <button
              type="button"
              aria-label={`Remove ${one}`}
              className="icon-button"
              onClick={() => {
                set(
                  boxes.filter((_, at) => at !== i),
                  text,
                );
                input.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          </span>
        ))}
        <span id={list} hidden>
          {boxes.join(", ")}
        </span>
        <input
          ref={input}
          type="text"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          required={required && !boxes.length}
          autoFocus={autoFocus}
          aria-label={label}
          aria-describedby={list}
          className={`my-1.5 h-9 bg-transparent outline-none focus:min-w-32 focus:flex-1 pointer-coarse:h-11 ${boxes.length ? "w-px" : "flex-1"}`}
          value={text}
          onChange={(e) => {
            const typed = e.target.value;
            // A comma ends an address, but not within "Rao, Asha" <asha@…>.
            const parts = typed.split('"');
            if (
              parts.length % 2 &&
              parts.some((part, i) => i % 2 === 0 && /[,;]/.test(part))
            )
              box(typed);
            else set(boxes, typed);
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            // A single address waits for Enter, as a typed one does.
            if (readRecipients(pasted).length < 2) return;
            e.preventDefault();
            const { selectionStart: from, selectionEnd: to } = e.currentTarget;
            box(
              text.slice(0, from ?? 0) + pasted + text.slice(to ?? from ?? 0),
            );
          }}
          onBlur={() => text.trim() && box(text)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && text.trim()) {
              // Stays here for the next address. Enter again goes on.
              e.preventDefault();
              box(text);
            } else if (e.key === "Backspace" && !text && boxes.length) {
              // The last one comes back as text, to be corrected or deleted.
              e.preventDefault();
              set(boxes.slice(0, -1), boxes.at(-1));
            }
          }}
        />
      </div>
      {children}
    </div>
  );
}
