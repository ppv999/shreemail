import { memo, useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { PenLine, RefreshCw, Settings } from "lucide-react";
import { Mark } from "@/components/mail/bits";
import { letGo } from "@/lib/focus";
import { folders, type Folder } from "./use-gmail-list";

/** The strip at the top: which mailbox this is, or its tabs, and the settings. */
export const Top = memo(function Top({
  address,
  write,
  tabs,
  several,
  onSettings,
}: {
  address: string;
  write: boolean;
  tabs?: ReactNode;
  several?: boolean;
  onSettings?: () => void;
}) {
  return (
    <header className="ink -mx-4 flex items-center gap-1 px-4 py-2 dark:border-b md:-mx-8 md:gap-2 md:px-8">
      <Link
        href="/inbox"
        title="Trial inbox"
        aria-label="Trial inbox"
        className="mr-1 inline-flex shrink-0 items-center justify-center pointer-coarse:size-11"
      >
        <Mark className="size-8" />
      </Link>
      {!several && (
        <span className="min-w-0 truncate text-sm">
          {address || "Gmail"}
          {!write && address && (
            <span className="text-muted-foreground"> · Read only</span>
          )}
        </span>
      )}
      {tabs}
      {onSettings && (
        <button
          type="button"
          className="icon-button ml-auto"
          aria-label="Settings"
          title="Settings (,)"
          onClick={onSettings}
        >
          <Settings size={18} strokeWidth={1.6} />
        </button>
      )}
    </header>
  );
});

/** Folder, search, refresh and compose. */
export const Bar = memo(function Bar({
  folder,
  query,
  write,
  blocked,
  show,
  onRefresh,
  onCompose,
}: {
  folder: Folder;
  query: string;
  write: boolean;
  blocked: boolean;
  show: (folder: Folder, query: string, asTyped?: boolean) => void;
  onRefresh: () => Promise<void>;
  onCompose: () => void;
}) {
  const [input, setInput] = useState(query);
  // Keep search box in sync with programmatic searches and Back.
  useEffect(() => {
    setInput((typed) => (typed.trim() === query ? typed : query));
  }, [query]);
  return (
    <div
      className="flex h-14 shrink-0 items-center gap-2 border-b sm:gap-3"
      onClick={letGo}
    >
      <select
        aria-label="Folder"
        className="display h-10 shrink-0 bg-background text-[17px] pointer-coarse:h-11 sm:text-[22px]"
        value={folder}
        onChange={(e) => {
          setInput("");
          show(e.target.value as Folder, "");
          e.target.blur();
        }}
      >
        {Object.keys(folders).map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
      <form
        className="flex min-w-0 flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() || query) show(folder, input.trim());
          (document.activeElement as HTMLElement)?.blur();
        }}
      >
        <input
          id="gmail-search"
          type="search"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            const typed = e.target.value.trim();
            if (typed !== query) show(folder, typed, true);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            // Back to the list, where J and K move again.
            e.preventDefault();
            setInput("");
            if (query) show(folder, "");
            e.currentTarget.blur();
          }}
          placeholder="Search all Gmail"
          className="min-w-0 flex-1 rounded-[2px] bg-muted px-3 py-2 pointer-coarse:min-h-11"
        />
      </form>
      <button
        className="icon-button"
        disabled={blocked}
        aria-label="Refresh"
        onClick={() => void onRefresh()}
      >
        <RefreshCw size={17} />
      </button>
      {write && (
        <button
          className="icon-button max-md:hidden"
          aria-label="Compose"
          onClick={onCompose}
        >
          <PenLine size={18} />
        </button>
      )}
    </div>
  );
});
