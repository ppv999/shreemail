import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { useStable } from "@/lib/stable";
import {
  describeRule,
  formatRuleTerm,
  MAX_RULE_DEPTH,
  MAX_RULE_LENGTH,
  parseTrayRule,
  type RuleNode,
  type TermField,
  type ValueField,
} from "./tray-rule";
import {
  accountDomain,
  isPublicMailDomain,
  MAX_DISPLAYED_TRAYS,
  MAX_SAVED_TRAYS,
  MAX_TRAY_NAME,
  parseTeamDomain,
  parseVipAddresses,
  STATIC_PRESETS,
  useTrays,
  validateTrayName,
  type ResolvedTray,
} from "./trays";
import { TrayIcon } from "./trays-bar";

const FIELD_OPTIONS: { value: TermField; label: string; needsValue: boolean; placeholder?: string }[] = [
  { value: "from", label: "From", needsValue: true, placeholder: "alice@example.com or example.com" },
  { value: "to", label: "To", needsValue: true, placeholder: "team@example.com" },
  { value: "subject", label: "Subject", needsValue: true, placeholder: "quarterly report" },
  { value: "label", label: "Label", needsValue: true, placeholder: "finance" },
  { value: "has:attachment", label: "Has attachment", needsValue: false },
  { value: "is:unread", label: "Is unread", needsValue: false },
  { value: "is:starred", label: "Is starred", needsValue: false },
];

function isValueField(field: TermField): field is ValueField {
  return field === "from" || field === "to" || field === "subject" || field === "label";
}

type BuilderItem =
  | { key: string; kind: "term"; field: TermField; value: string }
  | { key: string; kind: "group"; op: "and" | "or"; items: BuilderItem[] };

let nextBuilderKey = 0;
const makeKey = () => `b-${++nextBuilderKey}`;

function makeEmptyTerm(field: TermField = "from", value = ""): BuilderItem {
  return { key: makeKey(), kind: "term", field, value };
}

function treeToBuilder(node: RuleNode): BuilderItem {
  if (node.type === "term") {
    return {
      key: makeKey(),
      kind: "term",
      field: node.field,
      value: "value" in node ? node.value : "",
    };
  }
  return {
    key: makeKey(),
    kind: "group",
    op: node.type,
    items: node.items.map(treeToBuilder),
  };
}

function formatBuilderItem(item: BuilderItem): string {
  if (item.kind === "term") {
    if (!isValueField(item.field)) {
      return item.field;
    }
    const trimmed = item.value.trim();
    if (!trimmed) return `${item.field}:`;
    return formatRuleTerm({ type: "term", field: item.field, value: trimmed });
  }
  const sep = item.op === "and" ? " & " : " | ";
  return item.items
    .map((child) => {
      const text = formatBuilderItem(child);
      if (child.kind === "group" && child.op !== item.op && child.items.length > 1) {
        return `(${text})`;
      }
      return text;
    })
    .join(sep);
}

/** Ensures every branch of a top-level OR is normalized cleanly when editing. */
function simplifyBuilder(item: BuilderItem): BuilderItem {
  if (item.kind === "term") return item;
  const flattened: BuilderItem[] = [];
  for (const child of item.items) {
    const simple = simplifyBuilder(child);
    if (simple.kind === "group" && simple.op === item.op) {
      flattened.push(...simple.items);
    } else {
      flattened.push(simple);
    }
  }
  if (flattened.length === 0) return makeEmptyTerm();
  if (flattened.length === 1) return flattened[0];
  return { ...item, items: flattened };
}

function updateItemByKey(
  root: BuilderItem,
  targetKey: string,
  updater: (item: BuilderItem) => BuilderItem | null,
): BuilderItem | null {
  if (root.key === targetKey) return updater(root);
  if (root.kind === "term") return root;
  const nextItems: BuilderItem[] = [];
  for (const child of root.items) {
    const updated = updateItemByKey(child, targetKey, updater);
    if (updated) nextItems.push(updated);
  }
  if (!nextItems.length) return null;
  return simplifyBuilder({ ...root, items: nextItems });
}

function hasEmptyBuilderValue(item: BuilderItem): boolean {
  if (item.kind === "term") {
    return isValueField(item.field) && !item.value.trim();
  }
  return item.items.some(hasEmptyBuilderValue);
}

type PresetPrompt = "vip" | "team" | null;

const STORAGE_NOT_SAVED =
  "This browser did not save the change. It lasts until you reload.";

