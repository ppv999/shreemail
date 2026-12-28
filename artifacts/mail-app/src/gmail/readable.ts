/** A message as text, with its links kept apart when it has any. */
export type Piece = string | { text: string; href: string };
export type Body = string | Piece[];

const address = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** Makes web addresses in plain text open when clicked. */
function split(text: string): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const found of text.matchAll(address)) {
    // Punctuation after an address belongs to the sentence around it.
    let href = found[0].replace(/[.,;:!?\]}]+$/, "");
    if (href.endsWith(")") && !href.includes("(")) href = href.slice(0, -1);
    if (!safe(href)) continue;
    if (found.index > from) pieces.push(text.slice(from, found.index));
    pieces.push({
      href,
      text: href.length > 72 ? href.slice(0, 64) + "…" : href,
    });
    from = found.index + href.length;
  }
  if (from < text.length) pieces.push(text.slice(from));
  return pieces;
}
const simple = (pieces: Piece[]): Body =>
  pieces.every((piece) => typeof piece === "string") ? pieces.join("") : pieces;
export const linked = (text: string) => simple(split(text));
export const size = (body: Body) =>
  typeof body === "string"
    ? body.length
    : body.reduce(
        (sum, piece) =>
          sum + (typeof piece === "string" ? piece : piece.text).length,
        0,
      );

function safe(href: string | null) {
  try {
    return /^(https?|mailto):$/.test(new URL(href ?? "").protocol);
  } catch {
    return false;
  }
}

const skipped = new Set("HEAD STYLE SCRIPT TITLE TEMPLATE NOSCRIPT".split(" "));
const paragraphs = new Set(
  "P H1 H2 H3 H4 H5 H6 UL OL BLOCKQUOTE PRE".split(" "),
);
const lines = new Set(
  "DIV TR LI TABLE HR CENTER SECTION ARTICLE HEADER FOOTER DT DD".split(" "),
);
// Private characters mark links while spaces and line breaks are tidied.
const marks = /[\uE000-\uE002]/g;

/**
 * Reads formatted mail for its words and links. The page is only parsed, never
 * shown: nothing in it runs and no picture or style is requested.
 */
export function readable(html: string): Body {
  const links: string[] = [];
  let text = "";
  const walk = (node: Node, exact: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = (node.nodeValue ?? "").replace(marks, "");
      text += exact ? value : value.replace(/\s+/g, " ");
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.tagName;
    if (tag === "BR") {
      text += "\n";
      return;
    }
    const style = node.getAttribute("style") ?? "";
    if (
      skipped.has(tag) ||
      node.hasAttribute("hidden") ||
      /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style)
    )
      return;
    if (tag === "IMG") {
      text += (node.getAttribute("alt") ?? "").replace(marks, "");
      return;
    }
    const gap = paragraphs.has(tag) ? "\n\n" : lines.has(tag) ? "\n" : "";
    const href = tag === "A" ? node.getAttribute("href") : null;
    const link = safe(href);
    text += gap;
    if (tag === "LI") text += "• ";
    if (link) text += `\uE000${links.push(href!) - 1}\uE001`;
    for (const child of node.childNodes) walk(child, exact || tag === "PRE");
    if (link) text += "\uE002";
    if (tag === "TD" || tag === "TH") text += " ";
    text += gap;
  };
  walk(new DOMParser().parseFromString(html, "text/html").body, false);
  text = text
    // Invisible padding that keeps a message's preview line short.
    .replace(/(?:[\u034F\u00AD\u200B-\u200F\u2060\uFEFF]\s*){3,}/g, " ")
    // Links hold only their words, not the space around them.
    .replace(/(\uE000\d+\uE001)(\s+)/g, "$2$1")
    .replace(/(\s+)\uE002/g, "\uE002$1")
    .replace(/\uE000\d+\uE001\uE002/g, "")
    .replace(/[^\S\n]*\n[^\S\n]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]{2,}/g, " ")
    .trim();
  const pieces: Piece[] = [];
  let from = 0;
  for (const found of text.matchAll(/\uE000(\d+)\uE001([^\uE002]*)\uE002/g)) {
    if (found.index > from)
      pieces.push(...split(text.slice(from, found.index)));
    pieces.push({ text: found[2], href: links[Number(found[1])] });
    from = found.index + found[0].length;
  }
  if (from < text.length) pieces.push(...split(text.slice(from)));
  return simple(pieces);
}
