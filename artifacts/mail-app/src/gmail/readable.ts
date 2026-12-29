/** A formatted or linked run of text in a message. */
export type Styled = {
  text: string;
  href?: string;
  bold?: true;
  italic?: true;
  struck?: true;
  heading?: 1 | 2 | 3;
  list?: "ul" | "ol";
  item?: number;
  quote?: number;
};
/** A message as text, with its formatting and links kept apart when it has any. */
export type Piece = string | Styled;
export type Body = string | Piece[];

// A message can be as long as its sender likes. This much of it is shown,
// about a short book, so opening one never keeps the browser busy.
const most = { letters: 200_000, steps: 50_000, depth: 200, pieces: 10_000 };
const rest = "\n\n…\n\nThe rest of this long message is in Gmail.";

const address = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const wordChar = /[\p{L}\p{N}]/u;
const boldBoundary = /[\p{L}\p{N}*]/u;
const urlBoundary = /[\p{L}\p{N}_]/u;

type Style = Omit<Styled, "text">;
function styled(text: string, style: Style): Piece {
  const out: Styled = { text };
  if (style.href) out.href = style.href;
  if (style.bold) out.bold = true;
  if (style.italic) out.italic = true;
  if (style.struck) out.struck = true;
  if (style.heading) out.heading = style.heading;
  if (style.list) {
    out.list = style.list;
    if (style.item) out.item = style.item;
  }
  if (style.quote) out.quote = style.quote;
  return Object.keys(out).length === 1 ? text : out;
}

/** Makes bare web addresses in text open when clicked, keeping surrounding marks. */
function autoLink(text: string, style: Style = {}, limit = most.pieces): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(address)) {
    if (pieces.length >= limit) break;
    // Punctuation after an address belongs to the sentence around it.
    let end = found.length;
    while (".,;:!?]}".includes(found[end - 1])) end--;
    let rawHref = found.slice(0, end);
    if (rawHref.endsWith(")") && !rawHref.includes("("))
      rawHref = rawHref.slice(0, -1);
    const parsed = parseLink(rawHref);
    if (!parsed) continue;
    if (index > from) pieces.push(styled(text.slice(from, index), style));
    pieces.push(
      styled(
        honest(
          rawHref.length > 72 ? rawHref.slice(0, 64) + "…" : rawHref,
          parsed.targets,
        ),
        { ...style, href: parsed.href },
      ),
    );
    from = index + rawHref.length;
  }
  if (from < text.length && pieces.length < limit)
    pieces.push(styled(text.slice(from), style));
  return pieces;
}

/**
 * Turns plain text into pieces: collapses three or more line breaks to two,
 * recognizes quoted lines (`> `), `[words](https://...)` links, bare web
 * addresses, and conservative whole-word `*bold*`. Single linear pass.
 */
