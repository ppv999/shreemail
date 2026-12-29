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
          className="tip pointer-events-none z-[70] flex h-8 items-center gap-2.5 rounded-[2px] bg-foreground px-2.5 text-[13px] font-medium text-background"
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

/** The dog bringing the mail. index.html has a copy, and so do the icons. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d="M2.5 72.4C9.3 65.5 11.6 56.5 12.7 47C13.2 42.8 14 38.5 15.2 34.5C19 21.8 29 8 44.3 8C51.5 8 58 9.3 61.6 12.9C64.5 15.8 64.1 19 68.2 21.2C72.2 23.4 76.6 23.5 81.3 25C82.6 25.4 83 26.1 82.8 27.6C81.7 35.6 78.3 42 72 42H57C52.8 47.3 50.3 52.8 50.3 60.5C50.3 71.5 52.7 81.5 56 90.2C56.5 91.5 55.9 92 54.7 91.2C40 81.2 21.5 74.8 2.9 73.7C1.8 73.6 1.7 73.2 2.5 72.4ZM41.7 14.5C41.71 17.35 41.59 20.2 41.74 23.05C41.81 24.61 41.96 26.15 42.02 27.72C42.16 31.12 42.08 34.56 41.75 37.95C41.26 43.09 40.3 50.09 33.4 47.54C28.9 45.87 26.3 42.81 23.68 38.99C22.33 37.04 21.19 35.16 20.2 33C20.28 35.84 20.73 38.43 22.07 40.97C25.28 47.09 37.04 55.63 42.11 47.11C44.03 43.88 44.4 38.54 44.59 34.83C44.8 30.7 44.79 24.75 43.87 20.77C43.36 18.57 42.58 16.57 41.7 14.5ZM59.5 44.6L65.87 44.6L79 54.56 98.5 39.76V60.3Q98.5 61.5 97.3 61.5H60.7Q59.5 61.5 59.5 60.3ZM70.17 44.6H72.3C78.6 44.6 82.2 41 84.3 36.5H97.3Q98.5 36.5 98.5 37.22L79 51.3Z" />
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
  aboveBar,
}: {
  aboveOutbox?: boolean;
  /** On a phone the actions of an open message are below it. */
  aboveBar?: boolean;
  notice: NoticeState | null;
  onUndo: () => void;
}) {
  return (
    <div
      aria-live="polite"
      className={cn("pointer-events-none absolute inset-x-3 z-[60] flex justify-center", aboveOutbox ? "top-5" : "afloat", aboveBar ? "max-md:mb-[60px]" : "max-md:justify-start max-md:pr-[76px]")}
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
              className="flex h-7 items-center gap-2 rounded-[2px] px-2.5 font-semibold pointer-coarse:h-11 pointer-coarse:px-4 transition-colors duration-75 hover:bg-background hover:text-foreground"
            >
              Undo <Key>Z</Key>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
