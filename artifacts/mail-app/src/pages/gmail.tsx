import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  ShieldCheck,
} from "lucide-react";
import { authorize, prepare, publicClientId } from "@/gmail/authorization";
import { gmailClient, scopeFor, type Access, type Gmail } from "@/gmail/client";
import GmailInbox from "@/gmail/inbox";
import { useTheme } from "@/hooks/use-theme";
import { Mark } from "@/components/mail/bits";

type Session = { api: Gmail; address: string; revoke: () => Promise<void> };
const choice = "swift.gmail.permission";
export default function GmailSetup() {
  const [theme, setTheme] = useTheme();
  const [access, setAccess] = useState<Access>(() => {
    try {
      return localStorage.getItem(choice) === "modify" ? "modify" : "readonly";
    } catch {
      return "readonly";
    }
  });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const [session, setSession] = useState<Session>();
  const [expired, setExpired] = useState(false);
  const active = useRef<Gmail | null>(null);
  const timer = useRef<number>(undefined);
  const alive = useRef(true);
  const configured = !!publicClientId();
  const origin = location.origin;
  function end(reason: string) {
    window.clearTimeout(timer.current);
    active.current?.close();
    active.current = null;
    setExpired(false);
    setSession(undefined);
    setNotice(reason);
    setBusy(false);
  }
  useEffect(() => {
    document.title = "Gmail · Swift Mail";
    alive.current = true;
    if (configured)
      prepare()
        .then(() => setReady(true))
        .catch(() =>
          setNotice(
            "Google sign-in could not load. Check your connection and reload.",
          ),
        );
    const hide = () => end("Session closed. Reconnect to continue.");
    window.addEventListener("pagehide", hide);
    return () => {
      alive.current = false;
      window.removeEventListener("pagehide", hide);
      window.clearTimeout(timer.current);
      active.current?.close();
    };
  }, [configured]);
  async function connect() {
    if (!configured || !ready || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const grant = await authorize(access);
      if (!alive.current) return;
      const expire = () => {
        active.current?.close();
        active.current = null;
        setExpired(true);
        setNotice("Session expired. Reconnect to continue.");
      };
      const api = gmailClient(grant.token, access, expire);
      active.current = api;
      timer.current = window.setTimeout(
        expire,
        Math.max(1, grant.seconds - 30) * 1000,
      );
      const profile = await api.profile();
      if (active.current === api)
        setSession({
          api,
          address: profile.emailAddress,
          revoke: grant.revoke,
        });
    } catch (e) {
      if (alive.current)
        end(e instanceof Error ? e.message : "Could not connect.");
    } finally {
      setBusy(false);
    }
  }
  if (session)
    return (
      <GmailInbox
        theme={theme}
        onTheme={setTheme}
        {...session}
        expired={expired}
        close={() => end("Signed out of this tab.")}
        disconnect={async () => {
          await session.revoke();
          end("Google access revoked.");
        }}
      />
    );
  const modes = [
    [
      "readonly",
      "Read only",
      "Read and search messages without changing them.",
    ],
    [
      "modify",
      "Manage mail",
      "Read, send, reply, archive, star and change read status.",
    ],
  ] as const;
  return (
    <main className="pane-scroll h-dvh bg-background md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="ink relative isolate flex min-h-[250px] flex-col justify-between overflow-hidden p-5 md:sticky md:top-0 md:h-dvh md:p-9">
        <img
          alt=""
          src={`${import.meta.env.BASE_URL}images/swift-feather.jpg`}
          className="absolute inset-0 -z-10 size-full object-cover opacity-75"
        />
        <Link
          href="/"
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
          Use your own Google Cloud project to connect one Gmail account.
        </p>
        <section className="mt-8 border-y-2 border-foreground py-5">
          <div className="flex items-center gap-2.5 font-bold">
            <span className="size-2.5 rounded-full border-2 border-foreground" />
            {configured ? "Not connected" : "Setup required"}
          </div>
          <p className="mt-2 text-sm leading-6">
            {configured
              ? "Choose your access level, then continue to Google to review permissions."
              : "No Google client ID is configured. You can prepare your settings now without granting access to your email."}
          </p>
        </section>
        <Link className="text-link mt-4 inline-block text-sm" href="/notices">How Swift Mail handles your data</Link>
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
                    setNotice(
                      "Preference saved on this device. No permissions granted.",
                    );
                  } catch {
                    setNotice("Preference applies only to this tab.");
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
        <details
          open={!configured}
          className="mb-6 mt-2 border-y py-4 text-sm leading-6"
        >
          <summary className="cursor-pointer text-[15px] font-semibold">
            Google Cloud setup
          </summary>
          <ol className="mt-3 list-decimal space-y-3 pl-5">
            <li>
              Enable the{" "}
              <a
                className="text-link font-medium"
                target="_blank"
                rel="noreferrer"
                href="https://console.cloud.google.com/apis/library/gmail.googleapis.com"
              >
                Gmail API <ExternalLink className="inline" size={13} />
              </a>{" "}
              in your own project.
            </li>
            <li>
              In Google Auth Platform, select your audience and add the test
              account if required. Request this restricted scope:
              <code className="block break-all text-xs text-primary">
                {scopeFor(access)}
              </code>
            </li>
            <li>
              For a Web application client, use this authorized JavaScript
              origin when testing here:
              <div className="mt-2 flex items-center gap-2 rounded-[2px] bg-muted px-3 py-2">
                <code className="min-w-0 flex-1 break-all text-xs">
                  {origin}
                </code>
                <button
                  aria-label="Copy origin"
                  className="icon-button shrink-0"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(origin);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 2000);
                    } catch {
                      setNotice("Select and copy the origin manually.");
                    }
                  }}
                >
                  {copied ? <Check size={17} /> : <Copy size={17} />}
                </button>
              </div>
            </li>
            <li>
              Have the app owner set the public web client ID in Swift Mail and
              reload. Never enter a Google password or client secret here.
            </li>
          </ol>
        </details>
        <button
          className="btn w-full !min-h-[52px]"
          disabled={!ready || busy || !configured}
          onClick={connect}
        >
          {busy ? "Connecting…" : "Continue with Google"}
        </button>
        <p role="status" className="mt-3 text-sm font-medium">
          {notice}
        </p>
        <p className="mt-4 flex gap-2 text-sm leading-5 text-muted-foreground">
          <ShieldCheck className="shrink-0" size={18} />
          Gmail data stays in this tab’s memory. It isn’t copied to the trial
          mailbox or sent to AI. Reloading ends the session.
        </p>
      </div>
    </main>
  );
}
