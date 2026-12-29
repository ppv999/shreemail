// Messages as Gmail's API writes them, read and written. No request is made here.
import {
  cids,
  linked,
  readable,
  textOf,
  type Body,
} from "./readable.ts";

type Header = { name: string; value: string };
export type Part = {
  mimeType?: string;
  filename?: string;
  headers?: Header[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: Part[];
};
export type Attachment = {
  id: string;
  name: string;
  type: string;
  size: number;
  data?: string;
};
export type Item = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: Part;
};
export type DraftResource = { id: string; message: Item };
export type ThreadMeta = {
  threadId?: string;
  inReplyTo?: string;
  references?: string;
};
export type Message = ReturnType<typeof preview>;
/** What someone writes. Addresses are separated by commas. */
export type Outgoing = {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  text: string;
  reply?: Message;
  thread?: ThreadMeta;
};
export function preview(m: Item, draftId?: string) {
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
    draftId,
    from: header("from"),
    to: header("to"),
    cc: header("cc"),
    reply: header("reply-to") || header("from"),
    report:
      /multipart\/report\b.*report-type\s*=\s*"?disposition-notification\b/i.test(
        header("content-type"),
      ),
    reference: header("message-id"),
    references: header("references"),
    subject: header("subject"),
    snippet: (m.snippet ?? "").replace(
      /&(?:#39|quot|lt|gt|amp);/g,
      (found) => escapes[found],
    ),
    labels: m.labelIds ?? [],
    date: Number(m.internalDate) || 0,
    hasAttachments: false,
  };
}
export function decodeBase64Url(data: string) {
  const normalized = data.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function decode(data: string) {
  return new TextDecoder().decode(decodeBase64Url(data));
}
// Gmail escapes the preview line for use in a web page. React does that itself.
const escapes: Record<string, string> = {
  "&#39;": "'",
  "&quot;": '"',
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};
// Strip path separators, ASCII/C1 control characters, and bidi overrides.
const badNameChars =
  /[/\\\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]+/g;
export function cleanFilename(raw: string): string {
  const cleaned = raw
    .replace(badNameChars, "")
    .trim()
    .replace(/^\.+/, "");
  if (!cleaned) return "attachment";
  return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}
export function partHeader(part: Part, name: string): string {
  return part.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
}
export function texts(part: Part | undefined, type: string): string {
  if (!part || part.filename) return "";
  if (/^attachment\b/i.test(partHeader(part, "content-disposition").trim()))
    return "";
  if (part.mimeType?.toLowerCase() === type && part.body?.data)
    return decode(part.body.data);
  return (
    part.parts
      ?.map((p) => texts(p, type))
      .filter(Boolean)
      .join("\n") ?? ""
  );
}
function extractAttachments(
  part: Part | undefined,
  htmlCids?: Set<string>,
  depth = 0,
  out: Attachment[] = [],
): Attachment[] {
  if (!part || depth > 50 || out.length >= 200) return out;
  const mime = (part.mimeType ?? "application/octet-stream")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const disp = partHeader(part, "content-disposition").trim().toLowerCase();
  const isExplicitAttachment = disp.startsWith("attachment");
  const hasPayload = !!(part.body?.attachmentId || part.body?.data);
  if ((part.filename || isExplicitAttachment) && hasPayload) {
    const cid = partHeader(part, "content-id")
      .trim()
      .replace(/^<|>$/g, "")
      .trim()
      .toLowerCase();
    const inlineCidImage =
      !!htmlCids &&
      !isExplicitAttachment &&
      mime.startsWith("image/") &&
      !!cid &&
      htmlCids.has(cid);
    if (!inlineCidImage) {
      const byteSize =
        Math.max(0, Number(part.body?.size) || 0) ||
        (part.body?.data ? Math.floor((part.body.data.length * 3) / 4) : 0);
      out.push({
        id: part.body?.attachmentId ?? "",
        name: cleanFilename(part.filename ?? ""),
        type: mime || "application/octet-stream",
        size: byteSize,
        ...(part.body?.attachmentId ? {} : { data: part.body?.data }),
      });
    }
  }
  if (part.parts)
    for (const child of part.parts)
      extractAttachments(child, htmlCids, depth + 1, out);
  return out;
}
// Formatted mail is read for its text, formatting and links only. Its pictures,
// which would tell the sender it was opened, are never requested.
export function readMessage(part?: Part): { body: Body; files: Attachment[] } {
  const html = texts(part, "text/html");
  const full = html ? readable(html) : "";
  const usedHtml = !!textOf(full).trim();
  const body = usedHtml ? full : linked(texts(part, "text/plain"));
  const refs = usedHtml ? cids(html) : undefined;
  return { body, files: extractAttachments(part, refs) };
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
export const singleAddress = /^[^\s@<>,;\x00-\x1F\x7F]+@[^\s@<>,;\x00-\x1F\x7F]+$/;
const messageIdToken = /^<[^<>\s\r\n]+>$/;
const invalidHeader = /[\r\n\x00-\x1F\x7F]/;

/** Splits comma-separated recipients in linear time, ignoring commas in quotes. */
function splitRecipients(raw: string): string[] {
  const entries: string[] = [];
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === "\\" && i + 1 < raw.length) i++;
      else if (ch === '"') inQuotes = false;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      entries.push(raw.slice(start, i));
      start = i + 1;
    }
  }
  entries.push(raw.slice(start));
  return entries;
}

