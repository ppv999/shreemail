// Reads a draft saved in Gmail. Loaded only once somebody opens one.
import {
  decode,
  normalizeDraftRecipients,
  partHeader,
  texts,
  type DraftResource,
  type Part,
} from "./message.ts";
import {
  decoded,
  most,
  readable,
  tagStart,
  textOf,
  value,
} from "./readable.ts";

export type LoadedDraft = {
  draftId: string;
  messageId: string;
  threadId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  text: string;
  inReplyTo: string;
  references: string;
  rich: boolean;
};

export function readDraft(found: DraftResource): LoadedDraft {
  const m = found.message;
  const header = (key: string) =>
    m.payload?.headers?.find((h) => h.name.toLowerCase() === key)?.value ?? "";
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
    bcc: normalizeDraftRecipients(allHeaders("bcc")),
    subject: header("subject"),
    text: plain || (html ? textOf(readable(html)) : ""),
    inReplyTo: header("in-reply-to"),
    references: header("references"),
    rich,
  };
}

/**
 * Whether a draft contains HTML formatting, attachments, or non-plain-text
 * parts that our plain-text composer would lose if it overwrote the draft.
 */
function hasRichDraftParts(part: Part | undefined, depth = 0): boolean {
  if (!part) return false;
  if (depth > 50) return true;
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
const plainDraftBlockTags = new Set([
  "html",
  "head",
  "body",
  "div",
  "p",
  "span",
]);
const plainDraftDirValues = new Set(["ltr", "rtl", "auto"]);
const plainDraftLinkAttrs = new Set(["href", "target", "rel", "dir"]);
const attrNameRe = /[a-z][a-z0-9:-]*/iy;
const attrValueRe = /(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/y;

function isPlainSelfLink(text: string, href: string): boolean {
  const label = text.trim();
  const target = href.trim();
  if (!label || !target || /\s/.test(label)) return false;
  if (/^mailto:/i.test(target)) {
    if (target.includes("?")) return false;
    return target.slice(7).toLowerCase() === label.toLowerCase();
  }
  const match = /^(https?:\/\/)(.+)$/i.exec(target);
  if (!match) return false;
  const stripped = match[2];
  const withoutSlash = stripped.endsWith("/")
    ? stripped.slice(0, -1)
    : stripped;
  const labelMatch = /^(https?:\/\/)(.+)$/i.exec(label);
  if (labelMatch) {
    if (labelMatch[1].toLowerCase() !== match[1].toLowerCase()) return false;
    return labelMatch[2] === stripped || labelMatch[2] === withoutSlash;
  }
  return label === stripped || label === withoutSlash;
}

/**
 * Whether an HTML draft holds nothing but plain paragraphs, line breaks, and
 * auto-linked URLs whose visible text matches their target. Any formatting,
 * styling, classes, images, tables, lists, quotes, signatures, comments, or
 * uncertain markup returns false so the draft opens in Gmail instead.
 */
export function isPlainDraftHtml(html: string): boolean {
  if (html.length > most.letters) return false;
  let at = 0;
  const lead = /^\s*<!doctype\s+html\s*>/i.exec(html);
  if (lead) at = lead[0].length;
  const stack: string[] = [];
  let activeLink: { href: string; text: string } | undefined;
  let tags = 0;

  while (at < html.length) {
    const next = html.indexOf("<", at);
    const to = next < 0 ? html.length : next;
    if (to > at) {
      const text = html.slice(at, to);
      if (stack.includes("head") && text.trim()) return false;
      if (activeLink) activeLink.text += decoded(text);
    }
    if (next < 0) break;
    at = next;
    if (++tags > 5000) return false;

    tagStart.lastIndex = at;
    const found = tagStart.exec(html);
    if (!found) return false;
    const closing = !!found[1];
    const tag = found[2].toLowerCase();
    at = tagStart.lastIndex;

    if (closing) {
      while (at < html.length && /\s/.test(html[at])) at++;
      if (html[at] !== ">") return false;
      at++;
      if (tag === "br" || tag === "meta") return false;
      if (tag === "a") {
        if (!activeLink || stack.at(-1) !== "a") return false;
        if (!isPlainSelfLink(activeLink.text, activeLink.href)) return false;
        activeLink = undefined;
        stack.pop();
        continue;
      }
      if (!plainDraftBlockTags.has(tag)) return false;
      if (stack.pop() !== tag) return false;
      continue;
    }

    const attrs: [string, string][] = [];
    let selfClosing = false;
    let closed = false;
    while (at < html.length) {
      while (at < html.length && /\s/.test(html[at])) at++;
      if (at >= html.length) return false;
      if (html[at] === ">") {
        at++;
        closed = true;
        break;
      }
      if (html[at] === "/" && html[at + 1] === ">") {
        selfClosing = true;
        at += 2;
        closed = true;
        break;
      }
      attrNameRe.lastIndex = at;
      const nameMatch = attrNameRe.exec(html);
      if (!nameMatch) return false;
      const name = nameMatch[0].toLowerCase();
      at = attrNameRe.lastIndex;
      while (at < html.length && /\s/.test(html[at])) at++;
      if (html[at] !== "=") return false;
      at++;
      while (at < html.length && /\s/.test(html[at])) at++;
      attrValueRe.lastIndex = at;
      const valMatch = attrValueRe.exec(html);
      if (!valMatch) return false;
      const val = valMatch[1] ?? valMatch[2] ?? valMatch[3] ?? "";
      at = attrValueRe.lastIndex;
      attrs.push([name, val]);
    }
    if (!closed) return false;
    if (activeLink) return false;

    if (tag === "br") {
      if (attrs.length > 0) return false;
      continue;
    }
    if (tag === "meta") {
      if (stack.at(-1) !== "head") return false;
      const names = new Set(attrs.map(([k]) => k));
      const onlyCharset = names.size === 1 && names.has("charset");
      const contentType =
        names.size === 2 &&
        names.has("http-equiv") &&
        names.has("content") &&
        attrs
          .find(([k]) => k === "http-equiv")?.[1]
          .trim()
          .toLowerCase() === "content-type";
      if (!onlyCharset && !contentType) return false;
      continue;
    }
    if (tag === "a") {
      if (selfClosing) return false;
      let href = "";
      for (const [k, v] of attrs) {
        if (!plainDraftLinkAttrs.has(k)) return false;
        if (k === "dir" && !plainDraftDirValues.has(v.trim().toLowerCase()))
          return false;
        if (k === "href") href = value(v);
      }
      if (!href) return false;
      activeLink = { href, text: "" };
      stack.push("a");
      continue;
    }
    if (plainDraftBlockTags.has(tag)) {
      for (const [k, v] of attrs) {
        if (k === "dir") {
          if (!plainDraftDirValues.has(v.trim().toLowerCase())) return false;
        } else if (k === "lang") {
          if (!/^[a-z0-9-]+$/i.test(v.trim())) return false;
        } else {
          return false;
        }
      }
      if (!selfClosing) stack.push(tag);
      continue;
    }
    return false;
  }

  return !activeLink && stack.length === 0;
}
