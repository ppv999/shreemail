import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetConnections,
  changeConnection,
  testConnection,
  getGetMailPageQueryKey,
  getListDraftsQueryKey,
  type AssistantRequest,
  type PersonalSnippet,
  type AssistantState,
} from "@workspace/api-client-react";
import { useReading, setReading } from "@/hooks/use-reading";
import type { Theme } from "@/hooks/use-theme";
import { Copy } from "lucide-react";

export const ExtraSnippets = createContext<PersonalSnippet[]>([]);
export const permissions: Record<string, string> = {
  "mail.read": "Read trial mail, drafts, activity and preferences",
  "mail.organize": "Organize mail and request Trash",
  "mail.drafts": "Create and edit drafts, request discard",
  "mail.send": "Request trial sends and cancel them",
  "mail.preferences": "Change VIPs, reading settings and add snippets",
  "mail.ai": "Use your paid AI provider for mail tasks",
  trays: "See and change your Gmail Custom Trays, no mail",
  "gmail.read": "Search and read the mail in your Gmail",
  "gmail.drafts": "Write and change drafts in your Gmail",
  "gmail.send": "Ask you to send a draft from your Gmail",
  offline_access: "Stay connected for up to 30 days",
};
export const showError = (e: unknown) =>
  (e as { data?: { error?: string } }).data?.error ??
  "Unable to update. Please refresh and retry.";
export function useAssistants(
  owner: string,
  vip: string[],
  setVip: (s: string[]) => void,
  theme: Theme,
  setTheme: (v: Theme) => void,
  open: boolean,
) {
  const client = useQueryClient();
  const key = ["connections", owner];
  const query = useGetConnections({
    query: {
      enabled: !!owner,
      queryKey: key,
      retry: false,
      refetchInterval: (q) =>
        q.state.data?.requests?.some((r) => r.status === "waiting")
          ? 1000
          : open || q.state.data?.grants?.length
            ? 5000
            : 30000,
    },
  });
  const state = query.data;
  // Escape while writing is for Gmail and stays in this browser.
  const everything = useReading();
  const reading = useMemo(() => {
    const { escape: _, ...appearance } = everything;
    return appearance;
  }, [everything]);
  const [error, tell] = useState("");
  const [busy, wait] = useState(false);
  const latest = state?.events?.[0]?.at;
  const version = useRef(-1);
  const synced = useRef("");
  useEffect(() => {
    if (!latest) return;
    void client.invalidateQueries({ queryKey: getGetMailPageQueryKey() });
    void client.invalidateQueries({ queryKey: getListDraftsQueryKey() });
  }, [latest, client]);
  useEffect(() => {
    const p = state?.profile;
    if (!p || !owner) return;
    const local = JSON.stringify({ vip, reading: { ...reading, theme } });
    if (version.current !== p.version) {
      version.current = p.version;
      if (p.version) {
        const { theme: next, ...appearance } = p.reading;
        const merged = { ...reading, ...appearance };
        synced.current = JSON.stringify({
          vip: p.vip,
          reading: { ...merged, theme: next ?? theme },
        });
        if (next && next !== theme) setTheme(next as Theme);
        if (JSON.stringify(merged) !== JSON.stringify(reading))
          setReading(merged as typeof reading);
        if (JSON.stringify(p.vip) !== JSON.stringify(vip)) {
          setVip(p.vip);
          try {
            localStorage.setItem(
              "shreemail.vip:" + owner,
              JSON.stringify(p.vip),
            );
          } catch {
            /* server copy remains */
          }
        }
        return;
      }
    }
    if (local === synced.current) return;
    const timer = setTimeout(
      () =>
        void changeConnection({
          action: "profile",
          version: p.version,
          vip,
          reading: { ...reading, theme },
        })
          .then((data) => {
            synced.current = local;
            version.current = data.profile.version;
            client.setQueryData(key, data);
          })
          .catch(() => {
            tell("Display or VIP changes could not sync.");
            void query.refetch();
          }),
      350,
    );
    return () => clearTimeout(timer);
  }, [owner, state?.profile?.version, reading, theme, vip]);
  async function change(action: string, id: string) {
    if (busy) return;
    wait(true);
    tell("");
    try {
      const data = await changeConnection({ action, id });
      client.setQueryData(key, data);
      await query.refetch();
    } catch (e) {
      tell(showError(e));
      await query.refetch();
    } finally {
      wait(false);
    }
  }
  return { state, error, busy, change, query };
}
export type AssistantsControls = ReturnType<typeof useAssistants>;
type Controls = Pick<
  AssistantsControls,
  "state" | "error" | "busy" | "change" | "query"
