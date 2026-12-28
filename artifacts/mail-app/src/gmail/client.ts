// This adapter never calls Swift Mail's sample or AI endpoints.
export type Access = "readonly" | "modify";
export const scopeFor = (access: Access) =>
  `https://www.googleapis.com/auth/gmail.${access}`;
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
export type Message = ReturnType<typeof preview>;
function preview(m: Item) {
  const header = (key: string) =>
    m.payload?.headers?.find((h) => h.name.toLowerCase() === key)?.value ?? "";
  return {
    id: m.id,
    thread: m.threadId,
    from: header("from"),
    reply: header("reply-to") || header("from"),
    report:
      /multipart\/report\b.*report-type\s*=\s*"?disposition-notification\b/i.test(
        header("content-type"),
      ),
    reference: header("message-id"),
    subject: header("subject"),
    snippet: m.snippet ?? "",
    labels: m.labelIds ?? [],
    date: Number(m.internalDate),
  };
}
function decode(data: string) {
  return new TextDecoder().decode(
    Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
      c.charCodeAt(0),
    ),
  );
}
function body(part?: Part): string {
  if (!part || part.filename) return "";
  if (part.mimeType === "text/plain" && part.body?.data)
    return decode(part.body.data);
  // Never render remote HTML or download tracking pixels.
  return part.parts?.map(body).filter(Boolean).join("\n") ?? "";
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
export function gmailClient(
  token: string,
  access: Access,
  expired: () => void,
) {
  const abort = new AbortController();
  // The same bounded, session-only LRU contains in-flight promises and ready bodies.
  const cache = new Map<string, { request: Promise<string>; text?: string }>();
  // Short-lived folder/search snapshots are scoped to this authorization, never to disk.
  const pages = new Map<
    string,
    { rows: Message[]; next?: string; at: number }
  >();
  let version = 0;
  function invalidateLists() {
    version++;
    pages.clear();
  }
  async function api<T>(path: string, data?: object): Promise<T> {
    if (abort.signal.aborted) throw Error("Session closed.");
    if (data && access !== "modify") throw Error("Read-only connection.");
    if (data) invalidateLists();
    const response = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/" + path,
      {
        method: data ? "POST" : "GET",
        signal: abort.signal,
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(data ? { "Content-Type": "application/json" } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      },
    );
    if (data) invalidateLists();
    if (response.status === 401) {
      expired();
      throw Error("Session expired.");
    }
    if (response.status === 429)
      throw Error("Gmail limit reached. Wait a minute before retrying.");
    if (!response.ok)
      throw Error(
        "Gmail could not complete the request. Check permissions and try again.",
      );
    return response.json();
  }
  return {
    access,
    invalidateLists,
    close() {
      abort.abort();
      cache.clear();
      invalidateLists();
      token = "";
    },
    profile: () => api<{ emailAddress: string }>("profile"),
    async list(
      q: string,
      pageToken = "",
      onBatch?: (batch: Message[]) => void,
      isCurrent = () => true,
    ) {
      const start = version;
      const cached = pages.get(q);
      if (
        !pageToken &&
        cached &&
        Date.now() - cached.at < 15000 &&
        isCurrent()
      ) {
        onBatch?.(cached.rows);
        return { rows: cached.rows, next: cached.next };
      }
      const query = new URLSearchParams({ maxResults: "25", q });
      if (/\bin:(trash|spam|anywhere)\b/i.test(q))
        query.set("includeSpamTrash", "true");
      if (pageToken) query.set("pageToken", pageToken);
      const page = await api<{
        messages?: { id: string }[];
        nextPageToken?: string;
      }>("messages?" + query);
      const ids = page.messages ?? [];
      const rows: Message[] = [];
      // Keep five metadata requests in flight, but don't block the first screen on the last header.
      let next = 0,
        emitted = 0;
      const worker = async () => {
        while (isCurrent() && next < ids.length) {
          const i = next++;
          const m = await api<Item>(
            `messages/${encodeURIComponent(ids[i].id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Reply-To&metadataHeaders=Message-ID&metadataHeaders=Content-Type`,
          );
          if (!isCurrent()) return;
          rows[i] = preview(m);
          let end = emitted;
          while (rows[end]) end++;
          if (end - emitted >= 5 || end === ids.length) {
            onBatch?.(rows.slice(emitted, end));
            emitted = end;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(5, ids.length) }, worker),
      );
      if (
        !pageToken &&
        start === version &&
        isCurrent() &&
        !abort.signal.aborted
      ) {
        pages.delete(q);
        if (pages.size >= 8) pages.delete(pages.keys().next().value!);
        pages.set(q, { rows, next: page.nextPageToken, at: Date.now() });
      }
      return { rows, next: page.nextPageToken };
    },
    async openReport(id: string) {
      const report = await api<Item>(
        `messages/${encodeURIComponent(id)}?format=full`,
      );
      return reportedOpen(report.payload);
    },
    peek(id: string) {
      return cache.get(id)?.text;
    },
    has(id: string) {
      return cache.has(id);
    },
    read(id: string) {
      const entry = cache.get(id);
      if (entry) {
        cache.delete(id);
        cache.set(id, entry);
        return entry.request;
      }
      const request = api<Item>(
        `messages/${encodeURIComponent(id)}?format=full`,
      )
        .then((m) => {
          const text = body(m.payload);
          const current = cache.get(id);
          if (current?.request === request) current.text = text;
          return text;
        })
        .catch((error) => {
          if (cache.get(id)?.request === request) cache.delete(id);
          throw error;
        });
      if (!abort.signal.aborted) {
        if (cache.size >= 32) cache.delete(cache.keys().next().value!);
        cache.set(id, { request });
      }
      return request;
    },
    labels: (id: string, addLabelIds: string[], removeLabelIds: string[]) =>
      api<Item>(`messages/${encodeURIComponent(id)}/modify`, {
        addLabelIds,
        removeLabelIds,
      }),
    send: (to: string, subject: string, text: string, reply?: Message) =>
      api<Item>("messages/send", outgoing(to, subject, text, reply)),
  };
}
export type Gmail = ReturnType<typeof gmailClient>;
