import { memo, useEffect, useState, useRef } from "react";
import type { Gmail } from "./client";
import type { Message } from "./message";
import { sender } from "./people";
import { listTime } from "@/lib/mail";
export const GmailActivity = memo(function GmailActivity({
  api,
  rows,
  address,
  open,
}: {
  api: Gmail;
  rows: Message[];
  address: string;
  open: (message: Message) => void;
}) {
  const cache = useRef(new Map<string, Promise<string | undefined>>());
  const [reports, setReports] = useState<Record<string, string>>({});
  const [error, setError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setError(false);
    async function load() {
      for (const row of rows.filter((m) => m.report).slice(0, 10)) {
        if (cancelled) return;
        try {
          const request = cache.current.get(row.id) ?? api.openReport(row.id);
          cache.current.set(row.id, request);
          const recipient = await request;
          if (!cancelled && recipient)
            setReports((old) => ({ ...old, [row.id]: recipient }));
        } catch {
          cache.current.delete(row.id);
          if (!cancelled) setError(true);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [api, rows]);
  const opens = rows.filter((m) => m.report && reports[m.id]);
  const incoming = rows.filter(
    (m) =>
      !m.report &&
      !m.labels.includes("SENT") &&
      !m.from.toLowerCase().includes(address.toLowerCase()),
  );
  const item = (m: Message) => (
    <button
      key={m.id}
      className="block w-full rounded px-2 py-2 text-left text-[13px] hover:bg-muted"
      onClick={() => open(m)}
    >
      <span className="flex gap-2">
        <strong className="flex-1 truncate">
          {reports[m.id] || sender(m)}
        </strong>
        <span className="text-muted-foreground">
          {listTime(new Date(m.date).toISOString())}
        </span>
      </span>
      <span className="block truncate text-muted-foreground">{m.subject}</span>
    </button>
  );
  return (
    <aside
      className="pane-scroll hidden w-[24vw] max-w-[340px] border-l p-4 lg:block"
      aria-label="Inbox activity"
    >
      <h2 className="label mb-2 px-2">Reported opens</h2>
      {opens.map(item)}
      <p className="px-2 text-[13px] text-muted-foreground">
        {error
          ? "Some reports couldn’t load."
          : opens.length
            ? "Reported by mail apps, not proof of reading."
            : "No open reports in loaded mail."}
      </p>
      <h2 className="label mt-5 mb-2 border-t px-2 pt-5">Recent senders</h2>
      {incoming.slice(0, 8).map(item)}
    </aside>
  );
});
