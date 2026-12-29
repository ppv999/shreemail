import { Check } from "lucide-react";
import { useState } from "react";
import {
  choices,
  setReading,
  useReading,
  useReadingAttributes,
} from "@/hooks/use-reading";
import { THEMES, useTheme } from "@/hooks/use-theme";

const labels = {
  density: "Inbox spacing",
  previews: "Message previews",
  font: "Reading font",
  size: "Reading size",
};

export function ReadingSettings({ demo = false }: { demo?: boolean } = {}) {
  const [theme, setTheme] = useTheme();
  const reading = useReading();
  const attributes = useReadingAttributes();
  const [saved, setSaved] = useState(true);
  const fields = (Object.keys(labels) as (keyof typeof labels)[]).filter(
    (field) => !demo || field !== "previews",
  );
  return (
    <div {...attributes}>
      <div role="group" aria-label="Theme">
        <h3 className="label mb-2">Theme</h3>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={theme === t.id}
              data-testid={`button-theme-${t.id}`}
              className="min-h-9 flex-1 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:min-h-11"
              onClick={() => setTheme(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <fieldset
        className="mt-5 min-w-0"
        onKeyDown={(event) => {
          // Let native radio navigation stay within the swatches.
          if (event.key.startsWith("Arrow")) event.stopPropagation();
        }}
      >
        <legend className="label mb-2">Accent color</legend>
        <div className="grid grid-cols-4 gap-1">
          {choices.accent.map((accent) => (
            <label
              key={accent}
              data-accent={accent}
              className="flex cursor-pointer flex-col items-center gap-1.5 rounded-md py-2 text-[13px] text-muted-foreground hover:bg-muted has-checked:font-semibold has-checked:text-foreground"
            >
              <input
                type="radio"
                name="accent"
                value={accent}
                className="peer sr-only"
                checked={reading.accent === accent}
                onChange={() => setSaved(setReading({ accent }))}
              />
              <span className="grid size-7 place-items-center rounded-full bg-unread text-background peer-checked:ring-1 peer-checked:ring-unread peer-checked:ring-offset-2 peer-checked:ring-offset-popover peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-foreground">
                {reading.accent === accent && (
                  <Check aria-hidden="true" size={16} strokeWidth={3} />
                )}
              </span>
              {accent}
            </label>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="mail-current mt-2 flex items-center gap-2 rounded-sm px-3 py-2 text-[13px]"
        >
          <span className="size-1.5 rounded-full bg-unread" />
          <strong className="font-semibold">Alex</strong>
          <span className="truncate">Project update</span>
          <span className="ml-auto text-xs text-muted-foreground">9:41</span>
        </div>
      </fieldset>
      {fields.map((field) => (
        <div
          key={field}
          role="group"
          aria-label={labels[field]}
          className="mt-5"
        >
          <h3 className="label mb-2">{labels[field]}</h3>
          <div className="flex gap-1 rounded-lg bg-muted p-1">
            {choices[field].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={reading[field] === value}
                className="min-h-9 flex-1 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:min-h-11"
                onClick={() => setSaved(setReading({ [field]: value }))}
              >
                {value}
              </button>
            ))}
          </div>
        </div>
      ))}
      <p className="prose-mail mt-4 border-l-2 pl-3">
        The signed copy is ready for your review.
      </p>
      {!saved && (
        <p role="status" className="mt-3 text-sm">
          Preferences apply to this tab only.
        </p>
      )}
    </div>
  );
}

export function WritingSettings() {
  const reading = useReading();
  const [saved, setSaved] = useState(true);
  return (
    <div>
      <div role="group" aria-label="Leaving a message you are writing">
        <h3 className="label mb-2">Leaving a message you are writing</h3>
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {choices.escape.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={reading.escape === value}
              className="min-h-9 flex-1 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm pointer-coarse:min-h-11"
              onClick={() => setSaved(setReading({ escape: value }))}
            >
              {value}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Choose whether leaving asks to save or discard, or saves a Gmail draft
          at once.
        </p>
      </div>
      {!saved && (
        <p role="status" className="mt-3 text-sm">
          Preferences apply to this tab only.
        </p>
      )}
    </div>
  );
}
