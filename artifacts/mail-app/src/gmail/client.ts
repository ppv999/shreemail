// This adapter never calls ShreeMail's sample or AI endpoints.
import {
  decodeBase64Url,
  outgoing,
  preview,
  readMessage,
  reportedOpen,
  type Attachment,
  type DraftResource,
  type Item,
  type Message,
  type Outgoing,
} from "./message.ts";
import { named, people } from "./people.ts";
import type { Body } from "./readable.ts";

export type Access = "readonly" | "modify";
/** Gives a key that works now. It is asked again with a key Gmail refused. */
export type Keys = (refused?: string) => string | Promise<string>;
/** Google ended the link, so no new key will come. */
export class LinkEnded extends Error {}
/** No answer, or Gmail was too busy. The same request may work later. */
export class NotNow extends Error {}

type Page = { messages?: { id: string }[]; nextPageToken?: string };
type DraftRef = { id: string; message: { id: string; threadId?: string } };
type DraftPage = { drafts?: DraftRef[]; nextPageToken?: string };
type ThreadResource = { id: string; messages?: Item[] };
type Relabelled = { message: { id: string }; labelIds: string[] };
type Changes = {
  history?: {
    labelsAdded?: Relabelled[];
    labelsRemoved?: Relabelled[];
    messagesDeleted?: { message: { id: string } }[];
  }[];
  historyId: string;
  nextPageToken?: string;
};
type Answer = { status: number; data?: unknown };
/** Labels to put on a message and to take off it. */
type Change = { add?: string[]; remove?: string[] };
const changed = (labels: string[], { add = [], remove = [] }: Change) =>
  labels
    .filter((label) => !remove.includes(label))
    .concat(add.filter((label) => !labels.includes(label)));

/** The top of the inbox, and where Gmail's history stood when it was so. */
export type Kept = { history: string; rows: Message[] };
const site = "https://gmail.googleapis.com";
const mailbox = "/gmail/v1/users/me/";
// Ask only for what is shown. Whole headers are often larger than the message.
const headers =
  "?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Reply-To&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Content-Type&fields=id,threadId,labelIds,snippet,internalDate,payload/headers";
const threadHeaders =
  "?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Reply-To&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Content-Type&fields=id,messages(id,threadId,labelIds,snippet,internalDate,payload/headers)";
const content =
  "?format=full&fields=payload(mimeType,filename,headers,body,parts)";
const changes =
  "historyId,nextPageToken,history(id,labelsAdded(labelIds,message/id),labelsRemoved(labelIds,message/id),messagesDeleted(message/id))";
const message = (id: string) => `messages/${encodeURIComponent(id)}`;
const draftPath = (id: string) => `drafts/${encodeURIComponent(id)}`;
// Gmail allows a person 6,000 units a minute, and these are its prices
// (https://developers.google.com/workspace/gmail/api/reference/quota).
export const price = {
  profile: 1,
  history: 2,
  list: 5,
  draftList: 5,
  modify: 5,
  untrash: 5,
  draftCreate: 10,
  draftDelete: 10,
  draftUpdate: 15,
  headers: 20,
  attachment: 20,
  trash: 20,
  thread: 40,
  content: 60,
  draftGet: 60,
  send: 100,
} as const;
// The rest is kept for what the person asks for.
const guesses = 3500;
const limited = "Gmail limit reached. Wait a minute before retrying.";
const failed =
  "Gmail could not complete the request. Check permissions and try again.";
const unreached = "Could not reach Gmail. Check your connection and try again.";

