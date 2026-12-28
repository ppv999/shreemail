import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Key, Mark } from "@/components/mail/bits";
import { Photo } from "@/components/photo";
import { useNight } from "@/hooks/use-night";
import { cn } from "@/lib/utils";

/** The home page is a night scene in either theme, like its photographs. */
export default function Welcome() {
  useNight();
  useEffect(() => {
    document.title = "ShreeMail";
  }, []);
  return (
    <main className="night h-dvh overflow-y-auto overflow-x-hidden">
      <Hero />
      <Hundreds />
      <Closing />
    </main>
  );
}

const CODE = "https://github.com/ppv999/shreemail";
const TOP_LINK =
  "inline-flex min-h-10 items-center text-base font-semibold underline underline-offset-4";

/** Scrolls away in layers: each has its own `--lag` behind the page. */
function Hero() {
  return (
    <section className="layers relative isolate flex min-h-[100dvh] flex-col overflow-hidden [--photo:16dvh] wide:min-h-[max(100dvh,500px)] wide:[--photo:34dvh]">
      <div className="layer absolute right-0 top-[min(0px,25dvh-195px)] -z-10 h-[76dvh] w-full max-w-[58dvh] [--dim:0.35] [--lag:var(--photo)] [mask-image:linear-gradient(#000_60%,transparent_94%)] wide:top-0 wide:h-full wide:max-w-none wide:[--dim:1] wide:[mask-image:none]">
        <Photo
          name="fetch"
          first
          alt="A golden Labrador in a checked bow tie, holding a white envelope"
          className="object-top wide:object-right-top"
        />
      </div>

      <header className="layer relative z-10 flex items-center gap-5 px-5 pt-5 [--lag:45dvh] md:gap-8 md:px-10 md:pt-8">
        <span className="mr-auto inline-flex items-center gap-2.5">
          <Mark className="size-10" />
          <span className="display text-[19px]">ShreeMail</span>
        </span>
        <a href={CODE} data-testid="link-code" className={TOP_LINK}>
          <span className="max-xl:hidden">Open source on&nbsp;</span>GitHub
        </a>
        <Link href="/sign-in" data-testid="link-sign-in" className={TOP_LINK}>
          Sign in
        </Link>
      </header>

      <h1
        style={{
          backgroundImage: `url(${import.meta.env.BASE_URL}images/shree-fetch-ink-1024.webp)`,
        }}
        className="display headline mt-auto px-4 [--lag:-5dvh] text-[min(21vw,9.8dvh)] uppercase leading-[0.8] tracking-[-0.055em] max-wide:!bg-none md:px-9 wide:absolute wide:inset-0 wide:flex wide:flex-col wide:justify-end wide:pb-[196px] wide:text-[clamp(64px,(100dvh-310px)/2.42,16.2vw)] wide:[--lag:-12dvh]"
      >
        <span className="block">Sit. </span>
        <span className="block">Stay. </span>
        <span className="block">Reply.</span>
      </h1>

      <div className="relative flex flex-col gap-5 px-5 pb-6 pt-6 md:px-10 md:pb-10 wide:mt-auto wide:pt-0">
        <div>
          <p className="text-[min(18px,4.7vw)] font-semibold leading-snug max-md:wide:text-[15px] md:text-[20px]">
            The fast, premium inbox for your Gmail.
          </p>
          <p className="mt-1 text-[14px] text-muted-foreground md:text-[15px]">
            Open source. Try five sample emails first.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 md:flex wide:flex">
          <Link
            href="/demo"
            data-testid="link-demo"
            className="btn trial-action !min-h-[54px] md:!px-8 md:!text-[16px]"
          >
            Try demo
          </Link>
          <Link
            href="/sign-up"
            data-testid="link-create-account"
            className="btn-line !min-h-[54px] !px-2 md:!px-6 md:!text-[16px]"
          >
            Create account
          </Link>
        </div>
      </div>
    </section>
  );
}

const HABITS: [string[], string, string][] = [
  [["J", "K"], "Move", "from one message to the next."],
  [["E"], "File", "what is dealt with. It leaves your inbox."],
  [["R"], "Reply,", "with ten seconds to call it back."],
  [["/"], "Find", "anything in all your mail."],
];

