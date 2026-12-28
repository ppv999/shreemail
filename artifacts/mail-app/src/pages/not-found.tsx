import { Link } from "wouter";
import { Photo } from "@/components/photo";
import { useNight } from "@/hooks/use-night";

export default function NotFound() {
  useNight();
  return (
    <main className="night relative isolate flex h-dvh flex-col justify-between gap-6 overflow-y-auto overflow-x-hidden px-5 py-12 md:px-10 md:py-16">
      <div className="absolute inset-x-0 bottom-0 -z-10 h-[78%] [mask-image:linear-gradient(transparent,#000_26%)] wide:h-full wide:[mask-image:none]">
        <Photo name="hundreds" className="object-top wide:object-right" />
      </div>
      <div>
        <h1 className="display max-w-[7ch] text-[min(14vw,17dvh)] wide:text-[min(7.4vw,15dvh)]">
          Not in this pile.
        </h1>
        <p className="mt-5 text-[17px] text-foreground/80">
          There is no page at this address.
        </p>
      </div>
      <Link
        href="/inbox"
        data-testid="link-inbox"
        className="btn trial-action self-start !min-h-[50px] !px-7"
      >
        Go to your inbox
      </Link>
    </main>
  );
}
