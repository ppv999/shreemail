import { useEffect } from "react";
import { Link } from "wouter";
import { Mark } from "@/components/mail/bits";
export default function Notices() {
  useEffect(() => {
    document.title = "Trial terms and privacy · Swift Mail";
  }, []);
  return (
    <main className="pane-scroll h-dvh px-6 py-10">
      <article className="mx-auto max-w-[66ch] space-y-5 text-base leading-relaxed [&_a]:underline [&_a]:underline-offset-4 [&_h2]:pt-3 [&_h2]:font-semibold">
        <Link href="/" className="inline-flex items-center gap-2 font-semibold">
          <Mark className="size-6" />
          Swift Mail
        </Link>
        <h1 className="text-3xl font-semibold tracking-tight">
          Trial terms and privacy
        </h1>
        <p>
          The public demo uses five fictional messages. Changes reset when you
          leave. The private trial inbox requires an account and saves changes.
          Neither delivers email to recipients. Use your own account and do not
          enter confidential, client or third-party personal information. Do not
          automate abuse, impersonate others or circumvent usage limits.
        </p>
        <h2>Accounts and sample data</h2>
        <p>
          Clerk handles sign-in, account details and session cookies. Swift Mail
          uses your account ID to keep your trial separate, store messages and
          changes in PostgreSQL, and enforce usage limits. The service runs on
          Render. Technical logs record request paths and status codes.
        </p>
        <p>
          Send saves a copy to Sent in your trial inbox. Trash is not permanent
          deletion. To remove your trial messages, choose Settings → Reset trial
          inbox. This restores the starter messages and does not remove your
          login, usage counters, provider records or backups. Reset your trial
          before removing your login through Manage account. Saved drafts remain
          in your account until sent, discarded or reset. Use Save draft or Back
          to save edits before leaving. Disconnect AI keys separately before
          removing your login. Browser storage holds display settings, VIP
          contacts, recent message IDs and whether you linked Gmail. Clear site
          data on shared devices.
        </p>
        <h2>Undo Send</h2>
        <p>
          For sends you start in the composer, Swift Mail holds each message in
          this tab for 10 seconds. Select Undo to stop the send and edit the
          message. Stay in the inbox until the countdown finishes: leaving the
          page cancels pending timers. Once sending starts, Swift Mail cannot
          recall the message. Trial messages only go to Sent.
        </p>
        <h2>Connected assistants</h2>
        <p>
          Connecting an MCP client gives it access to selected trial data,
          including mail and drafts. Its own data policies apply. Access lasts
          15 minutes or renews for up to 30 days if you allow it. Revoke it in
          Settings → Connected assistants before removing your account. Revoking
          does not erase copies already shared. VIPs, personal snippets and
          reading preferences sync to your account. We keep assistant action
          names, client type, status and times for up to 30 days, not message
          content in the activity log.
        </p>
        <p>
          Review the recipient and full text before approving an assistant send.
          Approved messages go to trial Sent only, after a 10-second server hold
          that continues if you leave this page. Cancel in the inbox or via the
          assistant. Trash and draft discard also require your approval. Reset
          clears pending requests but does not revoke connections.
        </p>
        <h2>Writing assistance</h2>
        <p>
          Optional AI uses Swift Mail’s own OpenAI key where the app has one, or
          your encrypted API key for OpenAI or Anthropic. For your own key, your
          provider bills you, including for connection tests. Requests can
          include message subjects, bodies, quoted text, draft content and
          instructions. Ask Inbox includes up to six matching excerpts with
          addresses. Automatic drafts share eligible trial messages while your
          inbox is visible only if you opt in. Check all results. Nothing is
          sent automatically. Limits are six requests per minute and 30 daily,
          including up to three automatic attempts. Swift Mail’s own key also
          stops at 500 daily for everybody together. Failed requests may count.
          Disconnect in Settings → AI to delete a key.
        </p>
        <h2>Gmail access is separate from the trial</h2>
        <p>
          The demo and trial do not connect to your Gmail account. If you link
          Gmail, Google asks for your permission first. Swift Mail then stores
          your address and an encrypted key from Google, and gives your browser
          keys that last an hour. The browser reads and searches messages at
          Google directly. Manage mode also permits sending and changing message
          labels and read status. Messages stay in this tab’s memory. They are
          not stored by Swift Mail, copied to your trial inbox or sent to the AI
          writer.
        </p>
        <p>
          The link lasts until you end it. Disconnect in Gmail deletes the
          stored key and asks Google to end access. Do this before removing your
          login. You can also use{" "}
          <a href="https://myaccount.google.com/connections">
            Google Account connections
          </a>
          . Formatted messages are shown as text and links. Their pictures are
          not loaded, so opening a message does not notify its sender.
        </p>
        <p>
          Reported opens come from notifications already in the mailbox, not
          tracking pixels or confirmation requests. They do not prove that a
          person read the message.
        </p>
        <h2>Attribution</h2>
        <p>
          Swift Mail is independent. Gmail and Google are trademarks of Google
          LLC. Google does not sponsor or endorse Swift Mail. Bird illustrations
          were generated with AI.
        </p>
        <p>
          Fonts:{" "}
          <a href={`${import.meta.env.BASE_URL}fonts/archivo-OFL.txt`}>
            Archivo
          </a>{" "}
          and{" "}
          <a href={`${import.meta.env.BASE_URL}fonts/newsreader-OFL.txt`}>
            Newsreader
          </a>{" "}
          under the SIL Open Font License. Icons:{" "}
          <a href="https://lucide.dev/license">Lucide</a>.{" "}
          {import.meta.env.PROD && (
            <a href={`${import.meta.env.BASE_URL}third-party-notices.txt`}>
              Third-party software notices
            </a>
          )}
        </p>
        <nav className="flex gap-6 border-t py-5">
          <Link href="/demo">Try demo</Link>
          <Link href="/inbox">Trial inbox</Link>
          <Link href="/">Home</Link>
        </nav>
      </article>
    </main>
  );
}