function parsePlainSegment(
  segment: string,
  quote: number,
  pieces: Piece[],
): boolean {
  const base: Style = quote ? { quote } : {};
  const len = segment.length;
  let buf = "";
  let i = 0;
  let nextParen = -2;
  const pushPiece = (piece: Piece) => {
    if (typeof piece === "string" && typeof pieces.at(-1) === "string")
      pieces[pieces.length - 1] = (pieces.at(-1) as string) + piece;
    else pieces.push(piece);
  };
  const flush = () => {
    if (!buf) return;
    pushPiece(styled(buf, base));
    buf = "";
  };
  while (i < len) {
    if (pieces.length >= most.pieces) return true;
    const ch = segment[i];
    // Markdown-style link: [words](https://address)
    if (ch === "[" && nextParen !== -1) {
      const maxClose = Math.min(len, i + 302);
      let closeBracket = -1;
      for (let j = i + 1; j < maxClose; j++) {
        const c = segment[j];
        if (c === "\n" || c === "[") break;
        if (c === "]") {
          closeBracket = j;
          break;
        }
      }
      if (closeBracket > i + 1 && segment[closeBracket + 1] === "(") {
        const urlStart = closeBracket + 2;
        const head = segment.slice(urlStart, urlStart + 8).toLowerCase();
        if (head.startsWith("https://") || head.startsWith("http://")) {
          const maxEnd = Math.min(len, urlStart + 2048);
          if (nextParen < urlStart) nextParen = segment.indexOf(")", urlStart);
          if (nextParen >= 0 && nextParen < maxEnd) {
            let parens = 0;
            let closeParen = -1;
            for (let j = urlStart; j < maxEnd; j++) {
              const c = segment[j];
              if (/[\s<>"'`]/.test(c)) break;
              if (c === "(") {
                parens++;
                if (parens > 2) break;
              } else if (c === ")") {
                if (parens === 0) {
                  closeParen = j;
                  break;
                }
                parens--;
              }
            }
            if (closeParen > urlStart) {
              const label = segment.slice(i + 1, closeBracket).trim();
              const parsed = parseLink(segment.slice(urlStart, closeParen));
              if (label && parsed) {
                flush();
                if (pieces.length >= most.pieces) return true;
                pushPiece(
                  styled(honest(label, parsed.targets), {
                    ...base,
                    href: parsed.href,
                  }),
                );
                i = closeParen + 1;
                continue;
              }
            }
          }
        }
      }
    }
    // Bare web address: http://... or https://...
    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || !urlBoundary.test(segment[i - 1]))
    ) {
      const head = segment.slice(i, i + 8).toLowerCase();
      if (head.startsWith("https://") || head.startsWith("http://")) {
        let j = i + (head.startsWith("https://") ? 8 : 7);
        while (j < len && !/[\s<>"'`]/.test(segment[j])) j++;
        let end = j;
        while (end > i && ".,;:!?]}".includes(segment[end - 1])) end--;
        let rawHref = segment.slice(i, end);
        if (rawHref.endsWith(")") && !rawHref.includes("("))
          rawHref = rawHref.slice(0, -1);
        const parsed = parseLink(rawHref);
        if (parsed) {
          flush();
          if (pieces.length >= most.pieces) return true;
          pushPiece(
            styled(
              honest(
                rawHref.length > 72 ? rawHref.slice(0, 64) + "…" : rawHref,
                parsed.targets,
              ),
              { ...base, href: parsed.href },
            ),
          );
          i += rawHref.length;
          continue;
        }
        buf += segment.slice(i, j);
        i = j;
        continue;
      }
    }
    // Conservative whole-word *bold* on a single line.
    if (
      ch === "*" &&
      (i === 0 || !boldBoundary.test(segment[i - 1])) &&
      i + 1 < len &&
      !/[\s*]/.test(segment[i + 1])
    ) {
      const maxEnd = Math.min(len, i + 160);
      let close = -1;
      for (let j = i + 1; j < maxEnd; j++) {
        const c = segment[j];
        if (c === "\n") break;
        if (c === "*") {
          if (
            j > i + 1 &&
            !/[\s*]/.test(segment[j - 1]) &&
            (j + 1 === len || !boldBoundary.test(segment[j + 1])) &&
            wordChar.test(segment.slice(i + 1, j))
          ) {
            close = j;
          }
          break;
        }
      }
      if (close > i + 1) {
        flush();
        if (pieces.length >= most.pieces) return true;
        pieces.push(styled(segment.slice(i + 1, close), { ...base, bold: true }));
        i = close + 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return false;
}

const simple = (pieces: Piece[]): Body =>
  pieces.every((piece) => typeof piece === "string") ? pieces.join("") : pieces;

/** Normalizes line endings, strips trailing spaces/tabs before line breaks, and collapses 3+ line breaks to 2 in a single linear pass. */
function normalizePlain(input: string): string {
  const lines = input.replace(/\r\n?/g, "\n").split("\n");
  const last = lines.length - 1;
  for (let i = 0; i < last; i++) {
    const line = lines[i];
    let end = line.length;
    while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
    if (end < line.length) lines[i] = line.slice(0, end);
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

export function linked(text: string): Body {
  let cut = false;
  // Bound raw input before normalizing so multi-megabyte plain text stays fast.
  let source = text;
  if (source.length > most.letters * 4) {
    source = source.slice(0, most.letters * 4);
    cut = true;
  }
  source = normalizePlain(source);
  if (source.length > most.letters) {
    source = source.slice(0, most.letters);
    cut = true;
  }
  // Group consecutive lines by `>` quote depth.
  const lines = source.split("\n");
  const groups: { quote: number; lines: string[] }[] = [];
  for (const line of lines) {
    let q = 0;
    let at = 0;
    while (at < line.length && line[at] === ">") {
      q++;
      at++;
      if (line[at] === " " || line[at] === "\t") at++;
    }
    const quote = Math.min(q, 3);
    const content = q ? line.slice(at) : line;
    const prev = groups.at(-1);
    if (prev && prev.quote === quote) prev.lines.push(content);
    else groups.push({ quote, lines: [content] });
  }
  const pieces: Piece[] = [];
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g];
    if (g > 0) {
      const common = Math.min(groups[g - 1].quote, group.quote);
      const sep = styled("\n", common ? { quote: common } : {});
      if (typeof sep === "string" && typeof pieces.at(-1) === "string")
        pieces[pieces.length - 1] = (pieces.at(-1) as string) + sep;
      else pieces.push(sep);
    }
    if (parsePlainSegment(group.lines.join("\n"), group.quote, pieces)) {
      cut = true;
      break;
    }
  }
  if (cut) pieces.push(rest);
  return simple(pieces);
}

const each = (body: Body) => (typeof body === "string" ? [body] : body);
const wordsOf = (piece: Piece) =>
  typeof piece === "string" ? piece : piece.text;
/** The text alone, without marks or where its links lead. */
export const textOf = (body: Body = "") => each(body).map(wordsOf).join("");
export const size = (body: Body) =>
  each(body).reduce((sum, piece) => sum + wordsOf(piece).length, 0);

const block = { good: 4000, most: 8000 };
/** How much of a text goes into a block that has this much room left. */
function seam(text: string, room: number) {
  const good = Math.max(0, room - block.most + block.good);
  if (text.length <= good) return text.length;
  // Where a line ends, nobody sees that a new block begins.
  const line =
    text.slice(0, good).lastIndexOf("\n") + 1 || text.indexOf("\n", good) + 1;
  if (line && line <= room) return line;
  if (text.length <= room) return text.length;
  // Some letters take two places. They stay whole.
  const whole = /[\uD800-\uDBFF]/.test(text.charAt(room - 1)) ? room - 1 : room;
  return text.slice(0, room).lastIndexOf(" ") + 1 || whole;
}
/**
 * The body in blocks of a page or two. In one long block, words in both
 * directions would keep a browser busy for many seconds.
 */
export function blocks(body: Body): Piece[][] {
  const all: Piece[][] = [];
  let room = 0;
  for (const piece of each(body))
    for (let text = wordsOf(piece); text; ) {
      if (!room) {
        all.push([]);
        room = block.most;
      }
      const end = seam(text, room);
      const part = text.slice(0, end);
      if (part)
        all
          .at(-1)!
          .push(typeof piece === "string" ? part : { ...piece, text: part });
      text = text.slice(end);
      room -= end;
      // What is left did not fit, or the block is long enough and a line ends.
      if (text || (room <= block.most - block.good && part.endsWith("\n")))
        room = 0;
    }
  return all;
}

/** Everyone a mail link writes to, also those who only get a copy. */
function people(link: string) {
  const [, to, more] = /^mailto:([^?]*)\??(.*)/i.exec(link)!;
  // Here a plus would stand for a space, but in an address it is a plus.
  const fields = new URLSearchParams(
    `to=${to.replace(/&/g, "%26")}&${more}`.replace(/\+/g, "%2B"),
  );
  return [...fields]
    .flatMap(([field, value]) =>
      /^(to|b?cc)$/i.test(field) ? value.split(/[,;]/) : [],
    )
    .map((one) => encodeURI(one.trim()).toLowerCase())
    .filter(Boolean);
}
/** Phone target for a `tel:` link, if well-formed. */
function phone(link: string) {
  const raw = decodeURIComponent(link.slice(4)).trim();
  if (!/\d/.test(raw) || raw.length > 64) return;
  if (!/^[+\d\s().\-*#,;a-z=]+$/i.test(raw)) return;
  return [`tel:${raw}`];
}
/**
 * Parses and normalizes an allowed link (`http:`, `https:`, `mailto:`, `tel:`),
 * returning the parser-normalized `href` along with the site, people, or number
 * it leads to.
 */
function parseLink(
  rawHref: string,
): { href: string; targets: string[] } | undefined {
  try {
    const { protocol, hostname, href } = new URL(rawHref);
    if (/^https?:$/.test(protocol))
      return { href, targets: [hostname.replace(/^www\./, "")] };
    if (protocol === "mailto:") return { href, targets: people(href) };
    if (protocol === "tel:") {
      const targets = phone(href);
      return targets ? { href, targets } : undefined;
    }
  } catch {
    /* Not an address. */
  }
  return;
}
const name = /((?:[\p{L}\p{N}-]+\.)+(?:\p{L}{2,}|xn--[a-z\d-]+))/iu.source;
const person = new RegExp(`^[^\\s/@]+@${name}$`, "iu");
// A web address anywhere in the words, or nothing but a site or an address.
const names = [
  new RegExp(`(?:https?://|\\bwww\\.)(?:www\\.)?${name}`, "iu"),
  new RegExp(`^${name}(?:[/:?#]|$)`, "iu"),
  person,
];
/**
 * The words of a link, with where it leads when they name another place or
 * person. The browser writes foreign letters in a site as "xn--", and in an
 * address they are written out as well, so those always show it.
 */
function honest(text: string, real: string[] | undefined) {
  if (!real || !/[.\uFF0E\u2024]/.test(text)) return text;
  const words = text
    .slice(0, 300)
    .normalize("NFKC")
    .replace(/\p{DI}/gu, "")
    .trim();
  const said = names
    .map((form) => form.exec(words)?.[1].toLowerCase())
    .find((found) => found);
  if (!said) return text;
  const whom =
    person.test(words) && words.toLowerCase().replace(/^mailto:/, "");
  const [other, more] = real.filter((one) => {
    if (whom && one.includes("@")) return one !== whom;
    const site = one.slice(one.lastIndexOf("@") + 1);
    return !`.${said}`.endsWith(`.${site}`) && !`.${site}`.endsWith(`.${said}`);
  });
  return other
    ? `${text} (${other.length > 72 ? "…" + other.slice(-64) : other}${more ? ", …" : ""})`
    : text;
}

const paragraphs = new Set(
  "p h1 h2 h3 h4 h5 h6 ul ol blockquote pre hr".split(" "),
);
const lines = new Set(
  "div tr li table center section article header footer dt dd address aside details dialog dir dl fieldset figcaption figure form main menu nav summary".split(
    " ",
  ),
);
const gap = (tag: string) => (paragraphs.has(tag) ? 2 : lines.has(tag) ? 1 : 0);
const headingOf = (tag: string): 0 | 1 | 2 | 3 =>
  tag === "h1"
    ? 1
    : tag === "h2"
      ? 2
      : tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6"
        ? 3
        : 0;
const boldTags = new Set(["b", "strong"]);
const italicTags = new Set(["i", "em"]);
const struckTags = new Set(["s", "strike", "del"]);
const boldWeights = new Set(["bold", "bolder", "600", "700", "800", "900"]);
const normalWeights = new Set(["normal", "lighter", "100", "200", "300", "400"]);

/** What these hold is no markup and nothing to read. Each ends at its own tag. */
const raw = new Map(
  "style script title iframe"
    .split(" ")
    .map((tag) => [tag, new RegExp(`</${tag}(?=[\\s/>])`, "gi")]),
);
/** Where one of these starts, the others end: closing them may be left out. */
const siblings = new Map(
  ["li", "dt dd", "td th", "tr", "thead tbody tfoot"].flatMap((group) =>
    group.split(" ").map((tag) => [tag, group.split(" ")]),
  ),
);
const inTable = new Set("table caption thead tbody tfoot tr td th".split(" "));
const unseen = new Set("noscript template xml".split(" "));
const declaration =
  /(?:^|;)\s*(display|visibility|white-space|font-weight|font-style)\s*:\s*([\w-]+)/gi;
const decoration = /(?:^|;)\s*text-decoration(?:-line)?\s*:([^;]*)/gi;
/** Whether a style crosses words out. The last declaration counts. */
const crossed = (style = "") =>
  /\bline-through\b/i.test([...style.matchAll(decoration)].at(-1)?.[1] ?? "");
const spacing =
  /(?:^|;)\s*(margin|padding|height)(-top|-bottom)?\s*:\s*([^;]*)/gi;
const units: Record<string, number> = {
  em: 16,
  rem: 16,
  ex: 8,
  pt: 1.33,
  mm: 3.8,
  cm: 38,
  in: 96,
  "%": 0,
};
/** Whether a length is enough to see as a gap between two lines. */
function tall(length = "") {
  const [, number, unit] =
    /^\s*(-?[\d.]+)\s*([a-z%]*)/i.exec(length) ?? [];
  return Number(number) * (units[unit?.toLowerCase()] ?? 1) >= 6;
}
/** Line breaks above and below something, and whether it has a height. */
type Gaps = { above?: number; below?: number; high?: boolean };
/** What a style asks for: 2 for a gap, 1 for none. Only what it says is set. */
function gaps(style = ""): Gaps {
  const room: Record<string, boolean> = {};
  for (const [, name, side, said] of style.matchAll(spacing)) {
    const kind = name.toLowerCase();
    const is = said.split("!", 1)[0];
    if (side) room[kind + side.toLowerCase()] = tall(is);
    else {
      const [top, , bottom = top] = is.trim().split(/\s+/, 3);
      room[kind + "-top"] = tall(top);
      room[kind + "-bottom"] = tall(bottom);
    }
  }
  const out: Gaps = {};
  for (const side of ["above", "below"] as const) {
    const at = side === "above" ? "-top" : "-bottom";
    if (room["padding" + at] || room["margin" + at]) out[side] = 2;
    else if (room["margin" + at] === false) out[side] = 1;
  }
  if (room["height-top"]) out.high = true;
  return out;
}
/** What a mail program says once about all its paragraphs. */
const paragraphRule =
  /(?:^|[,;}/]|<!--)\s*p(?:\.msonormal)?\s*(?:,[^{}]{0,200})?\{([^}]{0,600})\}/gi;
/** Comments and quoted words in a style, which can hold any sign. */
const aside =
  /\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]?|[^"\\\n])*(?:"|\n|$)|'(?:\\[\s\S]?|[^'\\\n])*(?:'|\n|$)/g;
/** The rules that always count, without those for some screens (`@media`). */
function always(style: string) {
  const css = style.replace(aside, " ");
  let rules = "",
    from = 0,
    depth = 0,
    skip = false;
  for (const { 0: brace, index } of css.matchAll(/[{}]/g)) {
    if (brace === "{") {
      if (!depth++) {
        const before = css.slice(from, index);
        skip = before.lastIndexOf("@") > before.lastIndexOf(";");
      }
    } else if (depth && !--depth) {
      if (!skip) rules += css.slice(from, index + 1);
      from = index + 1;
    }
  }
  return rules;
}
const single = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(
    " ",
  ),
);
const tagStart = /<(\/?)([a-z][^\s/>]*)/iy;
const attribute =
  /[\s/]*([^\s/>][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)?))?/y;
const tagEnd = />/g;
const commentEnd = /--!?>/g;

// Some senders pad the preview line of a message with characters nobody sees.
const unusual = /[\u00AD\u034F\u200B-\u200F\u2060\uFEFF]/;
const padding = /\uFEFF|[\u00AD\u034F\u200B-\u200F\u2060]{3,}/g;
const invisible = /(^|\s)[\u00AD\u034F\u200B-\u200F\u2060]+(?=\s|$)/g;

let box: HTMLTextAreaElement | undefined;
/** Turns `&amp;` and the like into characters. This box only ever holds text. */
function decoded(text: string) {
  if (!text.includes("&")) return text;
  box ??= document.createElement("textarea");
  box.innerHTML = text.replaceAll("<", "&lt;");
  return box.textContent ?? "";
}
// "?a=1&copy=2" is no copyright sign, so names count only when ";" ends them.
const value = (text: string) =>
  decoded(text.replace(/&(?!\w+;|#\d|#x[\da-f])/gi, "&amp;"));

const cidRef = /\bcid:([^\s"'<>)]+)/gi;
/** Content-IDs referenced as `cid:...` inside an HTML message. */
export function cids(html: string): Set<string> {
  const found = new Set<string>();
  const sample = html.length > 500_000 ? html.slice(0, 500_000) : html;
  for (const match of sample.matchAll(cidRef)) {
    let id = match[1];
    try {
      id = decodeURIComponent(id);
    } catch {
      /* Keep raw cid if percent-encoding is invalid. */
    }
    found.add(id.trim().toLowerCase());
  }
  return found;
}

const plainDraftBlockTags = new Set(["html", "head", "body", "div", "p", "span"]);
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
  const withoutSlash = stripped.endsWith("/") ? stripped.slice(0, -1) : stripped;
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
        attrs.find(([k]) => k === "http-equiv")?.[1].trim().toLowerCase() ===
          "content-type";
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

/** What the words being read stand in. */
type Open = {
  tag: string;
  /** Where its tag stands in the message. */
  from: number;
  /** Its own line breaks count. */
  exact: boolean;
  link?: { href: string; targets: string[] };
  bold: number;
  italic: number;
  heading: 0 | 1 | 2 | 3;
  quote: number;
  /** Enclosing `ul` or `ol` counter state. */
  listBox?: { kind: "ul" | "ol"; count: number; id: number };
  /** Active `li` formatting inherited by descendants. */
  list?: "ul" | "ol";
  item?: number;
  listId?: number;
  ownBold?: boolean;
  ownItalic?: boolean;
  struck: number;
  ownStruck?: boolean;
  /** How much had been said before it. */
  start: number;
  /** The line breaks that follow it. */
  below?: number;
  /** How much had been read before it, for one that is only there for its height. */
  empty?: number;
  /** Where the innermost paragraph, list or the like around it stands. */
  block: number;
};

type PartStyle = {
  link?: { href: string; targets: string[] };
  bold?: true;
  italic?: true;
  struck?: true;
  heading?: 1 | 2 | 3;
  list?: "ul" | "ol";
  item?: number;
  listId?: number;
  quote?: number;
};
type Part = PartStyle & { text: string };

const samePartStyle = (a: PartStyle, b: PartStyle) =>
  a.link === b.link &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.struck === b.struck &&
  a.heading === b.heading &&
  a.list === b.list &&
  a.item === b.item &&
  a.listId === b.listId &&
  a.quote === b.quote;

/**
 * Reads formatted mail for its words, formatting and links, once from start to
 * end. The browser's own reader would need minutes for a small message that is
 * broken on purpose. Nothing in a message runs, and no picture or style is
 * requested.
 */
export function readable(html: string): Body {
  const parts: Part[] = [{ text: "" }];
  const open: Open[] = [
    { tag: "", from: 0, start: 0, exact: false, bold: 0, italic: 0, struck: 0, heading: 0, quote: 0, block: 0 },
  ];
  const places = new Map<string, number[]>();
  let at = 0,
    letters = 0,
    nextListId = 0;
  // What will stand between the last words and the next ones.
  let breaks = 0,
    space = false,
    cut = false;
  // A line with nothing but a hard space on it, which is how many leave a gap.
  let blank = false;
  let paragraph: Gaps = {};
  /** Ends the line, with room for a gap after it when `count` is 2. */
  function end(count: number) {
    if (!count) return;
    if (blank && breaks) breaks++;
    blank = false;
    breaks = Math.max(breaks, count);
  }
  // Where the outermost hidden element stands in `open`, 0 for none.
  let veil = 0;
  // The last one shown after all, and how much may still be read twice for it.
  let shown = -1,
    again = 2 * html.length;
  const endless = new Set<string>();

  function say(text: string) {
    if (cut) return;
    if (unusual.test(text))
      text = text.replace(padding, "").replace(invisible, "$1");
    if (/^\s/.test(text)) space = true;
    let words = text.trim();
    if (!words) {
      // An empty cell beside a full one leaves no gap.
      const beside =
        open[place("tr")].start !== letters &&
        open[place("td", "th")].start === letters;
      if (text.includes("\u00A0") && !beside) blank = true;
      return;
    }
    words = words.replace(/\s+/g, " ");
    const room = most.letters - letters;
    cut = words.length > room;
    if (room <= 0) return;
    const cur = open.at(-1)!;
    const style: PartStyle = {};
    if (cur.link) style.link = cur.link;
    if (cur.bold > 0) style.bold = true;
    if (cur.italic > 0) style.italic = true;
    if (cur.struck > 0) style.struck = true;
    if (cur.heading) style.heading = cur.heading;
    if (cur.list) {
      style.list = cur.list;
      style.item = cur.item;
      style.listId = cur.listId;
    }
    if (cur.quote > 0) style.quote = Math.min(cur.quote, 3);

    let last = parts.at(-1)!;
    const sameListNextItem =
      !!last.list &&
      last.list === style.list &&
      (last.listId === style.listId ? last.item !== style.item : breaks <= 2);
    const breakCount = sameListNextItem
      ? Math.min(breaks || 1, 1)
      : Math.min(breaks, 2);
    const before =
      letters && breakCount
        ? "\n".repeat(breakCount)
        : letters && space
          ? " "
          : "";

    if (!letters) {
      parts[0] = { text: "", ...style };
      last = parts[0];
    } else if (!(style.heading && breakCount >= 2) && samePartStyle(last, style)) {
      last.text += before;
    } else {
      let placed = false;
      if (before) {
        const sep: PartStyle = {};
        const commonQuote = Math.min(last.quote ?? 0, style.quote ?? 0);
        if (commonQuote > 0) sep.quote = commonQuote;
        if (last.link && last.link === style.link) sep.link = last.link;
        if (!breakCount) {
          if (last.heading && last.heading === style.heading)
            sep.heading = last.heading;
          if (
            last.list &&
            last.list === style.list &&
            last.item === style.item &&
            last.listId === style.listId
          ) {
            sep.list = last.list;
            sep.item = last.item;
            sep.listId = last.listId;
          }
          if (last.bold && style.bold) sep.bold = true;
          if (last.italic && style.italic) sep.italic = true;
          if (last.struck && style.struck) sep.struck = true;
        }
        if (samePartStyle(last, sep)) {
          last.text += before;
        } else if (samePartStyle(sep, style) && !style.link) {
          if (parts.length >= most.pieces) {
            cut = true;
            return;
          }
          parts.push((last = { text: before, ...style }));
          placed = true;
        } else {
          if (parts.length >= most.pieces) {
            cut = true;
            return;
          }
          parts.push((last = { text: before, ...sep }));
        }
      }
      if (!placed) {
        if (parts.length >= most.pieces) {
          cut = true;
          return;
        }
        parts.push((last = { text: "", ...style }));
      }
    }
    words = words.slice(0, room);
    last.text += words;
    letters += before.length + words.length;
    breaks = 0;
    blank = false;
    space = /\s$/.test(text);
  }
  /** Says text of which the line breaks count. */
  function recite(text: string) {
    text.split(/\r\n?|\n/).forEach((line, i) => {
      if (i) breaks++;
      say(line);
    });
  }
  function enter(one: Open) {
    if (open.length >= most.depth) return;
    if (!places.has(one.tag)) places.set(one.tag, []);
    places.get(one.tag)!.push(open.length);
    open.push(one);
  }
  function leave() {
    const last = open.pop()!;
    places.get(last.tag)?.pop();
    return last;
  }
  /** Where the innermost of these stands, 0 for nowhere. */
  const place = (...tags: string[]) =>
    Math.max(...tags.map((tag) => places.get(tag)?.at(-1) ?? 0));
  /**
   * Whoever hides something also ends it. When that was forgotten, the rest of
   * the message would go with it, so it is read again and shown.
   */
  function unveil() {
    const { from } = open[veil];
    while (open.length > veil) leave();
    again -= at - from;
    at = shown = from;
    veil = 0;
    return true;
  }
  /** Says whether something has to be read again first. */
  function close(tag: string, lists: string[] = []) {
    const from = place(tag);
    // A tag inside a table never closes what is outside of it or of its cell.
    const around =
      tag === "table"
        ? []
        : inTable.has(tag)
          ? ["table"]
          : ["table", "td", "th", ...lists];
    if (!from || from < place(...around)) return false;
    const hidden = !!veil && veil <= from;
    // Bold words or a link may end inside a paragraph that began in them. Only
    // they end then, and the paragraph goes on.
    const inline = !gap(tag) && !inTable.has(tag);
    if (inline && open.at(-1)!.block > from && !hidden) {
      const closed = open[from];
      if (tag === "a")
        for (let i = from; i < open.length; i++) delete open[i].link;
      if (closed.ownBold)
        for (let i = from; i < open.length; i++)
          open[i].bold = Math.max(0, open[i].bold - 1);
      if (closed.ownItalic)
        for (let i = from; i < open.length; i++)
          open[i].italic = Math.max(0, open[i].italic - 1);
      if (closed.ownStruck)
        for (let i = from; i < open.length; i++)
          open[i].struck = Math.max(0, open[i].struck - 1);
      closed.tag = "";
      places.get(tag)!.pop();
      return false;
    }
    if (veil > from) return unveil();
    let link: Open["link"];
    while (open.length > from) {
      const last = leave();
      if (hidden) continue;
      if ((last.tag === "ul" || last.tag === "ol") && open.at(-1)?.list)
        end(1);
      else if (last.tag === "td" || last.tag === "th") {
        // The gap below a cell comes after its whole row.
        const row = open[place("tr")];
        if (row.tag === "tr") {
          if (last.below === 2) row.below = 2;
          // A hard space leaves a gap only when the whole row has no more.
          if (
            row.start === letters &&
            (last.empty === letters || (blank && last.start === letters))
          )
            row.empty = letters;
        }
        if (last.start === letters) blank = false;
        space = true;
      } else end(last.empty === letters ? 2 : (last.below ?? gap(last.tag)));
      if (last.tag === "a") link = last.link;
    }
    if (veil === from) veil = 0;
    // A link goes on past the bold words or paragraph it was started in.
    if (link && tag !== "a" && !inTable.has(tag))
      enter({
        ...open.at(-1)!,
        tag: "a",
        link,
        listBox: undefined,
        ownBold: false,
        ownItalic: false,
        ownStruck: false,
        below: undefined,
        empty: undefined,
      });
    return false;
  }
  /** Moves on to just after the mark, or to the end without one. */
  function pass(mark: RegExp, from: number) {
    mark.lastIndex = from;
    at = mark.test(html) ? mark.lastIndex : html.length;
  }

  for (let step = 0; ; step++) {
    if (letters >= most.letters || step >= most.steps || cut) break;
    if (at >= html.length && !(veil && unveil())) break;
    const next = html.indexOf("<", at);
    const to = next < 0 ? html.length : next;
    if (to > at && !veil) {
      const text = decoded(html.slice(at, Math.min(to, at + 1e6)));
      (open.at(-1)!.exact ? recite : say)(text);
      cut ||= to > at + 1e6;
    }
    at = to;
    if (next < 0) continue;

    tagStart.lastIndex = at;
    const found = tagStart.exec(html);
    if (!found) {
      if (html.startsWith("<!--", at)) pass(commentEnd, at + 2);
      else if (/[!?/]/.test(html[at + 1])) pass(tagEnd, at);
      else {
        if (!veil) say("<");
        at++;
      }
      continue;
    }
    const from = at;
    const tag = found[2].toLowerCase();
    let href: string | undefined,
      alt: string | undefined,
      style: string | undefined,
      height: string | undefined,
      startAttr: string | undefined;
    let hidden = unseen.has(tag);
    attribute.lastIndex = tagStart.lastIndex;
    for (at = attribute.lastIndex; ; at = attribute.lastIndex) {
      const one = attribute.exec(html);
      if (!one) break;
      const text = one[2] ?? one[3] ?? one[4] ?? "";
      const name = one[1].toLowerCase();
      if (name === "href") href ??= text;
      else if (name === "alt") alt ??= text;
      else if (name === "style") style ??= text;
      else if (name === "height") height ??= text;
      else if (name === "start") startAttr ??= text;
      else if (name === "hidden") hidden = true;
    }
    pass(tagEnd, at);
    if (tag === "br") {
      if (!veil) {
        breaks++;
        blank = false;
      }
      continue;
    }
    if (found[1]) {
      close(tag);
      continue;
    }
    // In a drawing, a slash ends an element right away.
    if (html[at - 2] === "/" && place("svg", "math")) continue;
    const last = endless.has(tag) ? undefined : raw.get(tag);
    if (last) {
      last.lastIndex = at;
      const stop = last.exec(html);
      if (stop) {
        if (tag === "style")
          for (const [, rule] of always(
            html.slice(at, Math.min(stop.index, at + 50_000)),
          ).matchAll(paragraphRule))
            paragraph = { ...paragraph, ...gaps(rule) };
        at = stop.index;
      }
      else endless.add(tag);
      continue;
    }
    // Where one of these starts, others end.
    if (tag === "a" && close("a")) continue;
    if (gap(tag) && close("p")) continue;
    if (tag === "table" && place("table") > place("td", "th", "caption"))
      if (close("table")) continue;
    const lists = inTable.has(tag) ? [] : ["ul", "ol", "dl"];
    if (siblings.get(tag)?.some((other) => close(other, lists))) continue;

    // Of two declarations for the same thing, the last one counts.
    const styles: Record<string, string> = {};
    for (const [, name, is] of style?.matchAll(declaration) ?? [])
      styles[name.toLowerCase()] = is.toLowerCase();
    hidden ||= styles.display === "none" || styles.visibility === "hidden";
    hidden &&= from > shown && again > 0;
    const parent = open.at(-1)!;
    const usual = gap(tag);
    // Lists, quotes and headings always stand apart here.
    const cell = tag === "td" || tag === "th";
    const room: Gaps = {
      ...(tag === "p" && paragraph),
      ...((tag === "p" || cell || usual === 1) && gaps(style)),
    };
    if (height && (cell || usual === 1) && tall(height)) room.high = true;
    if (!veil && !hidden) {
      // Nested list inside an item separates by one line, not a full paragraph gap.
      if ((tag === "ul" || tag === "ol") && parent.list) end(1);
      // Cells share a line, so only the first one can leave a gap above it.
      else if (!cell || breaks) end(room.above ?? usual);
      if (tag === "img" && alt) recite(value(alt));
    }
    if (single.has(tag) || open.length >= most.depth) continue;
    if (hidden) veil ||= open.length;
    const spaces = styles["white-space"];
    const target = tag === "a" && href ? value(href) : "";
    const weight = styles["font-weight"];
    const fontStyle = styles["font-style"];
    const ownBold = boldTags.has(tag) || (!!weight && boldWeights.has(weight));
    const bold =
      weight && normalWeights.has(weight) && !boldTags.has(tag)
        ? 0
        : parent.bold + (ownBold ? 1 : 0);
    const ownItalic =
      italicTags.has(tag) || fontStyle === "italic" || fontStyle === "oblique";
    const italic =
      fontStyle === "normal" && !italicTags.has(tag)
        ? 0
        : parent.italic + (ownItalic ? 1 : 0);
    const ownStruck = struckTags.has(tag) || crossed(style);
    const heading = headingOf(tag) || parent.heading;
    const quote =
      tag === "blockquote" ? Math.min(parent.quote + 1, 3) : parent.quote;
    let listBox: Open["listBox"];
    if (tag === "ul" || tag === "ol") {
      const startNum =
        tag === "ol" && startAttr ? Number.parseInt(startAttr, 10) : NaN;
      const initial =
        Number.isFinite(startNum) && startNum > 0 && startNum < 100_000
          ? startNum - 1
          : 0;
      listBox = { kind: tag, count: initial, id: ++nextListId };
    }
    let list = parent.list;
    let item = parent.item;
    let listId = parent.listId;
    if (tag === "li") {
      let owner: Open["listBox"];
      for (let i = open.length - 1; i >= 0; i--) {
        if (open[i].listBox) {
          owner = open[i].listBox;
          break;
        }
      }
      if (owner) {
        owner.count++;
        list = owner.kind;
        item = owner.count;
        listId = owner.id;
      } else {
        list = "ul";
        item = 1;
        listId = ++nextListId;
      }
    } else if (tag === "ul" || tag === "ol") {
      // Text directly in a nested list starts fresh when its own <li> opens.
      list = undefined;
      item = undefined;
      listId = undefined;
    }
    enter({
      tag,
      from,
      start: letters,
      exact: spaces ? spaces.startsWith("pre") : parent.exact || tag === "pre",
      link: tag !== "a" ? parent.link : parseLink(target),
      bold,
      italic,
      heading,
      quote,
      listBox,
      list,
      item,
      listId,
      ownBold,
      ownItalic,
      struck: parent.struck + (ownStruck ? 1 : 0),
      ownStruck,
      below: room.below,
      empty: room.high ? letters : undefined,
      block: gap(tag) ? open.length : parent.block,
    });
  }

  // Convert accumulated parts into Pieces, running honest() across full link
  // runs so split inline tags (e.g. <b>bank</b>.example) cannot fool it.
  const pieces: Piece[] = [];
  for (let i = 0; i < parts.length; ) {
    if (pieces.length >= most.pieces) {
      cut = true;
      break;
    }
    const part = parts[i];
    if (!part.text) {
      i++;
      continue;
    }
    if (part.link) {
      const link = part.link;
      let j = i + 1;
      while (j < parts.length && parts[j].link === link) j++;
      const combined = parts
        .slice(i, j)
        .map((p) => p.text)
        .join("");
      const checked = honest(combined, link.targets);
      const suffix =
        checked.length > combined.length ? checked.slice(combined.length) : "";
      for (let k = i; k < j; k++) {
        if (pieces.length >= most.pieces) {
          cut = true;
          break;
        }
        const p = parts[k];
        const text = k === j - 1 ? p.text + suffix : p.text;
        pieces.push(
          styled(text, {
            href: link.href,
            bold: p.bold,
            italic: p.italic,
            struck: p.struck,
            heading: p.heading,
            list: p.list,
            item: p.item,
            quote: p.quote,
          }),
        );
      }
      i = j;
    } else {
      const style: Style = {
        bold: part.bold,
        italic: part.italic,
        struck: part.struck,
        heading: part.heading,
        list: part.list,
        item: part.item,
        quote: part.quote,
      };
      const remaining = most.pieces - pieces.length;
      const linkedParts = autoLink(part.text, style, remaining);
      pieces.push(...linkedParts);
      i++;
    }
  }
  if (cut || at < html.length) pieces.push(rest);
  return simple(pieces);
}
