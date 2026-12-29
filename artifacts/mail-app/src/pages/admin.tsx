import { useEffect } from "react";
import { Link } from "wouter";
import { useGetAdmin, type AdminReport } from "@workspace/api-client-react";
import { useTheme } from "@/hooks/use-theme";
import NotFound from "./not-found";

/** 3900 → "1 h 5 min" */
function time(seconds: number) {
  const minutes = Math.round(seconds / 60);
  if (!minutes) return seconds ? "< 1 min" : "0 min";
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`]
    .filter(Boolean)
    .join(" ");
}
const when = (date: string, timeStyle?: "short") =>
  new Date(date).toLocaleString("en-US", { dateStyle: "medium", timeStyle });

/** Who uses the app, for the people named in ADMIN_EMAILS only. */
export default function Admin() {
  useTheme();
  useEffect(() => {
    document.title = "Admin · ShreeMail";
  }, []);
  const { data, error } = useGetAdmin();
  if (error?.status === 403) return <NotFound />;
  return (
    <main className="pane-scroll h-dvh px-5 py-5 md:px-10 md:py-9">
      <div className="mx-auto max-w-[1080px]">
        <Link
          href="/"
          className="text-link inline-flex min-h-11 items-center text-sm"
        >
          ← Back to inbox
        </Link>
        <h1 className="display mt-8 text-[32px] md:text-[44px]">Admin</h1>
        {data ? (
          <Report {...data} />
        ) : (
          <p role="status" className="mt-5">
            {error ? "Could not load. Refresh to try again." : "Loading…"}
          </p>
        )}
      </div>
    </main>
  );
}

function Report({
  people,
  joined,
  active,
  seconds,
  list,
  visits,
}: AdminReport) {
  return (
    <>
      <dl className="mt-7 grid grid-cols-2 border-y-2 border-foreground md:grid-cols-4">
        {[
          ["People", people],
          ["New in 7 days", joined],
          ["Active in 7 days", active],
          ["Time spent in 7 days", time(seconds)],
        ].map(([label, value]) => (
          <div
            key={label}
            className="border-b py-4 pr-4 [&:nth-last-child(-n+2)]:border-b-0 md:border-b-0"
          >
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-[28px] font-semibold leading-tight">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <Table
        title="People"
        empty="Nobody has signed in yet."
        columns={["Person", "Joined", "Last seen", "Visits", "7 days", "Total"]}
        rows={list.map((p) => [
          p.id,
          <Person key="person" {...p} />,
          when(p.joined),
          when(p.seen, "short"),
          p.visits,
          time(p.recent),
          time(p.seconds),
        ])}
      />
      <Table
        title="Latest visits"
        empty="No visits yet."
        columns={["Person", "Began", "Time spent"]}
        rows={visits.map((v) => [
          v.id,
          <Person key="person" {...v} />,
          when(v.began, "short"),
          time(v.seconds),
        ])}
      />
      <p className="mt-6 max-w-[66ch] text-sm leading-6 text-muted-foreground">
        Time counts while ShreeMail is on screen and was used in the last two
        minutes. A visit ends after half an hour without use. Somebody who
        deletes their account leaves this list.
      </p>
    </>
  );
}

const Person = ({ name, email }: { name: string; email: string }) => (
  <>
    <span className="block font-semibold">{name || email}</span>
    {name && <span className="text-muted-foreground">{email}</span>}
  </>
);

function Table({
  title,
  empty,
  columns,
  rows,
}: {
  title: string;
  empty: string;
  columns: string[];
  /** Each row starts with its key. */
  rows: React.ReactNode[][];
}) {
  const side = (i: number) => (i ? "text-right" : "text-left");
  return (
    <section className="mt-10">
      <h2 className="text-xl font-semibold">{title}</h2>
      {rows.length ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm leading-5 [&_td]:whitespace-nowrap [&_td]:border-t [&_td]:py-2.5 [&_th]:whitespace-nowrap [&_th]:pb-2 [&_th]:font-normal [&_th]:text-muted-foreground [&_tr>*+*]:pl-6">
            <thead>
              <tr>
                {columns.map((name, i) => (
                  <th key={name} className={side(i)}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map(([key, ...cells]) => (
                <tr key={String(key)}>
                  {cells.map((cell, i) => (
                    <td key={i} className={side(i)}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
