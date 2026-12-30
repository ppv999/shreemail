import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { ArrowLeft, ChevronRight, X } from "lucide-react";
import { Link } from "wouter";
import type { AIState } from "@workspace/api-client-react";
import { useReading } from "@/hooks/use-reading";
import { THEMES, useTheme } from "@/hooks/use-theme";
import { useBack } from "@/lib/back";
import { byTouch } from "@/lib/touch";
import { useHeld } from "@/lib/unsent";
import { cn } from "@/lib/utils";
import type { TrayEditorHandle } from "@/gmail/tray-editor";
import { TraysSettings } from "@/gmail/trays-settings";
import { useLoaded } from "@/hooks/use-loaded";
import { ConnectionsContent, type AssistantsControls } from "./connections";
import { Window } from "./overlays";
import { AISettingsContent, aiStateSummary } from "./personal";
import { ReadingSettings, WritingSettings } from "./reading-settings";

export type SettingsSection =
  | "appearance"
  | "trays"
  | "ai"
  | "assistants"
  | "writing"
  | "account";

const loadAssistants = () => import("@/gmail/assistants");
function Assistants() {
  const [failed, fail] = useState(false);
  const code = useLoaded(loadAssistants, true, () => fail(true));
  if (code) return <code.AssistantsSettings />;
  return (
    <p role="status">
      {failed
        ? "That did not open. Check your connection or reload, then try again."
        : "Loading…"}
    </p>
  );
}

export interface SettingsWindowProps {
  initial?: SettingsSection;
  mode: "gmail" | "trial" | "demo";
  onClose: () => void;
  trays?: {
    address: string;
    displayedCount: number;
    editTrayId?: string | null;
    onClearEditTray?: () => void;
  };
  ai?: {
    state?: AIState;
    failed: boolean;
    reload: (tested?: boolean) => Promise<unknown>;
    onOpen?: () => void;
  };
  assistants?: AssistantsControls;
  account?: {
    address?: string;
    kind?: string;
    gmail?: {
      pending: boolean;
      online: boolean;
      signOut: () => void;
      disconnect: () => void;
    };
    trial?: {
      gmailLabel: string;
      controls: ReactNode;
    };
  };
}

