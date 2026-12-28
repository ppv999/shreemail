/** A message as text, with its links kept apart when it has any. */
export type Piece = string | { text: string; href: string };
export type Body = string | Piece[];

// A message can be as long as its sender likes. This much of it is shown,
// about a short book, so opening one never keeps the browser busy.
const most = { letters: 200_000, steps: 50_000 };
const rest = "\n\n…\n\nThe rest of this long message is in Gmail.";

const address = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** Makes web addresses in plain text open when clicked. */
function split(text: string): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const { 0: found, index } of text.matchAll(address)) {
    // Punctuation after an address belongs to the sentence around it.
    let end = found.length;
    while (".,;:!?]}".includes(found[end - 1])) end--;
    let href = found.slice(0, end);
    if (href.endsWith(")") && !href.includes("(")) href = href.slice(0, -1);
    if (goal(href) === undefined) continue;
    if (index > from) pieces.push(text.slice(from, index));
    pieces.push({
      href,
      text: honest(href.length > 72 ? href.slice(0, 64) + "…" : href, href),
    });
    from = index + href.length;
  }
  if (from < text.length) pieces.push(text.slice(from));
  return pieces;
}
const simple = (pieces: Piece[]): Body =>
  pieces.every((piece) => typeof piece === "string") ? pieces.join("") : pieces;
export const linked = (text: string) =>
  simple(
    split(
      text.length > most.letters ? text.slice(0, most.letters) + rest : text,
    ),
  );
export const size = (body: Body) =>
  typeof body === "string"
    ? body.length
    : body.reduce(
        (sum, piece) =>
          sum + (typeof piece === "string" ? piece : piece.text).length,
        0,
      );

/** The site or the person a link leads to, if it may be opened from here. */
function goal(href: string) {
  try {
    const { protocol, hostname, pathname } = new URL(href);
    if (/^https?:$/.test(protocol)) return hostname.replace(/^www\./, "");
    if (protocol === "mailto:") return pathname.replace("%40", "@");
  } catch {
    /* Not an address. */
  }
  return;
}
const name = /((?:[\p{L}\p{N}-]+\.)+(?:\p{L}{2,}|xn--[a-z\d-]+))/iu.source;
// A web address anywhere in the words, or nothing but a site or an address.
const names = [
  `(?:https?://|\\bwww\\.)(?:www\\.)?${name}`,
  `^${name}(?:[/:?#]|$)`,
  `^[^\\s/@]+@${name}$`,
].map((form) => new RegExp(form, "iu"));
/**
 * The words of a link, with where it leads when they name another place. The
 * browser writes foreign letters in a site as "xn--", so those always show it.
 */
function honest(text: string, href: string) {
  const real = goal(href);
  if (!real || !/[.\uFF0E\u2024]/.test(text)) return text;
  const words = text
    .slice(0, 300)
    .normalize("NFKC")
    .replace(/\p{DI}/gu, "");
  const said = names
    .map((form) => form.exec(words)?.[1].toLowerCase())
    .find((found) => found);
  const site = real.slice(real.lastIndexOf("@") + 1).toLowerCase();
  return !said ||
    `.${said}`.endsWith(`.${site}`) ||
    `.${site}`.endsWith(`.${said}`)
    ? text
    : `${text} (${real.length > 72 ? "…" + real.slice(-64) : real})`;
}

const paragraphs = new Set(
  "p h1 h2 h3 h4 h5 h6 ul ol blockquote pre hr".split(" "),
);
const lines = new Set(
  "div tr li table center section article header footer dt dd".split(" "),
);
const gap = (tag: string) => (paragraphs.has(tag) ? 2 : lines.has(tag) ? 1 : 0);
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
const unusual = /[\u00AD\u034F\u200B-\u200F\u2060]/;
const padding = /[\u00AD\u034F\u200B-\u200F\u2060\uFEFF]{3,}/g;
const invisible = /(^|\s)[\u00AD\u034F\u200B-\u200F\u2060\uFEFF]+(?=\s|$)/g;

