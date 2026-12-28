import type { ReactElement, ReactNode } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import { cn } from '@/lib/utils';

export const SAMPLE_SENT = 'Saved to Sent. Trial messages aren’t delivered';

export function Key({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <kbd className={cn('keycap', className)}>{children}</kbd>;
}

/** Names a control on hover and teaches its shortcut. */
export function Tip({
  label,
  keys = [],
  side = 'bottom',
  children,
}: {
  label: string;
  keys?: string[];
  side?: 'top' | 'right' | 'bottom' | 'left';
  children: ReactElement;
}) {
  return (
    <Tooltip.Root disableHoverableContent>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={7}
          collisionPadding={10}
          className="pointer-events-none z-[70] flex h-8 items-center gap-2.5 rounded-[2px] bg-foreground px-2.5 text-[13px] font-medium text-background"
        >
          {label}
          {keys.length > 0 && (
            <span className="flex gap-1">
              {keys.map((k) => (
                <Key key={k}>{k}</Key>
              ))}
            </span>
          )}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 30" className={className} aria-hidden="true">
      <path fill="currentColor" d="M3 28 L8 12 Q10 6 16 5 L30 2 L3 28 Z M9 27 L29 7 L26 18 L20 20 L24 20 Q21 26 15 26 Z" />
    </svg>
  );
}

export interface NoticeState {
  id: number;
  text: string;
  undo?: boolean;
  error?: boolean;
}

export function Notice({
  notice,
  onUndo,
  aboveOutbox,
}: {
  aboveOutbox?: boolean;
  notice: NoticeState | null;
  onUndo: () => void;
}) {
  return (
    <div
      aria-live="polite"
      className={cn("pointer-events-none absolute inset-x-3 z-[60] flex justify-center", aboveOutbox ? "top-5" : "bottom-5")}
    >
      {notice && (
        <div
          key={notice.id}
          data-testid="status-notice"
          className={cn(
            'window rise-in pointer-events-auto flex min-h-11 items-center gap-4 rounded-[2px] py-1.5 pl-4 pr-4 text-[14px] font-medium',
            notice.error
              ? 'bg-destructive text-destructive-foreground'
              : 'bg-foreground text-background',
            notice.undo && 'pr-1.5',
          )}
        >
          <span>{notice.text}</span>
          {notice.undo && (
            <button
              type="button"
              data-testid="button-undo"
              onClick={onUndo}
              className="flex h-7 items-center gap-2 rounded-[2px] px-2.5 font-semibold transition-colors duration-75 hover:bg-background hover:text-foreground"
            >
              Undo <Key>Z</Key>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
