import { Check } from "lucide-react";
import { useContext, useState } from "react";
import {
  choices,
  setReading,
  useReading,
  useReadingAttributes,
} from "@/hooks/use-reading";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { THEMES, type Theme } from "@/hooks/use-theme";
import { Personal } from "./personal";

const labels = {
  density: "Inbox spacing",
  previews: "Message previews",
  font: "Reading font",
  size: "Reading size",
};
export function ReadingSettings() {
  const reading = useReading();
  const attributes = useReadingAttributes();
  const [saved, setSaved] = useState(true);
  return (
    <div {...attributes}>
      <fieldset
        className="mt-5 min-w-0"
        onKeyDown={(event) => {
          // Let native radio navigation take priority over the drawer shortcuts.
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
      {(Object.keys(labels) as (keyof typeof labels)[]).map((field) => (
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
                className="min-h-9 flex-1 rounded-md text-sm font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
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
export function GmailReadingMenu({
  theme,
  setTheme,
}: {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}) {
  const ai = useContext(Personal);
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Reading settings"
        title="Reading settings"
        className="icon-button font-semibold"
      >
        Aa
      </PopoverTrigger>
      <PopoverContent
        aria-label="Reading settings"
        align="end"
        className="pane-scroll relative max-h-[80dvh] w-[min(340px,94vw)] p-5"
      >
        <h2 className="mb-4 text-lg font-semibold">Reading settings</h2>
        <div role="group" aria-label="Theme" className="flex">
          {THEMES.map((t) => (
            <button
              key={t.id}
              className="btn-quiet flex-1 aria-pressed:bg-accent aria-pressed:text-foreground"
              aria-pressed={theme === t.id}
              onClick={() => setTheme(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <ReadingSettings />
        {ai && (
          // In sight beside the heading, and still the last one for the keyboard.
          <button
            type="button"
            className="text-link absolute right-5 top-6 text-sm font-medium"
            onClick={() => {
              setOpen(false);
              ai.setup();
            }}
          >
            AI settings
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
