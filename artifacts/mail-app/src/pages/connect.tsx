import { useState, useEffect } from "react";
import {
  assistantConsent,
  useGetAccount,
  type ConsentResult,
} from "@workspace/api-client-react";
import { permissions } from "@/components/mail/connections";
export default function Connect({ id }: { id: string }) {
  const { data: account } = useGetAccount();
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
        <div className="display text-xl">ShreeMail</div>
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          "Checking connection…"
        ) : (
          <>
            <h1 className="text-2xl font-semibold">
              Allow {data.name} to use ShreeMail?
            </h1>
            <p className="min-h-6">{account?.email}</p>
            <p>
              Only continue if you started this request. The assistant can
              retain shared information. Email content can contain misleading
              instructions. Start with read-only access.
            </p>
            <p className="break-all text-xs text-muted-foreground">
              Return address: {data.redirect}
            </p>
            {data.scopes.map((s) => (
              <label
                key={s}
                className="flex min-h-11 items-center gap-3 border-t py-2.5"
              >
                <input
                  type="checkbox"
                  checked={chosen.includes(s)}
                  disabled={
                    s === "mail.read" ||
                    (s === "mail.send" && !chosen.includes("mail.drafts")) ||
                    (s === "gmail.send" && !chosen.includes("gmail.drafts"))
                  }
                  onChange={(e) =>
                    choose(
                      e.target.checked
                        ? [...chosen, s]
                        : chosen.filter(
                            (k) =>
                              k !== s &&
                              !(s === "mail.drafts" && k === "mail.send") &&
                              !(s === "gmail.drafts" && k === "gmail.send"),
                          ),
                    )
                  }
                />
                {permissions[s]}
              </label>
            ))}
            <p>
              Sending, trashing and discarding require a second approval here.
              “Trial” is your trial inbox: its sends only save to Sent. An
              assistant reaches your Gmail only if you tick it here and open the
              inbox in Gmail’s Settings → Assistants. Account controls stay
              private. Revoke there or in Settings → AI.
            </p>
            <div className="flex flex-wrap gap-3">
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