>;
function Countdown({ item }: { item: AssistantRequest }) {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => set(Date.now()), 200);
    return () => clearInterval(id);
  }, []);
  return (
    <>{Math.max(0, Math.ceil((Date.parse(item.deadline) - now) / 1000))}s</>
  );
}
export function AssistantBar({
  controls,
  review,
}: {
  controls: Controls;
  review: () => void;
}) {
  const items = controls.state?.requests ?? [];
  if (!items.length) return null;
  return (
    <div
      className="max-h-[22vh] shrink-0 overflow-auto border-t bg-popover text-sm"
      role="status"
    >
      {items
        .filter((r) => r.status === "waiting")
        .map((r) => (
          <div
            key={r.id}
            className="mx-auto flex max-w-3xl items-center gap-3 p-3"
          >
            <span className="min-w-0 flex-1 truncate">
              {r.name} · Trial → Sent · {r.address}
            </span>
            <Countdown item={r} />
            <button
              className="btn-line"
              disabled={controls.busy}
              onClick={() => controls.change("cancel", r.id)}
            >
              Undo
            </button>
          </div>
        ))}
      {items.some((r) => r.status === "review") && (
        <button className="block w-full py-3 text-link" onClick={review}>
          Review assistant requests →
        </button>
      )}
      {controls.error}
    </div>
  );
}
function Setup({ state }: { state: AssistantState }) {
  const [note, set] = useState("");
  const [client, select] = useState("Claude");
  const current = !!state.url && new URL(state.url).origin === location.origin;
  async function test() {
    set("Checking…");
    try {
      const [check, response] = await Promise.all([
        testConnection({ check: true }),
        fetch("/.well-known/oauth-protected-resource/api/mcp", {
          cache: "no-store",
        }),
      ]);
      const meta = await response.json();
      if (!state.url || meta.resource !== state.url) throw Error();
      set(
        `Local MCP check passed · ${check.tools} read tools, discovery and counts verified. This does not test an external client.`,
      );
    } catch {
      set(
        "Local check failed. Confirm the HTTPS host and sign-in, then retry.",
      );
    }
  }
  return (
    <>
      <h2 className="text-xl font-semibold">Connect Claude or ChatGPT</h2>
      <p>
        {state.preview
          ? "Development preview · May sleep or block external clients. Use a stable, externally accessible HTTPS host for live setup."
          : "External clients require a reachable HTTPS host."}{" "}
        {!current &&
          (state.url
            ? "Open the canonical address to authorize."
            : "No HTTPS address configured.")}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          readOnly
          className="min-w-0 flex-1 border bg-transparent p-2"
          aria-label="MCP URL"
          value={state.url}
          onFocus={(e) => e.target.select()}
        />
        <button
          disabled={!state.url}
          className="btn flex items-center gap-2"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(state.url);
              set("MCP URL copied.");
            } catch {
              set("Select the address and copy it manually.");
            }
          }}
        >
          <Copy size={14} />
          Copy MCP URL
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {["Claude", "ChatGPT"].map((c) => (
          <button
            type="button"
            key={c}
            aria-pressed={client === c}
            className="border-b-2 border-transparent py-2 aria-pressed:border-foreground aria-pressed:font-semibold pointer-coarse:min-h-11"
            onClick={() => select(c)}
          >
            {c}
          </button>
        ))}
        <button
          type="button"
          className="ml-auto text-link inline-flex items-center pointer-coarse:min-h-11"
          onClick={test}
        >
          Test locally
        </button>
      </div>
      {client === "Claude" ? (
        <p>
          In{" "}
          <a
            className="text-link"
            href="https://claude.ai/settings/connectors"
            target="_blank"
            rel="noreferrer"
          >
            Claude → Settings → Connectors
          </a>
          , add a custom connector named ShreeMail. Paste this URL, then
          Connect. Your plan or organization may require administrator approval.
        </p>
      ) : (
        <p>
          In{" "}
          <a
            className="text-link"
            href="https://chatgpt.com/plugins"
            target="_blank"
            rel="noreferrer"
          >
            ChatGPT web → Plugins
          </a>
          , add a custom MCP server. Or use Workspace settings → Apps → Create.
          Paste this URL and select OAuth with dynamic registration. Full tools
          require Business or Enterprise/Edu and workspace permission.
        </p>
      )}
      <p>
        Sign in to ShreeMail in a separate tab and approve only the permissions
        you need. Try “Create a tray for mail from my bank.” Trays are those of
        your Gmail. Which Gmail inboxes an assistant may use is set in Gmail:
        Settings → Assistants. No AI key is needed.
      </p>
      <p role="status" className="font-medium">
        {note}
      </p>
    </>
  );
}
export function ConnectionsContent({ controls }: { controls: Controls }) {
  const { state, query, error, busy, change } = controls;
  return (
    <div className="mt-6 space-y-4 border-t pt-6 text-sm leading-relaxed">
      <h2 className="text-xl font-semibold">Connected assistants</h2>
      {error && <p role="alert">{error}</p>}
      {query.isError ? (
        <button
          type="button"
          className="text-link inline-flex items-center pointer-coarse:min-h-11"
          onClick={() => query.refetch()}
        >
          Couldn’t load connections · Retry
        </button>
      ) : !state ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : (
        <>
          {state.requests.map((item) => (
            <section key={item.id} className="space-y-2 border p-3">
              <strong>
                {item.name} ·{" "}
                {item.action === "send"
                  ? "Save to Sent (no delivery)"
                  : item.action === "discard"
                    ? "Permanently discard draft"
                    : "Move to Trash"}
              </strong>
              <p className="break-all" dir="ltr">
                {item.address} · {item.subject || "(No subject)"}
              </p>
              <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words bg-secondary p-3 font-sans">
                {item.body}
              </pre>
              <div className="flex flex-wrap gap-3">
                {item.status === "waiting" ? (
                  <span>
                    Saving in <Countdown item={item} />
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    className="btn"
                    onClick={() => change("approve", item.id)}
                  >
                    {item.action === "send"
                      ? "Approve · 10s to undo"
                      : item.action === "discard"
                        ? "Discard draft"
                        : "Move to Trash"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn-line"
                  disabled={busy}
                  onClick={() => change("cancel", item.id)}
                >
                  {item.status === "waiting" ? "Undo" : "Decline"}
                </button>
              </div>
            </section>
          ))}
          <Setup state={state} />
          <h3 className="label border-t pt-4">
            Connections · {state.grants.length}
          </h3>
          {!state.grants.length && <p>No active connections.</p>}
          {state.grants.map((g) => (
            <section key={g.id}>
              <button
                type="button"
                className="text-link float-right inline-flex items-center pointer-coarse:min-h-11"
                disabled={busy}
                onClick={() => change("revoke", g.id)}
              >
                Revoke
              </button>
              <strong>{g.name}</strong> · expires{" "}
              {new Date(g.expires).toLocaleString()}
              <p className="text-muted-foreground">
                {g.scopes.map((s) => permissions[s]).join(" · ")}
              </p>
            </section>
          ))}
          <p>
            Revoking cancels pending requests and stops future access. It cannot
            erase information already shared. Disconnect in the assistant too.
            Assistants reach mail in your Gmail only if you allow it for the
            connection and open the inbox for them.
          </p>
          <h3 className="label border-t pt-4">Recent actions</h3>
          {!state.events.length && <p>No activity yet.</p>}
          {state.events.map((e, i) => (
            <div key={i} className="flex flex-wrap justify-between gap-1">
              <span>
                {e.name} · {e.action.replaceAll("_", " ")} · {e.result}
              </span>
              <time className="text-xs text-muted-foreground">
                {new Date(e.at).toLocaleString()}
              </time>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
