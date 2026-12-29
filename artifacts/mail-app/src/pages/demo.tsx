import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Settings,
  Star,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { Link } from "wouter";
import { Mark } from "@/components/mail/bits";
import { SettingsWindow } from "@/components/mail/settings";
import { Swipes } from "@/components/mail/swipe";
import { useReading, useReadingAttributes } from "@/hooks/use-reading";
import { useSwipe } from "@/hooks/use-swipe";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";

interface Sample {
  id: number;
  from: string;
  subject: string;
  time: string;
  body: string;
}

const SAMPLES: Sample[] = [
  {
    id: 1,
    from: "Ines Marchetti",
    subject: "Second proof of the spring list",
    time: "09:42",
    body: "The second proof is back from the printer and the blacks are finally right. Page 14 still has the old caption, so I have marked it.\n\nIf you can look before four, they will hold the press for us.",
  },
  {
    id: 2,
    from: "Tobias Renner",
    subject: "Thursday, moved to 15:30",
    time: "09:17",
    body: "Room 6 is taken all morning, so I moved us to 15:30. Same people, same agenda, slightly better coffee.\n\nNothing to prepare. Bring the question you raised last week.",
  },
  {
    id: 3,
    from: "Adaeze Obi",
    subject: "Two paragraphs I would cut",
    time: "08:55",
    body: "I read the whole draft on the train. It is good, and it gets better the moment it starts, which is currently paragraph three.\n\nTry it without the first two and tell me if you miss them.",
  },
  {
    id: 4,
    from: "Mikkel Strand",
    subject: "Keys are with the neighbour",
    time: "08:31",
    body: "We left early to miss the ferry queue. Keys are with the neighbour in number 9, who is home until noon.\n\nThe window in the back room sticks. Lift, then push.",
  },
  {
    id: 5,
    from: "Farah Siddiqui",
    subject: "Contract, clause 7",
    time: "08:04",
    body: "Their lawyer accepted everything except clause 7. They want sixty days and we said forty-five.\n\nI think we should take it. Say yes and I will send the signed copy today.",
  },
];

