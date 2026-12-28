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
    if (!goals(href)) continue;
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
const each = (body: Body) => (typeof body === "string" ? [body] : body);
const wordsOf = (piece: Piece) =>
  typeof piece === "string" ? piece : piece.text;
/** The text alone, without where its links lead. */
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
    for (let text = wordsOf(piece); text;) {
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
/** The site or the people a link leads to, if it may be opened from here. */
function goals(href: string) {
  try {
    const { protocol, hostname, href: link } = new URL(href);
    if (/^https?:$/.test(protocol)) return [hostname.replace(/^www\./, "")];
    if (protocol === "mailto:") return people(link);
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
function honest(text: string, href: string) {
  const real = goals(href);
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
  /(?:^|;)\s*(display|visibility|white-space)\s*:\s*([\w-]+)/gi;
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

/** What the words being read stand in. */
type Open = {
  tag: string;
  /** Where its tag stands in the message. */
  from: number;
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
  const open: Open[] = [{ tag: "", from: 0, exact: false, block: 0 }];
  const places = new Map<string, number[]>();
  let at = 0,
    letters = 0;
  // What will stand between the last words and the next ones.
  let breaks = 0,
    space = false,
    bullet = "",
    cut = false;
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
    if (!words) return;
    words = words.replace(/\s+/g, " ");
    const room = most.letters - letters;
    cut = words.length > room;
    if (room <= 0) return;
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
    words = words.slice(0, room);
    last.text += words;
    letters += before.length + words.length;
    breaks = 0;
    bullet = "";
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
      if (tag === "a") for (const one of open.slice(from)) delete one.link;
      open[from].tag = "";
      places.get(tag)!.pop();
      return false;
    }
    if (veil > from) return unveil();
    let link: Open["link"];
    while (open.length > from) {
      const last = leave();
      if (hidden) continue;
      breaks += gap(last.tag);
      if (last.tag === "td" || last.tag === "th") space = true;
      if (last.tag === "li") bullet = "";
      if (last.tag === "a") link = last.link;
    }
    if (veil === from) veil = 0;
    // A link goes on past the bold words or paragraph it was started in.
    if (link && tag !== "a" && !inTable.has(tag))
      enter({ ...open.at(-1)!, tag: "a", link });
    return false;
  }
  /** Moves on to just after the mark, or to the end without one. */
  function pass(mark: RegExp, from: number) {
    mark.lastIndex = from;
    at = mark.test(html) ? mark.lastIndex : html.length;
  }

  for (let step = 0; ; step++) {
    if (letters >= most.letters || step >= most.steps) break;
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
      style: string | undefined;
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
      else if (name === "hidden") hidden = true;
    }
    pass(tagEnd, at);
    if (tag === "br") {
      if (!veil) breaks++;
      continue;
    }
    if (found[1]) {
      close(tag);
      continue;
    }
    // In a drawing, a slash ends an element right away.
    if (html[at - 2] === "/" && place("svg", "math")) continue;
    const end = endless.has(tag) ? undefined : raw.get(tag);
    if (end) {
      end.lastIndex = at;
      const stop = end.exec(html);
      if (stop) at = stop.index;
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
    if (!veil && !hidden) {
      breaks += gap(tag);
      if (tag === "li") bullet = "• ";
      if (tag === "img" && alt) recite(value(alt));
    }
    if (single.has(tag)) continue;
    if (hidden) veil ||= open.length;
    const parent = open.at(-1)!;
    const spaces = styles["white-space"];
    const target = tag === "a" && href ? value(href) : "";
    enter({
      tag,
      from,
      exact: spaces ? spaces.startsWith("pre") : parent.exact || tag === "pre",
      link:
        tag !== "a"
          ? parent.link
          : goals(target)
            ? { href: target }
            : undefined,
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
