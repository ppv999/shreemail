import { useEffect, useId, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { TrayEditor, type TrayEditorHandle } from "./tray-editor";
import {
  accountDomain,
  isPublicMailDomain,
  parseTeamDomain,
  parseVipAddresses,
  STATIC_PRESETS,
  useTrayEdits,
} from "./edit-trays";
import {
  MAX_DISPLAYED_TRAYS,
  MAX_SAVED_TRAYS,
  type ResolvedTray,
} from "./tray-rule";
import { TrayIcon } from "./trays-bar";

type PresetPrompt = "vip" | "team" | null;

const STORAGE_NOT_SAVED =
  "This browser did not save the change. It lasts until you reload.";

export function TraysSettings({
  address,
  editTrayId,
  onClearEditTray,
  hideEditorHeader = false,
  onEditorChange,
}: {
  address: string;
  editTrayId?: string | null;
  onClearEditTray?: () => void;
  hideEditorHeader?: boolean;
  onEditorChange?: (editor: TrayEditorHandle | null) => void;
}) {
  const store = useTrayEdits(address);
  const [editing, setEditing] = useState<
    { mode: "new" } | { mode: "edit"; tray: ResolvedTray } | null
  >(() => {
    if (!editTrayId) return null;
    const found = store.trays.find((t) => t.id === editTrayId);
    return found ? { mode: "edit", tray: found } : null;
  });
  const [confirmRemove, setConfirmRemove] = useState<ResolvedTray | null>(null);
  const [presetPrompt, setPresetPrompt] = useState<PresetPrompt>(null);
  const [vipInput, setVipInput] = useState("");
  const [teamInput, setTeamInput] = useState("");
  const [presetError, setPresetError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [statusWarn, setStatusWarn] = useState(false);
  const limitNoteId = useId();

  function showStatus(text: string, warn = false) {
    setStatusMessage(text);
    setStatusWarn(warn);
  }

  useEffect(() => {
    if (!editTrayId) return;
    const found = store.trays.find((t) => t.id === editTrayId);
    if (found) {
      setEditing({ mode: "edit", tray: found });
      setConfirmRemove(null);
      setPresetPrompt(null);
    }
  }, [editTrayId, store.trays]);

  useEffect(() => {
    if (!editing) onEditorChange?.(null);
  }, [editing, onEditorChange]);

  const displayedCount = store.displayedTrays.length;
  const atDisplayLimit = displayedCount >= MAX_DISPLAYED_TRAYS;
  const atSavedLimit = store.trays.length >= MAX_SAVED_TRAYS;

  function closeEditor() {
    setEditing(null);
    onClearEditTray?.();
  }

  function createTrayFromPreset(name: string, rule: string) {
    const result = store.add({ name, rule });
    if (!result.ok) {
      setPresetError(result.error);
      return false;
    }
    setPresetPrompt(null);
    setPresetError("");
    setVipInput("");
    setTeamInput("");
    if (!result.saved) {
      showStatus(STORAGE_NOT_SAVED, true);
    } else {
      showStatus(
        result.tray.displayed
          ? `Added "${result.tray.name}".`
          : `Added "${result.tray.name}". Five trays are already displayed, so it is saved off until you hide another tray.`,
      );
    }
    return true;
  }

  function handleTeamPresetClick() {
    setPresetError("");
    showStatus("");
    const domain = accountDomain(address);
    if (domain && !isPublicMailDomain(domain)) {
      const built = parseTeamDomain(domain);
      if ("rule" in built) {
        createTrayFromPreset("Team", built.rule);
        return;
      }
    }
    setTeamInput("");
    setPresetPrompt("team");
  }

  if (editing) {
    return (
      <TrayEditor
        key={editing.mode === "edit" ? editing.tray.id : "new"}
        initial={editing.mode === "edit" ? editing.tray : undefined}
        hideHeader={hideEditorHeader}
        onEditorChange={onEditorChange}
        onCancel={closeEditor}
        onSave={(name, rule) => {
          const result =
            editing.mode === "edit"
              ? store.update(editing.tray.id, { name, rule })
              : store.add({ name, rule });
          if (!result.ok) return result.error;
          if (!result.saved) {
            showStatus(STORAGE_NOT_SAVED, true);
          } else {
            showStatus(
              editing.mode === "edit"
                ? `Saved "${result.tray.name}".`
                : result.tray.displayed
                  ? `Added "${result.tray.name}".`
                  : `Saved "${result.tray.name}". Five trays are already displayed, so it is off until you hide another tray.`,
            );
          }
          closeEditor();
          return null;
        }}
      />
    );
  }

  return (
    <div className="space-y-5 text-sm">
      <p className="text-muted-foreground">
        Trays belong to this Gmail account and are the same in all your
        browsers. ShreeMail’s server keeps their names and rules, no mail. Each
        email shows in one place: the first tray it fits, or Inbox when it fits
        none.
      </p>

      <div className="flex items-center justify-between gap-4 border-y py-3">
        <div>
          <p className="font-medium text-foreground">Show tray icon</p>
          <p className="text-xs text-muted-foreground">
            Display the tray icon beside each tray name in the row.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={store.showIcon}
          aria-label="Show tray icon"
          onClick={() => {
            const saved = store.setShowIcon(!store.showIcon);
            showStatus(saved ? "" : STORAGE_NOT_SAVED, !saved);
          }}
          className="inline-flex min-h-9 min-w-[54px] shrink-0 items-center justify-center rounded-[2px] border px-2.5 text-xs font-semibold transition-colors duration-75 pointer-coarse:min-h-[44px]"
          style={
            store.showIcon
              ? {
                  backgroundColor: "hsl(var(--foreground))",
                  color: "hsl(var(--background))",
                  borderColor: "hsl(var(--foreground))",
                }
              : undefined
          }
        >
          {store.showIcon ? "On" : "Off"}
        </button>
      </div>

      <section aria-label="Saved trays" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="label">Your trays</h3>
            <p className="text-xs text-muted-foreground">
              {displayedCount} of {MAX_DISPLAYED_TRAYS} displayed ·{" "}
              {store.trays.length} of {MAX_SAVED_TRAYS} saved
            </p>
          </div>
          <button
            type="button"
            className="btn-line !min-h-9 px-3 text-xs"
            disabled={atSavedLimit}
            onClick={() => {
              showStatus("");
              setConfirmRemove(null);
              setPresetPrompt(null);
              setEditing({ mode: "new" });
            }}
          >
            <Plus size={14} aria-hidden="true" />
            Add tray
          </button>
        </div>

        {atSavedLimit && (
          <p className="text-xs text-muted-foreground">
            You have reached the limit of {MAX_SAVED_TRAYS} saved trays. Remove
            one to add another.
          </p>
        )}

        {atDisplayLimit && (
          <p
            id={limitNoteId}
            role="status"
            className="border-l-2 border-foreground pl-3 text-xs text-muted-foreground"
          >
            {MAX_DISPLAYED_TRAYS} trays are already displayed. Turn one off to
            display another.
          </p>
        )}

        {statusMessage && (
          <p
            role={statusWarn ? "alert" : "status"}
            className={
              statusWarn
                ? "text-xs text-destructive"
                : "text-xs font-medium text-foreground"
            }
          >
            {statusMessage}
          </p>
        )}

        {store.trays.length === 0 ? (
          <p className="border bg-muted/40 px-3 py-3 text-muted-foreground">
            No trays yet. Add a tray or start from a preset below. The tray row
            appears above your inbox once a tray is displayed.
          </p>
        ) : (
          <ul className="divide-y border">
            {store.trays.map((tray, idx) => {
              const switchDisabled = atDisplayLimit && !tray.displayed;
              const removing = confirmRemove?.id === tray.id;
              return (
                <li key={tray.id} className="px-3 py-2.5">
                  <div className="flex flex-col gap-2 md:flex-row md:items-center">
                    <div className="flex min-w-0 items-center gap-2.5 md:flex-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={tray.displayed}
                        aria-label={`Display ${tray.name}`}
                        aria-describedby={
                          switchDisabled ? limitNoteId : undefined
                        }
                        disabled={switchDisabled}
                        title={
                          switchDisabled
                            ? `${MAX_DISPLAYED_TRAYS} trays are already displayed. Turn one off first.`
                            : undefined
                        }
                        onClick={() => {
                          const result = store.update(tray.id, {
                            displayed: !tray.displayed,
                          });
                          if (!result.ok) {
                            showStatus(result.error, true);
                            return;
                          }
                          showStatus(
                            result.saved ? "" : STORAGE_NOT_SAVED,
                            !result.saved,
                          );
                        }}
                        className="inline-flex min-h-8 min-w-[44px] shrink-0 items-center justify-center rounded-[2px] border px-2 text-xs font-semibold transition-colors duration-75 disabled:cursor-not-allowed disabled:opacity-40 pointer-coarse:min-h-[44px]"
                        style={
                          tray.displayed
                            ? {
                                backgroundColor: "hsl(var(--foreground))",
                                color: "hsl(var(--background))",
                                borderColor: "hsl(var(--foreground))",
                              }
                            : undefined
                        }
                      >
                        {tray.displayed ? "On" : "Off"}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate font-medium text-foreground">
                          {store.showIcon && <TrayIcon />}
                          <span className="truncate">{tray.name}</span>
                        </p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {tray.rule}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-end gap-0.5">
                      <button
                        type="button"
                        className="icon-button !size-8 pointer-coarse:!size-11"
                        aria-label={`Move ${tray.name} up`}
                        disabled={idx === 0}
                        onClick={() => {
                          const saved = store.move(tray.id, -1);
                          showStatus(saved ? "" : STORAGE_NOT_SAVED, !saved);
                        }}
                      >
                        <ArrowUp size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-button !size-8 pointer-coarse:!size-11"
                        aria-label={`Move ${tray.name} down`}
                        disabled={idx === store.trays.length - 1}
                        onClick={() => {
                          const saved = store.move(tray.id, 1);
                          showStatus(saved ? "" : STORAGE_NOT_SAVED, !saved);
                        }}
                      >
                        <ArrowDown size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="btn-quiet !min-h-8 px-2 text-xs pointer-coarse:!min-h-[44px]"
                        aria-label={`Edit ${tray.name}`}
                        onClick={() => {
                          setConfirmRemove(null);
                          setEditing({ mode: "edit", tray });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="icon-button !size-8 pointer-coarse:!size-11"
                        aria-label={`Remove ${tray.name}`}
                        onClick={() => setConfirmRemove(tray)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {removing && (
                    <div
                      role="region"
                      aria-label={`Confirm removing ${tray.name}`}
                      className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5"
                    >
                      <p className="text-xs text-foreground">
                        Remove “{tray.name}”? Your mail stays untouched.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          className="btn !min-h-8 px-3 text-xs pointer-coarse:!min-h-[44px]"
                          onClick={() => {
                            const saved = store.remove(tray.id);
                            setConfirmRemove(null);
                            showStatus(
                              saved
                                ? `Removed "${tray.name}".`
                                : STORAGE_NOT_SAVED,
                              !saved,
                            );
                          }}
                        >
                          Remove
                        </button>
                        <button
                          type="button"
                          autoFocus
                          className="btn-quiet !min-h-8 px-2.5 text-xs pointer-coarse:!min-h-[44px]"
                          onClick={() => setConfirmRemove(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-label="Presets" className="space-y-3 border-t pt-4">
        <div>
          <h3 className="label">Presets</h3>
          <p className="text-xs text-muted-foreground">
            None are displayed until you choose them. Each becomes an ordinary
            tray you can edit.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-line !min-h-9 px-3 text-xs"
            disabled={atSavedLimit}
            onClick={() => {
              setPresetError("");
              showStatus("");
              setVipInput("");
              setPresetPrompt("vip");
            }}
          >
            VIP
          </button>
          <button
            type="button"
            className="btn-line !min-h-9 px-3 text-xs"
            disabled={atSavedLimit}
            onClick={handleTeamPresetClick}
          >
            Team
          </button>
          {STATIC_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="btn-line !min-h-9 px-3 text-xs"
              disabled={atSavedLimit}
              onClick={() => {
                setPresetError("");
                showStatus("");
                createTrayFromPreset(preset.name, preset.rule);
              }}
            >
              {preset.name}
            </button>
          ))}
        </div>

        {presetPrompt === "vip" && (
          <form
            className="space-y-2.5 border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseVipAddresses(vipInput);
              if ("error" in parsed) {
                setPresetError(parsed.error);
                return;
              }
              createTrayFromPreset("VIP", parsed.rule);
            }}
          >
            <label htmlFor="tray-preset-vip" className="label block">
              VIP addresses
            </label>
            <p className="text-xs text-muted-foreground">
              Paste or type email addresses, one per line or separated by
              commas.
            </p>
            <textarea
              id="tray-preset-vip"
              rows={3}
              value={vipInput}
              onChange={(e) => {
                setVipInput(e.target.value);
                setPresetError("");
              }}
              placeholder={"alice@company.com\nbob@company.com"}
              className="w-full rounded-[2px] border bg-background px-2.5 py-2 text-sm"
            />
            {presetError && (
              <p role="alert" className="text-xs text-destructive">
                {presetError}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button type="submit" className="btn !min-h-9 px-3 text-xs">
                Add VIP tray
              </button>
              <button
                type="button"
                className="btn-quiet !min-h-9 px-3 text-xs"
                onClick={() => {
                  setPresetPrompt(null);
                  setPresetError("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {presetPrompt === "team" && (
          <form
            className="space-y-2.5 border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseTeamDomain(teamInput);
              if ("error" in parsed) {
                setPresetError(parsed.error);
                return;
              }
              createTrayFromPreset("Team", parsed.rule);
            }}
          >
            <label htmlFor="tray-preset-team" className="label block">
              Team domain
            </label>
            <p className="text-xs text-muted-foreground">
              {accountDomain(address)
                ? "Your address uses a public mail domain. Enter your team’s domain instead."
                : "Enter your team’s domain, such as company.com."}
            </p>
            <input
              id="tray-preset-team"
              type="text"
              value={teamInput}
              onChange={(e) => {
                setTeamInput(e.target.value);
                setPresetError("");
              }}
              placeholder="company.com"
              className="w-full rounded-[2px] border bg-background px-2.5 py-2 text-sm"
            />
            {presetError && (
              <p role="alert" className="text-xs text-destructive">
                {presetError}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button type="submit" className="btn !min-h-9 px-3 text-xs">
                Add Team tray
              </button>
              <button
                type="button"
                className="btn-quiet !min-h-9 px-3 text-xs"
                onClick={() => {
                  setPresetPrompt(null);
                  setPresetError("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
