import { useRef, useState } from "react";
import {
  WritingCommands,
  type WritingMode,
} from "@/components/mail/writing-commands";
import type { Message } from "./client";

export type Draft = {
  to: string;
  subject: string;
  text: string;
  reply?: Message;
};

export function GmailCompose({
  draft,
  online,
  onChange,
  onSend,
  onDiscard,
}: {
  draft: Draft;
  online: boolean;
  /** Hears every keystroke. The fields keep the text, so nothing draws again. */
  onChange: (draft: Draft) => void;
  /** Says whether the message was taken. If not, it stays open here. */
  onSend: (draft: Draft) => boolean;
  onDiscard: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<WritingMode>(null);
  const values = useRef(draft);
  const sent = useRef(false);
  function change(part: Partial<Draft>) {
    values.current = { ...values.current, ...part };
    onChange(values.current);
  }
  const line =
    "border-b bg-transparent py-3 outline-none focus:border-foreground";
  return (
    <form
      ref={form}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.defaultPrevented || mode) return;
        if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          const fields = e.currentTarget.querySelectorAll<
            HTMLInputElement | HTMLTextAreaElement
          >("input,textarea");
          fields[fields[0] === e.target ? 1 : 2]?.focus();
        }
      }}
      className="flex mx-auto min-h-0 w-full max-w-[800px] flex-1 flex-col gap-1 py-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (!online || sent.current) return;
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
      <h1 className="display mb-3 text-[28px]">
        {draft.reply ? "Reply" : "New message"}
      </h1>
      <input
        required
        type="email"
        autoFocus={!draft.reply}
        aria-label="To"
        className={line}
        placeholder="To"
        defaultValue={draft.to}
        onChange={(e) => change({ to: e.target.value })}
      />
      <input
        aria-label="Subject"
        className={line}
        placeholder="Subject"
        maxLength={300}
        defaultValue={draft.subject}
        onChange={(e) => change({ subject: e.target.value })}
      />
      <textarea
        required
        ref={area}
        autoFocus={!!draft.reply}
        aria-label="Message"
        className="prose-mail mx-auto min-h-24 w-full max-w-[62ch] flex-1 resize-none bg-transparent py-5 outline-none"
        placeholder="Write a message…"
        defaultValue={draft.text}
        onChange={(e) => change({ text: e.target.value })}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={!online}>
          Send via Gmail
        </button>
        <button
          type="button"
          className="btn-quiet"
          onClick={() => {
            if (!values.current.text || confirm("Discard this draft?"))
              onDiscard();
          }}
        >
          Discard
        </button>
        <WritingCommands
          form={form}
          mode={mode}
          setMode={setMode}
          insert={(text) => {
            if (area.current) area.current.value = text;
            change({ text });
          }}
        />
      </div>
    </form>
  );
}
