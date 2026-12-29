import { useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Writer } from "@/components/mail/assist";
import { Window } from "@/components/mail/overlays";
import { Personal } from "@/components/mail/personal";
import {
  WritingCommands,
  type WritingMode,
} from "@/components/mail/writing-commands";
import { useReading } from "@/hooks/use-reading";
import { useBack } from "@/lib/back";
import type { Message, ThreadMeta } from "./client";

export type Draft = {
  to: string;
  cc?: string;
  subject: string;
  text: string;
  reply?: Message;
  kind?: "new" | "reply" | "replyAll" | "forward";
  draftId?: string;
  messageId?: string;
  thread?: ThreadMeta;
  baseline?: { to: string; cc: string; subject: string; text: string };
  forwardFrom?: Message;
  attachmentsNotForwarded?: boolean;
};

/** Whether closing without saving would lose something the person wrote. */
export function isDraftWritten(d: Draft): boolean {
  const cc = d.cc ?? "";
  if (d.draftId && d.baseline) {
    return (
      d.to !== d.baseline.to ||
      cc !== d.baseline.cc ||
      d.subject !== d.baseline.subject ||
      d.text !== d.baseline.text
    );
  }
  if (d.kind === "forward" && d.baseline) {
    return !!(
      d.to.trim() ||
      cc.trim() ||
      d.subject !== d.baseline.subject ||
      d.text !== d.baseline.text
    );
  }
  if (d.reply) {
    return !!(
      d.text.trim() ||
      (d.baseline &&
        (d.to !== d.baseline.to ||
          cc !== d.baseline.cc ||
          d.subject !== d.baseline.subject))
    );
  }
  return !!(d.text.trim() || d.to.trim() || cc.trim() || d.subject.trim());
}

