// The screens for linking a mailbox. They have a file of their own, because
// most visits open an inbox that is linked already.
import { useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import type { GmailState } from "@workspace/api-client-react";
import { Mark } from "@/components/mail/bits";
import { Window } from "@/components/mail/overlays";
import { Photo } from "@/components/photo";
import { useTheme } from "@/hooks/use-theme";
import { useHeld } from "@/lib/unsent";
import type { Access } from "./client";

const choice = "shreemail.gmail.permission";
const modes = [
  ["readonly", "Read only", "Read and search messages without changing them."],
  [
    "modify",
    "Manage mail",
    "Read, send, reply, save drafts, archive, trash, star and change read status.",
  ],
] as const;
/** What the person lets ShreeMail do, as they chose it last. */
function useAccess() {
  const [access, setAccess] = useState<Access>(() => {
    try {
      return localStorage.getItem(choice) === "modify" ? "modify" : "readonly";
    } catch {
      return "readonly";
    }
  });
  return [
    access,
    (next: Access) => {
      setAccess(next);
      try {
        localStorage.setItem(choice, next);
      } catch {
        /* It still applies to this link. */
      }
    },
  ] as const;
}
/** The question which access to give, and what Google's page will say. */
function AccessChoice({
  access,
  choose,
  busy,
}: {
  access: Access;
  choose: (access: Access) => void;
  busy: boolean;
}) {
  return (
    <>
      <fieldset disabled={busy}>
        <legend className="label mb-2">Gmail access</legend>
        {modes.map(([id, title, description]) => (
          <label
            key={id}
            className="flex cursor-pointer items-start gap-3.5 border-t px-1 py-3.5 font-semibold transition-colors duration-75 hover:bg-muted"
          >
            <input
              type="radio"
              name="permission"
              className="mt-0.5 size-4 shrink-0 accent-foreground"
              checked={access === id}
              onChange={() => choose(id)}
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
        <strong>Advanced</strong>, then <strong>Go to ShreeMail</strong>. On the
        next page, tick the Gmail box.
      </p>
    </>
  );
}

export function AddMailbox({
  notice,
  busy,
  onLink,
  onClose,
}: {
  notice: string;
  busy: boolean;
  onLink: (access: Access) => void;
  onClose: () => void;
}) {
  const [access, choose] = useAccess();
  // Google's page takes the place of this one, and of what is unsent.
  const held = useHeld();
  return (
    <Window
      title="Add an inbox"
      description="Link another Gmail account"
      onClose={onClose}
      className="max-w-md"
    >
      <div className="pane-scroll p-5">
        <p className="mb-5 text-sm leading-6">
          On Google’s page, choose the account you want to add. It gets a tab of
          its own.
        </p>
        <AccessChoice access={access} choose={choose} busy={busy} />
        <button
          className="btn w-full"
          disabled={busy || held}
          onClick={() => onLink(access)}
        >
          {busy ? "Opening Google…" : "Continue with Google"}
        </button>
        <p role="status" className="mt-3 text-sm font-medium">
          {held
            ? "A message is still unsent. Send or discard it first."
            : notice}
        </p>
      </div>
    </Window>
  );
}

export function Setup({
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
  const [access, choose] = useAccess();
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
        <div className="mt-7">
          <AccessChoice access={access} choose={choose} busy={busy} />
        </div>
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
