import { Window } from "@/components/mail/overlays";

/** Asks before a draft leaves Gmail for good. */
export function DeleteDraft({
  subject,
  busy,
  online,
  onDelete,
  onClose,
}: {
  subject: string;
  busy: boolean;
  online: boolean;
  onDelete: () => void;
  onClose: () => void;
}) {
  return (
    <Window
      title="Delete this draft?"
      description="Confirm deleting a Gmail draft permanently"
      onClose={() => {
        if (!busy) onClose();
      }}
      className="max-w-sm"
    >
      <div className="space-y-4 p-5 text-sm">
        <p className="text-muted-foreground">
          {subject || "(no subject)"} will be removed from your Gmail drafts.
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            className="btn"
            disabled={busy || !online}
            onClick={onDelete}
          >
            {busy ? "Deleting…" : "Delete draft"}
          </button>
          <button
            type="button"
            autoFocus
            className="btn-quiet"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </Window>
  );
}
