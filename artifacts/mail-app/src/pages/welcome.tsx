import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Mark } from "@/components/mail/bits";
import { cn } from "@/lib/utils";

const image = (name: string) => `${import.meta.env.BASE_URL}images/${name}.jpg`;

export default function Welcome() {
  useEffect(() => {
    document.title = "Swift Mail";
  }, []);
  return (
    <main className="welcome-scroll h-dvh overflow-y-auto overflow-x-hidden bg-background">
      <Hero />
      <Hundreds />
      <Closing />
    </main>
  );
}

function Hero() {
  return (
    <section className="relative isolate flex min-h-[100dvh] flex-col overflow-hidden bg-secondary dark:bg-muted">
      <div className="cover-art absolute inset-x-0 -top-[4%] h-[80%] [mask-image:linear-gradient(#000_81%,transparent)] md:inset-y-0 md:h-full md:[mask-image:none]">
        <picture>
          <source
            media="(max-aspect-ratio: 4/5)"
            srcSet={image("swift-dive")}
          />
          <img
            src={image("swift-wing")}
            alt="Monochrome illustration of a bird with outstretched wings"
            fetchPriority="high"
            className="negative size-full scale-[1.12] object-cover object-center"
          />
        </picture>
      </div>

      <div className="cut relative flex items-center gap-2.5 px-5 pt-5 md:px-10 md:pt-8">
        <Mark className="h-6 w-[34px]" />
        <span className="display text-[19px]">Swift Mail</span>
        <Link
          href="/sign-in"
          data-testid="link-sign-in"
          className="ml-auto inline-flex min-h-10 items-center text-base font-semibold underline underline-offset-4"
        >
          Sign in
        </Link>
      </div>

      <h1 className="cut display relative my-auto px-4 py-8 text-[21.5vw] uppercase leading-[0.8] tracking-[-0.055em] md:px-9 md:text-[min(13.2vw,30dvh)]">
        Read <br className="md:hidden" />
        on <br className="hidden md:block" />
        the <br className="md:hidden" />
        wing.
      </h1>

      <div className="relative flex flex-col gap-6 px-5 pb-6 md:flex-row md:items-end md:justify-between md:px-10 md:pb-9">
        <div className="cut max-w-[40ch] text-[17px] font-medium leading-snug md:text-[19px]">
          <p>Try five sample emails in your browser.</p>
          <p className="mt-2 text-[14px] font-normal">
            No sign-up needed. The demo doesn’t send email.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 md:flex">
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

function Hundreds() {
  return (
    <section className="relative isolate flex min-h-[92dvh] items-start overflow-hidden bg-secondary md:items-end">
      <img
        src={image("swift-hundreds")}
        alt="A sky full of swifts, one much closer than the rest"
        loading="lazy"
        className="negative absolute inset-0 -z-10 size-full object-cover object-[78%_50%] md:object-center"
      />
      <div className="px-5 pt-16 md:max-w-[62vw] md:px-10 md:pb-14">
        <h2 className="cut display text-[13vw] md:text-[6.4vw]">
          Hundreds arrive. A few matter.
        </h2>
        <p className="cut prose-mail mt-6 max-w-[36ch] !text-[20px] !leading-[1.42] md:!text-[23px]">
          Create an account to try a private inbox. Switch between Important and
          Other, search sample mail and practise replying. Replies stay in Sent.
        </p>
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
    document.title = "Inbox demo · Swift Mail";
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
            <Mark className="size-6" />
            Swift Mail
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

function Closing() {
  return (
    <section className="ink relative isolate flex min-h-[86dvh] flex-col justify-between gap-16 overflow-hidden px-5 py-10 md:px-10 md:py-12">
      <img
        src={image("swift-feather")}
        alt=""
        loading="lazy"
        className="absolute inset-0 -z-10 size-full object-cover opacity-80"
      />
      <div className="absolute inset-0 -z-10 bg-gradient-to-r from-background/90 via-background/55 to-transparent" />
      <h2 className="display max-w-[11ch] text-[14vw] md:text-[8vw]">
        A quieter page.
      </h2>
      <div className="grid gap-8 md:grid-cols-[minmax(0,40ch)_auto] md:items-end md:justify-between">
        <p className="prose-mail !text-[21px] !leading-[1.42]">
          In your trial inbox, choose your reading font, text size and accent
          color. Hide previews for a simpler message list.
        </p>
        <p className="max-w-[34ch] text-[14px] leading-relaxed text-muted-foreground">
          <Link href="/demo" className="btn trial-action">
            Try demo
          </Link>
          <br />
          <Link
            href="/notices"
            className="mt-4 inline-block underline underline-offset-4"
          >
            Trial terms and privacy
          </Link>
        </p>
      </div>
    </section>
  );
}
