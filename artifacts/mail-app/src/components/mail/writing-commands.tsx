import { useContext } from "react";
import { ExtraSnippets } from "./connections";
import { modifier } from "@/lib/shortcut-key";
import { byTouch } from "@/lib/touch";
import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { Command } from "cmdk";
import { Key } from "./bits";
import { Window, Help } from "./overlays";

/** The server's copy, for assistants, is mcp/snippets.ts. */
export const snippets = [
  [
    "Acknowledge",
    "Thanks for the update. I’ll review this and get back to you.",
  ],
  [
    "Follow up",
    "Just following up on my previous email. Do you have any updates?",
  ],
  ["Clarify", "Could you share a little more detail about the next steps?"],
];
export type WritingMode = "commands" | "snippets" | "help" | null;
export function WritingCommands({
  form,
  mode,
  setMode,
  insert,
  write,
  busy = false,
  help = (close) => <Help onClose={close} />,
}: {
  form: RefObject<HTMLFormElement | null>;
  mode: WritingMode;
  setMode: (mode: WritingMode) => void;
  insert: (value: string) => void;
  write?: () => void;
  busy?: boolean;
  /** The list of shortcuts of the inbox this is in. */
  help?: (close: () => void) => ReactNode;
}) {
  const extra = useContext(ExtraSnippets);
  const [tip, setTip] = useState(0);
  const hints = [
    `${modifier} K · Writing commands`,
    `${modifier} ; · Insert snippet`,
    `${modifier} ↵ · Send`,
    ...(write ? [`${modifier} J · Write with AI`] : []),
  ];
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => {
      if (!document.hidden) setTip((t) => t + 1);
    }, 20000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.isComposing || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey)
        return;
      // A window in front has the keyboard.
      if (!mode && document.querySelector('[role="dialog"]')) return;
      const key = e.key.toLowerCase();
      if (busy) {
        if (key === "k") {
          e.preventDefault();
          setMode("help");
        }
        return;
      }
      if (key === "k" || key === ";") {
        e.preventDefault();
        setMode(
          key === ";" ? "snippets" : mode === "commands" ? null : "commands",
        );
      } else if (!mode && key === "j" && write) {
        e.preventDefault();
        write();
      } else if (!mode && key === "enter") {
        e.preventDefault();
        if (!e.repeat) form.current?.requestSubmit();
      }
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [mode, write, busy, setMode, form]);
  const close = () => {
    setMode(null);
    requestAnimationFrame(() =>
      form.current?.querySelector("textarea")?.focus(),
    );
  };
  function add(text: string) {
    const area = form.current?.querySelector("textarea");
    if (!area) return;
    const position = area.selectionStart + text.length;
    insert(
      area.value.slice(0, area.selectionStart) +
        text +
        area.value.slice(area.selectionEnd),
    );
    close();
    requestAnimationFrame(() => area.setSelectionRange(position, position));
  }
  return (
    <>
      <button
        type="button"
        aria-label="Writing commands"
        disabled={busy}
        onClick={() => setMode("commands")}
        className="min-h-9 truncate px-1 text-[13px] text-muted-foreground hover:text-foreground pointer-coarse:min-h-11"
      >
        <span className="by-key sm:hidden">{modifier} K</span>
        <span className="by-key hidden sm:inline">
          {hints[tip % hints.length]}
        </span>
        <span className="by-touch">
          {write ? "AI and snippets" : "Snippets"}
        </span>
      </button>
      {mode === "help"
        ? help(close)
        : mode && (
            <Window
              title={
                mode === "snippets" ? "Insert snippet" : "Writing commands"
              }
              description="Type a command or snippet. Press Enter to choose."
              onClose={close}
              className="max-w-[540px]"
            >
              <Command key={mode} loop className="flex min-h-0 flex-col">
                <Command.Input
                  autoFocus={!byTouch()}
                  aria-label="Find a writing command"
                  placeholder={
                    mode === "snippets"
                      ? "Find a snippet"
                      : "Find a command or snippet"
                  }
                  className="border-b bg-transparent px-5 py-4 text-lg outline-none"
                />
                <Command.List className="pane-scroll pb-3">
                  <Command.Empty className="px-5 py-3">
                    No matches.
                  </Command.Empty>
                  {mode === "commands" && (
                    <Command.Group heading="Writing">
                      {write && (
                        <Command.Item
                          onSelect={() => {
                            setMode(null);
                            write();
                          }}
                        >
                          Write with AI <Key>{modifier} J</Key>
                        </Command.Item>
                      )}
                      <Command.Item onSelect={() => setMode("snippets")}>
                        Insert snippet <Key>{modifier} ;</Key>
                      </Command.Item>
                      <Command.Item
                        className="by-key"
                        onSelect={() => setMode("help")}
                      >
                        All keyboard shortcuts <Key>?</Key>
                      </Command.Item>
                    </Command.Group>
                  )}
                  <Command.Group heading="Snippets">
                    {[...snippets, ...extra.map((s) => [s.name, s.text])].map(
                      ([name, text]) => (
                        <Command.Item
                          key={name}
                          value={name + " " + text}
                          onSelect={() => add(text)}
                        >
                          <span className="shrink-0 font-medium">{name}</span>
                          <span className="truncate text-sm opacity-80">
                            {text}
                          </span>
                        </Command.Item>
                      ),
                    )}
                  </Command.Group>
                </Command.List>
              </Command>
            </Window>
          )}
    </>
  );
}
