import { Fragment, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  changeConnection,
  useGetConnections,
  type AssistantChange,
  type GmailRequest,
} from "@workspace/api-client-react";
import { ConnectionsContent, showError } from "@/components/mail/connections";
import { Window } from "@/components/mail/overlays";
import { ErrorBoundary } from "@/components/error-boundary";
import { wordsFor } from "@/lib/problem";
import { usePerson } from "@/lib/session";

// Claude or ChatGPT in the real Gmail: which inboxes are open for them, and the
// mail they ask to send. Loaded once the inbox is there.

// The Gmail screen has no store for answers of the server. This one is for both
// places that show assistants. A fault in here leaves the mail alone.
const client = new QueryClient();
const Fault = () => null;
const stored = (inside: ReactNode) => (
  <ErrorBoundary FallbackComponent={Fault}>
    <QueryClientProvider client={client}>{inside}</QueryClientProvider>
  </ErrorBoundary>
);

/** Asks again only while an assistant could want something. */
function useConnected() {
  // Another person can sign in behind this page.
  const person = usePerson();
  const query = useGetConnections({
    query: {
      queryKey: ["connections", person],
      retry: false,
      refetchOnWindowFocus: ({ state: { data } }) =>
        data?.gmail?.available ? "always" : false,
      refetchInterval: ({ state: { data } }) =>
        data?.gmail?.requests.length ||
        data?.grants?.some((one) => one.scopes.includes("gmail.send"))
          ? 10_000
          : false,
    },
  });
  const [error, tell] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    // Google's page keeps this one waiting in memory. Coming back frees it.
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) wait(false);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  async function act(body: AssistantChange) {
    if (busy) return;
    wait(true);
    tell("");
    try {
      const { link } = await changeConnection(body);
      if (link) {
        location.assign(link);
        return;
      }
    } catch (e) {
      tell(showError(e));
    }
    await query.refetch();
    wait(false);
  }
  const change = (action: string, id: string) => act({ action, id });
  return { state: query.data, query, error, busy, act, change };
}
type Connected = ReturnType<typeof useConnected>;

/** Bold, line breaks and points of Google's question. Anything else is text. */
function Words({ text }: { text: string }) {
  const bold = (line: string): ReactNode[] =>
    line
      .split(/\*\*(.+?)\*\*/)
      .map((part, i) =>
        i % 2 ? <strong key={i}>{plain(part)}</strong> : plain(part),
      );
  const plain = (words: string) => words.replace(/\\([^\w\s])/g, "$1");
  return (
    <p className="break-words">
      {text.split("\n").map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {bold(
            line
              .trim()
              .replace(/^#+ /, "")
              .replace(/^[*-] /, "• "),
          )}
        </Fragment>
      ))}
    </p>
  );
}