let box: HTMLTextAreaElement | undefined;
/** Turns `&amp;` and the like into characters. This box only ever holds text. */
function decoded(text: string) {
  if (!text.includes("&")) return text;
  box ??= document.createElement("textarea");
  box.innerHTML = text.replaceAll("<", "&lt;");
  return box.textContent ?? "";
}
// "?a=1&copy=2" is no copyright sign, so only what ends in ";" counts here.
const value = (text: string) => decoded(text.replace(/&(?!#?\w+;)/g, "&amp;"));

/** What the words being read stand in. */
type Open = {
  tag: string;
  hidden: boolean;
  /** Its own line breaks count. */
  exact: boolean;
  link?: { href: string };
  /** Where the innermost paragraph, list or the like around it stands. */
  block: number;
};

/**
 * Reads formatted mail for its words and links, once from start to end. The
 * browser's own reader would need minutes for a small message that is broken on
 * purpose. Nothing in a message runs, and no picture or style is requested.
 */
export function readable(html: string): Body {
  const parts: { text: string; link?: Open["link"] }[] = [{ text: "" }];
  const open: Open[] = [{ tag: "", hidden: false, exact: false, block: 0 }];
  const places = new Map<string, number[]>();
  let at = 0,
    letters = 0;
  // What will stand between the last words and the next ones.
  let breaks = 0,
    space = false,
    bullet = "",
    cut = false;

  function say(text: string) {
    let words = text.trim();
    if (unusual.test(words))
      words = words.replace(padding, " ").replace(invisible, "$1").trim();
    if (/^\s/.test(text)) space = true;
    if (!words) return;
    const { link } = open.at(-1)!;
    let last = parts.at(-1)!;
    const before =
      (letters && breaks
        ? "\n".repeat(Math.min(breaks, 2))
        : letters && space
          ? " "
          : "") + bullet;
    if (last.link !== link) {
      // Links hold only their words, not the space around them.
      if (last.link) parts.push((last = { text: "" }));
      last.text += before;
      if (link) parts.push((last = { text: "", link }));
    } else last.text += before;
    words = words.replace(/\s+/g, " ");
    cut ||= words.length > most.letters - letters;
    words = words.slice(0, most.letters - letters);
    last.text += words;
    letters += before.length + words.length;
    breaks = 0;
    bullet = "";
    space = /\s$/.test(text);
  }
  /** Says text of which the line breaks count. */
  function recite(text: string) {
    text.split("\n").forEach((line, i) => {
      if (i) breaks++;
      say(line);
    });
  }
  function enter(one: Open) {
    if (!places.has(one.tag)) places.set(one.tag, []);
    places.get(one.tag)!.push(open.length);
    open.push(one);
  }
  /** Where the innermost of these stands, 0 for nowhere. */
  const place = (...tags: string[]) =>
    Math.max(...tags.map((tag) => places.get(tag)?.at(-1) ?? 0));
  function close(tag: string, lists: string[] = []) {
    const from = place(tag);
    // A tag inside a table never closes what is outside of it or of its cell.
    const around =
      tag === "table"
        ? []
        : inTable.has(tag)
          ? ["table"]
          : ["table", "td", "th", ...lists];
    if (!from || from < place(...around)) return;
    // Bold words or a link may end inside a paragraph that began in them. Only
    // they end then, and the paragraph goes on.
    const inline = !gap(tag) && !inTable.has(tag);
    if (inline && open.at(-1)!.block > from && !open[from].hidden) {
      if (tag === "a") for (const one of open.slice(from)) delete one.link;
      open[from].tag = "";
      places.get(tag)!.pop();
      return;
    }
    let link: Open["link"];
    while (open.length > from) {
      const last = open.pop()!;
      places.get(last.tag)?.pop();
      if (last.hidden) continue;
      breaks += gap(last.tag);
      if (last.tag === "td" || last.tag === "th") space = true;
      if (last.tag === "li") bullet = "";
      if (last.tag === "a") link = last.link;
    }
    // A link goes on past the bold words or paragraph it was started in.
    if (link && tag !== "a" && !inTable.has(tag))
      enter({ ...open.at(-1)!, tag: "a", link });
  }
  /** Moves on to just after the mark, or to the end without one. */
  function pass(mark: RegExp, from: number) {
    mark.lastIndex = from;
    at = mark.test(html) ? mark.lastIndex : html.length;
  }

  for (let step = 0; at < html.length; step++) {
    if (letters >= most.letters || step >= most.steps) break;
    const around = open.at(-1)!;
    const next = html.indexOf("<", at);
    const to = next < 0 ? html.length : next;
    if (to > at && !around.hidden) {
      const text = decoded(html.slice(at, Math.min(to, at + 1e6)));
      cut ||= to > at + 1e6;
      (around.exact ? recite : say)(text);
    }
    at = to;
    if (next < 0) break;

    tagStart.lastIndex = at;
    const found = tagStart.exec(html);
    if (!found) {
      if (html.startsWith("<!--", at)) pass(commentEnd, at + 2);
      else if (/[!?/]/.test(html[at + 1])) pass(tagEnd, at);
      else {
        if (!around.hidden) say("<");
        at++;
      }
      continue;
    }
    const tag = found[2].toLowerCase();
    let href: string | undefined, alt: string | undefined;
    let style = "",
      hidden = unseen.has(tag);
    attribute.lastIndex = tagStart.lastIndex;
    for (at = attribute.lastIndex; ; at = attribute.lastIndex) {
      const one = attribute.exec(html);
      if (!one) break;
      const text = one[2] ?? one[3] ?? one[4] ?? "";
      const name = one[1].toLowerCase();
      if (name === "href") href ??= text;
      else if (name === "alt") alt ??= text;
      else if (name === "style") style ||= text;
      else if (name === "hidden") hidden = true;
    }
    pass(tagEnd, at);
    if (tag === "br") {
      if (!around.hidden) breaks++;
      continue;
    }
    if (found[1]) {
      close(tag);
      continue;
    }
    const end = raw.get(tag);
    if (end) {
      end.lastIndex = at;
      at = end.exec(html)?.index ?? html.length;
      continue;
    }
    if (tag === "a") close("a");
    if (gap(tag)) close("p");
    for (const other of siblings.get(tag) ?? [])
      close(other, inTable.has(tag) ? [] : ["ul", "ol", "dl"]);
    const parent = open.at(-1)!;
    hidden ||=
      parent.hidden ||
      /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
    if (!hidden) {
      breaks += gap(tag);
      if (tag === "li") bullet = "• ";
      if (tag === "img" && alt) recite(value(alt));
    }
    if (single.has(tag)) continue;
    const spaces = /white-space\s*:\s*(\w+)/i.exec(style)?.[1].toLowerCase();
    const target = tag === "a" && href ? value(href) : "";
    enter({
      tag,
      hidden,
      exact: spaces ? spaces.startsWith("pre") : parent.exact || tag === "pre",
      link:
        tag !== "a"
          ? parent.link
          : goal(target) === undefined
            ? undefined
            : { href: target },
      block: gap(tag) ? open.length : parent.block,
    });
  }
  const pieces = parts.flatMap(({ text, link }): Piece[] =>
    !text
      ? []
      : link
        ? [{ text: honest(text, link.href), href: link.href }]
        : split(text),
  );
  if (cut || at < html.length) pieces.push(rest);
  return simple(pieces);
}
