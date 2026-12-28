import { Mark } from "@/components/mail/bits";

/** The mailbox frame, in place before its code arrives. index.html has a copy. */
export function Shell({ label }: { label: string }) {
  return (
    <div className="flex h-dvh flex-col">
      <div className="ink flex h-[50px] shrink-0 items-center gap-2 px-3 dark:border-b md:h-[54px] md:px-6">
        <Mark className="h-5 w-7 md:h-6 md:w-8" />
        <span className="display text-[16px] md:text-[18px]">Swift Mail</span>
      </div>
      <div className="h-14 shrink-0 border-b" />
      <p role="status" className="sr-only">
        {label}
      </p>
    </div>
  );
}