function useDesktop() {
  const [desktop, setDesktop] = useState(
    () => window.matchMedia("(min-width: 768px)").matches,
  );
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setDesktop(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  return desktop;
}

export function SettingsWindow({
  initial = "appearance",
  mode,
  onClose,
  trays,
  ai,
  assistants,
  account,
}: SettingsWindowProps) {
  const desktop = useDesktop();
  const [theme] = useTheme();
  const reading = useReading();
  const themeLabel =
    THEMES.find((t) => t.id === theme)?.label ?? THEMES[0].label;

  const sections: { id: SettingsSection; label: string; state: string }[] = [
    {
      id: "appearance",
      label: "Appearance",
      state: `${themeLabel} · ${reading.accent}`,
    },
    ...(mode === "gmail" && trays
      ? [
          {
            id: "trays" as const,
            label: "Custom Trays",
            state:
              trays.displayedCount > 0
                ? `${trays.displayedCount} shown`
                : "None",
          },
        ]
      : []),
    ...(ai
      ? [
          {
            id: "ai" as const,
            label: "AI",
            state: aiStateSummary(ai.state, ai.failed),
          },
        ]
      : []),
    ...(mode === "gmail"
      ? [
          {
            id: "assistants" as const,
            label: "Assistants",
            state: "Claude, ChatGPT",
          },
          {
            id: "writing" as const,
            label: "Writing",
            state: reading.escape,
          },
        ]
      : []),
    ...(account
      ? [
          {
            id: "account" as const,
            label: "Account",
            state:
              account.address ||
              account.kind ||
              (mode === "trial" ? "Trial inbox" : ""),
          },
        ]
      : []),
  ];

  const validInitial = sections.some((s) => s.id === initial)
    ? initial
    : "appearance";
  const [picked, setPicked] = useState<SettingsSection>(validInitial);
  const [inDetail, setInDetail] = useState(
    () =>
      sections.length === 1 ||
      validInitial === "ai" ||
      validInitial === "trays",
  );
  const tabRefs = useRef<
    Partial<Record<SettingsSection, HTMLButtonElement | null>>
  >({});
  const [trayEditorTitle, setTrayEditorTitle] = useState<string | null>(() =>
    validInitial === "trays" && trays?.editTrayId ? "Edit tray" : null,
  );
  const trayEditorRef = useRef<TrayEditorHandle | null>(null);
  const handleTrayEditorChange = useCallback(
    (editor: TrayEditorHandle | null) => {
      trayEditorRef.current = editor;
      setTrayEditorTitle(editor ? editor.title : null);
    },
    [],
  );
  const sectionRefs = useRef<
    Partial<Record<SettingsSection, HTMLButtonElement | null>>
  >({});
  const backRef = useRef<HTMLButtonElement>(null);
  const wasInDetail = useRef(inDetail);

  // Return focus to what opened Settings when it unmounts on desktop.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      if (
        !byTouch() &&
        opener &&
        opener !== document.body &&
        opener.isConnected
      )
        opener.focus();
    };
  }, []);

  // Sync if the caller requests switching straight to AI or Custom Trays while open.
  useEffect(() => {
    if (
      (initial === "ai" || initial === "trays") &&
      sections.some((s) => s.id === initial)
    ) {
      setPicked(initial);
      setInDetail(true);
    }
  }, [initial]);

  const trayEditing = picked === "trays" && trayEditorTitle !== null;

  useBack("detail", !desktop && inDetail && sections.length > 1, () =>
    setInDetail(false),
  );
  useBack("detail", !desktop && inDetail && trayEditing, () =>
    trayEditorRef.current?.requestBack(),
  );

  function handleWindowClose() {
    if (trayEditing && trayEditorRef.current) {
      trayEditorRef.current.requestLeave(onClose);
      return;
    }
    onClose();
  }

  function select(id: SettingsSection) {
    if (id !== picked && trayEditing && trayEditorRef.current) {
      trayEditorRef.current.requestLeave(() => {
        setTrayEditorTitle(null);
        trays?.onClearEditTray?.();
        setPicked(id);
        if (id === "ai") ai?.onOpen?.();
      });
      return;
    }
    if (id !== picked && picked === "trays") {
      trays?.onClearEditTray?.();
    }
    setPicked(id);
    if (id === "ai") ai?.onOpen?.();
  }

  function onTabKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    const ids = sections.map((s) => s.id);
    const at = ids.indexOf(picked);
    let next = -1;
    if (e.key === "ArrowDown" || e.key === "ArrowRight")
      next = (at + 1) % ids.length;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft")
      next = (at - 1 + ids.length) % ids.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = ids.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const id = ids[next];
    select(id);
    tabRefs.current[id]?.focus();
  }

  const currentSection = sections.find((s) => s.id === picked) ?? sections[0];

  // Below 768 px, move focus into the section's Back button and back out to its list button.
  useEffect(() => {
    const prev = wasInDetail.current;
    wasInDetail.current = inDetail;
    if (desktop || sections.length <= 1 || prev === inDetail) return;
    if (inDetail) backRef.current?.focus();
    else sectionRefs.current[currentSection.id]?.focus();
  }, [desktop, inDetail, currentSection.id, sections.length]);

  const panelContent = (
    <>
      {currentSection.id === "appearance" && (
        <ReadingSettings demo={mode === "demo"} />
      )}
      {currentSection.id === "trays" && mode === "gmail" && trays && (
        <TraysSettings
          address={trays.address}
          editTrayId={trays.editTrayId}
          onClearEditTray={trays.onClearEditTray}
          hideEditorHeader={!desktop}
          onEditorChange={handleTrayEditorChange}
        />
      )}
      {currentSection.id === "ai" && ai && (
        <>
          <AISettingsContent
            state={ai.state}
            failed={ai.failed}
            reload={ai.reload}
            gmail={mode === "gmail"}
          />
          {assistants && <ConnectionsContent controls={assistants} />}
        </>
      )}
      {currentSection.id === "assistants" && <Assistants />}
      {currentSection.id === "writing" && mode === "gmail" && (
        <WritingSettings />
      )}
      {currentSection.id === "account" && account && (
        <AccountSection account={account} onClose={onClose} />
      )}
    </>
  );

  const single = sections.length === 1;

  return (
    <Window
      title="Settings"
      description="Appearance, custom trays, AI, writing and account settings"
      onClose={handleWindowClose}
      onEscapeKeyDown={(e) => {
        if (trayEditing && trayEditorRef.current) {
          e.preventDefault();
          trayEditorRef.current.requestBack();
        }
      }}
      className={cn(
        "relative",
        single ? "max-w-[440px]" : "max-w-[740px] md:h-[min(640px,84dvh)]",
      )}
    >
      {single ? (
        <div className="pane-scroll min-h-0 flex-1 px-5 pb-6 pt-4">
          {panelContent}
        </div>
      ) : desktop ? (
        <div className="mt-3 flex min-h-0 flex-1 border-t">
          <div
            role="tablist"
            aria-label="Settings"
            aria-orientation="vertical"
            className="w-[232px] shrink-0 border-r py-2"
          >
            {sections.map((item) => {
              const active = item.id === currentSection.id;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    tabRefs.current[item.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`settings-tab-${item.id}`}
                  aria-selected={active}
                  aria-controls={`settings-panel-${item.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => select(item.id)}
                  onKeyDown={onTabKeyDown}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 px-5 py-2.5 text-left text-sm transition-colors duration-75",
                    active
                      ? "bg-secondary font-semibold text-foreground shadow-[inset_3px_0_hsl(var(--unread))]"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span className="shrink-0">{item.label}</span>
                  {item.id === "ai" && item.state && (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {item.state}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div
            role="tabpanel"
            id={`settings-panel-${currentSection.id}`}
            aria-labelledby={`settings-tab-${currentSection.id}`}
            className="pane-scroll min-h-0 flex-1 px-6 pb-6 pt-5"
          >
            {panelContent}
          </div>
        </div>
      ) : !inDetail ? (
        <div className="pane-scroll mt-3 min-h-0 flex-1 pb-2">
          {sections.map((item) => (
            <button
              key={item.id}
              ref={(el) => {
                sectionRefs.current[item.id] = el;
              }}
              type="button"
              onClick={() => {
                select(item.id);
                setInDetail(true);
              }}
              className="flex min-h-[54px] w-full items-center justify-between gap-3 border-t px-5 text-left text-base font-medium active:bg-secondary"
            >
              <span className="shrink-0">{item.label}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-sm font-normal text-muted-foreground">
                {item.state && <span className="truncate">{item.state}</span>}
                <ChevronRight
                  size={16}
                  aria-hidden="true"
                  className="shrink-0"
                />
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-2 flex min-h-0 flex-1 flex-col border-t">
          <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1">
            <button
              ref={backRef}
              type="button"
              className="icon-button"
              aria-label={trayEditing ? "Back to trays" : "Back to settings"}
              onClick={() => {
                if (trayEditing && trayEditorRef.current) {
                  trayEditorRef.current.requestBack();
                } else {
                  setInDetail(false);
                }
              }}
            >
              <ArrowLeft size={18} />
            </button>
            <h2 className="text-base font-semibold">
              {trayEditing ? trayEditorTitle : currentSection.label}
            </h2>
          </div>
          <div className="pane-scroll min-h-0 flex-1 px-5 pb-6 pt-4">
            {panelContent}
          </div>
        </div>
      )}
      <button
        type="button"
        aria-label="Close"
        onClick={handleWindowClose}
        className="icon-button absolute right-3 top-2 max-md:hidden"
      >
        <X size={17} />
      </button>
    </Window>
  );
}

function AccountSection({
  account,
  onClose,
}: {
  account: NonNullable<SettingsWindowProps["account"]>;
  onClose: () => void;
}) {
  // Another inbox behind this one can hold something too.
  const held = useHeld();
  if (account.trial) {
    return (
      <div className="space-y-4 text-sm">
        {account.trial.controls}
        <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-4">
          <Link
            href="/gmail"
            data-testid="link-add-gmail"
            className="text-link inline-flex items-center py-2 pointer-coarse:min-h-11"
            onClick={onClose}
          >
            {account.trial.gmailLabel}
          </Link>
          <Link
            href="/notices"
            className="text-link inline-flex items-center py-2 pointer-coarse:min-h-11"
            onClick={onClose}
          >
            Privacy policy and terms
          </Link>
        </div>
      </div>
    );
  }
  const g = account.gmail;
  const unsent = !!g?.pending || held;
  return (
    <div className="space-y-5 text-sm leading-relaxed">
      <div>
        <h3 className="label">Your account</h3>
        <p className="mt-1.5 break-all font-medium">
          {account.address || account.kind}
        </p>
        {account.address && account.kind && (
          <p className="text-muted-foreground">{account.kind}</p>
        )}
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          <Link
            href="/account"
            className="text-link inline-flex items-center py-2 pointer-coarse:min-h-11"
            onClick={onClose}
          >
            Manage account
          </Link>
          <Link
            href="/inbox"
            className="text-link inline-flex items-center py-2 pointer-coarse:min-h-11"
            onClick={onClose}
          >
            Trial inbox
          </Link>
          <Link
            href="/notices"
            className="text-link inline-flex items-center py-2 pointer-coarse:min-h-11"
            onClick={onClose}
          >
            Privacy policy and terms
          </Link>
        </div>
      </div>
      {g && (
        <>
          <section className="border-t pt-4">
            <h3 className="label">Sign out</h3>
            <p className="mt-1 text-muted-foreground">
              Your mailbox stays linked, so signing in again opens it at once.
            </p>
            <div className="mt-3">
              <button
                type="button"
                className="btn-line"
                disabled={unsent}
                onClick={() => {
                  onClose();
                  g.signOut();
                }}
              >
                Sign out
              </button>
            </div>
            {unsent && (
              <p className="mt-2 text-muted-foreground">
                A message is still unsent. Send or discard it first.
              </p>
            )}
          </section>
          <section className="border-t pt-4">
            <h3 className="label">Disconnect Gmail</h3>
            <p className="mt-1 text-muted-foreground">
              Ends ShreeMail’s access to this mailbox and deletes its stored key
              without touching your mail at Google.
            </p>
            <div className="mt-3">
              <button
                type="button"
                className="btn-line"
                disabled={unsent || !g.online}
                onClick={() => {
                  if (confirm("Revoke Google access for ShreeMail?")) {
                    onClose();
                    g.disconnect();
                  }
                }}
              >
                Disconnect Gmail
              </button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
