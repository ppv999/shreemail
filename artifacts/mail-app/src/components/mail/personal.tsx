import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  assistMail,
  configureAI,
  discardDraft,
  generateAutomaticDraft,
  useGetAISettings,
  useListDrafts,
  type AIConfig,
  type AIState,
  type MailDraft,
  type Email,
  type WritingInput,
  type WritingResult,
} from "@workspace/api-client-react";
import { Window } from "./overlays";
import { X } from "lucide-react";
export type Tool = "ask" | "drafts";
export const providerNames = {
  openai: "OpenAI",
  anthropic: "Claude (Anthropic)",
  none: "No provider",
};
const names = providerNames;
export function aiStateSummary(state?: AIState, failed = false) {
  if (state)
    return state.available && state.active !== "none"
      ? names[state.active]
      : "No key added";
  return failed ? "Unavailable" : "";
}
const titles = { ask: "Ask Inbox", drafts: "Drafts" };
export const Personal = createContext<{
  /** Whose AI this is. What it answered is kept for nobody else. */
  owner: string;
  setup: () => void;
  reply?: (email: Email, text: string) => void;
  state?: AIState;
  failed?: boolean;
  /** Loads AI settings when the Settings window opens (never before). */
  prepare?: () => void;
  /** Refreshes AI settings after a key change or test. */
  reload?: (tested?: boolean) => Promise<unknown>;
  /** True when GmailAI asked for the Settings window to open on AI. */
  needsSetup?: boolean;
  /** Called when the Settings window closes to cancel any waiting AI action. */
  cancelSetup?: () => void;
  /**
   * In Gmail only: whether AI may have this text. Asks the person for a key and
   * for their agreement first, where one is missing, unless what they pressed
   * is not wanted any more.
   */
  allow?: (wanted: () => boolean) => Promise<boolean>;
} | null>(null);
type Failure = {
  data?: { error?: string; fix?: { text: string; href: string } };
} | null;
export function problem(e: unknown) {
  return (e as Failure)?.data?.error || "Request failed. Please try again.";
}
/** What went wrong, with the page where the person can put it right. */
export function Trouble({ error }: { error: unknown }) {
  const fix = (error as Failure)?.data?.fix;
  return (
    <>
      {problem(error)}
      {fix && (
        <>
          {" "}
          <a
            className="text-link"
            href={fix.href}
            target="_blank"
            rel="noreferrer"
          >
            {fix.text}
          </a>
        </>
      )}
    </>
  );
}
/** Answers of this visit, so that nobody pays for the same one twice. */
const kept = new Map<string, Promise<WritingResult>>();
type Answer = { data?: WritingResult; error?: unknown; isPending: boolean };
const nothing: Answer = { isPending: false };
/** Asks the person's provider. An answer with a name is kept for this visit. */
export function useAI(name?: string) {
  const { allow, owner } = useContext(Personal) ?? {};
  const [answer, show] = useState(nothing);
  /** The latest request. The answer to an earlier one is not shown. */
  const latest = useRef(0);
  // Closing a message takes back what was pressed for it.
  useEffect(() => () => void latest.current++, []);
  return {
    ...answer,
    async ask(input: WritingInput) {
      const mine = ++latest.current;
      const wanted = () => mine === latest.current;
      const tell = (now: Answer) => wanted() && show(now);
      const place = name && `${owner} ${name}`;
      tell({ isPending: true });
      try {
        let job = place ? kept.get(place) : undefined;
        if (!job) {
          if (allow && !(await allow(wanted))) return void tell(nothing);
          if (!wanted()) return;
          job = assistMail(allow ? { ...input, gmail: true } : input);
          if (place) {
            kept.set(place, job);
            job.catch(() => kept.delete(place));
          }
        }
        tell({ data: await job, isPending: false });
      } catch (error) {
        tell({ error, isPending: false });
      }
    },
    clear() {
      latest.current++;
      show(nothing);
    },
  };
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
/** The person's keys, and what may be sent with them. Rendered inside Settings. */
export function AISettingsContent({
  state,
  failed,
  reload,
  gmail,
}: {
  state?: AIState;
  failed: boolean;
  /** Hears whether a key has just been tested. */
  reload: (tested?: boolean) => Promise<unknown>;
  /** Opened from Gmail, where the trial inbox does not matter. */
  gmail?: boolean;
}) {
  return (
    <div className="space-y-4 text-sm leading-relaxed">
      {state ? (
        <Settings state={state} gmail={gmail} reload={reload} />
      ) : failed ? (
        <button
          type="button"
          className="text-link inline-flex items-center pointer-coarse:min-h-11"
          onClick={() => void reload()}
        >
          Settings unavailable · Retry
        </button>
      ) : (
        <p className="text-muted-foreground">Loading…</p>
      )}
    </div>
  );
}
export function Panel({
  title,
  description = "Your own AI provider",
  close,
  children,
}: {
  title: string;
  description?: string;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Window
      title={title}
      description={description}
      onClose={close}
      className="relative max-w-[560px]"
    >
      <button
        aria-label="Close"
        onClick={close}
        className="icon-button absolute right-3 top-2 max-md:hidden"
      >
        <X size={17} />
      </button>
      <div className="pane-scroll space-y-4 p-5 text-sm leading-relaxed">
        {children}
      </div>
    </Window>
  );
}
export function Tools({
  tool,
  close,
  open,
  edit,
  pending,
}: {
  tool: Tool;
  close: () => void;
  open: (e: Email) => void;
  edit: (d: MailDraft) => void;
  pending: string[];
}) {
  return (
    <Panel
      title={titles[tool]}
      description="Private trial mailbox"
      close={close}
    >
      {tool === "drafts" ? (
        <DraftList edit={edit} pending={pending} />
      ) : (
        <Ask open={open} />
      )}
    </Panel>
  );
}
function Settings({
  state,
  gmail,
  reload,
}: {
  state: AIState;
  gmail?: boolean;
  reload: (tested?: boolean) => Promise<unknown>;
}) {
  const [editing, set] = useState<AIConfig["provider"]>();
  const [busy, wait] = useState(false);
  const [notice, tell] = useState<ReactNode>("");
  const keyInput = useRef<HTMLInputElement>(null);
  // Never leave a half-typed key in the field after closing or switching away.
  useEffect(
    () => () => {
      if (keyInput.current) keyInput.current.value = "";
    },
    [editing],
  );
  async function change(input: AIConfig) {
    const tested = input.action === "connect" || input.action === "check";
    wait(true);
    tell("");
    try {
      await configureAI(input);
      set(undefined);
      await reload(tested);
      tell(
        tested ? (
          <Accepted state={state} provider={input.provider} />
        ) : (
          "Settings updated."
        ),
      );
    } catch (e) {
      tell(<Trouble error={e} />);
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <h2 className="text-xl font-semibold">Your AI provider</h2>
      <p>
        AI in ShreeMail runs on your own API key. OpenAI or Anthropic bills you
        directly for it, including two very short requests that test the key. A
        chat subscription is not an API key.
      </p>
      <p className="text-muted-foreground">
        {gmail
          ? "Before AI may work on your Gmail messages, ShreeMail asks you separately. "
          : "Connecting authorizes sending what you ask about in the trial inbox to the active provider: requested mail, drafts, quoted text and prompts. Questions include matching excerpts and addresses. "}
        Keys are encrypted on the server.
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
                ? "Not connected"
                : !state.available
                  ? "Unavailable"
                  : state.active === provider
                    ? "Active"
                    : "Connected"}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {asked(state, provider)
              .map(({ name, use }) => `${name} for ${use}`)
              .join(" · ")}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {state.available && (
              <button
                type="button"
                className="text-link inline-flex items-center pointer-coarse:min-h-11"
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
                {state.available && (
                  <button
                    type="button"
                    className="text-link inline-flex items-center pointer-coarse:min-h-11"
                    onClick={() => change({ provider, action: "check" })}
                  >
                    Test key
                  </button>
                )}
                {state.available && state.active !== provider && (
                  <button
                    type="button"
                    className="text-link inline-flex items-center pointer-coarse:min-h-11"
                    onClick={() => change({ provider, action: "switch" })}
                  >
                    Make active
                  </button>
                )}
                <button
                  type="button"
                  className="text-link inline-flex items-center pointer-coarse:min-h-11"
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
                ref={keyInput}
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
        <h3 className="font-semibold">Gmail</h3>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            checked={state.gmail}
            onChange={(e) => {
              if (state.active !== "none")
                void change({
                  action: "gmail",
                  provider: state.active,
                  gmail: e.target.checked,
                });
            }}
          />
          Use AI on my Gmail messages when I ask for it
        </label>
        <p className="text-muted-foreground">
          <Terms state={state} /> Changing providers turns this off.
        </p>
      </fieldset>
      {!gmail && (
        <fieldset
          disabled={busy || !state.available || state.active === "none"}
          className="space-y-3 border-t pt-4 disabled:opacity-60"
        >
          <h3 className="font-semibold">Automatic drafts</h3>
          {(["responses", "followups"] as const).map((key) => (
            <label key={key} className="flex min-h-11 items-center gap-3">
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
            For the trial inbox only. While this tab is visible, send eligible
            subjects and message text from the past 14 days to the active
            provider. Up to three attempts daily, once per message. Review in
            Drafts. Nothing sends automatically. Changing providers or keys
            turns this off.
          </p>
        </fieldset>
      )}
      <p className="text-xs text-muted-foreground">
        6 AI requests per minute · 30 per day
        {!gmail && ", including automatic drafts"}. Disconnect to delete a saved
        key.
      </p>
    </>
  );
}
const asked = (state: AIState, provider: AIState["active"]) =>
  (state.models ?? []).filter((model) => model.provider === provider);
/** A key counts only when every model ShreeMail asks has answered. */
export function Accepted({
  state,
  provider,
}: {
  state: AIState;
  provider: AIState["active"];
}) {
  return (
    <>
      <strong>Accepted.</strong>{" "}
      {asked(state, provider)
        .map(({ name }) => name)
        .join(" and ")}{" "}
      both answered.
    </>
  );
}
/** What happens to Gmail text, said the same way wherever it is asked. */
export function Terms({ state }: { state: AIState }) {
  return (
    <>
      For a summary or for replies, ShreeMail sends the message to{" "}
      {state.active === "none" ? "the active provider" : names[state.active]}{" "}
      with your own key. For help with writing, it sends your instruction, your
      draft and the message you are answering. ShreeMail keeps no copy of the
      text or the answer. The provider can keep them for a limited time. In
      Gmail, AI starts only when you ask, and it never sends or deletes mail for
      you.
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
  const ai = useAI();
  const [question, set] = useState("");
  if (!provider) return <Setup />;
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim() && !ai.isPending)
            ai.ask({ mode: "ask", text: question });
        }}
      >
        <input
          className="min-w-0 grow border-b bg-transparent py-2 text-base"
          value={question}
          disabled={ai.isPending}
          onChange={(e) => {
            set(e.target.value);
            ai.clear();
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
        {ai.isPending ? (
          "Searching your mail…"
        ) : ai.error ? (
          <Trouble error={ai.error} />
        ) : (
          ai.data?.text
        )}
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
export function Replies({
  id,
  text,
  pick,
  disabled,
}: {
  id: string;
  /** What the server needs to know the message by. */
  text: () => string;
  pick: (reply: string) => void;
  disabled?: boolean;
}) {
  const ai = useAI(id + " replies");
  return (
    <div className="mt-2">
      <button
        type="button"
        data-reader-ai="replies"
        className="text-link"
        disabled={disabled || ai.isPending}
        onClick={() =>
          ai.data ? ai.clear() : ai.ask({ mode: "replies", text: text() })
        }
      >
        {ai.isPending
          ? "Drafting…"
          : ai.data
            ? "Hide replies"
            : "Suggest replies"}
      </button>
      {ai.error !== undefined && (
        <p>
          <Trouble error={ai.error} />
        </p>
      )}
      {ai.data?.choices?.map((text, i) => (
        <button
          key={i}
          type="button"
          className="mt-2 block w-full border-l-2 p-2 text-left hover:bg-secondary pointer-coarse:min-h-11 pointer-coarse:py-2.5"
          onClick={() => pick(text)}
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
