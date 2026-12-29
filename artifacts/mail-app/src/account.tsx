import { useState } from "react";
import { Link } from "wouter";
import { resetTrial, useGetAccount } from "@workspace/api-client-react";
import { forgetTrial, leave } from "@/lib/session";
import { useHeld } from "@/lib/unsent";

/** Your account, at the end of the trial inbox's settings. */
export function AccountControls({ owner }: { owner: string }) {
  const { data } = useGetAccount();
  const held = useHeld();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function reset() {
    if (
      !window.confirm(
        "Permanently remove your sample messages, including Sent, Trash and unsent drafts, from this trial and restore the starter inbox? This cannot be undone.",
      )
    )
      return;
    setBusy(true);
    try {
      await resetTrial();
    } catch {
      setError("Could not reset the trial. Refresh and try again.");
      setBusy(false);
      return;
    }
    forgetTrial(owner);
    window.location.replace(import.meta.env.BASE_URL + "inbox");
  }
  return (
    <section className="space-y-4 text-sm">
      <div>
        <h3 className="label">Your account</h3>
        <p className="mt-1.5 min-h-5 truncate text-muted-foreground">
          {data?.email}
        </p>
        <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          <Link
            className="text-link inline-flex items-center py-2 pointer-coarse:min-h-11"
            href="/account"
          >
            Manage account
          </Link>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <button
          type="button"
          disabled={busy || held}
          onClick={reset}
          className="btn-quiet !px-0"
        >
          Reset trial inbox
        </button>
        <button
          type="button"
          className="btn-line"
          disabled={busy || held}
          onClick={async () => {
            setBusy(true);
            try {
              await leave();
            } catch {
              setBusy(false);
              setError("Sign out failed. Please try again.");
            }
          }}
        >
          Sign out
        </button>
      </div>
      {held && (
        <p className="text-muted-foreground">
          A message is still unsent. Send or discard it before you sign out.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