/**
 * Turns complete `Name <addr>` entries from Gmail drafts into bare addresses
 * our fields accept, while keeping unfinished text intact. In linear time.
 */
export function normalizeDraftRecipients(raw: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, " ");
  const out: string[] = [];
  for (const part of splitRecipients(cleaned)) {
    const entry = part.trim();
    if (!entry) continue;
    if (singleAddress.test(entry)) {
      out.push(entry);
      continue;
    }
    const open = entry.lastIndexOf("<");
    if (open >= 0 && entry.endsWith(">")) {
      const inner = entry.slice(open + 1, -1).trim();
      const name = entry.slice(0, open).trim();
      // Every other part is in quotes, where < and > are part of the name.
      const parts = name.replace(/\\./g, "").split('"');
      const whole =
        parts.length % 2 === 1 &&
        !parts.some((part, i) => i % 2 === 0 && /[<>]/.test(part));
      // Two different addresses in one entry: the person has to choose.
      const other =
        singleAddress.test(name) && name.toLowerCase() !== inner.toLowerCase();
      if (whole && !other && singleAddress.test(inner)) {
        out.push(inner);
        continue;
      }
    }
    out.push(entry);
  }
  return out.join(", ");
}

/**
 * The addresses in what was typed or pasted. A list can also have semicolons,
 * line breaks or only spaces between them. Unfinished text stays as it is.
 */
export function readRecipients(raw: string): string[] {
  const list = normalizeDraftRecipients(raw.replace(/[;\r\n]+/g, ","));
  return splitRecipients(list).flatMap((part) => {
    const one = part.trim();
    const words = one.split(/\s+/);
    if (words.every((word) => singleAddress.test(word))) return words;
    return one ? [one] : [];
  });
}

function parseRecipients(raw: string, draft: boolean): string[] {
  if (invalidHeader.test(raw))
    throw Error("Check the recipient, subject and message.");
  const parts = splitRecipients(raw)
    .map((one) => one.trim())
    .filter(Boolean);
  if (!draft) {
    for (const one of parts)
      if (!singleAddress.test(one))
        throw Error("Check the recipient, subject and message.");
  }
  return parts;
}

export function outgoing(
  { to, cc = "", bcc = "", subject, text, reply, thread }: Outgoing,
  draft = false,
) {
  const toList = parseRecipients(to, draft);
  const ccList = parseRecipients(cc, draft);
  const bccList = parseRecipients(bcc, draft);
  if (
    /[\r\n]/.test(subject) ||
    (!draft && (!toList.length || !text.trim()))
  )
    throw Error("Check the recipient, subject and message.");
  const headers: string[] = [];
  if (toList.length) headers.push(`To: ${toList.join(", ")}`);
  if (ccList.length) headers.push(`Cc: ${ccList.join(", ")}`);
  // Gmail sends to these and leaves the line out of what the others receive.
  if (bccList.length) headers.push(`Bcc: ${bccList.join(", ")}`);
  headers.push(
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
  );
  const inReplyTo = (reply?.reference || thread?.inReplyTo || "").trim();
  const prevRefs = reply?.references || thread?.references || "";
  if (inReplyTo && messageIdToken.test(inReplyTo)) {
    const chain = prevRefs
      .split(/\s+/)
      .filter((token) => messageIdToken.test(token));
    if (!chain.includes(inReplyTo)) chain.push(inReplyTo);
    headers.push(
      `In-Reply-To: ${inReplyTo}`,
      `References: ${chain.slice(-20).join(" ")}`,
    );
  }
  const encodedBody = encode(text);
  const bodyLines = encodedBody.match(/.{1,76}/g)?.join("\r\n") ?? "";
  const mime = headers.join("\r\n") + "\r\n\r\n" + bodyLines;
  const threadId = reply?.thread || thread?.threadId;
  return {
    raw: encode(mime)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, ""),
    ...(threadId ? { threadId } : {}),
  };
}
