import { useActivity } from "@/hooks/use-mailbox";
import { memo, useEffect, useState, useMemo } from "react";
import { Keyboard, Eye } from "lucide-react";
import { formatDistanceStrict } from "date-fns";

import { correspondent } from "@/lib/mail";
import type { Email } from "@workspace/api-client-react";

type Visit = { id: number; at: number };
export function useVisits(id?: number, owner = "") {
  const visitsKey = "shreemail.visits:" + owner;
  const [visits, setVisits] = useState<Visit[]>(() => {
    try {
      const entries = JSON.parse(sessionStorage.getItem(visitsKey) || "[]");
      return Array.isArray(entries)
        ? entries.filter((v) => v && Number.isFinite(v.at))
        : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (id)
      setVisits((previous) =>
        [{ id, at: Date.now() }, ...previous.filter((v) => v.id !== id)].slice(
          0,
          30,
        ),
      );
  }, [id]);
  useEffect(() => {
    try {
      sessionStorage.setItem(visitsKey, JSON.stringify(visits));
    } catch {
      /* session history is optional */
    }
  }, [visits]);
  return visits;
}
const NONE: Email[] = [];

export const Activity = memo(function Activity({
  visits,
  anticipate,
  open,
  help,
  current,
}: {
  visits: Visit[];
  anticipate: (email?: Email) => void;
  open: (email: Email) => void;
  help: () => void;
  current?: Email;
}) {
  const address =
    current?.fromEmail === "you@inklavane.example"
      ? current.toEmail
      : current?.fromEmail;
  const { data, isError, dataUpdatedAt } = useActivity(
    address ?? "",
    visits.map((v) => v.id),
  );
  return (
    <aside
      aria-label="Mail details"
      className="hidden w-[24vw] max-w-[340px] shrink-0 flex-col border-l px-4 lg:flex"
    >
      <div className="pane-scroll min-h-0 flex-1">
        {current && (
          <section className="px-2 pb-5">
            <h2 className="label flex h-16 items-center">Contact</h2>
            <div className="mb-3 flex items-center gap-3">
              <span
                aria-hidden
                className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-[15px] font-bold text-foreground"
              >
                {correspondent(current)
                  .replace(/^To /, "")
                  .split(" ")
                  .slice(0, 2)
                  .map((n) => n[0])
                  .join("")
                  .toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-bold">
                  {correspondent(current)}
                </p>
                <p className="select-text break-all text-[13px] text-muted-foreground">
                  {address}
                </p>
              </div>
            </div>
          </section>
        )}
        <Recent
          mail={data?.rows ?? NONE}
          loading={!data && !isError}
          failed={isError}
          now={Math.max(dataUpdatedAt, visits[0]?.at ?? 0)}
          visits={visits}
          anticipate={anticipate}
          open={open}
        />
      </div>
      <footer className="flex items-center border-t py-2 pl-2 text-sm text-muted-foreground">
        <button
          className="flex h-9 w-full items-center justify-between pr-2 hover:text-foreground"
          title="Shortcuts (?)"
          data-testid="button-activity-help"
          onClick={help}
        >
          Keyboard shortcuts
          <Keyboard size={17} />
        </button>
      </footer>
    </aside>
  );
});

/** Independent of the cursor, so moving through mail leaves these lists alone. */
const Recent = memo(function Recent({
  mail,
  loading,
  failed,
  now,
  visits,
  anticipate,
  open,
}: {
  mail: Email[];
  loading: boolean;
  failed: boolean;
  /** Changes with each refresh, which keeps "2 minutes ago" honest. */
  now: number;
  visits: Visit[];
  anticipate: (email?: Email) => void;
  open: (email: Email) => void;
}) {
  const receipts = useMemo(
    () =>
      mail
        .filter((e) => e.confirmedAt)
        .sort(
          (a, b) => Date.parse(b.confirmedAt!) - Date.parse(a.confirmedAt!),
        ),
    [mail],
  );
  const recent = useMemo(
    () =>
      visits.flatMap((v) => {
        const email = mail.find((e) => e.id === v.id);
        return email ? [{ email, at: v.at }] : [];
      }),
    [visits, mail],
  );
  const incoming = useMemo(
    () =>
      mail
        .filter(
          (e) =>
            e.fromEmail !== "you@inklavane.example" &&
            e.folder !== "trash" &&
            e.folder !== "sent",
        )
        .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
        .slice(0, 6),
    [mail],
  );
  function item(email: Email, at?: number) {
    return (
      <button
        key={email.id}
        onPointerEnter={() => anticipate(email)}
        onPointerLeave={() => anticipate()}
        onFocus={() => anticipate(email)}
        onBlur={() => anticipate()}
        onClick={() => open(email)}
        className="block w-full rounded-[2px] px-2 py-2 text-left text-[13px] leading-snug transition-colors duration-75 hover:bg-muted"
      >
        <span className="flex items-baseline gap-2">
          <span className="truncate font-semibold">{correspondent(email)}</span>
          {at && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {now - at < 60000
                ? "Just now"
                : formatDistanceStrict(at, now, { addSuffix: true })}
            </span>
          )}
        </span>
        <span className="block truncate text-muted-foreground">
          {email.subject || "(no subject)"}
        </span>
      </button>
    );
  }
  return (
    <>
      <section className="border-t py-4">
        <h2 className="label mb-3 flex items-center gap-2 px-2">
          <Eye size={16} /> Recent opens
        </h2>
        {failed ? (
          <p>Could not load activity.</p>
        ) : receipts.length ? (
          receipts.map((e) => item(e, Date.parse(e.confirmedAt!)))
        ) : (
          !loading && (
            <p className="px-2 text-[13px] leading-relaxed text-muted-foreground">
              No open reports. Trial messages aren’t delivered.
            </p>
          )
        )}
      </section>
      <section className="border-t py-4">
        <h3 className="label mb-2 px-2">Recent senders</h3>
        {incoming.map((e) => item(e, Date.parse(e.receivedAt)))}
        {!incoming.length && !loading && (
          <p className="px-2 text-sm text-muted-foreground">
            No incoming mail.
          </p>
        )}
      </section>
      {!!recent.length && (
        <section className="border-t py-4">
          <h3 className="label mb-2 px-2">Viewed by you</h3>
          {recent.slice(0, 4).map(({ email, at }) => item(email, at))}
        </section>
      )}
    </>
  );
});
