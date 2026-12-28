import type { ReactNode } from "react";
import { Photo } from "@/components/photo";

/** An empty inbox: lights out, and the dog asleep on the last letter. */
export function AllDone({
  title = "Nothing left to fetch.",
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-testid="status-inbox-zero"
      className="night relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-5 pt-9 md:px-16 md:pt-[7dvh]"
    >
      <Photo
        name="asleep"
        tall="not ((min-width: 768px) and (min-aspect-ratio: 1/1))"
        className="-z-10 object-contain object-bottom md:[@media(min-aspect-ratio:1/1)]:object-cover md:[@media(min-aspect-ratio:1/1)]:object-right"
      />
      <h2 className="display max-w-[9ch] text-[min(13vw,14dvh)] md:text-[clamp(44px,6.2vw,96px)]">
        {title}
      </h2>
      <div className="mt-4 flex flex-col items-start gap-6 text-[16px] text-foreground/80 md:text-[17px]">
        {children}
      </div>
    </div>
  );
}
