import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Reply, Search } from "lucide-react";
import { Link } from "wouter";
import { Key, Mark } from "@/components/mail/bits";
import { Photo } from "@/components/photo";
import { useNight } from "@/hooks/use-night";

/** The home page is a night scene in either theme, like its photographs. */
export default function Welcome() {
  useNight();
  useEffect(() => {
    document.title = "ShreeMail";
    // "Try demo" then opens at once.
    const ahead = window.setTimeout(
      () => import("./demo").catch(() => {}),
      2e3,
    );
    return () => window.clearTimeout(ahead);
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
  "inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-base font-semibold underline underline-offset-4";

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

      <header className="layer relative z-10 flex items-center gap-4 px-4 pt-5 [--lag:45dvh] sm:gap-5 sm:px-5 md:gap-8 md:px-10 md:pt-8">
        <span className="mr-auto inline-flex min-w-0 items-center gap-2 sm:gap-2.5">
          <Mark className="size-8 shrink-0 sm:size-10" />
          <span className="display truncate text-[17px] sm:text-[19px]">
            ShreeMail
          </span>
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
        <div className="grid grid-cols-2 gap-2 max-[340px]:grid-cols-1 md:flex wide:flex">
          <Link
            href="/demo"
            data-testid="link-demo"
            className="btn trial-action !min-h-[54px] text-center md:!px-8 md:!text-[16px]"
          >
            Try demo
          </Link>
          <Link
            href="/sign-in"
            data-testid="link-open-gmail"
            className="btn-line !min-h-[54px] !px-2 text-center md:!px-6 md:!text-[16px]"
          >
            Open your Gmail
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
/** What a finger does in the place of those keys. */
const SWIPES = [
  [ArrowLeft, "File", "what is dealt with. It leaves your inbox."],
  [ArrowRight, "Star", "what you will need again."],
  [Reply, "Reply,", "with ten seconds to call it back."],
  [Search, "Find", "anything in all your mail."],
] as const;
const HABIT =
  "flex items-center gap-4 border-t border-foreground/25 py-3 text-[16px] md:text-[17px]";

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
          Fast, because every move is one <span className="by-key">key.</span>
          <span className="by-touch">swipe or&nbsp;tap.</span>
        </h3>
        <dl className="by-touch">
          {SWIPES.map(([Icon, name, rest]) => (
            <div key={name} className={HABIT}>
              <dt className="shrink-0">
                <Icon size={22} strokeWidth={1.8} aria-hidden />
              </dt>
              <dd className="text-foreground/80">
                <strong className="text-foreground">{name}</strong> {rest}
              </dd>
            </div>
          ))}
        </dl>
        <dl className="by-key">
          {HABITS.map(([keys, name, rest]) => (
            <div key={name} className={HABIT}>
              <dt className="flex w-[62px] shrink-0 gap-1.5">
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
      <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t px-5 py-5 text-[14px] text-muted-foreground md:px-10">
        <span className="inline-flex min-h-11 items-center gap-2 text-foreground">
          <Mark className="size-8" />
          <span className="display text-[15px]">ShreeMail</span>
        </span>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <Link
            className="text-link inline-flex min-h-11 items-center whitespace-nowrap hover:text-foreground"
            href="/notices"
          >
            Privacy policy and terms
          </Link>
          <Link
            className="text-link inline-flex min-h-11 items-center whitespace-nowrap hover:text-foreground"
            href="/sign-in"
          >
            Sign in
          </Link>
        </div>
      </footer>
    </section>
  );
}
