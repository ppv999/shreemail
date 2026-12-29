import { Window } from "@/components/mail/overlays";
import { modifier, switchKeys } from "@/lib/shortcut-key";

/** Every shortcut of the Gmail screen. */
export function Shortcuts({
  write,
  several,
  onClose,
}: {
  write: boolean;
  several: boolean;
  onClose: () => void;
}) {
  return (
    <Window
      title="Gmail shortcuts"
      description="Available keyboard shortcuts"
      onClose={onClose}
      className="max-w-md"
    >
      <div className="pane-scroll space-y-3 p-5 text-sm">
        {[
          "J / K · Next / previous message",
          "Enter · Open",
          "Esc · Back",
          "[ / ] · Previous / next tray",
          "0 / 1–5 · Inbox / tray 1–5",
          ...(several ? [`${switchKeys} · Switch inbox`] : []),
          "/ · Search",
          ", · Settings",
          `${modifier} K · This list, or writing commands while composing`,
          "Menu / Shift+F10 · Message menu (or Edit tray on a tray)",
          ...(write
            ? [
                "C · Compose",
                "R · Reply",
                "A · Reply all",
                "F · Forward",
                "E · Archive",
                "# · Move to trash",
                "U · Mark read or unread",
                "S · Star",
                "Z · Undo",
                `${modifier} J · Write with AI while composing`,
                `${modifier} ; · Insert snippet while writing`,
                `${modifier} Enter · Send`,
              ]
            : []),
        ].map((row) => (
          <p key={row}>{row}</p>
        ))}
      </div>
    </Window>
  );
}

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