/** Splits Gmail's combined answer. Its parts are numbered as they were asked. */
function parts(type: string | null, text: string) {
  const mark = /boundary="?([^";]+)/i.exec(type ?? "")?.[1];
  const answers: Answer[] = [];
  if (mark)
    for (const part of text.split("--" + mark).slice(1, -1)) {
      const found =
        /^content-id:\s*<response-(\d+)>[^]*?^HTTP\/\S+ (\d{3})[^]*?\r?\n\r?\n([^]*)$/im.exec(
          part,
        );
      if (!found) continue;
      const answer: Answer = { status: Number(found[2]) };
      try {
        answer.data = JSON.parse(found[3]);
      } catch {
        // An error without details, or an answer that was cut short.
        if (answer.status === 200) answer.status = 502;
      }
      answers[Number(found[1])] = answer;
    }
  return answers;
}
/** Too much at once. Gmail says so with either status. */
const busy = ({ status, data }: Answer) =>
  status === 429 ||
  (status === 403 && /rate ?limit/i.test(JSON.stringify(data) ?? ""));
const passing = (answer: Answer) => busy(answer) || answer.status >= 500;

export function gmailClient(
  key: string | Keys,
  access: Access,
  expired: () => void,
  kept?: Kept,
) {
  const abort = new AbortController();
  const keys: Keys =
    typeof key === "function"
      ? key
      : (refused) => {
          if (refused !== undefined) throw new LinkEnded("Session expired.");
          return key;
        };
  // The same bounded, session-only LRU contains in-flight promises and ready bodies.
  const cache = new Map<
    string,
    {
      request: Promise<Body>;
      text?: Body;
      files?: Attachment[];
      wanted: boolean;
    }
  >();
  // The first page of recent folders and searches, in memory only. `at` is 0
  // once something may have changed: still good to show while asking again.
  const pages = new Map<
    string,
    // `kept` rows are from the last visit: Gmail has not listed them since.
    { rows: Message[]; next?: string; at: number; kept?: boolean }
  >();
  // Headers never change, so each is fetched once. Labels follow Gmail's history.
  const known = new Map<string, Message>();
  // Loaded conversation threads, cleared when lists change or tab closes.
  const threads = new Map<
    string,
    { version: number; request: Promise<Message[]>; messages?: Message[] }
  >();
  // Messages with changes on their way: the labels Gmail has for them, and
  // what was done here since, in order.
  const writes = new Map<
    string,
    { labels?: string[]; changes: Set<Change>; last: Promise<unknown> }
  >();
  const spent: { at: number; units: number }[] = [];
  let history = kept?.history ?? "";
  // Labels kept from last time count only once Gmail said what changed since.
  let unsure = !!kept;
  // What people call themselves in mail that was here, by address.
  const names = new Map<string, string>();
  function learn(row: Message) {
    for (const header of [row.from, row.to, row.cc])
      for (const one of people(header)) {
        const address = one.address.toLowerCase();
        // Their own word counts more than what others wrote.
        if (named(one) && (header === row.from || !names.has(address)))
          names.set(address, one.name);
      }
  }
  // The inbox as last asked for: without what the trays beside it show.
  let inbox = "in:inbox";
  for (const row of kept?.rows ?? []) {
    known.set(row.id, row);
    learn(row);
  }
  if (kept) pages.set("in:inbox", { rows: kept.rows, at: 0, kept: true });
  let catching: Promise<boolean | "all"> | undefined;
  // Changed here since Gmail was last asked what changed. Its answer may be
  // older than these, so it doesn't get to undo them.
  let edited = new Set<string>();
  let version = 0;
  function invalidateLists() {
    version++;
    for (const page of pages.values()) page.at = 0;
  }
  function spend(units: number) {
    const now = Date.now();
    while (spent[0]?.at < now - 60_000) spent.shift();
    if (units) spent.push({ at: now, units });
    return spent.reduce((sum, { units }) => sum + units, 0);
  }
  function open() {
    if (abort.signal.aborted) throw Error("Session closed.");
  }
  function pause(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      if (abort.signal.aborted || signal?.aborted) {
        reject(Error(abort.signal.aborted ? "Session closed." : "Request canceled."));
        return;
      }
      const stop = () => {
        clearTimeout(timer);
        abort.signal.removeEventListener("abort", stop);
        signal?.removeEventListener("abort", stop);
        reject(Error(abort.signal.aborted ? "Session closed." : "Request canceled."));
      };
      const timer = setTimeout(() => {
        abort.signal.removeEventListener("abort", stop);
        signal?.removeEventListener("abort", stop);
        resolve();
      }, ms);
      abort.signal.addEventListener("abort", stop, { once: true });
      signal?.addEventListener("abort", stop, { once: true });
    });
  }

  function combinedSignal(signal?: AbortSignal): {
    signal: AbortSignal;
    cleanup: () => void;
  } {
    if (!signal) return { signal: abort.signal, cleanup: () => {} };
    const merged = new AbortController();
    const forward = () => merged.abort();
    if (abort.signal.aborted || signal.aborted) {
      merged.abort();
      return { signal: merged.signal, cleanup: () => {} };
    }
    abort.signal.addEventListener("abort", forward, { once: true });
    signal.addEventListener("abort", forward, { once: true });
    return {
      signal: merged.signal,
      cleanup: () => {
        abort.signal.removeEventListener("abort", forward);
        signal.removeEventListener("abort", forward);
      },
    };
  }

  /** One request, repeated once with a new key when Gmail refuses the first. */
  async function call<T>(
    path: string,
    init: RequestInit,
    receive: (response: Response) => Promise<T>,
    refused: (result: T) => boolean = () => false,
    signal?: AbortSignal,
  ): Promise<T> {
    let used: string | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      open();
      if (signal?.aborted) throw Error("Request canceled.");
      const { signal: reqSignal, cleanup } = combinedSignal(signal);
      try {
        used = await keys(used);
        open();
        if (signal?.aborted) throw Error("Request canceled.");
        const response = await fetch(site + path, {
          ...init,
          signal: reqSignal,
          redirect: "error",
          cache: "no-store",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          headers: { ...init.headers, Authorization: `Bearer ${used}` },
        });
        if (response.status === 401) continue;
        const result = await receive(response);
        if (!refused(result)) return result;
      } catch (error) {
        open();
        if (signal?.aborted) throw Error("Request canceled.");
        if (error instanceof LinkEnded) break;
        // What a browser throws when a request gets no answer.
        throw error instanceof TypeError ? new NotNow(unreached) : error;
      } finally {
        cleanup();
      }
    }
    expired();
    throw Error("Session expired.");
  }
  /**
   * Several reads in one request. Browsers ask Google's permission before each
   * new address, so one fixed address also saves a round trip for every read.
   * Null marks a message that no longer exists. `arrived` gets what is there
   * so far when Gmail held some of the answers back.
   */
  async function get<T>(
    paths: string[],
    units: number,
    wanted = () => true,
    arrived?: (results: (T | null | undefined)[]) => void,
    signal?: AbortSignal,
  ) {
    const results: (T | null)[] = [];
    let left = paths.map((path, place) => ({ path, place }));
    for (const wait of [300, 1000, 2000, 4000, 8000, 0]) {
      if (signal?.aborted) throw Error("Request canceled.");
      spend(units * left.length);
      const answers = await call(
        "/batch/gmail/v1",
        {
          method: "POST",
          headers: { "Content-Type": "multipart/mixed; boundary=shreemail" },
          body:
            left
              .map(
                ({ path }, i) =>
                  `--shreemail\r\nContent-Type: application/http\r\nContent-ID: <${i}>\r\n\r\nGET ${mailbox}${path}\r\n\r\n`,
              )
              .join("") + "--shreemail--\r\n",
        },
        async (response) => {
          const text = await response.text();
          return response.ok
            ? parts(response.headers.get("content-type"), text)
            : left.map((): Answer => ({ status: response.status, data: text }));
        },
        (found) => found.some((answer) => answer?.status === 401),
        signal,
      );
      let problem = "";
      left = left.filter(({ place }, i) => {
        const answer = answers[i] ?? { status: 502 };
        if (answer.status === 200) results[place] = answer.data as T;
        else if (answer.status === 404) results[place] = null;
        else if (!passing(answer)) throw Error(failed);
        else problem = busy(answer) ? limited : problem || failed;
        return passing(answer);
      });
      arrived?.(results);
      if (!left.length) return results;
      // Repeating a guess would only take room from what the person asks for.
      if (!wait || !wanted()) throw new NotNow(problem);
      await pause(wait + Math.random() * 200, signal);
    }
    return results;
  }
  async function request<T = Item>(
    method: "POST" | "PUT" | "DELETE",
    path: string,
    data: object | undefined,
    units: number,
    again = 0,
  ): Promise<T> {
    if (access !== "modify") throw Error("Read-only connection.");
    for (let wait = 1000; ; wait *= 2) {
      spend(units);
      const answer = await call<Answer>(
        mailbox + path,
        {
          method,
          // A change made just before the page closes still arrives.
          keepalive: again > 0,
          ...(data !== undefined
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data),
              }
            : {}),
        },
        async (response) => ({
          status: response.status,
          data:
            response.status === 204
              ? undefined
              : await response.json().catch(() => undefined),
        }),
      );
      if (answer.status === 200 || answer.status === 204)
        return answer.data as T;
      if (!again-- || !passing(answer))
        throw Error(busy(answer) ? limited : failed);
      await pause(wait + Math.random() * 200);
    }
  }
  const post = <T = Item>(path: string, data: object, units: number, again = 0) =>
    request<T>("POST", path, data, units, again);

  function keep(row: Message) {
    const knownAttachments =
      row.hasAttachments || (cache.get(row.id)?.files?.length ?? 0) > 0;
    const stored =
      knownAttachments && !row.hasAttachments
        ? { ...row, hasAttachments: true }
        : row;
    if (!known.delete(row.id)) learn(row);
    if (known.size >= 5000) known.delete(known.keys().next().value!);
    known.set(row.id, stored);
    return stored;
  }
  const current = (row: Message) => known.get(row.id) ?? row;
  function show(id: string, labels: string[]) {
    const row = known.get(id);
    // An unchanged row stays the same one, so it isn't drawn again.
    if (row && labels.join() !== row.labels.join())
      known.set(id, { ...row, labels });
  }
  const relabel = (id: string, change: Change) =>
    show(id, changed(known.get(id)?.labels ?? [], change));
  async function catchUp() {
    if (!history) {
      const [profile] = await get<Changes>(["profile"], price.profile);
      history = profile?.historyId ?? "";
      return false;
    }
    edited = new Set(writes.keys());
    let news = false,
      token = "";
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({
        startHistoryId: history,
        maxResults: "500",
        fields: changes,
        ...(token ? { pageToken: token } : {}),
      });
      const [found] = await get<Changes>(["history?" + query], price.history);
      if (!found) break;
      for (const record of found.history ?? []) {
        news = true;
        for (const { message } of record.messagesDeleted ?? [])
          known.delete(message.id);
        for (const { message, labelIds } of record.labelsAdded ?? [])
          if (!edited.has(message.id)) relabel(message.id, { add: labelIds });
        for (const { message, labelIds } of record.labelsRemoved ?? [])
          if (!edited.has(message.id))
            relabel(message.id, { remove: labelIds });
      }
      token = found.nextPageToken ?? "";
      if (token) continue;
      history = found.historyId;
      if (news) invalidateLists();
      return news;
    }
    // Away too long to catch up change by change: read everything again.
    history = "";
    known.clear();
    pages.clear();
    invalidateLists();
    return "all";
  }

  function forgetDraft(draftId?: string, messageId?: string) {
    if (messageId) {
      known.delete(messageId);
      cache.delete(messageId);
    }
    if (draftId) {
      for (const [id, row] of known) {
        if (row.draftId === draftId) {
          known.delete(id);
          cache.delete(id);
        }
      }
    }
    pages.delete("in:drafts");
    invalidateLists();
  }

  function mutateLabels(
    id: string,
    change: Change,
    write: (record: (done: Item | undefined, partial?: Change) => void) => Promise<Item>,
    row?: Message,
  ) {
    if (access !== "modify")
      return Promise.reject(Error("Read-only connection."));
    if (row && !known.has(id)) keep(row);
    const line = writes.get(id) ?? {
      labels: known.get(id)?.labels,
      changes: new Set(),
      last: Promise.resolve(),
    };
    writes.set(id, line);
    line.changes.add(change);
    relabel(id, change);
    edited.add(id);
    invalidateLists();
    const record = (done: Item | undefined, partial?: Change) => {
      if (done?.labelIds) line.labels = done.labelIds;
      else if (partial && line.labels)
        line.labels = changed(line.labels, partial);
    };
    // One change after another for each message, so the last one stays last.
    const job = line.last
      .then(
        () => write(record),
        () => write(record),
      )
      .then(
        (done) => {
          line.changes.delete(change);
          if (done?.labelIds) {
            line.labels = done.labelIds;
            show(id, [...line.changes].reduce(changed, line.labels));
          } else if (line.labels) {
            line.labels = changed(line.labels, change);
          }
          return done;
        },
        (error) => {
          // Back to what Gmail has, with what was done here since on top.
          line.changes.delete(change);
          if (line.labels)
            show(id, [...line.changes].reduce(changed, line.labels));
          throw error;
        },
      )
      .finally(() => {
        invalidateLists();
        if (line.last === job) writes.delete(id);
      });
    line.last = job;
    return job;
  }

  return {
    access,
    invalidateLists,
    current,
    close() {
      abort.abort();
      cache.clear();
      known.clear();
      pages.clear();
      threads.clear();
    },
    /** Whether a guess can be made without slowing what the person asks for. */
    room: () => spend(0) < guesses,
    /** Already-known headers matching a local filter, newest first. */
    knownMatching(predicate: (row: Message) => boolean) {
      const out: Message[] = [];
      for (const row of known.values()) {
        if (predicate(row)) out.push(row);
      }
      return out.sort((a, b) => b.date - a.date);
    },
    /** A folder or search as last returned by Gmail, to show while it is asked again. */
    recall(q: string) {
      const page = pages.get(q);
      return page && { rows: page.rows, next: page.next, unsure: !!page.kept };
    },
    /** What to keep of the inbox for next time, once Gmail has answered. */
    keep(): Kept | undefined {
      const page = pages.get(inbox);
      if (!page || page.kept || !history) return;
      return {
        history,
        // A change still on its way may fail, so its message is read anew.
        rows: page.rows
          .map(current)
          .filter((row) => row.labels.includes("INBOX") && !writes.has(row.id)),
      };
    },
    /** Whether a folder was read since anything last changed. */
    fresh: (q: string) => !!pages.get(q)?.at,
    /**
     * Learns what changed in Gmail, and says whether anything did. "all" means
     * that nothing read before counts any more.
     */
    sync() {
      return (catching ??= catchUp().finally(() => (catching = undefined)));
    },
    async list(
      q: string,
      pageToken = "",
      onBatch?: (batch: Message[]) => void,
      isCurrent = () => true,
      signal?: AbortSignal,
      /** This is the Inbox itself, and not a tray or a search. */
      home = false,
    ) {
      const start = version;
      if (home && q !== inbox) {
        // The list kept from last time was for other trays than these.
        if (pages.get(inbox)?.kept) pages.delete(inbox);
        inbox = q;
      }
      const cached = pages.get(q);
      if (!pageToken && cached && Date.now() - cached.at < 15000) {
        const rows = cached.rows.map(current);
        if (isCurrent()) onBatch?.(rows);
        return { rows, next: cached.next };
      }
      const size = pageToken
        ? 50
        : Math.min(
            50,
            Math.max(30, Math.ceil(globalThis.innerHeight / 36) + 8),
          );
      const isDrafts = q === "in:drafts";
      // Asked beside the list, so it costs no time. A failure is told below.
      const news = unsure ? this.sync() : undefined;
      news?.catch(() => {});
      const query = new URLSearchParams({ maxResults: String(size || 30) });
      if (!isDrafts) {
        query.set("q", q);
        if (/\bin:(trash|spam|anywhere)\b/i.test(q))
          query.set("includeSpamTrash", "true");
      }
      if (pageToken) query.set("pageToken", pageToken);
      // Know where Gmail's history stands before reading any labels.
      const listPath = (isDrafts ? "drafts?" : "messages?") + query;
      const [page, profile] = await get<Page & DraftPage & Partial<Changes>>(
        [listPath, ...(history ? [] : ["profile"])],
        isDrafts ? price.draftList : price.list,
        isCurrent,
        undefined,
        signal,
      );
      if (news) {
        await news;
        // Away too long: start from where Gmail stands now, as without a list.
        if (!history) {
          const [now] = await get<Changes>(["profile"], price.profile);
          history ||= now?.historyId ?? "";
        }
        unsure = false;
      }
      history ||= profile?.historyId ?? "";
      const draftIds = new Map<string, string>();
      const ids = isDrafts
        ? (page?.drafts ?? []).map((d) => {
            draftIds.set(d.message.id, d.id);
            return d.message.id;
          })
        : (page?.messages ?? []).map((m) => m.id);
      const found: (Message | null | undefined)[] = ids.map((id) => {
        if (isDrafts) return undefined;
        return known.get(id);
      });
      let emitted = 0;
      const emit = () => {
        let end = emitted;
        while (found[end] !== undefined) end++;
        const batch = found.slice(emitted, end).filter((m) => !!m);
        emitted = end;
        if (batch.length && isCurrent()) onBatch?.(batch);
      };
      emit();
      const missing = ids.flatMap((id, place) =>
        found[place] ? [] : [{ id, place }],
      );
      const load = async (some: typeof missing) => {
        if (!some.length || !isCurrent()) return;
        await get<Item>(
          some.map(({ id }) => message(id) + headers),
          price.headers,
          isCurrent,
          (items) => {
            some.forEach(({ id, place }, i) => {
              const item = items[i];
              if (item !== undefined && found[place] === undefined)
                found[place] =
                  item && keep(preview(item, draftIds.get(id)));
            });
            emit();
          },
          signal,
        );
      };
      // Two requests side by side, so the top rows never wait for the last ones.
      const half = Math.ceil(ids.length / 2);
      await Promise.all([
        load(missing.filter(({ place }) => place < half)),
        load(missing.filter(({ place }) => place >= half)),
      ]);
      open();
      const rows = found.filter((m) => !!m);
      const next = page?.nextPageToken;
      if (!pageToken && isCurrent()) {
        pages.delete(q);
        // The inbox stays, however much is searched for.
        if (pages.size >= 8)
          pages.delete([...pages.keys()].find((key) => key !== inbox)!);
        pages.set(q, { rows, next, at: start === version ? Date.now() : 0 });
      }
      return { rows, next };
    },
    /** What somebody with this address is called, if any mail here says so. */
    nameOf: (address: string) => names.get(address.toLowerCase()),
    /**
     * The newest few messages for each of these searches. Lists on screen and
     * what is remembered of them stay as they are.
     */
    async find(searches: string[], count: number, signal?: AbortSignal) {
      // Labels count only once it is known where Gmail's history stands.
      if (!history) {
        const [now] = await get<Changes>(["profile"], price.profile);
        history ||= now?.historyId ?? "";
      }
      const wanted = () => !signal?.aborted;
      const lists = await get<Page>(
        searches.map(
          (q) =>
            "messages?" +
            new URLSearchParams({ maxResults: String(count), q }),
        ),
        price.list,
        wanted,
        undefined,
        signal,
      );
      const ids = lists.map((list) => (list?.messages ?? []).map((m) => m.id));
      const missing = [...new Set(ids.flat())].filter((id) => !known.has(id));
      if (missing.length)
        for (const item of await get<Item>(
          missing.map((id) => message(id) + headers),
          price.headers,
          wanted,
          undefined,
          signal,
        ))
          // One that came another way meanwhile is newer than this.
          if (item && !known.has(item.id)) keep(preview(item));
      open();
      return ids.map((some) => some.flatMap((id) => known.get(id) ?? []));
    },
    async openReport(id: string) {
      const [report] = await get<Item>(
        [message(id) + "?format=full"],
        price.content,
      );
      return reportedOpen(report?.payload);
    },
    peek(id: string) {
      return cache.get(id)?.text;
    },
    attachments(id: string) {
      return cache.get(id)?.files ?? [];
    },
    has(id: string) {
      return cache.has(id);
    },
    /** The text of a message. `guess` is for one the person may open next. */
    read(id: string, guess = false) {
      const entry = cache.get(id);
      if (entry) {
        cache.delete(id);
        cache.set(id, entry);
        entry.wanted ||= !guess;
        return entry.request;
      }
      const reading = { wanted: !guess } as {
        request: Promise<Body>;
        text?: Body;
        files?: Attachment[];
        wanted: boolean;
      };
      reading.request = get<Item>(
        [message(id) + content],
        price.content,
        () => reading.wanted,
      )
        .then(([m]) => {
          if (!m) throw Error("This message is no longer in Gmail.");
          const { body: parsed, files } = readMessage(m.payload);
          reading.files = files;
          const row = known.get(id);
          if (row && files.length > 0 && !row.hasAttachments)
            known.set(id, { ...row, hasAttachments: true });
          return (reading.text = parsed);
        })
        .catch((error) => {
          if (cache.get(id) === reading) cache.delete(id);
          throw error;
        });
      if (!abort.signal.aborted) {
        if (cache.size >= 200) cache.delete(cache.keys().next().value!);
        cache.set(id, reading);
      }
      return reading.request;
    },
    /** Fetches one attachment from Gmail on demand (never before a click). */
    async attachment(id: string, file: Pick<Attachment, "id" | "data">) {
      if (!file.id && file.data !== undefined)
        return decodeBase64Url(file.data);
      if (!file.id) throw Error("Attachment cannot be downloaded.");
      const path = `${message(id)}/attachments/${encodeURIComponent(file.id)}`;
      for (const wait of [300, 1000, 2000, 0]) {
        spend(price.attachment);
        const answer = await call<Answer>(
          mailbox + path,
          { method: "GET" },
          async (response) => ({
            status: response.status,
            data: await response.json().catch(() => undefined),
          }),
        );
        if (answer.status === 200) {
          const data = (answer.data as { data?: string } | undefined)?.data;
          if (typeof data !== "string") throw Error(failed);
          return decodeBase64Url(data);
        }
        if (answer.status === 404)
          throw Error("This attachment is no longer in Gmail.");
        if (!passing(answer)) throw Error(failed);
        if (!wait) throw new NotNow(busy(answer) ? limited : failed);
        await pause(wait + Math.random() * 200);
      }
      throw new NotNow(failed);
    },
    /**
     * Shown at once and undone if Gmail refuses. `row` is the message as it is
     * on screen, which may be older than what is kept here.
     */
    labels(
      id: string,
      addLabelIds: string[],
      removeLabelIds: string[],
      row?: Message,
    ) {
      return mutateLabels(
        id,
        { add: addLabelIds, remove: removeLabelIds },
        () =>
          post(
            message(id) + "/modify",
            { addLabelIds, removeLabelIds },
            price.modify,
            3,
          ),
        row,
      );
    },
    trash(id: string, row?: Message) {
      return mutateLabels(
        id,
        { add: ["TRASH"], remove: ["INBOX"] },
        () => post(message(id) + "/trash", {}, price.trash, 3),
        row,
      );
    },
    untrash(id: string, row?: Message, restoreInbox = false) {
      return mutateLabels(
        id,
        { add: restoreInbox ? ["INBOX"] : [], remove: ["TRASH"] },
        async (record) => {
          const done = await post(
            message(id) + "/untrash",
            {},
            price.untrash,
            3,
          );
          if (!restoreInbox || done?.labelIds?.includes("INBOX")) return done;
          record(done, { remove: ["TRASH"] });
          return post(
            message(id) + "/modify",
            { addLabelIds: ["INBOX"], removeLabelIds: [] },
            price.modify,
            3,
          );
        },
        row,
      );
    },
    async send(message: Outgoing) {
      const sent = await post("messages/send", outgoing(message), price.send);
      invalidateLists();
      return sent;
    },
    async getDraft(draftId: string) {
      // Asked for beside the draft, so that nobody waits for it.
      const reader = import("./saved-draft.ts");
      reader.catch(() => {});
      const [found] = await get<DraftResource>(
        [draftPath(draftId) + "?format=full"],
        price.draftGet,
      );
      if (!found?.message) throw Error("This draft is no longer in Gmail.");
      const { readDraft } = await reader.catch(() => {
        throw Error("This draft did not open. Reload the page and try again.");
      });
      return readDraft(found);
    },
    async findDraftId(messageId: string): Promise<string | undefined> {
      const existing = known.get(messageId)?.draftId;
      if (existing) return existing;
      const [page] = await get<DraftPage>(
        ["drafts?maxResults=100"],
        price.draftList,
      );
      const draftId = page?.drafts?.find((d) => d.message.id === messageId)?.id;
      // Known from now on, so that it is forgotten with its draft.
      const row = known.get(messageId);
      if (row && draftId) known.set(messageId, { ...row, draftId });
      return draftId;
    },
    async createDraft(message: Outgoing) {
      const created = await post<DraftResource>(
        "drafts",
        { message: outgoing(message, true) },
        price.draftCreate,
      );
      forgetDraft(created.id, created.message?.id);
      return {
        draftId: created.id,
        messageId: created.message?.id ?? "",
        threadId: created.message?.threadId ?? "",
      };
    },
    async updateDraft(draftId: string, message: Outgoing) {
      const updated = await request<DraftResource>(
        "PUT",
        draftPath(draftId),
        { id: draftId, message: outgoing(message, true) },
        price.draftUpdate,
      );
      forgetDraft(draftId, updated.message?.id);
      return {
        draftId: updated.id,
        messageId: updated.message?.id ?? "",
        threadId: updated.message?.threadId ?? "",
      };
    },
    async deleteDraft(draftId: string, messageId?: string) {
      await request<void>(
        "DELETE",
        draftPath(draftId),
        undefined,
        price.draftDelete,
      );
      forgetDraft(draftId, messageId);
    },
    async sendDraft(draftId: string, message: Outgoing) {
      const sent = await post(
        "drafts/send",
        { id: draftId, message: outgoing(message) },
        price.send,
      );
      forgetDraft(draftId);
      return sent;
    },
    peekThread(threadId: string) {
      const entry = threads.get(threadId);
      return entry?.messages?.map(current);
    },
    thread(threadId: string) {
      const cached = threads.get(threadId);
      if (cached && cached.version === version) return cached.request;
      const entry = { version } as {
        version: number;
        request: Promise<Message[]>;
        messages?: Message[];
      };
      entry.request = get<ThreadResource>(
        [`threads/${encodeURIComponent(threadId)}${threadHeaders}`],
        price.thread,
      )
        .then(([found]) => {
          if (!found) return (entry.messages = []);
          const msgs = (found.messages ?? [])
            .map((item) => {
              const parsed = preview(item);
              const existing = known.get(parsed.id);
              if (existing && writes.has(parsed.id)) return existing;
              return keep(
                existing?.draftId
                  ? { ...parsed, draftId: existing.draftId }
                  : parsed,
              );
            })
            .sort((a, b) => a.date - b.date);
          return (entry.messages = msgs);
        })
        .catch((error) => {
          if (threads.get(threadId) === entry) threads.delete(threadId);
          throw error;
        });
      if (!abort.signal.aborted) {
        if (threads.size >= 100) threads.delete(threads.keys().next().value!);
        threads.set(threadId, entry);
      }
      return entry.request;
    },
  };
}
export type Gmail = ReturnType<typeof gmailClient>;