/** A working slice of the inbox, driven by the same keys and swipes. */
export default function Demo() {
  useTheme();
  const reading = useReading();
  const readingAttributes = useReadingAttributes();
  useEffect(() => {
    document.title = "Inbox demo · ShreeMail";
  }, []);
  const [done, setDone] = useState<number[]>([]);
  const [starred, setStarred] = useState<number[]>([]);
  const [cursor, setCursor] = useState(0);
  const [settings, setSettings] = useState(false);
  const mail = SAMPLES.filter((m) => !done.includes(m.id));
  const at = Math.min(cursor, Math.max(0, mail.length - 1));
  const current = mail[at];

  const file = (id: number) => setDone((ids) => [...ids, id]);
  const list = useRef<HTMLDivElement>(null);
  const swipes = useRef<HTMLDivElement>(null);
  useSwipe({
    pane: list,
    swipes,
    rows: done,
    ways(name) {
      const id = Number(name);
      const star = starred.includes(id);
      return {
        left: { look: "done", leaves: true, run: () => file(id) },
        right: {
          look: star ? "unstar" : "star",
          run: () =>
            setStarred(
              star ? starred.filter((other) => other !== id) : [...starred, id],
            ),
        },
      };
    },
  });
  const press = (key: string) => {
    if (key === "j" && mail.length)
      setCursor(Math.min(at + 1, mail.length - 1));
    else if (key === "k" && mail.length) setCursor(Math.max(at - 1, 0));
    else if (key === "e" && current) file(current.id);
    else if (key === "z" && done.length) {
      const back = done[done.length - 1];
      const rest = done.slice(0, -1);
      setDone(rest);
      setCursor(
        SAMPLES.filter((m) => !rest.includes(m.id)).findIndex(
          (m) => m.id === back,
        ),
      );
    }
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        document.querySelector('[role="dialog"]') ||
        (e.target as HTMLElement)?.closest?.("input,textarea,select")
      )
        return;
      if (e.key === ",") {
        e.preventDefault();
        setSettings(true);
        return;
      }
      if (e.repeat && !["j", "k"].includes(e.key)) return;
      latest.current(e.key.toLowerCase());
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const keys: [string, LucideIcon, string, boolean][] = [
    ["j", ChevronDown, "Next", at >= mail.length - 1],
    ["k", ChevronUp, "Previous", at <= 0],
    ["e", Check, "Done", !current],
    ["z", Undo2, "Undo", !done.length],
  ];

  return (
    <main {...readingAttributes} className="pane-scroll h-dvh px-4 md:px-10">
      {settings && (
        <SettingsWindow mode="demo" onClose={() => setSettings(false)} />
      )}
      <div className="mx-auto max-w-[1200px] pb-8">
        <header className="flex items-center gap-2 py-4 md:py-8">
          <Link
            href="/"
            className="display mr-auto inline-flex min-h-11 items-center gap-2 text-lg"
          >
            <Mark className="size-8" />
            ShreeMail
          </Link>
          <Link
            href="/"
            className="text-link inline-flex min-h-11 items-center whitespace-nowrap text-sm"
          >
            Back to home
          </Link>
          <button
            type="button"
            className="icon-button"
            aria-label="Settings"
            title="Settings (,)"
            onClick={() => setSettings(true)}
          >
            <Settings size={18} strokeWidth={1.6} />
          </button>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3 pb-5 md:pt-6">
          <h1 className="display text-[32px] md:text-[52px]">Inbox demo</h1>
          <button
            type="button"
            className="btn-quiet underline underline-offset-4"
            onClick={() => {
              setCursor(0);
              setDone([]);
              setStarred([]);
            }}
          >
            Reset demo
          </button>
        </div>
        <p className="mb-5 text-sm text-muted-foreground md:text-base">
          <span className="by-key">
            Select a sample email or use J and K to move. Press E to mark it
            done and Z to undo.
          </span>
          <span className="by-touch">
            Swipe a message left for Done, right for Star. Tap one to read it.
          </span>
        </p>
        <div className="grid border-y-2 border-foreground md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="flex flex-col md:border-r">
            <div
              ref={list}
              className="relative min-h-[200px] flex-1 overflow-x-clip md:min-h-[260px] pointer-coarse:max-lg:min-h-80"
            >
              <Swipes ref={swipes} />
              <ul>
                {mail.map((m, i) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      data-swipe={m.id}
                      onClick={() => setCursor(i)}
                      aria-current={i === at}
                      data-testid={`button-trial-${m.id}`}
                      className={cn(
                        "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 text-left lg:grid-cols-[150px_minmax(0,1fr)_auto]",
                        reading.density === "Compact"
                          ? "h-9 md:h-10"
                          : "h-11 md:h-[52px]",
                        // Two lines, as a phone shows the inbox.
                        "pointer-coarse:max-lg:h-16 pointer-coarse:max-lg:content-center pointer-coarse:max-lg:gap-y-0",
                        i === at ? "mail-current" : "hover:bg-muted",
                      )}
                    >
                      <span className="hidden truncate font-bold lg:block pointer-coarse:block">
                        {m.from}
                      </span>
                      <span className="truncate pointer-coarse:max-lg:order-last pointer-coarse:max-lg:col-span-2">
                        {m.subject}
                      </span>
                      <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                        {starred.includes(m.id) && (
                          <Star
                            size={14}
                            aria-label="Starred"
                            className="fill-primary text-primary"
                          />
                        )}
                        {m.time}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="grid grid-cols-4 border-t">
              {keys.map(([key, Icon, label, off]) => (
                <button
                  key={key}
                  type="button"
                  disabled={off}
                  onClick={() => press(key)}
                  data-testid={`button-trial-key-${key}`}
                  className="group flex h-[60px] md:h-[76px] flex-col items-center justify-center gap-1 border-r transition-colors duration-75 last:border-r-0 hover:bg-foreground hover:text-background disabled:pointer-events-none disabled:opacity-35"
                >
                  <kbd className="by-key display text-[24px] uppercase">
                    {key}
                  </kbd>
                  <Icon size={21} strokeWidth={1.8} className="by-touch" />
                  <span className="px-1 text-[12px] sm:text-[13px]">{label}</span>
                </button>
              ))}
            </div>
          </div>
          <article
            aria-live="polite"
            className="flex flex-col px-2 py-5 max-md:border-t md:min-h-[360px] md:px-8 md:py-9"
          >
            {current ? (
              <>
                <h3 className="display text-balance text-[22px] md:text-[30px]">
                  {current.subject}
                </h3>
                <p className="mt-4 text-[14px] text-muted-foreground">
                  {current.from}, {current.time}
                </p>
                <p className="prose-mail mt-4 max-w-[52ch] whitespace-pre-wrap">
                  {current.body}
                </p>
              </>
            ) : (
              <>
                <h3 className="display text-[34px]">You’re all caught up.</h3>
                <p className="prose-mail mt-5">
                  <span className="by-key">Press Z or select</span>
                  <span className="by-touch">Tap</span> Undo to bring back the
                  last message.
                </p>
              </>
            )}
          </article>
        </div>
        <footer className="mt-6 flex flex-wrap items-center justify-between gap-5">
          <p className="max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
            This demo resets when you leave. Sign in to read and answer your own
            Gmail here.
          </p>
          <Link href="/sign-in" className="btn trial-action !min-h-11">
            Open your Gmail
          </Link>
        </footer>
      </div>
    </main>
  );
}
