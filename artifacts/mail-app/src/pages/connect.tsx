import { useState, useEffect } from "react";
import {
  assistantConsent,
  type ConsentResult,
} from "@workspace/api-client-react";
import { useUser } from "@clerk/react";
import { permissions } from "@/components/mail/connections";
export default function Connect({ id }: { id: string }) {
  const { user } = useUser();
  const [data, set] = useState<ConsentResult>();
  const [chosen, choose] = useState(["mail.read"]);
  const [error, tell] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    if (window.top !== window.self) {
      tell("Open this connection request in a separate browser tab.");
      return;
    }
    assistantConsent({ id, decision: "inspect" })
      .then(set)
      .catch(() =>
        tell("Request expired or unavailable. Restart from your assistant."),
      );
  }, [id]);
  async function answer(decision: string) {
    wait(true);
    try {
      const result = await assistantConsent({ id, decision, scopes: chosen });
      if (!result.callback) throw Error();
      location.replace(result.callback);
    } catch {
      tell("Unable to finish. Restart the connection.");
    }
  }
  return (
    <main className="pane-scroll h-dvh">
      <article className="mx-auto max-w-lg space-y-5 px-5 py-12 text-sm leading-relaxed">
        <div className="display text-xl">Swift Mail</div>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          "Checking connection…"
        ) : (
          <>
            <h1 className="text-2xl font-semibold">
              Allow {data.name} to access your trial inbox?
            </h1>
            <p>{user?.primaryEmailAddress?.emailAddress}</p>
            <p>
              Only continue if you started this request. The assistant can
              retain shared information. Email content can contain misleading
              instructions. Start with read-only access.
            </p>
            <p className="break-all text-xs text-muted-foreground">
              Return address: {data.redirect}
            </p>
            {data.scopes.map((s) => (
              <label key={s} className="flex items-center gap-3 border-t pt-3">
                <input
                  type="checkbox"
                  checked={chosen.includes(s)}
                  disabled={
                    s === "mail.read" ||
                    (s === "mail.send" && !chosen.includes("mail.drafts"))
                  }
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...chosen, s]
                        : chosen.filter(
                            (k) =>
                              k !== s &&
                              !(s === "mail.drafts" && k === "mail.send"),
                          ),
                    )
                  }
                />
                {permissions[s]}
              </label>
            ))}
            <p>
              Sending, trashing and discarding require a second approval here.
              Trial sends only save to Sent. Gmail and account controls stay
              private. Revoke in Settings → Connected assistants.
            </p>
            <div className="flex gap-4">
              <button
                disabled={busy}
                className="btn"
                onClick={() => answer("allow")}
              >
                Allow selected access
              </button>
              <button
                className="btn-line"
                disabled={busy}
                onClick={() => answer("deny")}
              >
                Deny
              </button>
            </div>
          </>
        )}
      </article>
    </main>
  );
}