export type TrayEditorHandle = {
  title: string;
  requestBack: () => void;
  requestLeave: (afterDiscard: () => void) => void;
};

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
  const store = useTrays(address);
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
        Trays stay in this browser for this Gmail account and are never sent to
        ShreeMail’s server. Each tray filters your inbox only.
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
                        aria-describedby={switchDisabled ? limitNoteId : undefined}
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
              <button
                type="submit"
                className="btn !min-h-9 px-3 text-xs"
              >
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
              <button
                type="submit"
                className="btn !min-h-9 px-3 text-xs"
              >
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

function TrayEditor({
  initial,
  hideHeader = false,
  onEditorChange,
  onSave,
  onCancel,
}: {
  initial?: ResolvedTray;
  hideHeader?: boolean;
  onEditorChange?: (editor: TrayEditorHandle | null) => void;
  onSave: (name: string, rule: string) => string | null;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [ruleText, setRuleText] = useState(initial?.rule ?? "");
  const [builder, setBuilder] = useState<BuilderItem>(() =>
    initial ? treeToBuilder(initial.tree) : makeEmptyTerm("from", ""),
  );
  const [ruleSource, setRuleSource] = useState<"builder" | "line">("builder");
  const [saveError, setSaveError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState<(() => void) | null>(
    null,
  );
  const nameRef = useRef<HTMLInputElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);
  const discardTitleId = useId();

  const parsed = useMemo(() => parseTrayRule(ruleText), [ruleText]);
  const nameError = name.trim() ? validateTrayName(name) : null;
  const incompleteBuilder =
    ruleSource === "builder" &&
    hasEmptyBuilderValue(builder) &&
    !parsed.ok &&
    parsed.kind === "syntax";

  const dirty = initial
    ? name !== initial.name || ruleText !== initial.rule
    : name !== "" || ruleText !== "";
  const title = initial ? "Edit tray" : "New tray";

  const requestLeave = useStable((afterDiscard: () => void) => {
    if (dirty) {
      setConfirmDiscard(() => afterDiscard);
      return;
    }
    afterDiscard();
  });

  const requestBack = useStable(() => {
    if (confirmDiscard) {
      setConfirmDiscard(null);
      return;
    }
    requestLeave(onCancel);
  });

  const reportEditor = useStable((editor: TrayEditorHandle | null) => {
    onEditorChange?.(editor);
  });

  useEffect(() => {
    reportEditor({ title, requestBack, requestLeave });
    return () => reportEditor(null);
  }, [title, reportEditor, requestBack, requestLeave]);

  useEffect(() => {
    if (confirmDiscard) {
      keepEditingRef.current?.scrollIntoView?.({ block: "nearest" });
      keepEditingRef.current?.focus();
    }
  }, [confirmDiscard]);

  function applyBuilder(next: BuilderItem) {
    const simplified = simplifyBuilder(next);
    setBuilder(simplified);
    setRuleSource("builder");
    setRuleText(formatBuilderItem(simplified));
    setSaveError("");
  }

  function handleRuleTextChange(nextText: string) {
    setRuleSource("line");
    setRuleText(nextText);
    setSaveError("");
    const check = parseTrayRule(nextText);
    if (check.ok) {
      setBuilder(treeToBuilder(check.tree));
    }
  }

  // Top-level alternatives view: if root is OR, each item is an alternative;
  // otherwise there is a single alternative equal to root.
  const alternatives: BuilderItem[] =
    builder.kind === "group" && builder.op === "or"
      ? builder.items
      : [builder];

  function addConditionToAlternative(altIndex: number) {
    const newTerm = makeEmptyTerm("from", "");
    if (builder.kind === "group" && builder.op === "or") {
      const nextAlts = builder.items.map((alt, i) => {
        if (i !== altIndex) return alt;
        if (alt.kind === "group" && alt.op === "and") {
          return { ...alt, items: [...alt.items, newTerm] };
        }
        return {
          key: makeKey(),
          kind: "group" as const,
          op: "and" as const,
          items: [alt, newTerm],
        };
      });
      applyBuilder({ ...builder, items: nextAlts });
    } else if (builder.kind === "group" && builder.op === "and") {
      applyBuilder({ ...builder, items: [...builder.items, newTerm] });
    } else {
      applyBuilder({
        key: makeKey(),
        kind: "group",
        op: "and",
        items: [builder, newTerm],
      });
    }
  }

  function addAlternative() {
    const newTerm = makeEmptyTerm("from", "");
    if (builder.kind === "group" && builder.op === "or") {
      applyBuilder({ ...builder, items: [...builder.items, newTerm] });
    } else {
      applyBuilder({
        key: makeKey(),
        kind: "group",
        op: "or",
        items: [builder, newTerm],
      });
    }
  }

  function updateTerm(
    key: string,
    patch: { field?: TermField; value?: string },
  ) {
    const updated = updateItemByKey(builder, key, (item) => {
      if (item.kind !== "term") return item;
      const nextField = patch.field ?? item.field;
      const nextValue =
        patch.value !== undefined
          ? patch.value
          : isValueField(nextField)
            ? isValueField(item.field)
              ? item.value
              : ""
            : "";
      return { ...item, field: nextField, value: nextValue };
    });
    if (updated) applyBuilder(updated);
  }

  function removeItem(key: string) {
    const updated = updateItemByKey(builder, key, () => null);
    if (!updated) {
      setBuilder(makeEmptyTerm("from", ""));
      setRuleSource("builder");
      setRuleText("");
      return;
    }
    applyBuilder(updated);
  }

  function renderConditionRows(item: BuilderItem, depth: number): React.ReactNode {
    if (item.kind === "term") {
      const meta =
        FIELD_OPTIONS.find((opt) => opt.value === item.field) ??
        FIELD_OPTIONS[0];
      if (!meta.needsValue) {
        return (
          <div
            key={item.key}
            className="flex flex-nowrap items-center gap-1.5 sm:gap-2"
          >
            <select
              aria-label="Condition field"
              value={item.field}
              onChange={(e) =>
                updateTerm(item.key, { field: e.target.value as TermField })
              }
              className="min-h-9 min-w-0 flex-1 rounded-[2px] border bg-background px-2 text-sm sm:flex-none pointer-coarse:min-h-[44px]"
            >
              {FIELD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-button !size-8 shrink-0 pointer-coarse:!size-11"
              aria-label="Remove condition"
              onClick={() => removeItem(item.key)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        );
      }
      return (
        <div
          key={item.key}
          className="flex flex-wrap items-center gap-1.5 sm:gap-2"
        >
          <select
            aria-label="Condition field"
            value={item.field}
            onChange={(e) =>
              updateTerm(item.key, { field: e.target.value as TermField })
            }
            className="min-h-9 max-w-full shrink-0 rounded-[2px] border bg-background px-2 text-sm pointer-coarse:min-h-[44px]"
          >
            {FIELD_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <div className="flex min-w-[144px] flex-1 flex-nowrap items-center gap-1.5 sm:gap-2">
            <input
              type="text"
              aria-label={`${meta.label} value`}
              value={item.value}
              placeholder={meta.placeholder}
              onChange={(e) => updateTerm(item.key, { value: e.target.value })}
              className="min-h-9 min-w-[100px] flex-1 rounded-[2px] border bg-background px-2.5 text-sm pointer-coarse:min-h-[44px]"
            />
            <button
              type="button"
              className="icon-button !size-8 shrink-0 pointer-coarse:!size-11"
              aria-label="Remove condition"
              onClick={() => removeItem(item.key)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      );
    }

    if (depth >= MAX_RULE_DEPTH) {
      return null;
    }

    return (
      <div
        key={item.key}
        className="space-y-2 border-l-2 border-border pl-3"
      >
        {item.items.map((child, idx) => (
          <div key={child.key} className="space-y-2">
            {idx > 0 && (
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {item.op === "and" ? "AND" : "OR"}
              </p>
            )}
            {renderConditionRows(child, depth + 1)}
          </div>
        ))}
      </div>
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const err = validateTrayName(name);
    if (err) {
      setSaveError(err);
      nameRef.current?.focus();
      return;
    }
    if (!parsed.ok) {
      setSaveError(parsed.error);
      return;
    }
    const problem = onSave(name.trim(), ruleText.trim());
    if (problem) setSaveError(problem);
  }

  const canSave = !validateTrayName(name) && parsed.ok;

  return (
    <form className="space-y-5 text-sm" onSubmit={handleSubmit}>
      {!hideHeader && (
        <div className="flex items-center gap-2 border-b pb-3">
          <button
            type="button"
            className="icon-button !size-8 pointer-coarse:!size-11"
            aria-label="Back to trays"
            onClick={requestBack}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
          <h3 className="label">{title}</h3>
        </div>
      )}

      {confirmDiscard && (
        <div
          role="alertdialog"
          aria-labelledby={discardTitleId}
          className="space-y-3 border border-foreground bg-popover p-3.5 text-sm shadow-sm"
        >
          <p id={discardTitleId} className="font-semibold text-foreground">
            Discard changes?
          </p>
          <p className="text-xs text-muted-foreground">
            Your changes to this tray have not been saved.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              ref={keepEditingRef}
              type="button"
              className="btn !min-h-9 px-3 text-xs pointer-coarse:!min-h-[44px]"
              onClick={() => setConfirmDiscard(null)}
            >
              Keep editing
            </button>
            <button
              type="button"
              className="btn-quiet !min-h-9 px-3 text-xs pointer-coarse:!min-h-[44px]"
              onClick={() => {
                const action = confirmDiscard;
                setConfirmDiscard(null);
                action();
              }}
            >
              Discard
            </button>
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="tray-name" className="label">
            Name
          </label>
          <span className="text-xs text-muted-foreground">
            {Array.from(name.trim()).length}/{MAX_TRAY_NAME}
          </span>
        </div>
        <input
          ref={nameRef}
          id="tray-name"
          type="text"
          maxLength={MAX_TRAY_NAME}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaveError("");
          }}
          placeholder="VIP, Finance, Team…"
          className="min-h-9 w-full rounded-[2px] border bg-background px-2.5 py-1.5 text-sm pointer-coarse:min-h-[44px]"
        />
        {nameError && (
          <p role="alert" className="text-xs text-destructive">
            {nameError}
          </p>
        )}
      </div>

      <fieldset className="space-y-3">
        <legend className="label">Conditions</legend>
        <div className="space-y-3">
          {alternatives.map((alt, altIdx) => {
            const condItems =
              alt.kind === "group" && alt.op === "and" ? alt.items : [alt];
            return (
              <div key={alt.key} className="space-y-2">
                {altIdx > 0 && (
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <span className="h-px flex-1 bg-border" />
                    OR
                    <span className="h-px flex-1 bg-border" />
                  </div>
                )}
                <div className="space-y-2 border p-3">
                  {condItems.map((cond, condIdx) => (
                    <div key={cond.key} className="space-y-2">
                      {condIdx > 0 && (
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                          AND
                        </p>
                      )}
                      {renderConditionRows(cond, 1)}
                    </div>
                  ))}
                  <div className="pt-1">
                    <button
                      type="button"
                      className="btn-quiet !min-h-8 px-2 text-xs pointer-coarse:!min-h-[44px]"
                      onClick={() => addConditionToAlternative(altIdx)}
                    >
                      + Add condition
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div>
          <button
            type="button"
            className="btn-line !min-h-9 px-3 text-xs"
            onClick={addAlternative}
          >
            + Add alternative
          </button>
        </div>
      </fieldset>

      <div className="space-y-1.5">
        <label htmlFor="tray-rule-line" className="label block">
          Rule
        </label>
        <input
          id="tray-rule-line"
          type="text"
          maxLength={MAX_RULE_LENGTH + 200}
          value={ruleText}
          onChange={(e) => handleRuleTextChange(e.target.value)}
          placeholder="from:alice@example.com & is:unread"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="min-h-9 w-full rounded-[2px] border bg-background px-2.5 py-1.5 font-mono text-xs pointer-coarse:min-h-[44px]"
        />
        <p className="text-xs text-muted-foreground">
          Use from:, to:, subject:, label:, has:attachment, is:unread,
          is:starred. Combine with &amp;, AND, space, |, OR, {"{ }"}, and ( ).
        </p>

        {incompleteBuilder ? (
          <p
            data-testid="tray-rule-hint"
            className="text-xs text-muted-foreground"
          >
            Fill in the empty condition to save.
          </p>
        ) : (
          !parsed.ok &&
          ruleText.trim() !== "" && (
            <div
              role="alert"
              className="space-y-2 border border-destructive/40 bg-destructive/5 p-2.5 text-xs"
            >
              <p className="text-destructive">{parsed.error}</p>
              {parsed.kind === "ambiguous" && parsed.suggestions && (
                <div className="flex flex-col gap-2 pt-1">
                  {parsed.suggestions.map((suggestion, idx) => (
                    <button
                      key={idx}
                      type="button"
                      data-testid={`disambiguate-${idx}`}
                      className="btn-line !min-h-9 w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-xs font-normal"
                      onClick={() => handleRuleTextChange(suggestion.rule)}
                    >
                      <span className="font-mono font-semibold">
                        {suggestion.rule}
                      </span>
                      <span className="text-muted-foreground">
                        {suggestion.description}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        )}
      </div>

      <p
        data-testid="tray-rule-summary"
        className="border-l-2 border-foreground pl-3 text-sm text-foreground"
      >
        {parsed.ok
          ? describeRule(parsed.tree)
          : "Add valid conditions to see what this tray shows."}
      </p>

      {saveError && (
        <p role="alert" className="text-xs text-destructive">
          {saveError}
        </p>
      )}

      <div className="flex items-center gap-2 border-t pt-4">
        <button type="submit" className="btn" disabled={!canSave}>
          Save tray
        </button>
        <button type="button" className="btn-quiet" onClick={requestBack}>
          Cancel
        </button>
      </div>
    </form>
  );
}
