// This adapter never calls ShreeMail's sample or AI endpoints.
import { linked, readable, size, type Body } from "./readable.ts";

export type Access = "readonly" | "modify";
/** Gives a key that works now. It is asked again with a key Gmail refused. */
export type Keys = (refused?: string) => string | Promise<string>;
/** Google ended the link, so no new key will come. */
export class LinkEnded extends Error {}
/** No answer, or Gmail was too busy. The same request may work later. */
export class NotNow extends Error {}

type Header = { name: string; value: string };
type Part = {
  mimeType?: string;
  filename?: string;
  headers?: Header[];
  body?: { data?: string };
  parts?: Part[];
};
type Item = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: Part;
};
type Page = { messages?: { id: string }[]; nextPageToken?: string };
type Relabelled = { message: { id: string }; labelIds: string[] };
type Changes = {
  history?: { labelsAdded?: Relabelled[]; labelsRemoved?: Relabelled[] }[];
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

export type Message = ReturnType<typeof preview>;
function preview(m: Item) {
  // A sender can make these as long as they like. One line of half a million
  // letters would keep the browser busy for as long as the list shows it.
  const header = (key: string) => {
    const found = m.payload?.headers?.find((h) => h.name.toLowerCase() === key);
    const text = found?.value ?? "";
    return text.length > 2000 ? text.slice(0, 2000) + "…" : text;
  };
  return {
    id: m.id,
    thread: m.threadId,
    from: header("from"),
    to: header("to"),
    reply: header("reply-to") || header("from"),
    report:
      /multipart\/report\b.*report-type\s*=\s*"?disposition-notification\b/i.test(
        header("content-type"),
      ),
    reference: header("message-id"),
    subject: header("subject"),
    snippet: (m.snippet ?? "").replace(
      /&(?:#39|quot|lt|gt|amp);/g,
      (found) => escapes[found],
    ),
    labels: m.labelIds ?? [],
    date: Number(m.internalDate) || 0,
  };
}
function decode(data: string) {
  const binary = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
// Gmail escapes the preview line for use in a web page. React does that itself.
const escapes: Record<string, string> = {
  "&#39;": "'",
  "&quot;": '"',
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};
function texts(part: Part | undefined, type: string): string {
  if (!part || part.filename) return "";
  if (part.mimeType === type && part.body?.data) return decode(part.body.data);
  return (
    part.parts
      ?.map((p) => texts(p, type))
      .filter(Boolean)
      .join("\n") ?? ""
  );
}
// Formatted mail is read for its text and links only. Its pictures, which
// would tell the sender it was opened, are never requested.
function body(part?: Part): Body {
  const plain = texts(part, "text/plain");
  // Newsletters often put "View this in your browser" where the text should be.
  const html = plain.trim().length < 400 ? texts(part, "text/html") : "";
  const full = html ? readable(html) : "";
  return size(full) > 3 * plain.trim().length ? full : linked(plain);
}
// Parse a received RFC 8098 report, never infer an open from UNREAD or from a reply.
export function reportedOpen(part?: Part) {
  const data = part?.parts?.find(
    (p) => p.mimeType?.toLowerCase() === "message/disposition-notification",
  )?.body?.data;
  if (!data || data.length > 65536) return;
  const fields = decode(data).replace(/\r?\n[ \t]+/g, " ");
  if (
    !/^Disposition:[ \t]*(?:automatic|manual)-action\/MDN-sent-(?:automatically|manually);[ \t]*displayed(?:[ \t]*$|\/)/im.test(
      fields,
    )
  )
    return;
  return /^Final-Recipient:[ \t]*rfc822;[ \t]*([^@\s<>;]+@[^@\s<>;]+)[ \t]*$/im.exec(
    fields,
  )?.[1];
}
function encode(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
export function outgoing(
  to: string,
  subject: string,
  text: string,
  reply?: Message,
) {
  if (
    !/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(to) ||
    /[\r\n]/.test(subject) ||
    !text.trim()
  )
    throw Error("Check the recipient, subject and message.");
  const headers = [
    `To: ${to}`,
    `Subject: ${
      Array.from(subject)
        .join("")
        .match(/.{1,12}/gu)
        ?.map((s) => `=?UTF-8?B?${encode(s)}?=`)
        .join("\r\n ") ?? ""
    }`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  if (reply && /^<[^<>\s]+>$/.test(reply.reference))
    headers.push(
      `In-Reply-To: ${reply.reference}`,
      `References: ${reply.reference}`,
    );
  const mime =
    headers.join("\r\n") +
    "\r\n\r\n" +
    encode(text)
      .match(/.{1,76}/g)
      ?.join("\r\n");
  return {
    raw: encode(mime)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, ""),
    threadId: reply?.thread,
  };
}

const site = "https://gmail.googleapis.com";
const mailbox = "/gmail/v1/users/me/";
// Ask only for what is shown. Whole headers are often larger than the message.
const headers =
  "?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Reply-To&metadataHeaders=Message-ID&metadataHeaders=Content-Type&fields=id,threadId,labelIds,snippet,internalDate,payload/headers";
const content =
  "?format=full&fields=payload(mimeType,filename,body/data,parts)";
const changes =
  "historyId,nextPageToken,history(id,labelsAdded(labelIds,message/id),labelsRemoved(labelIds,message/id))";
const message = (id: string) => `messages/${encodeURIComponent(id)}`;
// Gmail allows a person 6,000 units a minute, and these are its prices.
const price = {
  profile: 1,
  history: 2,
  list: 5,
  modify: 5,
  headers: 20,
  content: 60,
  send: 100,
};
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
    { request: Promise<Body>; text?: Body; wanted: boolean }
  >();
  // The first page of recent folders and searches, in memory only. `at` is 0
  // once something may have changed: still good to show while asking again.
  const pages = new Map<
    string,
    { rows: Message[]; next?: string; at: number }
  >();
  // Headers never change, so each is fetched once. Labels follow Gmail's history.
  const known = new Map<string, Message>();
  // Messages with changes on their way: the labels Gmail has for them, and
  // what was done here since, in order.
  const writes = new Map<
    string,
    { labels?: string[]; changes: Set<Change>; last: Promise<unknown> }
  >();
  const spent: { at: number; units: number }[] = [];
  let history = "";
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
  function pause(ms: number) {
    return new Promise<void>((resolve, reject) => {
      const stop = () => {
        clearTimeout(timer);
        reject(Error("Session closed."));
      };
      const timer = setTimeout(() => {
        abort.signal.removeEventListener("abort", stop);
        resolve();
      }, ms);
      abort.signal.addEventListener("abort", stop, { once: true });
    });
  }

  /** One request, repeated once with a new key when Gmail refuses the first. */
  async function call<T>(
    path: string,
    init: RequestInit,
    receive: (response: Response) => Promise<T>,
    refused: (result: T) => boolean = () => false,
  ): Promise<T> {
    let used: string | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      open();
      try {
        used = await keys(used);
        open();
        const response = await fetch(site + path, {
          ...init,
          signal: abort.signal,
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
        if (error instanceof LinkEnded) break;
        // What a browser throws when a request gets no answer.
        throw error instanceof TypeError ? new NotNow(unreached) : error;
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
  ) {
    const results: (T | null)[] = [];
    let left = paths.map((path, place) => ({ path, place }));
    for (const wait of [300, 1000, 2000, 4000, 8000, 0]) {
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
      await pause(wait + Math.random() * 200);
    }
    return results;
  }
  async function post(path: string, data: object, units: number, again = 0) {
    if (access !== "modify") throw Error("Read-only connection.");
    for (let wait = 1000; ; wait *= 2) {
      spend(units);
      const answer = await call<Answer>(
        mailbox + path,
        {
          method: "POST",
          // A change made just before the page closes still arrives.
          keepalive: again > 0,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
        async (response) => ({
          status: response.status,
          data: await response.json().catch(() => undefined),
        }),
      );
      if (answer.status === 200) return answer.data as Item;
      if (!again-- || !passing(answer))
        throw Error(busy(answer) ? limited : failed);
      await pause(wait + Math.random() * 200);
    }
  }

  function keep(row: Message) {
    known.delete(row.id);
    if (known.size >= 5000) known.delete(known.keys().next().value!);
    known.set(row.id, row);
    return row;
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

  return {
    access,
    invalidateLists,
    current,
    close() {
      abort.abort();
      cache.clear();
      known.clear();
      pages.clear();
    },
    /** Whether a guess can be made without slowing what the person asks for. */
    room: () => spend(0) < guesses,
    /** A folder or search as last seen, to show while it is asked again. */
    recall(q: string) {
      const page = pages.get(q);
      return page && { rows: page.rows.map(current), next: page.next };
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
    ) {
      const start = version;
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
      const query = new URLSearchParams({ maxResults: String(size || 30), q });
      if (/\bin:(trash|spam|anywhere)\b/i.test(q))
        query.set("includeSpamTrash", "true");
      if (pageToken) query.set("pageToken", pageToken);
      // Know where Gmail's history stands before reading any labels.
      const [page, profile] = await get<Page & Partial<Changes>>(
        ["messages?" + query, ...(history ? [] : ["profile"])],
        price.list,
      );
      history ||= profile?.historyId ?? "";
      const ids = (page?.messages ?? []).map((m) => m.id);
      const found: (Message | null | undefined)[] = ids.map((id) =>
        known.get(id),
      );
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
            some.forEach(({ place }, i) => {
              const item = items[i];
              if (item !== undefined && found[place] === undefined)
                found[place] = item && keep(preview(item));
            });
            emit();
          },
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
        if (pages.size >= 8) pages.delete(pages.keys().next().value!);
        pages.set(q, { rows, next, at: start === version ? Date.now() : 0 });
      }
      return { rows, next };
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
        wanted: boolean;
      };
      reading.request = get<Item>(
        [message(id) + content],
        price.content,
        () => reading.wanted,
      )
        .then(([m]) => {
          if (!m) throw Error("This message is no longer in Gmail.");
          return (reading.text = body(m.payload));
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
      if (access !== "modify")
        return Promise.reject(Error("Read-only connection."));
      if (row && !known.has(id)) keep(row);
      const line = writes.get(id) ?? {
        labels: known.get(id)?.labels,
        changes: new Set(),
        last: Promise.resolve(),
      };
      const change = { add: addLabelIds, remove: removeLabelIds };
      writes.set(id, line);
      line.changes.add(change);
      relabel(id, change);
      edited.add(id);
      invalidateLists();
      const write = () =>
        post(
          message(id) + "/modify",
          { addLabelIds, removeLabelIds },
          price.modify,
          3,
        );
      // One change after another for each message, so the last one stays last.
      const job = line.last
        .then(write, write)
        .then(
          (done) => {
            line.labels &&= changed(line.labels, change);
            line.changes.delete(change);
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
    },
    async send(to: string, subject: string, text: string, reply?: Message) {
      const sent = await post(
        "messages/send",
        outgoing(to, subject, text, reply),
        price.send,
      );
      invalidateLists();
      return sent;
    },
  };
}
export type Gmail = ReturnType<typeof gmailClient>;
