import type { ReactNode } from "react";
import { PenLine, type LucideIcon } from "lucide-react";
import { learned, useHint } from "@/lib/touch";
import { cn } from "@/lib/utils";

/** What can be done with an open message, where a thumb reaches it. */
export function ThumbBar({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Message actions"
      className={cn("flex h-[60px] shrink-0 border-t md:hidden", className)}
    >
      {children}
    </div>
  );
}

export function Thumb({
  icon: Icon,
  label,
  filled,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  filled?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[12px] font-medium active:bg-secondary disabled:opacity-40"
    >
      <Icon
        size={21}
        strokeWidth={1.7}
        className={cn(filled && "fill-primary text-primary")}
      />
      <span className="max-w-full truncate px-0.5">{label}</span>
    </button>
  );
}

export function ComposeButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Compose"
      onClick={onClick}
      className="btn trial-action absolute bottom-4 right-4 z-20 size-14 !p-0 shadow-lg md:hidden"
    >
      <PenLine size={22} strokeWidth={1.8} />
    </button>
  );
}

/** Says once what a finger can do here. The first swipe answers it. */
export function SwipeHint({ left, right }: { left: string; right: string }) {
  if (!useHint()) return null;
  return (
    <div className="pointer-events-none absolute bottom-4 left-4 right-[88px] z-20">
      <div
        role="note"
        className="window rise-in pointer-events-auto flex min-h-14 w-fit items-center gap-1 rounded-[2px] bg-foreground py-2 pl-4 pr-1 text-[14px] leading-snug text-background"
      >
        <p>
          Swipe a message left for <strong>{left}</strong>, right for{" "}
          <strong>{right}</strong>.
        </p>
        <button
          type="button"
          className="min-h-11 shrink-0 px-3 font-semibold"
          onClick={learned}
        >
          OK
        </button>
      </div>
    </div>
  );
}