function Hundreds() {
  return (
    <section className="relative isolate flex min-h-[100dvh] flex-col justify-between gap-[88vw] overflow-hidden px-5 pb-8 pt-16 md:px-10 md:pb-14 md:pt-20 wide:gap-10">
      <div className="absolute inset-x-0 bottom-0 -z-10 h-[74%] [mask-image:linear-gradient(transparent,#000_26%)] wide:h-full wide:[mask-image:none]">
        <Photo name="hundreds" className="object-top wide:object-right" />
        <div className="absolute inset-0 bg-gradient-to-t from-background from-20% to-transparent to-60% wide:bg-gradient-to-r wide:from-background/85 wide:from-0% wide:to-55%" />
      </div>
      <h2 className="display max-w-[9ch] text-[13.5vw] wide:text-[min(6.6vw,13dvh)]">
        Hundreds arrive. A&nbsp;few matter.
      </h2>
      <div className="max-w-[430px]">
        <h3 className="pb-4 text-[min(20px,5vw)] font-bold md:text-[22px]">
          Fast, because every move is one{" "}
          <span className="pointer-coarse:hidden">key.</span>
          <span className="hidden pointer-coarse:inline">tap.</span>
        </h3>
        <dl>
          {HABITS.map(([keys, name, rest]) => (
            <div
              key={name}
              className="flex items-center gap-4 border-t border-foreground/25 py-3 text-[16px] md:text-[17px]"
            >
              <dt className="flex w-[62px] shrink-0 gap-1.5 pointer-coarse:hidden">
                {keys.map((k) => (
                  <Key
                    key={k}
                    className="!h-7 !min-w-7 !rounded-[4px] bg-background !text-[14px]"
                  >
                    {k}
                  </Key>
                ))}
              </dt>
              <dd className="text-foreground/80">
                <strong className="text-foreground">{name}</strong> {rest}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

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

/** A working slice of the inbox, driven by the same keys. */
export function Demo() {
  useEffect(() => {
    document.title = "Inbox demo · ShreeMail";
  }, []);
  const [done, setDone] = useState<number[]>([]);
  const [cursor, setCursor] = useState(0);
  const mail = SAMPLES.filter((m) => !done.includes(m.id));
  const at = Math.min(cursor, Math.max(0, mail.length - 1));
  const current = mail[at];

  const press = (key: string) => {
    if (key === "j" && mail.length)
      setCursor(Math.min(at + 1, mail.length - 1));
    else if (key === "k" && mail.length) setCursor(Math.max(at - 1, 0));
    else if (key === "e" && current) setDone([...done, current.id]);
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
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.repeat && !["j", "k"].includes(e.key)) return;
      latest.current(e.key.toLowerCase());
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const keys: [string, string, boolean][] = [
    ["j", "Next", at >= mail.length - 1],
    ["k", "Previous", at <= 0],
    ["e", "Done", !current],
    ["z", "Undo", !done.length],
  ];

  return (
    <main className="pane-scroll h-dvh px-4 md:px-10">
      <div className="mx-auto max-w-[1200px] pb-8">
        <header className="flex items-center justify-between gap-2 py-5 md:py-8">
          <Link
            href="/"
            className="display inline-flex items-center gap-2 text-lg"
          >
            <Mark className="size-8" />
            ShreeMail
          </Link>
          <Link href="/" className="text-link text-sm">
            Back to home
          </Link>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3 pb-5 md:pt-6">
          <h1 className="display text-[32px] md:text-[52px]">Inbox demo</h1>
          <button
            type="button"
            className="btn-quiet underline underline-offset-4"
            onClick={() => {
              setCursor(0);
              setDone([]);
            }}
          >
            Reset demo
          </button>
        </div>
        <p className="mb-5 text-sm text-muted-foreground md:text-base">
          Select a sample email or use J and K to move. Press E to mark it done
          and Z to undo.
        </p>
        <div className="grid border-y-2 border-foreground md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="flex flex-col md:border-r">
            <ul className="min-h-[200px] flex-1 md:min-h-[260px]">
              {mail.map((m, i) => (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => setCursor(i)}
                    aria-current={i === at}
                    data-testid={`button-trial-${m.id}`}
                    className={cn(
                      "grid h-10 md:h-[52px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 text-left lg:grid-cols-[150px_minmax(0,1fr)_auto]",
                      i === at ? "mail-current" : "hover:bg-muted",
                    )}
                  >
                    <span className="hidden truncate font-bold lg:block">
                      {m.from}
                    </span>
                    <span className="truncate">{m.subject}</span>
                    <span className="text-[13px] text-muted-foreground">
                      {m.time}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-4 border-t">
              {keys.map(([key, label, off]) => (
                <button
                  key={key}
                  type="button"
                  disabled={off}
                  onClick={() => press(key)}
                  data-testid={`button-trial-key-${key}`}
                  className="group flex h-[60px] md:h-[76px] flex-col items-center justify-center gap-1 border-r transition-colors duration-75 last:border-r-0 hover:bg-foreground hover:text-background disabled:pointer-events-none disabled:opacity-35"
                >
                  <kbd className="display text-[24px] uppercase">{key}</kbd>
                  <span className="text-[13px]">{label}</span>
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
                  Press Z or select Undo to bring back the last message.
                </p>
              </>
            )}
          </article>
        </div>
        <footer className="mt-6 flex flex-wrap items-center justify-between gap-5">
          <p className="max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
            This demo resets when you leave. Create an account to save changes,
            search and write replies in a private trial inbox. No email is
            delivered.
          </p>
          <Link href="/sign-up" className="btn trial-action !min-h-11">
            Create account
          </Link>
        </footer>
      </div>
    </main>
  );
}

const PROMISES: [string, ReactNode][] = [
  [
    "Fast",
    "The next message is fetched before you ask for it, and what you do shows at once.",
  ],
  [
    "Premium",
    "Set like a good book, by day and by night. Choose the font, the text size, the spacing and one accent color.",
  ],
  [
    "Private",
    "Your browser reads your mail straight from Google. ShreeMail does not store it, and does not load pictures that could report that you opened a message.",
  ],
  [
    "Open source",
    <>
      Read the code, change it or run your own copy, under the MIT license.{" "}
      <a className="text-link hover:text-foreground" href={CODE}>
        See it on GitHub
      </a>
    </>,
  ],
];

function Closing() {
  return (
    <section className="relative isolate overflow-hidden">
      <div className="relative flex min-h-[78dvh] flex-col px-5 pb-[84vw] pt-16 md:px-10 md:pt-20 wide:min-h-[88dvh] wide:pb-16">
        <div className="absolute inset-x-0 bottom-0 -z-10 h-[86vw] wide:h-full">
          <Photo
            name="asleep"
            alt="The same Labrador asleep, one paw on an envelope"
            className="object-bottom wide:object-right"
          />
        </div>
        <h2 className="display max-w-[8ch] text-[13.5vw] wide:text-[min(7.4vw,15dvh)]">
          Nothing left to fetch.
        </h2>
        <Link
          href="/demo"
          className="btn trial-action mt-8 self-start !min-h-[54px] !px-8 !text-[16px] wide:mt-auto"
        >
          Try demo
        </Link>
      </div>
      <dl className="grid gap-x-10 gap-y-7 border-t px-5 py-9 md:grid-cols-2 md:px-10 md:py-11 xl:grid-cols-4">
        {PROMISES.map(([name, text]) => (
          <div key={name}>
            <dt className="text-[17px] font-bold">{name}</dt>
            <dd className="mt-1.5 max-w-[40ch] text-[15px] leading-relaxed text-muted-foreground">
              {text}
            </dd>
          </div>
        ))}
      </dl>
      <footer className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t px-5 py-6 text-[14px] text-muted-foreground md:px-10">
        <span className="mr-auto inline-flex items-center gap-2 text-foreground">
          <Mark className="size-8" />
          <span className="display text-[15px]">ShreeMail</span>
        </span>
        <Link className="text-link py-1 hover:text-foreground" href="/notices">
          Privacy policy and terms
        </Link>
        <Link className="text-link py-1 hover:text-foreground" href="/sign-in">
          Sign in
        </Link>
      </footer>
    </section>
  );
}
