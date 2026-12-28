import { useEffect, useRef, useState } from "react";
import { useClerk } from "@clerk/react";
import { Link } from "wouter";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import {
  changeGmail,
  getGmail,
  type GmailState,
} from "@workspace/api-client-react";
import { gmailClient, type Access, type Gmail } from "@/gmail/client";
import GmailInbox from "@/gmail/inbox";
import { explain, linkKeys } from "@/gmail/link";
import { Mark } from "@/components/mail/bits";
import { Shell } from "@/components/shell";
import { useTheme } from "@/hooks/use-theme";
import { remember, remembered } from "@/lib/linked";
import { useStable } from "@/lib/stable";
import { isHeld } from "@/lib/unsent";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const choice = "swift.gmail.permission";

/** Stays in place while the trial inbox is open, so nothing pending is lost. */
export default function GmailPage({
  owner,
  active,
}: {
  owner: string;
  active: boolean;
}) {
  const { signOut } = useClerk();
  const [state, setState] = useState<GmailState>();
  const [api, setApi] = useState<Gmail>();
  const [ended, setEnded] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef<Gmail>(undefined);
  const alive = useRef(true);

  function stop() {
    running.current?.close();
    running.current = undefined;
    setApi(undefined);
    setEnded(false);
  }
  function begin(link: Promise<GmailState>, access: Access) {
    running.current?.close();
    const next = gmailClient(linkKeys(link, learn), access, () => {
      if (running.current === next) setEnded(true);
    });
    running.current = next;
    setEnded(false);
    setApi(next);
  }
  /** Opens the mailbox, or the page for linking one. */
  function learn(found: GmailState) {
    if (!alive.current) return;
    remember(owner, found);
    setState(found);
    const access = found.access ?? "readonly";
    if (found.linked) {
      if (running.current?.access !== access)
        begin(Promise.resolve(found), access);
    }
    // Whatever is written stays on screen, to be copied.
    else if (isHeld()) setEnded(true);
    else stop();
  }
  async function check() {
    try {
      learn(await getGmail());
    } catch (error) {
      if (alive.current) setNotice(explain(error));
    }
  }
  useEffect(() => {
    alive.current = true;
    const result = new URLSearchParams(location.search).get("link");
    if (result) history.replaceState(null, "", basePath + "/gmail");
    if (result === "finish")
      changeGmail({ action: "finish" })
        .then(learn)
        .catch((error) => {
          setNotice(explain(error));
          void check();
        });
    else {
      if (result === "expired")
        setNotice("That took longer than ten minutes. Start again.");
      if (result === "cancelled")
        setNotice("Google did not share a mailbox. Nothing was linked.");
      const last = remembered(owner);
      if (!last || last === "none" || result) void check();
      // Linked last time: open the mailbox now and hear the details later.
      // The list explains a server that does not answer.
      else begin(getGmail(), last);
    }
    // Google's page keeps this one waiting in memory. Coming back frees it.
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", back);
    return () => {
      alive.current = false;
      window.removeEventListener("pageshow", back);
      running.current?.close();
      running.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (active) document.title = "Gmail · Swift Mail";
  }, [active]);
  const leave = useStable(async () => {
    await signOut({ redirectUrl: basePath || "/" });
  });
  const disconnect = useStable(async () => {
    const left = await changeGmail({ action: "unlink" });
    remember(owner, left);
    stop();
    setState(left);
    setNotice(
      left.shared
        ? "Disconnected here. Someone else on Swift Mail linked this address too, and that link stays. To end all access, remove Swift Mail in your Google Account connections."
        : left.revoked === false
          ? "Disconnected here. Google did not confirm, so remove Swift Mail in your Google Account connections too."
          : "Google access revoked.",
    );
  });

  if (api)
    return (
      <GmailInbox
        api={api}
        active={active}
        expired={ended}
        address={state?.address ?? ""}
        close={() => {
          stop();
          void check();
        }}
        signOut={leave}
        disconnect={disconnect}
      />
    );
  if (!active) return null;
  if (!state && !notice && remembered(owner) !== "none")
    return <Shell label="Opening Gmail…" />;
  return (
    <Setup
      state={state}
      notice={notice}
      busy={busy}
      onLink={async (access) => {
        setBusy(true);
        setNotice("");
        try {
          const { url } = await changeGmail({ action: "start", access });
          location.assign(url!);
        } catch (error) {
          setNotice(explain(error));
          setBusy(false);
        }
      }}
    />
  );
}

const modes = [
  ["readonly", "Read only", "Read and search messages without changing them."],
  [
    "modify",
    "Manage mail",
    "Read, send, reply, archive, star and change read status.",
  ],
] as const;

function Setup({
  state,
  notice,
  busy,
  onLink,
}: {
  state?: GmailState;
  notice: string;
  busy: boolean;
  onLink: (access: Access) => void;
}) {
  useTheme();
  const [access, setAccess] = useState<Access>(() => {
    try {
      return localStorage.getItem(choice) === "modify" ? "modify" : "readonly";
    } catch {
      return "readonly";
    }
  });
  const off = state && !state.available;
  return (
    <main className="pane-scroll h-dvh bg-background md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="ink relative isolate flex min-h-[250px] flex-col justify-between overflow-hidden p-5 md:sticky md:top-0 md:h-dvh md:p-9">
        <img
          alt=""
          src={`${import.meta.env.BASE_URL}images/swift-feather.jpg`}
          className="absolute inset-0 -z-10 size-full object-cover opacity-75"
        />
        <Link
          href="/inbox"
          data-testid="link-welcome"
          className="flex items-center gap-2.5 self-start"
        >
          <Mark className="h-5 w-7" />
          <span className="display text-[17px]">Swift Mail</span>
        </Link>
        <h1 className="display text-[15vw] md:text-[7.4vw]">
          Add
          <br />
          Gmail.
        </h1>
      </aside>
      <div className="w-full max-w-[680px] px-5 pb-14 pt-6 md:px-12 md:pt-9">
        <Link
          href="/inbox"
          data-testid="link-sample-inbox"
          className="text-link inline-flex items-center gap-2 text-sm font-medium"
        >
          <ArrowLeft size={16} />
          Trial inbox
        </Link>
        <p className="prose-mail mt-8 max-w-[38ch] !text-[23px] !leading-[1.35]">
          Link your Gmail account to read, search and answer your mail here.
        </p>
        <section className="mt-8 border-y-2 border-foreground py-5">
          <div className="flex items-center gap-2.5 font-bold">
            <span className="size-2.5 rounded-full border-2 border-foreground" />
            {off
              ? "Not switched on yet"
              : state?.address
                ? "Link ended"
                : "Not connected"}
          </div>
          <p className="mt-2 text-sm leading-6">
            {off
              ? "The owner of this app still has to add its Google details."
              : state?.address
                ? `Google no longer accepts the link to ${state.address}. Continue with Google to link it again.`
                : "Choose your access level, then continue to Google to review permissions."}
          </p>
        </section>
        <Link className="text-link mt-4 inline-block text-sm" href="/notices">
          How Swift Mail handles your data
        </Link>
        <fieldset disabled={busy} className="mt-7">
          <legend className="label mb-2">Gmail access</legend>
          {modes.map(([id, title, description]) => (
            <label
              key={id}
              className="flex cursor-pointer items-start gap-3.5 border-t px-1 py-3.5 font-semibold transition-colors duration-75 hover:bg-muted"
            >
              <input
                type="radio"
                name="permission"
                className="mt-0.5 size-4 accent-foreground"
                checked={access === id}
                onChange={() => {
                  setAccess(id);
                  try {
                    localStorage.setItem(choice, id);
                  } catch {
                    /* It still applies to this link. */
                  }
                }}
              />
              <div>
                {title}
                <p className="mt-0.5 text-sm font-normal text-muted-foreground">
                  {description}
                </p>
              </div>
            </label>
          ))}
        </fieldset>
        <p className="mb-6 border-y py-4 text-sm leading-6">
          Google may say it hasn’t verified this app. To go on, choose{" "}
          <strong>Advanced</strong>, then <strong>Go to Swift Mail</strong>. On
          the next page, tick the Gmail box.
        </p>
        <button
          className="btn w-full !min-h-[52px]"
          disabled={busy || off}
          onClick={() => onLink(access)}
        >
          {busy ? "Opening Google…" : "Continue with Google"}
        </button>
        <p role="status" className="mt-3 text-sm font-medium">
          {notice}
        </p>
        <p className="mt-4 flex gap-2 text-sm leading-5 text-muted-foreground">
          <ShieldCheck className="shrink-0" size={18} />
          Swift Mail keeps an encrypted key to your mailbox until you
          disconnect. Your messages go straight from Gmail to this browser. They
          aren’t stored by Swift Mail, copied to the trial inbox or sent to AI.
        </p>
      </div>
    </main>
  );
}
