import { useEffect, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { deleteAccount, useGetAccount } from "@workspace/api-client-react";
import { useTheme } from "@/hooks/use-theme";
import { forgetTrial, leave, start, usePerson } from "@/lib/session";
import { useHeld } from "@/lib/unsent";

export default function AccountPage() {
  useTheme();
  useEffect(() => {
    document.title = "Your account · ShreeMail";
  }, []);
  const owner = usePerson();
  const { data, isError } = useGetAccount();
  const held = useHeld();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(job: () => Promise<void>, failed: string) {
    setBusy(true);
    setError("");
    try {
      await job();
    } catch {
      setBusy(false);
      setError(failed);
    }
  }
  const out = (everywhere: boolean) =>
    run(() => leave(everywhere), "Sign out failed. Please try again.");
  const off = busy || held;
  return (
    <main className="pane-scroll h-dvh px-5 py-5 md:px-10 md:py-9">
      <div className="mx-auto max-w-[640px]">
        <Link
          href="/"
          className="text-link inline-flex min-h-11 items-center text-sm"
        >
          ← Back to inbox
        </Link>
        <h1 className="display mt-8 text-[32px] md:text-[44px]">
          Your account
        </h1>
        <p role="status" className="mt-5 min-h-12 leading-6">
          {data ? (
            <>
              <strong>{data.name || data.email}</strong>
              <br />
              <span className="text-muted-foreground">
                {data.name && data.email + ". "}
                Here since{" "}
                {new Date(data.joined).toLocaleDateString("en-US", {
                  dateStyle: "long",
                })}
                .
              </span>
            </>
          ) : (
            isError && "Could not load your account. Refresh to try again."
          )}
        </p>
        {data?.admin && (
          <Row
            title="Admin"
            text="Who uses ShreeMail, how many people there are and how much time they spend."
          >
            <Link href="/admin" className="btn-line">
              Open admin
            </Link>
          </Row>
        )}
        <Row
          title="Sign out"
          text="Your mailbox stays linked, so signing in again opens it at once."
        >
          <button
            className="btn-line"
            disabled={off}
            onClick={() => out(false)}
          >
            Sign out
          </button>
          <button className="btn-line" disabled={off} onClick={() => out(true)}>
            Sign out on all devices
          </button>
        </Row>
        <Row
          title="Delete account"
          text="Removes everything ShreeMail keeps for you: your account, the Gmail link, trial inbox, drafts, settings, AI keys and connected assistants. Your mail at Google stays as it is."
        >
          <button
            className="btn-line"
            disabled={off}
            onClick={() => {
              if (
                window.confirm(
                  "Delete your ShreeMail account and everything kept for it? This cannot be undone.",
                )
              )
                void run(async () => {
                  await deleteAccount();
                  forgetTrial(owner!);
                  start();
                }, "Could not delete the account. Please try again.");
            }}
          >
            Delete account
          </button>
        </Row>
        {held && (
          <p className="mt-5 text-sm text-muted-foreground">
            A message is still unsent. Send or discard it first.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-5 text-sm font-semibold">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}

function Row({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <section className="mt-6 border-t pt-5">
      <h2 className="label">{title}</h2>
      <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{text}</p>
      <div className="mt-4 flex flex-wrap gap-3">{children}</div>
    </section>
  );
}
