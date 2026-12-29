import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, X } from "lucide-react";
import { useStable } from "@/lib/stable";
import {
  formatBuilderItem,
  hasEmptyBuilderValue,
  isValueField,
  makeEmptyTerm,
  makeKey,
  simplifyBuilder,
  treeToBuilder,
  updateItemByKey,
  type BuilderItem,
} from "./tray-builder";
import {
  describeRule,
  MAX_RULE_DEPTH,
  MAX_RULE_LENGTH,
  parseTrayRule,
  type TermField,
} from "./tray-rule";
import { MAX_TRAY_NAME, validateTrayName, type ResolvedTray } from "./trays";

const FIELD_OPTIONS: { value: TermField; label: string; needsValue: boolean; placeholder?: string }[] = [
  { value: "from", label: "From", needsValue: true, placeholder: "alice@example.com or example.com" },
  { value: "to", label: "To", needsValue: true, placeholder: "team@example.com" },
  { value: "subject", label: "Subject", needsValue: true, placeholder: "quarterly report" },
  { value: "label", label: "Label", needsValue: true, placeholder: "finance" },
  { value: "has:attachment", label: "Has attachment", needsValue: false },
  { value: "is:unread", label: "Is unread", needsValue: false },
  { value: "is:starred", label: "Is starred", needsValue: false },
];

export type TrayEditorHandle = {
  title: string;
  requestBack: () => void;
  requestLeave: (afterDiscard: () => void) => void;
};

export function TrayEditor({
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
