import { createContext, useContext, useEffect, useState } from "react";
import {
  configureAI,
  discardDraft,
  generateAutomaticDraft,
  useAssistMail,
  useGetAISettings,
  useListDrafts,
  type AIConfig,
  type AIState,
  type MailDraft,
  type Email,
} from "@workspace/api-client-react";
import { Window } from "./overlays";
import { X } from "lucide-react";
export type Tool = "ai" | "ask" | "drafts";
const names = {
  openai: "OpenAI",
  anthropic: "Claude (Anthropic)",
  none: "No provider",
};
const titles = { ai: "Settings · AI", ask: "Ask Inbox", drafts: "Drafts" };
export const Personal = createContext<{
  setup: () => void;
  reply: (email: Email, text: string) => void;
  state?: AIState;
} | null>(null);
export function problem(e: unknown) {
  return (
    (e as { data?: { error?: string } })?.data?.error ||
    "Request failed. Please try again."
  );
}
export function usePersonal(owner: string, say: (s: string) => void) {
  const query = useGetAISettings({
    query: {
      enabled: !!owner,
      queryKey: ["ai-settings", owner],
      retry: false,
      staleTime: 30000,
    },
  });
  const state = query.data;
  useEffect(() => {
    if (!owner || !state?.available || (!state.responses && !state.followups))
      return;
    let stopped = false;
    const check = async () => {
      if (document.hidden || stopped) return;
      try {
        const { text } = await generateAutomaticDraft({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!stopped && text) say(text);
      } catch (e) {
        if (!stopped) say(problem(e));
        stopped = true;
      }
    };
    const start = setTimeout(check, 1800);
    const interval = setInterval(check, 300000);
    return () => {
      stopped = true;
      clearInterval(interval);
      clearTimeout(start);
    };
  }, [owner, state, say]);
  return query;
}
export function Tools({
  tool,
  close,
  open,
  edit,
  pending,
  query,
}: {
  tool: Tool;
  close: () => void;
  open: (e: Email) => void;
  edit: (d: MailDraft) => void;
  pending: string[];
  query: ReturnType<typeof usePersonal>;
}) {
  return (
    <Window
      title={titles[tool]}
      description="Private trial mailbox"
      onClose={close}
      className="relative max-w-[560px]"
    >
      <button
        aria-label="Close"
        onClick={close}
        className="icon-button absolute right-3 top-2"
      >
        <X size={17} />
      </button>
      <div className="pane-scroll space-y-4 p-5 text-sm leading-relaxed">
        {tool === "drafts" ? (
          <DraftList edit={edit} pending={pending} />
        ) : tool === "ask" ? (
          <Ask open={open} />
        ) : query.data ? (
          <Settings
            state={query.data}
            reload={async () => {
              await query.refetch();
            }}
          />
        ) : query.isError ? (
          <button className="text-link" onClick={() => query.refetch()}>
            Settings unavailable · Retry
          </button>
        ) : (
          "Loading…"
        )}
      </div>
    </Window>
  );
}
function Settings({
  state,
  reload,
}: {
  state: AIState;
  reload: () => Promise<void>;
}) {
  const [editing, set] = useState<AIConfig["provider"]>();
  const [busy, wait] = useState(false);
  const [notice, tell] = useState("");
  async function change(input: AIConfig) {
    wait(true);
    tell("");
    try {
      await configureAI(input);
      set(undefined);
      await reload();
      tell(
        input.action === "connect"
          ? "Key verified and active."
          : "Settings updated.",
      );
    } catch (e) {
      tell(problem(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <h2 className="text-xl font-semibold">Your AI provider</h2>
      <p>
        {state.shared
          ? "AI is ready, with Swift Mail’s own OpenAI key. You can connect your own instead. "
          : "Use your own API account. "}
        Your provider bills you directly for your own key, including the short
        connection test. Chat subscriptions don’t cover API usage.
      </p>
      <p className="text-muted-foreground">
        {state.shared ? "Using AI sends" : "Connecting authorizes sending"}{" "}
        requested trial mail, drafts, quoted text and prompts to the active
        provider. Inbox questions include matching excerpts and addresses. Keys
        are encrypted on the server. Gmail stays separate.
      </p>
      {!state.available && (
        <p role="status" className="border-l-2 pl-3">
          AI is off. The app administrator must configure secure key storage
          before you can connect.
        </p>
      )}
      {(["openai", "anthropic"] as const).map((provider) => (
        <fieldset
          disabled={busy}
          key={provider}
          className="space-y-2 border-t pt-3"
        >
          <div className="flex items-center justify-between">
            <strong>{names[provider]}</strong>
            <span className="text-xs">
              {!state[provider]
                ? state.shared && provider === "openai"
                  ? "Swift Mail’s key"
                  : "Not connected"
                : !state.available
                  ? "Unavailable"
                  : state.active === provider
                    ? "Active"
                    : "Connected"}
            </span>
          </div>
          <div className="flex flex-wrap gap-4">
            {state.available && (
              <button
                className="text-link"
                onClick={() => set(editing === provider ? undefined : provider)}
              >
                {editing === provider
                  ? "Cancel"
                  : state[provider]
                    ? "Replace key"
                    : "Connect"}
              </button>
            )}
            {state[provider] && (
              <>
                {state.available && state.active !== provider && (
                  <button
                    className="text-link"
                    onClick={() => change({ provider, action: "switch" })}
                  >
                    Make active
                  </button>
                )}
                <button
                  className="text-link"
                  onClick={() => change({ provider, action: "disconnect" })}
                >
                  Disconnect
                </button>
              </>
            )}
          </div>
          {state.available && editing === provider && (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const field = e.currentTarget.querySelector("input")!;
                const secret = field.value.trim();
                field.value = "";
                void change({ action: "connect", provider, secret });
              }}
            >
              <input
                type="password"
                required
                autoComplete="off"
                maxLength={512}
                autoFocus
                spellCheck={false}
                placeholder="Paste API key"
                aria-label={`${names[provider]} API key`}
                className="min-w-0 grow border bg-transparent p-2"
              />
              <button className="btn">Test & save</button>
            </form>
          )}
        </fieldset>
      ))}
      <p role="status">{busy ? "Checking…" : notice}</p>
      <fieldset
        disabled={busy || !state.available || state.active === "none"}
        className="space-y-3 border-t pt-4 disabled:opacity-60"
      >
        <h3 className="font-semibold">Automatic drafts</h3>
        {(["responses", "followups"] as const).map((key) => (
          <label key={key} className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={state[key]}
              onChange={(e) => {
                if (state.active !== "none")
                  void change({
                    action: "automate",
                    provider: state.active,
                    responses: state.responses,
                    followups: state.followups,
                    [key]: e.target.checked,
                  });
              }}
            />
            {key === "responses"
              ? "Replies to important inbox messages"
              : "Follow-ups after 48 hours without a reply"}
          </label>
        ))}
        <p className="text-muted-foreground">
          While this tab is visible, send eligible subjects and message text
          from the past 14 days to the active provider. Up to three attempts
          daily, once per message. Review in Drafts. Nothing sends
          automatically. Changing providers or keys turns this off.
        </p>
      </fieldset>
      <p className="text-xs text-muted-foreground">
        6 AI requests per minute · 30 per day, including automatic drafts.
        Disconnect to delete a saved key.
      </p>
    </>
  );
}
export function Setup() {
  const ctx = useContext(Personal);
  return (
    <button type="button" className="text-link" onClick={ctx?.setup}>
      Set up AI in Settings
    </button>
  );
}
export function useProvider() {
  const ctx = useContext(Personal);
  return !ctx
    ? "AI"
    : ctx.state?.available && ctx.state.active !== "none"
      ? names[ctx.state.active]
      : null;
}
function Ask({ open }: { open: (e: Email) => void }) {
  const provider = useProvider();
  const ai = useAssistMail();
  const [question, set] = useState("");
  if (!provider) return <Setup />;
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim() && !ai.isPending)
            ai.mutate({ data: { mode: "ask", text: question } });
        }}
      >
        <input
          className="min-w-0 grow border-b bg-transparent py-2 text-base"
          value={question}
          disabled={ai.isPending}
          onChange={(e) => {
            set(e.target.value);
            ai.reset();
          }}
          maxLength={1000}
          placeholder="What did we agree on for the launch?"
          aria-label="Question"
          autoFocus
        />
        <button className="btn" disabled={!question.trim() || ai.isPending}>
          Ask
        </button>
      </form>
      <p className="text-xs text-muted-foreground">
        {provider} receives your question and up to six matching trial emails,
        excluding Trash. Check answers against the sources.
      </p>
      <p role="status" className="whitespace-pre-wrap break-words">
        {ai.isPending
          ? "Searching your mail…"
          : ai.isError
            ? problem(ai.error)
            : ai.data?.text}
      </p>
      {ai.data?.sources?.map((e) => (
        <button
          className="block w-full truncate border-t pt-3 text-left hover:underline"
          key={e.id}
          onClick={() => open(e)}
        >
          {e.fromName} · {e.subject || "(No subject)"}
        </button>
      ))}
    </>
  );
}
export function Replies({ email }: { email: Email }) {
  const ctx = useContext(Personal);
  const ai = useAssistMail();
  if (!ctx || email.folder === "trash") return null;
  return (
    <div className="mt-2">
      <button
        type="button"
        data-reader-ai="replies"
        className="text-link"
        disabled={ai.isPending}
        onClick={() =>
          ai.data
            ? ai.reset()
            : ai.mutate({ data: { mode: "replies", text: String(email.id) } })
        }
      >
        {ai.isPending
          ? "Drafting…"
          : ai.data
            ? "Hide replies"
            : "Suggest replies"}
      </button>
      {ai.isError && <p>{problem(ai.error)}</p>}
      {ai.data?.choices?.map((text, i) => (
        <button
          key={i}
          type="button"
          className="mt-2 block w-full border-l-2 p-2 text-left hover:bg-secondary"
          onClick={() => ctx.reply(email, text)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
function DraftList({
  edit,
  pending,
}: {
  edit: (d: MailDraft) => void;
  pending: string[];
}) {
  const query = useListDrafts({
    query: { gcTime: 0, staleTime: 0, refetchOnMount: "always" },
  });
  const [error, set] = useState("");
  return (
    <>
      {query.isError ? (
        <button className="text-link" onClick={() => query.refetch()}>
          Couldn’t load drafts · Retry
        </button>
      ) : query.isPending ? (
        "Loading…"
      ) : !query.data.length ? (
        "No saved drafts. Choose Save draft while composing to continue later."
      ) : (
        query.data.map((d) => (
          <div key={d.id} className="flex items-center gap-3 border-t pt-3">
            <button
              className="min-w-0 grow text-left hover:underline"
              disabled={pending.includes(d.id)}
              onClick={() => edit(d)}
            >
              <span className="block truncate text-xs text-muted-foreground">
                {d.generated ? "AI · " : ""}
                {d.toEmail || "No recipient"}
              </span>
              <strong className="block truncate">
                {d.subject || "No subject"}
              </strong>
              <span className="block truncate">{d.body}</span>
            </button>
            {pending.includes(d.id) ? (
              "Sending…"
            ) : (
              <button
                className="btn-quiet"
                onClick={async () => {
                  if (!confirm("Discard this saved draft?")) return;
                  try {
                    await discardDraft({ id: d.id, version: d.version });
                    set("");
                  } catch (e) {
                    set(problem(e));
                  }
                  await query.refetch();
                }}
              >
                Discard
              </button>
            )}
          </div>
        ))
      )}
      <p role="alert">{error}</p>
    </>
  );
}
