import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import {
  changeGmail,
  getGmail,
  type GmailState,
} from "@workspace/api-client-react";
import { GmailAI } from "@/gmail/ai";
import {
  gmailClient,
  type Access,
  type Gmail,
  type Kept,
} from "@/gmail/client";
import GmailInbox from "@/gmail/inbox";
import { explain, linkKeys } from "@/gmail/link";
import { Mark } from "@/components/mail/bits";
import { Photo } from "@/components/photo";
import { Shell } from "@/components/shell";
import { useTheme } from "@/hooks/use-theme";
import { dropInbox, keepInbox, keptInbox } from "@/lib/kept";
import { forget, remember, remembered } from "@/lib/linked";
import { takeProblem } from "@/lib/problem";
import { isHere, leave } from "@/lib/session";
import { useStable } from "@/lib/stable";
import { isHeld } from "@/lib/unsent";

const choice = "shreemail.gmail.permission";
const signOut = () => leave();

/** Stays in place while the trial inbox is open, so nothing pending is lost. */
export default function GmailPage({
  owner,
  active,
}: {
  owner: string;
  active: boolean;
}) {
  const [state, setState] = useState<GmailState>();
  const [api, setApi] = useState<Gmail>();
  const [ended, setEnded] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const running = useRef<Gmail>(undefined);
  const alive = useRef(true);
  // Whose mail is on screen, also before the server has said so.
  const [address, setAddress] = useState("");
  const shown = useRef(address);
  // Another mailbox starts with a screen of its own.
  const [turn, setTurn] = useState(0);
  // Whether its list may be kept: not once the link has ended.
  const keeps = useRef(false);
  function show(next = "") {
    shown.current = next;
    setAddress(next);
  }

  function stop() {
    running.current?.close();
    running.current = undefined;
    setApi(undefined);
    setEnded(false);
  }
  function begin(link: Promise<GmailState>, access: Access, kept?: Kept) {
    running.current?.close();
    const next = gmailClient(
      linkKeys(link, learn),
      access,
      () => {
        if (running.current !== next) return;
        setEnded(true);
        keeps.current = false;
        dropInbox();
      },
      kept,
    );
    running.current = next;
    keeps.current = true;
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
      // The list kept here may be of a mailbox linked before this one.
      const other = !!shown.current && shown.current !== found.address;
      if (other) {
        dropInbox();
        // Something written in that mailbox must not go out from this one.
        if (isHeld()) {
          running.current?.close();
          setEnded(true);
          return;
        }
        setTurn((now) => now + 1);
      }
      show(found.address);
      if (other || running.current?.access !== access)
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
    const problem = takeProblem();
    if (problem) setNotice(problem);
    const last = remembered(owner);
    if (!last || last === "none" || problem) void check();
    // Linked last time: open the mailbox now and hear the details later.
    // The list explains a server that does not answer.
    else {
      const kept = keptInbox(owner);
      show(kept?.address);
      begin(getGmail(), last, kept);
    }
    // Google's page keeps this one waiting in memory. Coming back frees it.
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", back);
    // The last moment a browser promises before a page may be gone.
    const keep = () => {
      if (!document.hidden || !shown.current || !keeps.current) return;
      const linked = remembered(owner);
      if (!isHere(owner) || !linked || linked === "none") return;
      const inbox = running.current?.keep();
      if (inbox) keepInbox(owner, shown.current, inbox);
    };
    document.addEventListener("visibilitychange", keep);
    // Another tab unlinked this mailbox, perhaps to link another one.
    const unlinked = () => {
      const linked = remembered(owner);
      if (!linked || linked === "none") keeps.current = false;
    };
    window.addEventListener("storage", unlinked);
    return () => {
      alive.current = false;
      window.removeEventListener("pageshow", back);
      document.removeEventListener("visibilitychange", keep);
      window.removeEventListener("storage", unlinked);
      running.current?.close();
      running.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (active) document.title = "Gmail · ShreeMail";
  }, [active]);
  const disconnect = useStable(async () => {
    const left = await changeGmail({ action: "unlink" });
    remember(owner, left);
    stop();
    setState(left);
    setNotice(
      left.shared
        ? "Disconnected here. Someone else on ShreeMail linked this address too, and that link stays. To end all access, remove ShreeMail in your Google Account connections."
        : left.revoked === false
          ? "Disconnected here. Google did not confirm, so remove ShreeMail in your Google Account connections too."
          : "Google access revoked.",
    );
  });

  if (api)
    return (
      <GmailAI owner={owner} active={active && !ended}>
        <GmailInbox
          key={turn}
          api={api}
          active={active}
          expired={ended}
          address={address}
          close={() => {
            stop();
            void check();
          }}
          signOut={signOut}
          disconnect={disconnect}
        />
      </GmailAI>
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
          // What it knew is out of date when the person comes back.
          forget();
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
    "Read, send, reply, save drafts, archive, trash, star and change read status.",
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
      <aside className="night relative isolate flex min-h-[250px] flex-col justify-between overflow-hidden p-5 md:sticky md:top-0 md:h-dvh md:p-9">
        <Photo
          name="hundreds"
          tall="(min-width: 768px)"
          className="-z-10 object-right"
        />
        <Link
          href="/inbox"
          data-testid="link-welcome"
          className="inline-flex min-h-11 items-center gap-2.5 self-start"
        >
          <Mark className="size-9" />
          <span className="display text-[17px]">ShreeMail</span>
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
          className="text-link inline-flex min-h-11 items-center gap-2 text-sm font-medium"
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
        <Link
          className="text-link mt-2 inline-flex min-h-11 items-center text-sm"
          href="/notices"
        >
          How ShreeMail handles your data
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
          <strong>Advanced</strong>, then <strong>Go to ShreeMail</strong>. On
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
          ShreeMail keeps an encrypted key to your mailbox until you disconnect.
          Your messages go straight from Gmail to this browser. They aren’t
          stored on ShreeMail’s server or copied to the trial inbox, and go to
          AI only when you ask for it. This browser keeps the top of your inbox
          list until you sign out, so it opens at once.
        </p>
      </div>
    </main>
  );
}
