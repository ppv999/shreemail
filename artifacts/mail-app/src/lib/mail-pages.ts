import type {
  Email,
  GetMailPageParams,
  MailPage,
} from "@workspace/api-client-react";
import { belongs, patchSummary } from "./mail";

function rank(email: Email, view: GetMailPageParams["view"]) {
  const due = email.snoozedUntil ? Date.parse(email.snoozedUntil) : 0;
  return view === "inbox" ? due : view === "snoozed" ? -due : 0;
}

export function mergePage(
  previous: MailPage,
  page: MailPage,
  params: GetMailPageParams,
  append: boolean,
): MailPage {
  if (!page.rows.length && !page.removed.length)
    return {
      ...page,
      rows: previous.rows,
      sync: append ? previous.sync : page.sync,
    };
  const byId = new Map(previous.rows.map((row) => [row.id, row]));
  for (const id of page.removed) byId.delete(id);
  for (const row of page.rows) byId.set(row.id, row);
  const rows = [...byId.values()].sort(
    (a, b) =>
      rank(b, params.view) - rank(a, params.view) ||
      Date.parse(b.receivedAt) - Date.parse(a.receivedAt) ||
      b.id - a.id,
  );
  // An appended page hasn't checked the older snapshot for changes yet.
  return {
    ...page,
    rows,
    removed: [],
    sync: append ? previous.sync : page.sync,
  };
}

export function patchPage(
  page: MailPage,
  params: GetMailPageParams,
  before: Email,
  after: Email,
): MailPage {
  const at = page.rows.findIndex((e) => e.id === before.id);
  const present = at >= 0;
  const matches = (e: Email) =>
    (!params.senders || JSON.parse(params.senders).includes(e.fromEmail)) &&
    // Message text is immutable. A body-only match may be beyond the preview.
    (params.q && present ? e.folder !== "trash" : belongs(e, params));
  const keep = matches(after);
  const [priority, time, id] = page.cursor?.split(":").map(Number) ?? [];
  const delta =
    rank(after, params.view) - priority ||
    Date.parse(after.receivedAt) - time ||
    after.id - id;
  const include = keep && (!page.cursor || delta >= 0);
  const updated = {
    ...page,
    summary: patchSummary(page.summary, before, after),
    total: Math.max(0, page.total + Number(keep) - Number(matches(before))),
  };
  if (!present && !include) return updated;
  // The common read/star path never needs to re-sort the loaded prefix.
  if (
    present &&
    (!include || rank(page.rows[at], params.view) === rank(after, params.view))
  ) {
    const rows = page.rows.slice();
    if (include) rows[at] = after;
    else rows.splice(at, 1);
    return { ...updated, rows };
  }
  return mergePage(
    page,
    { ...updated, rows: include ? [after] : [], removed: [before.id] },
    params,
    false,
  );
}
