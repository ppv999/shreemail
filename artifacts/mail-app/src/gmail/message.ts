// Messages as Gmail's API writes them, read and written. No request is made here.
import {
  cids,
  isPlainDraftHtml,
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
export type LoadedDraft = {
  draftId: string;
  messageId: string;
  threadId: string;
  to: string;
  cc: string;
  subject: string;
  text: string;
  inReplyTo: string;
  references: string;
  rich: boolean;
};

export type Message = ReturnType<typeof preview>;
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
function decode(data: string) {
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
function partHeader(part: Part, name: string): string {
  return part.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
}
function texts(part: Part | undefined, type: string): string {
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
/**
 * Whether a draft contains HTML formatting, attachments, Bcc, or non-plain-text
 * parts that our plain-text composer would lose if it overwrote the draft.
 */
function hasRichDraftParts(part: Part | undefined, depth = 0): boolean {
  if (!part) return false;
  if (depth > 50) return true;
  if (
    depth === 0 &&
    part.headers?.some(
      (h) => h.name.toLowerCase() === "bcc" && h.value.trim() !== "",
    )
  )
    return true;
  const mime = (part.mimeType ?? "").split(";")[0].trim().toLowerCase();
  const disp = partHeader(part, "content-disposition").trim().toLowerCase();
  if (part.filename || disp.startsWith("attachment") || part.body?.attachmentId)
    return true;
  if (mime === "text/html") {
    if (!part.body?.data) return (part.body?.size ?? 0) > 0;
    return !isPlainDraftHtml(decode(part.body.data));
  }
  if (mime && !mime.startsWith("multipart/") && mime !== "text/plain")
    return true;
  return !!part.parts?.some((child) => hasRichDraftParts(child, depth + 1));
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
 * our fields accept, while keeping unfinished text intact. Single linear pass.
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
    if (entry.endsWith(">")) {
      let inQuotes = false;
      let openAngle = -1;
      let malformed = false;
      for (let i = 0; i < entry.length - 1; i++) {
        const ch = entry[i];
        if (inQuotes) {
          if (ch === "\\" && i + 1 < entry.length - 1) i++;
          else if (ch === '"') inQuotes = false;
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === "<") {
          if (openAngle >= 0) {
            malformed = true;
            break;
          }
          openAngle = i;
        } else if (ch === ">") {
          malformed = true;
          break;
        }
      }
      if (!inQuotes && !malformed && openAngle >= 0) {
        const inner = entry.slice(openAngle + 1, -1).trim();
        const before = entry.slice(0, openAngle).trim();
        const distinctBareBefore =
          singleAddress.test(before) &&
          before.toLowerCase() !== inner.toLowerCase();
        if (singleAddress.test(inner) && !distinctBareBefore) {
          out.push(inner);
          continue;
        }
      }
    }
    out.push(entry);
  }
  return out.join(", ");
}

export function readDraft(found: DraftResource): LoadedDraft {
  const m = found.message;
  const header = (key: string) =>
    m.payload?.headers?.find((h) => h.name.toLowerCase() === key)?.value ??
    "";
  const allHeaders = (key: string) =>
    m.payload?.headers
      ?.filter((h) => h.name.toLowerCase() === key)
      .map((h) => h.value)
      .filter(Boolean)
      .join(", ") ?? "";
  const rich = hasRichDraftParts(m.payload);
  const plain = texts(m.payload, "text/plain");
  const html = !plain && !rich ? texts(m.payload, "text/html") : "";
  return {
    draftId: found.id,
    messageId: m.id,
    threadId: m.threadId,
    to: normalizeDraftRecipients(allHeaders("to")),
    cc: normalizeDraftRecipients(allHeaders("cc")),
    subject: header("subject"),
    text: plain || (html ? textOf(readable(html)) : ""),
    inReplyTo: header("in-reply-to"),
    references: header("references"),
    rich,
  };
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
  to: string,
  subject: string,
  text: string,
  reply?: Message,
  cc = "",
  options?: { draft?: boolean; thread?: ThreadMeta },
) {
  const draft = !!options?.draft;
  const toList = parseRecipients(to, draft);
  const ccList = parseRecipients(cc, draft);
  if (
    /[\r\n]/.test(subject) ||
    (!draft && (!toList.length || !text.trim()))
  )
    throw Error("Check the recipient, subject and message.");
  const headers: string[] = [];
  if (toList.length) headers.push(`To: ${toList.join(", ")}`);
  if (ccList.length) headers.push(`Cc: ${ccList.join(", ")}`);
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
  const inReplyTo = (reply?.reference || options?.thread?.inReplyTo || "").trim();
  const prevRefs = reply?.references || options?.thread?.references || "";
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
  const threadId = reply?.thread || options?.thread?.threadId;
  return {
    raw: encode(mime)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, ""),
    ...(threadId ? { threadId } : {}),
  };
}
