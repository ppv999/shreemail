import { useEffect, useState } from "react";
import { Link, useSearch } from "wouter";
import { Mark } from "@/components/mail/bits";
import { Photo } from "@/components/photo";
import { useNight } from "@/hooks/use-night";
import google from "@/images/google.webp";
import { takeProblem } from "@/lib/problem";

/** One button: it signs somebody in and links their Gmail in one go. */
export default function SignIn() {
  useNight();
  const search = useSearch();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    document.title = "Sign in · ShreeMail";
    setProblem(takeProblem());
  }, []);
  return (
    <main className="night pane-scroll h-dvh">
      <div className="flex min-h-dvh flex-col md:grid md:grid-cols-[minmax(0,1fr)_max(50%,450px)]">
        <aside className="relative isolate p-6 md:sticky md:top-0 md:h-dvh md:overflow-hidden md:p-9">
          <div
            aria-hidden
            className="absolute inset-0 -z-10 [mask-image:linear-gradient(to_right,#000_80%,transparent)] max-md:hidden"
          >
            <Photo name="fetch" tall="all" className="object-top" />
          </div>
          <Link
            href="/"
            className="display inline-flex min-h-11 items-center gap-2.5 text-[19px]"
          >
            <Mark className="size-10" /> ShreeMail
          </Link>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col px-6 pb-6 md:px-10 md:py-9">
          <div className="mx-auto my-auto w-full max-w-[390px] py-10">
            <h1 className="display text-[clamp(30px,4vw,39px)] !leading-[1.08] !tracking-[-0.045em]">
              Open your Gmail
            </h1>
            <p className="mt-3 text-[16px] leading-normal text-muted-foreground">
              Continue with Google to sign in and link your mailbox in one go.
            </p>
            {problem && (
              <p role="alert" className="mt-6 border-y py-4 font-semibold">
                {problem}
              </p>
            )}
            <a
              href={"/api/sign-in" + (search && "?" + search)}
              data-testid="link-google"
              className="google mt-8"
            >
              <img src={google} alt="" width={25} height={25} />
              Continue with Google
            </a>
            <p className="mt-6 text-[14px] leading-6 text-muted-foreground">
              Google may say it hasn’t verified this app. To go on, choose{" "}
              <strong className="text-foreground">Advanced</strong>, then{" "}
              <strong className="text-foreground">Go to ShreeMail</strong>. On
              the next page, tick the Gmail box.
            </p>
          </div>
          <footer className="mx-auto w-full max-w-[390px] border-t pt-4 text-[13px] leading-5 text-muted-foreground">
            <p>
              Your messages go straight from Gmail to this browser. ShreeMail’s
              server doesn’t store them.
            </p>
            <div className="mt-2 flex flex-wrap justify-between gap-x-4 font-medium text-foreground">
              <Link
                className="text-link inline-flex min-h-11 items-center whitespace-nowrap"
                href="/demo"
              >
                Try the demo
              </Link>
              <Link
                className="text-link inline-flex min-h-11 items-center whitespace-nowrap"
                href="/notices"
              >
                Privacy policy and terms
              </Link>
            </div>
          </footer>
        </div>
      </div>
    </main>
  );
}