export function GmailCompose({
  draft,
  from,
  quote,
  loadForward,
  online,
  onChange,
  onSend,
  onSaveDraft,
  onDeleteDraft,
  onDiscard,
}: {
  draft: Draft;
  /** The mailbox it goes out from, when there are several. */
  from?: string;
  /** What the message being answered says, for AI to go by. */
  quote: () => string;
  /** Loads the original body when forwarding an uncached message. */
  loadForward?: (
    message: Message,
  ) => Promise<{ text: string; hasAttachments: boolean }>;
  online: boolean;
  /** Hears every keystroke. The fields keep the text, so nothing draws again. */
  onChange: (draft: Draft) => void;
  /** Says whether the message was taken. If not, it stays open here. */
  onSend: (draft: Draft) => boolean;
  /** Creates or updates the real Gmail draft. */
  onSaveDraft: (
    draft: Draft,
  ) => Promise<{ draftId: string; messageId: string; threadId: string }>;
  /** Permanently deletes a saved Gmail draft when discarded. */
  onDeleteDraft: (draftId: string, messageId?: string) => Promise<void>;
  onDiscard: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const ccInput = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<WritingMode>(null);
  const [showCc, setShowCc] = useState(() => !!draft.cc);
  const [asking, setAsking] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [attachmentsNotice, setAttachmentsNotice] = useState(
    () => !!draft.attachmentsNotForwarded,
  );
  const [loadingForward, setLoadingForward] = useState(
    () => !!(draft.forwardFrom && loadForward),
  );
  const [forwardError, setForwardError] = useState("");
  const [forwardAttempt, setForwardAttempt] = useState(0);
  const alwaysSave = useReading().escape === "Always save as draft";
  const values = useRef(draft);
  const sent = useRef(false);
  const mounted = useRef(true);
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const saveJob = useRef<Promise<void> | undefined>(undefined);
  const forwardJob = useRef<Promise<boolean> | undefined>(undefined);
  const ai = useContext(Personal);
  /** What AI is asked to work on. The fields wait meanwhile. */
  const [source, setSource] =
    useState<Parameters<typeof Writer>[0]["source"]>();
  const asked = useRef(false);
  const busy = saving || deleting;
  const isSavedDraft = !!draft.draftId;
  const forwardMissing = !!forwardError;
  const forwardBlocked = loadingForward || forwardMissing;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const from = values.current.forwardFrom;
    if (!from || !loadForward) return;
    let live = true;
    setLoadingForward(true);
    setForwardError("");
    const job = loadForward(from)
      .then(({ text: forwarded, hasAttachments }) => {
        if (!live) return false;
        const cur = values.current;
        const merged = cur.text ? `${cur.text}${forwarded}` : forwarded;
        const untouched = !cur.text && cur.baseline;
        const nextBaseline = untouched
          ? { ...cur.baseline!, text: merged }
          : cur.baseline;
        values.current = {
          ...cur,
          text: merged,
          baseline: nextBaseline,
          forwardFrom: undefined,
          attachmentsNotForwarded:
            cur.attachmentsNotForwarded || hasAttachments,
        };
        const el = area.current;
        if (el) {
          const active = document.activeElement as HTMLElement | null;
          const {
            selectionStart,
            selectionEnd,
            selectionDirection,
            scrollTop,
          } = el;
          el.value = merged;
          el.setSelectionRange(
            selectionStart,
            selectionEnd,
            selectionDirection ?? undefined,
          );
          el.scrollTop = scrollTop;
          if (active && active !== el && document.activeElement !== active) {
            active.focus();
          }
        }
        if (hasAttachments) setAttachmentsNotice(true);
        setLoadingForward(false);
        onChange(values.current);
        return true;
      })
      .catch((error) => {
        if (!live) return false;
        setLoadingForward(false);
        setForwardError(
          error instanceof Error && error.message
            ? `Could not load the forwarded message: ${error.message}`
            : "Could not load the forwarded message.",
        );
        return false;
      })
      .finally(() => {
        if (forwardJob.current === job) forwardJob.current = undefined;
      });
    forwardJob.current = job;
    return () => {
      live = false;
    };
  }, [draft.forwardFrom, loadForward, forwardAttempt]);

  function change(part: Partial<Draft>) {
    values.current = { ...values.current, ...part };
    onChange(values.current);
  }
  function setText(text: string) {
    area.current!.value = text;
    change({ text });
  }
  async function write() {
    if (asked.current) return;
    asked.current = true;
    const yes = await ai!.allow!(() => !!area.current);
    asked.current = false;
    // The message can be gone by now.
    if (!yes || !area.current) return;
    const { subject, text: body } = values.current;
    const { selectionStart: start, selectionEnd: end } = area.current;
    setSource({ body, subject, start, end, quote: quote() });
  }
  function endWriting() {
    setSource(undefined);
    area.current?.focus();
  }
  function saveAndClose() {
    if (saveJob.current) return saveJob.current;
    if (!online) {
      setAsking(false);
      setSaveError(
        "Could not save draft while offline. Your text is still here.",
      );
      return Promise.resolve();
    }
    setSaving(true);
    setSaveError("");
    const job = (async () => {
      if (forwardJob.current) {
        const loaded = await forwardJob.current;
        if (!mounted.current) return;
        if (!loaded) {
          setSaving(false);
          setAsking(true);
          return;
        }
      }
      if (!onlineRef.current) {
        setAsking(false);
        setSaving(false);
        setSaveError(
          "Could not save draft while offline. Your text is still here.",
        );
        return;
      }
      try {
        const saved = await onSaveDraft(values.current);
        values.current = {
          ...values.current,
          draftId: saved.draftId,
          messageId: saved.messageId,
        };
      } catch (error) {
        if (!mounted.current) return;
        setAsking(false);
        setSaving(false);
        setSaveError(
          (error instanceof Error ? error.message : "Could not save draft.") +
            " Your text is still here.",
        );
      }
    })().finally(() => {
      saveJob.current = undefined;
    });
    saveJob.current = job;
    return job;
  }
  function confirmDiscardChanges() {
    if (busy || saveJob.current) return;
    setAsking(false);
    onDiscard();
  }
  async function confirmDeleteDraft() {
    if (busy || saveJob.current) return;
    const { draftId, messageId } = values.current;
    if (!draftId) {
      setConfirmingDelete(false);
      onDiscard();
      return;
    }
    if (!online) {
      setConfirmingDelete(false);
      setSaveError(
        "Could not delete draft while offline. Your text is still here.",
      );
      return;
    }
    setDeleting(true);
    setSaveError("");
    try {
      await onDeleteDraft(draftId, messageId);
      setConfirmingDelete(false);
      onDiscard();
    } catch (error) {
      setConfirmingDelete(false);
      setDeleting(false);
      setSaveError(
        (error instanceof Error ? error.message : "Could not delete draft.") +
          " Your text is still here.",
      );
    }
  }
  function handleLeave() {
    if (busy || saveJob.current) return;
    if (!isDraftWritten(values.current)) {
      onDiscard();
      return;
    }
    if (alwaysSave && !forwardMissing) {
      void saveAndClose();
      return;
    }
    setSaveError("");
    setAsking(true);
  }
  function handleDiscardClick() {
    if (busy || saveJob.current) return;
    if (!isDraftWritten(values.current)) {
      onDiscard();
      return;
    }
    setSaveError("");
    setAsking(true);
  }
  useBack("writing", true, handleLeave);
  useBack("window", !!source, endWriting);
  const line =
    "border-b bg-transparent py-3 outline-none focus:border-foreground";
  const isReply =
    draft.kind === "reply" || draft.kind === "replyAll" || !!draft.reply;
  const heading =
    draft.kind === "replyAll"
      ? "Reply all"
      : draft.kind === "forward"
        ? "Forward"
        : isReply
          ? "Reply"
          : "New message";
  return (
    <form
      ref={form}
      onKeyDown={(e) => {
        if (
          e.nativeEvent.isComposing ||
          e.defaultPrevented ||
          mode ||
          asking ||
          confirmingDelete
        )
          return;
        if (e.key === "Escape") {
          e.preventDefault();
          if (source) endWriting();
          else handleLeave();
          return;
        }
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          const fields = [
            ...e.currentTarget.querySelectorAll<
              HTMLInputElement | HTMLTextAreaElement
            >("input,textarea"),
          ];
          const at = fields.indexOf(e.target);
          if (at >= 0) fields[at + 1]?.focus();
        }
      }}
      className="mx-auto flex min-h-0 w-full max-w-[800px] flex-1 flex-col gap-1 py-8 max-md:py-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!online || sent.current || source || busy || forwardBlocked) return;
        const addrRe = /^[^\s@<>,;\x00-\x1F\x7F]+@[^\s@<>,;\x00-\x1F\x7F]+$/;
        const badList = (raw: string, required: boolean) => {
          const items = raw
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          if (required && !items.length) return "Add a recipient.";
          if (items.some((a) => !addrRe.test(a)))
            return "Enter valid email addresses separated by commas.";
          return "";
        };
        const toErr = badList(values.current.to, true);
        if (toInput.current) {
          toInput.current.setCustomValidity(toErr);
          if (toErr) {
            toInput.current.reportValidity();
            return;
          }
        }
        const ccErr = badList(values.current.cc ?? "", false);
        if (ccInput.current) {
          ccInput.current.setCustomValidity(ccErr);
          if (ccErr) {
            ccInput.current.reportValidity();
            return;
          }
        }
        if (!values.current.text.trim()) {
          // Spaces alone: the browser asks for a message, as for an empty one.
          area.current!.value = "";
          change({ text: "" });
          area.current!.reportValidity();
          return;
        }
        sent.current = onSend(values.current);
      }}
    >
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          className="icon-button"
          aria-label="Back"
          disabled={busy}
          onClick={handleLeave}
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="display shrink-0 text-[28px]">{heading}</h1>
        {from && (
          <p className="ml-auto min-w-0 truncate text-sm text-muted-foreground">
            From {from}
          </p>
        )}
      </div>
      {saveError && (
        <p role="alert" className="py-1 text-sm text-destructive">
          {saveError}
        </p>
      )}
      <div className="flex items-center gap-2 border-b focus-within:border-foreground">
        <input
          ref={toInput}
          required
          type="email"
          multiple
          autoComplete="off"
          spellCheck={false}
          autoFocus={!isReply}
          aria-label="To"
          className="min-w-0 flex-1 bg-transparent py-3 outline-none"
          placeholder="To"
          defaultValue={draft.to}
          onChange={(e) => {
            e.currentTarget.setCustomValidity("");
            change({ to: e.target.value });
          }}
        />
        {!showCc && (
          <button
            type="button"
            className="btn-quiet shrink-0 text-xs"
            onClick={() => {
              setShowCc(true);
              window.setTimeout(() => ccInput.current?.focus(), 0);
            }}
          >
            Cc
          </button>
        )}
      </div>
      {showCc && (
        <input
          ref={ccInput}
          type="text"
          inputMode="email"
          autoComplete="off"
          spellCheck={false}
          aria-label="Cc"
          className={line}
          placeholder="Cc"
          defaultValue={draft.cc ?? ""}
          onChange={(e) => {
            e.currentTarget.setCustomValidity("");
            change({ cc: e.target.value });
          }}
        />
      )}
      <input
        aria-label="Subject"
        className={line}
        placeholder="Subject"
        maxLength={300}
        defaultValue={draft.subject}
        onChange={(e) => change({ subject: e.target.value })}
      />
      {attachmentsNotice && (
        <p role="status" className="pt-2 text-sm text-muted-foreground">
          Attachments from the original message are not forwarded.
        </p>
      )}
      {loadingForward && (
        <p role="status" className="late pt-1 text-sm text-muted-foreground">
          Loading forwarded message…
        </p>
      )}
      {forwardError && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-2 py-1 text-sm text-destructive"
        >
          <span>{forwardError}</span>
          <button
            type="button"
            className="underline"
            disabled={loadingForward || busy || !online}
            onClick={() => {
              setForwardError("");
              setLoadingForward(true);
              setForwardAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      <textarea
        required
        ref={area}
        readOnly={!!source || busy}
        autoFocus={isReply}
        aria-label="Message"
        className="prose-mail mx-auto min-h-24 w-full max-w-[62ch] flex-1 resize-none bg-transparent py-5 outline-none"
        placeholder="Write a message…"
        defaultValue={draft.text}
        onChange={(e) => change({ text: e.target.value })}
      />
      {source && (
        // A long answer scrolls here, so the message stays in sight.
        <div className="pane-scroll max-h-[55dvh] shrink-0 max-md:max-h-[62%]">
          <Writer
            source={source}
            close={endWriting}
            apply={(text) => {
              setText(text);
              endWriting();
            }}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          className="btn"
          disabled={!online || !!source || busy || forwardBlocked}
        >
          Send via Gmail
        </button>
        {isSavedDraft ? (
          <button
            type="button"
            className="btn-quiet"
            disabled={busy}
            onClick={() => {
              if (busy || saveJob.current) return;
              setSaveError("");
              setConfirmingDelete(true);
            }}
          >
            Delete draft
          </button>
        ) : (
          !alwaysSave && (
            <button
              type="button"
              className="btn-quiet"
              disabled={busy}
              onClick={handleDiscardClick}
            >
              Discard
            </button>
          )
        )}
        {saving && (
          <span role="status" className="text-sm text-muted-foreground">
            {loadingForward ? "Waiting for forwarded message…" : "Saving…"}
          </span>
        )}
        {deleting && (
          <span role="status" className="text-sm text-muted-foreground">
            Deleting…
          </span>
        )}
        <WritingCommands
          gmail
          busy={!!source || busy}
          form={form}
          mode={mode}
          setMode={setMode}
          insert={setText}
          write={ai?.allow && online ? write : undefined}
        />
      </div>
      {asking && (
        <Window
          title={isSavedDraft ? "Save changes?" : "Save as draft?"}
          description={
            isSavedDraft
              ? "Save changes to this Gmail draft or discard them."
              : forwardMissing
                ? "The original message could not be loaded. Save this draft without the forwarded text, or discard it."
                : "Save this message as a Gmail draft or discard it."
          }
          onClose={() => {
            if (busy) return;
            setAsking(false);
            window.setTimeout(() => area.current?.focus(), 0);
          }}
          className="max-w-sm"
        >
          <div className="space-y-4 p-5 text-sm">
            <p className="text-muted-foreground">
              {isSavedDraft
                ? "If you discard changes, your saved draft stays as it was."
                : forwardMissing
                  ? "The original message could not be loaded, so the forwarded text will be missing from this draft."
                  : loadingForward && saving
                    ? "Waiting for the forwarded message before saving…"
                    : loadingForward
                      ? "The forwarded message is still loading. Saving will wait for it."
                      : "Drafts are kept in your Gmail account."}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                autoFocus={!forwardMissing}
                className="btn"
                disabled={busy || !online}
                onClick={() => void saveAndClose()}
              >
                {saving
                  ? "Saving…"
                  : isSavedDraft
                    ? "Save changes"
                    : forwardMissing
                      ? "Save without forwarded text"
                      : "Save as draft"}
              </button>
              <button
                type="button"
                className="btn-quiet"
                disabled={busy}
                onClick={confirmDiscardChanges}
              >
                {isSavedDraft ? "Discard changes" : "Discard"}
              </button>
              {forwardMissing && (
                <button
                  type="button"
                  autoFocus
                  className="btn-quiet"
                  disabled={busy}
                  onClick={() => {
                    setAsking(false);
                    window.setTimeout(() => area.current?.focus(), 0);
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        </Window>
      )}
      {confirmingDelete && (
        <Window
          title="Delete this draft?"
          description="Confirm deleting this Gmail draft permanently."
          onClose={() => {
            if (busy) return;
            setConfirmingDelete(false);
            window.setTimeout(() => area.current?.focus(), 0);
          }}
          className="max-w-sm"
        >
          <div className="space-y-4 p-5 text-sm">
            <p className="text-muted-foreground">
              This draft will be permanently removed from your Gmail account.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                className="btn"
                disabled={busy || !online}
                onClick={() => void confirmDeleteDraft()}
              >
                {deleting ? "Deleting…" : "Delete draft"}
              </button>
              <button
                type="button"
                autoFocus
                className="btn-quiet"
                disabled={busy}
                onClick={() => {
                  setConfirmingDelete(false);
                  window.setTimeout(() => area.current?.focus(), 0);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </Window>
      )}
    </form>
  );
}