function Mail({ item, on }: { item: GmailRequest; on: Connected }) {
  const { question } = item;
  const answer = (choice: string) =>
    on.act({ action: "send", id: item.id, choice });
  const lines = [
    ["From", item.from],
    ["To", item.to.join(", ")],
    ["Cc", item.cc.join(", ")],
    ["Bcc", item.bcc.join(", ")],
    ["Subject", item.subject || "(no subject)"],
    ["Files", item.files.join(", ")],
  ].filter(([, value]) => value);
  return (
    <section
      aria-label={`${item.name} asks to send`}
      className="space-y-3 border p-3"
    >
      <h3 className="font-semibold">{item.name} asks to send this mail</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {lines.map(([name, value]) => (
          <Fragment key={name}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="min-w-0 break-words" dir="auto">
              {value}
            </dd>
          </Fragment>
        ))}
      </dl>
      <pre
        className="max-h-60 overflow-auto whitespace-pre-wrap break-words bg-secondary p-3 font-sans"
        dir="auto"
        tabIndex={0}
      >
        {item.body || "(no text)"}
      </pre>
      {item.status === "sending" ? (
        <p role="status">Sending…</p>
      ) : question ? (
        <div className="space-y-3 border-t pt-3">
          <p className="label">Google asks</p>
          <Words text={question.message} />
          <p className="font-medium">{question.title}</p>
          <div className="flex flex-wrap gap-3">
            {question.choices.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                className="btn-line"
                disabled={on.busy}
                onClick={() => answer(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="btn"
            disabled={on.busy}
            onClick={() => answer("send")}
          >
            Send
          </button>
          <button
            type="button"
            className="btn-line"
            disabled={on.busy}
            onClick={() => answer("cancel")}
          >
            Don’t send
          </button>
        </div>
      )}
    </section>
  );
}

function Panel({ on }: { on: Connected }) {
  const { state, busy, act } = on;
  const gmail = state?.gmail;
  return (
    <div className="space-y-4 text-sm leading-relaxed">
      {gmail?.requests.map((item) => (
        <Mail key={item.id} item={item} on={on} />
      ))}
      {gmail && (
        <>
          <h2 className="text-xl font-semibold">Your Gmail for assistants</h2>
          {gmail.available ? (
            <>
              <p>
                An open inbox can be used by the assistants you connect below,
                as far as you allow each of them. What they read passes through
                ShreeMail’s server and goes to the assistant. Nothing is sent
                until you press Send here.
              </p>
              {gmail.inboxes.map((box) => (
                <div
                  key={box.id}
                  className="flex items-center justify-between gap-3 border-t pt-3"
                >
                  <span className="min-w-0 break-all">
                    {box.address}
                    <span className="block text-muted-foreground">
                      {box.open ? "Open for assistants" : "Closed"}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn-line shrink-0"
                    disabled={busy}
                    aria-label={`${box.open ? "Close" : "Open"} ${box.address} for assistants`}
                    onClick={() =>
                      act({
                        action: box.open ? "close" : "open",
                        mailbox: box.id,
                      })
                    }
                  >
                    {box.open ? "Close inbox" : "Open with Google"}
                  </button>
                </div>
              ))}
            </>
          ) : (
            <p>
              Assistants can use your Custom Trays. Reading mail and writing
              drafts are not set up here yet.
            </p>
          )}
        </>
      )}
      <ConnectionsContent controls={on} />
    </div>
  );
}

const Settings = () => <Panel on={useConnected()} />;
export const AssistantsSettings = () => stored(<Settings />);

/** Whether Google's page sent the person to this window, and what went wrong. */
function takeAsked() {
  const address = new URL(location.href);
  const { searchParams: asked } = address;
  if (asked.get("settings") !== "assistants") return;
  const trouble = asked.get("trouble");
  asked.delete("settings");
  asked.delete("trouble");
  history.replaceState(history.state, "", address);
  return { trouble: trouble ? wordsFor(trouble) : "" };
}
/** Says over the inbox that an assistant wants to send something. */
export const AssistantAsks = (props: { active: boolean }) =>
  stored(<Asks {...props} />);
function Asks({ active }: { active: boolean }) {
  const on = useConnected();
  const [came] = useState(takeAsked);
  const [open, setOpen] = useState(!!came);
  const [trouble, setTrouble] = useState(came?.trouble);
  const close = () => {
    setOpen(false);
    setTrouble("");
  };
  const waiting = on.state?.gmail?.requests ?? [];
  const [first] = waiting;
  useEffect(() => {
    if (!active) close();
  }, [active]);
  // The inbox makes room, so nothing at its lower edge is covered.
  const shown = active && !open && !!first;
  useEffect(() => {
    if (!shown) return;
    const { style } = document.documentElement;
    style.setProperty("--asks", "44px");
    return () => void style.removeProperty("--asks");
  }, [shown]);
  if (!active) return null;
  if (open)
    return (
      <Window
        title="Assistants"
        description="Mail that assistants ask to send, and what they may use"
        className="max-w-2xl"
        onClose={close}
      >
        <button
          type="button"
          aria-label="Close"
          onClick={close}
          className="icon-button absolute right-3 top-2 max-md:hidden"
        >
          <X size={17} />
        </button>
        <div className="pane-scroll min-h-0 overflow-y-auto px-5 pb-6 pt-3">
          {trouble && (
            <p role="alert" className="pb-3 text-sm text-destructive">
              {trouble}
            </p>
          )}
          <Panel on={on} />
        </div>
      </Window>
    );
  if (!first) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-popover pb-[env(safe-area-inset-bottom)] text-sm text-popover-foreground"
    >
      <button
        type="button"
        className="block h-[43px] w-full truncate px-4 text-link"
        onClick={() => setOpen(true)}
      >
        {waiting.length > 1
          ? `${waiting.length} mails from assistants wait for you`
          : `${first.name} asks to send a mail`}{" "}
        · Review
      </button>
    </div>
  );
}
