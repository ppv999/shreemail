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
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d="M2.6 18.2 16 26.4l13.4-8.2v9.2a2.4 2.4 0 0 1-2.4 2.4H5a2.4 2.4 0 0 1-2.4-2.4Zm13.4 5.9-8.6-5.2c.6-2.3.8-4.5.8-7.5C8.2 5.6 11 2.2 16 2.2s7.8 3.4 7.8 9.2c0 3 .2 5.2.8 7.5ZM12.4 9.9a1.3 1.3 0 1 0 .01 0Zm7.2 0a1.3 1.3 0 1 0 .01 0ZM16 15.2c-2.1 0-3.1.8-3.1 1.9 0 1.5 1.9 2.7 3.1 2.7s3.1-1.2 3.1-2.7c0-1.1-1-1.9-3.1-1.9ZM9.4 3.3C5.4 2.8 2.6 5 1.6 8.8.9 11.6 1 14.4 2.4 15.5 4 16.6 6.6 14.6 6.6 11.2 6.6 7.8 7.5 5 9.4 3.3Zm13.2 0C26.6 2.8 29.4 5 30.4 8.8c.7 2.8.6 5.6-.8 6.7-1.6 1.1-4.2-.9-4.2-4.3 0-3.4-.9-6.2-2.8-7.9Z" />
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
