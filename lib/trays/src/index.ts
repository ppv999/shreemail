/**
 * Custom Trays: their rules and limits. The browser and the server share them,
 * so an assistant cannot make a tray that the inbox would refuse.
 */

export const MAX_RULE_LENGTH = 2000;
export const MAX_RULE_TERMS = 50;
export const MAX_RULE_DEPTH = 5;

export type ValueField = "from" | "to" | "subject" | "label";
export type FlagField = "has:attachment" | "is:unread" | "is:starred";
export type TermField = ValueField | FlagField;

export type TermNode =
  | { type: "term"; field: ValueField; value: string }
  | { type: "term"; field: FlagField };

export type GroupNode = {
  type: "and" | "or";
  items: RuleNode[];
};

export type RuleNode = TermNode | GroupNode;

export type AmbiguousSuggestion = {
  rule: string;
  description: string;
};

export type ParseErrorKind =
  | "empty"
  | "limit"
  | "operator"
  | "bare"
  | "syntax"
  | "ambiguous";

export type ParseResult =
  | { ok: true; tree: RuleNode; terms: number; depth: number }
  | {
      ok: false;
      kind: ParseErrorKind;
      error: string;
      suggestions?: [AmbiguousSuggestion, AmbiguousSuggestion];
    };

const VALUE_FIELDS = new Set<string>(["from", "to", "subject", "label"]);
const SAFE_UNQUOTED = /^[A-Za-z0-9@._+%/-]+$/;
const CONTROL_CHARS = /[\x00-\x08\x0A-\x1F\x7F]/;

type FieldGroupToken =
  | { kind: "pipe"; raw: "|"; start: number; end: number }
  | { kind: "amp"; raw: "&"; start: number; end: number }
  | { kind: "or_kw"; raw: string; start: number; end: number }
  | { kind: "and_kw"; raw: string; start: number; end: number }
  | { kind: "term"; node: TermNode; raw: string; start: number; end: number };

type Token =
  | { kind: "lparen"; raw: "("; start: number; end: number }
  | { kind: "rparen"; raw: ")"; start: number; end: number }
  | { kind: "lbrace"; raw: "{"; start: number; end: number }
  | { kind: "rbrace"; raw: "}"; start: number; end: number }
  | { kind: "pipe"; raw: "|"; start: number; end: number }
  | { kind: "amp"; raw: "&"; start: number; end: number }
  | { kind: "or_kw"; raw: string; start: number; end: number }
  | { kind: "and_kw"; raw: string; start: number; end: number }
  | { kind: "term"; node: TermNode; raw: string; start: number; end: number }
  | {
      kind: "field_group";
      field: ValueField;
      brace: boolean;
      items: FieldGroupToken[];
      raw: string;
      start: number;
      end: number;
    };

type LexResult =
  | { ok: true; tokens: Token[] }
  | { ok: false; kind: ParseErrorKind; error: string };

const ALLOWED_LIST =
  "from:, to:, subject:, label:, has:attachment, is:unread, or is:starred";

function isSpace(ch: string) {
  return ch === " " || ch === "\t";
}

function isDelimiter(ch: string) {
  return (
    isSpace(ch) ||
    ch === "(" ||
    ch === ")" ||
    ch === "{" ||
    ch === "}" ||
    ch === "|" ||
    ch === "&"
  );
}

function lex(input: string): LexResult {
  if (input.length > MAX_RULE_LENGTH) {
    return {
      ok: false,
      kind: "limit",
      error: `Rule is too long (maximum ${MAX_RULE_LENGTH.toLocaleString("en-US")} characters).`,
    };
  }
  if (CONTROL_CHARS.test(input)) {
    return {
      ok: false,
      kind: "syntax",
      error: "Rules must be a single line without control characters.",
    };
  }

  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    while (i < len && isSpace(input[i])) i++;
    if (i >= len) break;

    const ch = input[i];
    if (ch === "(") {
      tokens.push({ kind: "lparen", raw: "(", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen", raw: ")", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === "{") {
      tokens.push({ kind: "lbrace", raw: "{", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === "}") {
      tokens.push({ kind: "rbrace", raw: "}", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === "|") {
      tokens.push({ kind: "pipe", raw: "|", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === "&") {
      tokens.push({ kind: "amp", raw: "&", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === '"') {
      return {
        ok: false,
        kind: "bare",
        error: `Plain words cannot be used because they search the text of the mail. Use ${ALLOWED_LIST}.`,
      };
    }

    const start = i;
    while (i < len && !isDelimiter(input[i]) && input[i] !== ":" && input[i] !== '"') {
      i++;
    }

    // No colon immediately following: keyword or bare word / unsupported negation.
    if (i >= len || input[i] !== ":") {
      // Consume until next delimiter to show the full offending word.
      while (i < len && !isDelimiter(input[i])) i++;
      const word = input.slice(start, i);
      const upper = word.toUpperCase();
      if (upper === "OR") {
        tokens.push({ kind: "or_kw", raw: word, start, end: i });
        continue;
      }
      if (upper === "AND") {
        tokens.push({ kind: "and_kw", raw: word, start, end: i });
        continue;
      }
      if (word.startsWith("-") || upper === "NOT" || word.startsWith("!")) {
        return {
          ok: false,
          kind: "operator",
          error: `Negation (${word}) is not supported in trays. Use ${ALLOWED_LIST}.`,
        };
      }
      return {
        ok: false,
        kind: "bare",
        error: `"${word}" is not allowed because plain words search the text of the mail. Use ${ALLOWED_LIST}.`,
      };
    }

    // Saw ':' at input[i].
    const prefix = input.slice(start, i);
    i++; // consume ':'

    if (!prefix) {
      return {
        ok: false,
        kind: "syntax",
        error: `Expected a field name before ":". Use ${ALLOWED_LIST}.`,
      };
    }
    if (prefix.startsWith("-") || prefix.startsWith("!")) {
      return {
        ok: false,
        kind: "operator",
        error: `Negation (${prefix}:) is not supported in trays. Use ${ALLOWED_LIST}.`,
      };
    }

    const op = prefix.toLowerCase();

    if (
      VALUE_FIELDS.has(op) &&
      i < len &&
      (input[i] === "(" || input[i] === "{")
    ) {
      const isBrace = input[i] === "{";
      const closeChar = isBrace ? "}" : ")";
      i++; // consume '(' or '{'
      const groupItems: FieldGroupToken[] = [];
      let closed = false;

      while (i < len) {
        while (i < len && isSpace(input[i])) i++;
        if (i >= len) break;

        const gch = input[i];
        if (gch === closeChar) {
          i++;
          closed = true;
          break;
        }
        if (gch === "(" || gch === "{") {
          return {
            ok: false,
            kind: "syntax",
            error: `Nested brackets inside a grouped ${op}: value are not supported.`,
          };
        }
        if (gch === ")" || gch === "}") {
          return {
            ok: false,
            kind: "syntax",
            error: `Unexpected "${gch}".`,
          };
        }
        if (gch === "|") {
          groupItems.push({ kind: "pipe", raw: "|", start: i, end: i + 1 });
          i++;
          continue;
        }
        if (gch === "&") {
          groupItems.push({ kind: "amp", raw: "&", start: i, end: i + 1 });
          i++;
          continue;
        }

        const itemStart = i;
        if (gch === '"') {
          i++; // consume opening quote
          let qVal = "";
          let qClosed = false;
          while (i < len) {
            const c = input[i];
            if (
              c === "\\" &&
              i + 1 < len &&
              (input[i + 1] === '"' || input[i + 1] === "\\")
            ) {
              qVal += input[i + 1];
              i += 2;
              continue;
            }
            if (c === '"') {
              i++;
              qClosed = true;
              break;
            }
            qVal += c;
            i++;
          }
          if (!qClosed) {
            return {
              ok: false,
              kind: "syntax",
              error: "Closing quote is missing.",
            };
          }
          if (i < len && !isDelimiter(input[i])) {
            return {
              ok: false,
              kind: "syntax",
              error: "Put a space or operator after a quoted value.",
            };
          }
          const trimmedQ = qVal.trim();
          if (!trimmedQ || !trimmedQ.replace(/["\\\s]/g, "")) {
            return {
              ok: false,
              kind: "syntax",
              error: `Add a value after ${op}:.`,
            };
          }
          groupItems.push({
            kind: "term",
            node: { type: "term", field: op as ValueField, value: trimmedQ },
            raw: input.slice(itemStart, i),
            start: itemStart,
            end: i,
          });
          continue;
        }

        while (i < len && !isDelimiter(input[i])) {
          if (input[i] === '"') {
            return {
              ok: false,
              kind: "syntax",
              error: `Wrap the whole value in quotes after ${op}:.`,
            };
          }
          i++;
        }
        const word = input.slice(itemStart, i);
        const upper = word.toUpperCase();
        if (upper === "OR") {
          groupItems.push({ kind: "or_kw", raw: word, start: itemStart, end: i });
          continue;
        }
        if (upper === "AND") {
          groupItems.push({ kind: "and_kw", raw: word, start: itemStart, end: i });
          continue;
        }
        if (word.startsWith("-") || word.startsWith("!") || upper === "NOT") {
          return {
            ok: false,
            kind: "operator",
            error: `Negation (${word}) is not supported in trays. Use ${ALLOWED_LIST}.`,
          };
        }
        const trimmedW = word.trim();
        if (!trimmedW || !trimmedW.replace(/["\\\s]/g, "")) {
          return {
            ok: false,
            kind: "syntax",
            error: `Add a value after ${op}:.`,
          };
        }
        groupItems.push({
          kind: "term",
          node: { type: "term", field: op as ValueField, value: trimmedW },
          raw: word,
          start: itemStart,
          end: i,
        });
      }

      if (!closed) {
        return {
          ok: false,
          kind: "syntax",
          error: isBrace ? 'Missing closing "}".' : 'Missing closing ")".',
        };
      }
      if (!groupItems.length) {
        return {
          ok: false,
          kind: "syntax",
          error: "Empty brackets are not allowed.",
        };
      }

      tokens.push({
        kind: "field_group",
        field: op as ValueField,
        brace: isBrace,
        items: groupItems,
        raw: input.slice(start, i),
        start,
        end: i,
      });
      continue;
    }

    let value = "";

    if (i < len && input[i] === '"') {
      i++; // consume opening quote
      let closed = false;
      while (i < len) {
        const c = input[i];
        if (c === "\\" && i + 1 < len && (input[i + 1] === '"' || input[i + 1] === "\\")) {
          value += input[i + 1];
          i += 2;
          continue;
        }
        if (c === '"') {
          i++;
          closed = true;
          break;
        }
        value += c;
        i++;
      }
      if (!closed) {
        return {
          ok: false,
          kind: "syntax",
          error: "Closing quote is missing.",
        };
      }
      if (i < len && !isDelimiter(input[i])) {
        return {
          ok: false,
          kind: "syntax",
          error: "Put a space or operator after a quoted value.",
        };
      }
    } else {
      const valStart = i;
      while (i < len && !isDelimiter(input[i])) {
        if (input[i] === '"') {
          return {
            ok: false,
            kind: "syntax",
            error: `Wrap the whole value in quotes after ${op}:.`,
          };
        }
        i++;
      }
      value = input.slice(valStart, i);
    }

    const raw = input.slice(start, i);

    if (op === "has") {
      if (value.toLowerCase() === "attachment") {
        tokens.push({
          kind: "term",
          node: { type: "term", field: "has:attachment" },
          raw,
          start,
          end: i,
        });
        continue;
      }
      return {
        ok: false,
        kind: "operator",
        error: value
          ? `"${op}:${value}" is not allowed in trays. Only has:attachment is supported.`
          : `Use has:attachment to match mail with attachments.`,
      };
    }

    if (op === "is") {
      const lowered = value.toLowerCase();
      if (lowered === "unread") {
        tokens.push({
          kind: "term",
          node: { type: "term", field: "is:unread" },
          raw,
          start,
          end: i,
        });
        continue;
      }
      if (lowered === "starred") {
        tokens.push({
          kind: "term",
          node: { type: "term", field: "is:starred" },
          raw,
          start,
          end: i,
        });
        continue;
      }
      return {
        ok: false,
        kind: "operator",
        error: value
          ? `"${op}:${value}" is not allowed in trays. Only is:unread and is:starred are supported.`
          : `Use is:unread or is:starred.`,
      };
    }

    if (!VALUE_FIELDS.has(op)) {
      return {
        ok: false,
        kind: "operator",
        error: `"${op}:" is not allowed in trays because it can search outside allowed fields or text. Use ${ALLOWED_LIST}.`,
      };
    }

    const trimmedValue = value.trim();
    if (!trimmedValue || !trimmedValue.replace(/["\\\s]/g, "")) {
      return {
        ok: false,
        kind: "syntax",
        error: `Add a value after ${op}:.`,
      };
    }

    tokens.push({
      kind: "term",
      node: { type: "term", field: op as ValueField, value: trimmedValue },
      raw,
      start,
      end: i,
    });
  }

  return { ok: true, tokens };
}

type ParsedOperand = {
  node: RuleNode;
  start: number;
  end: number;
};

type SeqOp = {
  op: "and" | "or";
  rawSep: string;
};

function buildDisambiguated(
  input: string,
  operands: ParsedOperand[],
  ops: SeqOp[],
  inBraces: boolean,
  groupKind: "and" | "or",
): string {
  // Split operands into runs connected by `groupKind`; wrap runs of length >= 2.
  const runs: { startIdx: number; endIdx: number }[] = [];
  let runStart = 0;
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].op !== groupKind) {
      runs.push({ startIdx: runStart, endIdx: i });
      runStart = i + 1;
    }
  }
  runs.push({ startIdx: runStart, endIdx: operands.length - 1 });

  const parts: string[] = [];
  for (let r = 0; r < runs.length; r++) {
    const { startIdx, endIdx } = runs[r];
    if (r > 0) {
      parts.push(ops[startIdx - 1].rawSep);
    }
    const slice = input.slice(operands[startIdx].start, operands[endIdx].end);
    if (endIdx > startIdx) {
      // Inside { ... }, grouping an OR run uses { ... } so implicit space keeps meaning OR.
      if (inBraces && groupKind === "or") {
        parts.push(`{${slice}}`);
      } else {
        parts.push(`(${slice})`);
      }
    } else {
      parts.push(slice);
    }
  }

  const seqStart = operands[0].start;
  const seqEnd = operands[operands.length - 1].end;
  const rebuilt = parts.join("");

  // If the ambiguity occurred inside { ... } and we grouped OR runs,
  // the outer separator is now AND, so replace the outer braces with parens.
  if (inBraces && groupKind === "or") {
    const openPos = input.lastIndexOf("{", seqStart - 1);
    const closePos = input.indexOf("}", seqEnd);
    if (openPos >= 0 && closePos >= 0) {
      return (
        input.slice(0, openPos) + `(${rebuilt})` + input.slice(closePos + 1)
      );
    }
  }

  return input.slice(0, seqStart) + rebuilt + input.slice(seqEnd);
}

function buildDisambiguatedTree(
  operands: RuleNode[],
  ops: ("and" | "or")[],
  groupKind: "and" | "or",
): RuleNode {
  const runs: RuleNode[] = [];
  let runStart = 0;
  for (let i = 0; i < ops.length; i++) {
    if (ops[i] !== groupKind) {
      const slice = operands.slice(runStart, i + 1);
      runs.push(
        slice.length > 1 ? { type: groupKind, items: slice } : slice[0],
      );
      runStart = i + 1;
    }
  }
  const tail = operands.slice(runStart);
  runs.push(tail.length > 1 ? { type: groupKind, items: tail } : tail[0]);
  return {
    type: groupKind === "and" ? "or" : "and",
    items: runs,
  };
}

/**
 * Parses a tray rule in linear time into a bounded AST.
 * Refuses bare words, unsupported operators, and unbracketed mixed AND/OR.
 */
export function parseTrayRule(input: string): ParseResult {
  return parseInternal(input, true);
}

function parseInternal(input: string, includeSuggestions: boolean): ParseResult {
  const lexed = lex(input);
  if (!lexed.ok) return lexed;
  const { tokens } = lexed;
  if (!tokens.length) {
    return {
      ok: false,
      kind: "empty",
      error: "Add at least one condition.",
    };
  }

  let pos = 0;
  let termCount = 0;
  let maxDepth = 0;

  type Failure = Extract<ParseResult, { ok: false }>;
  let failure: Failure | undefined;

  function parseOperand(depth: number): ParsedOperand | undefined {
    if (failure) return undefined;
    const tok = tokens[pos];
    if (!tok) {
      failure = {
        ok: false,
        kind: "syntax",
        error: "Expected a condition.",
      };
      return undefined;
    }

    if (tok.kind === "term") {
      pos++;
      termCount++;
      if (termCount > MAX_RULE_TERMS) {
        failure = {
          ok: false,
          kind: "limit",
          error: `Rule has too many terms (maximum ${MAX_RULE_TERMS}).`,
        };
        return undefined;
      }
      return { node: tok.node, start: tok.start, end: tok.end };
    }

    if (tok.kind === "field_group") {
      const nextDepth = depth + 1;
      if (nextDepth > MAX_RULE_DEPTH) {
        failure = {
          ok: false,
          kind: "limit",
          error: `Rule is nested too deeply (maximum ${MAX_RULE_DEPTH} levels).`,
        };
        return undefined;
      }
      if (nextDepth > maxDepth) maxDepth = nextDepth;
      pos++;

      const items = tok.items;
      const implicitOp: "and" | "or" = tok.brace ? "or" : "and";
      let gPos = 0;
      const firstItem = items[gPos];
      if (!firstItem || firstItem.kind !== "term") {
        failure = {
          ok: false,
          kind: "syntax",
          error: firstItem
            ? `Expected a condition before "${firstItem.raw}".`
            : "Expected a condition.",
        };
        return undefined;
      }
      gPos++;
      termCount++;
      if (termCount > MAX_RULE_TERMS) {
        failure = {
          ok: false,
          kind: "limit",
          error: `Rule has too many terms (maximum ${MAX_RULE_TERMS}).`,
        };
        return undefined;
      }

      const operands: RuleNode[] = [firstItem.node];
      const ops: ("and" | "or")[] = [];
      let hasAnd = false;
      let hasOr = false;

      while (gPos < items.length) {
        const cur = items[gPos];
        let op: "and" | "or";
        if (cur.kind === "pipe" || cur.kind === "or_kw") {
          op = "or";
          gPos++;
          if (gPos >= items.length) {
            failure = {
              ok: false,
              kind: "syntax",
              error: `Expected a condition after "${cur.raw}".`,
            };
            return undefined;
          }
        } else if (cur.kind === "amp" || cur.kind === "and_kw") {
          op = "and";
          gPos++;
          if (gPos >= items.length) {
            failure = {
              ok: false,
              kind: "syntax",
              error: `Expected a condition after "${cur.raw}".`,
            };
            return undefined;
          }
        } else {
          op = implicitOp;
        }

        const nextItem = items[gPos];
        if (!nextItem || nextItem.kind !== "term") {
          failure = {
            ok: false,
            kind: "syntax",
            error: nextItem
              ? `Expected a condition before "${nextItem.raw}".`
              : "Expected a condition.",
          };
          return undefined;
        }
        gPos++;
        termCount++;
        if (termCount > MAX_RULE_TERMS) {
          failure = {
            ok: false,
            kind: "limit",
            error: `Rule has too many terms (maximum ${MAX_RULE_TERMS}).`,
          };
          return undefined;
        }

        if (op === "and") hasAnd = true;
        else hasOr = true;
        ops.push(op);
        operands.push(nextItem.node);
      }

      if (operands.length === 1) {
        return { node: operands[0], start: tok.start, end: tok.end };
      }

      if (hasAnd && hasOr) {
        if (!includeSuggestions) {
          failure = {
            ok: false,
            kind: "ambiguous",
            error:
              "AND and OR are mixed without brackets. Choose which grouping you mean:",
          };
          return undefined;
        }
        const prefix = input.slice(0, tok.start);
        const suffix = input.slice(tok.end);
        const hasOuter = prefix.trim().length > 0 || suffix.trim().length > 0;
        const makeCandidate = (groupKind: "and" | "or"): AmbiguousSuggestion => {
          const groupedTree = buildDisambiguatedTree(operands, ops, groupKind);
          const formatted = formatRuleLine(groupedTree);
          const rule =
            prefix + (hasOuter ? `(${formatted})` : formatted) + suffix;
          const check = parseInternal(rule, false);
          return {
            rule,
            description: check.ok ? describeRule(check.tree) : rule,
          };
        };
        failure = {
          ok: false,
          kind: "ambiguous",
          error:
            "AND and OR are mixed without brackets. Choose which grouping you mean:",
          suggestions: [makeCandidate("and"), makeCandidate("or")],
        };
        return undefined;
      }

      return {
        node: { type: hasOr ? "or" : "and", items: operands },
        start: tok.start,
        end: tok.end,
      };
    }

    if (tok.kind === "lparen" || tok.kind === "lbrace") {
      const nextDepth = depth + 1;
      if (nextDepth > MAX_RULE_DEPTH) {
        failure = {
          ok: false,
          kind: "limit",
          error: `Rule is nested too deeply (maximum ${MAX_RULE_DEPTH} levels).`,
        };
        return undefined;
      }
      if (nextDepth > maxDepth) maxDepth = nextDepth;
      const isBrace = tok.kind === "lbrace";
      const closeKind = isBrace ? "rbrace" : "rparen";
      const openStart = tok.start;
      pos++;

      const nextTok = tokens[pos];
      if (!nextTok) {
        failure = {
          ok: false,
          kind: "syntax",
          error: isBrace ? 'Missing closing "}".' : 'Missing closing ")".',
        };
        return undefined;
      }
      if (nextTok.kind === closeKind) {
        failure = {
          ok: false,
          kind: "syntax",
          error: "Empty brackets are not allowed.",
        };
        return undefined;
      }

      const inner = parseSequence(
        closeKind,
        isBrace ? "or" : "and",
        nextDepth,
      );
      if (!inner || failure) return undefined;

      const closer = tokens[pos];
      if (!closer || closer.kind !== closeKind) {
        failure = {
          ok: false,
          kind: "syntax",
          error: isBrace ? 'Missing closing "}".' : 'Missing closing ")".',
        };
        return undefined;
      }
      pos++;
      return { node: inner, start: openStart, end: closer.end };
    }

    if (tok.kind === "rparen" || tok.kind === "rbrace") {
      failure = {
        ok: false,
        kind: "syntax",
        error: `Unexpected "${tok.raw}".`,
      };
      return undefined;
    }

    failure = {
      ok: false,
      kind: "syntax",
      error: `Expected a condition before "${tok.raw}".`,
    };
    return undefined;
  }

  function parseSequence(
    stopKind: "eof" | "rparen" | "rbrace",
    implicitOp: "and" | "or",
    depth: number,
  ): RuleNode | undefined {
    const first = parseOperand(depth);
    if (!first || failure) return undefined;

    const operands: ParsedOperand[] = [first];
    const ops: SeqOp[] = [];
    let hasAnd = false;
    let hasOr = false;

    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (stopKind !== "eof" && tok.kind === stopKind) break;
      if (tok.kind === "rparen" || tok.kind === "rbrace") {
        failure = {
          ok: false,
          kind: "syntax",
          error: `Unexpected "${tok.raw}".`,
        };
        return undefined;
      }

      const prevEnd = operands[operands.length - 1].end;
      let op: "and" | "or";

      if (tok.kind === "pipe" || tok.kind === "or_kw") {
        op = "or";
        pos++;
        if (pos >= tokens.length || tokens[pos].kind === stopKind) {
          failure = {
            ok: false,
            kind: "syntax",
            error: `Expected a condition after "${tok.raw}".`,
          };
          return undefined;
        }
      } else if (tok.kind === "amp" || tok.kind === "and_kw") {
        op = "and";
        pos++;
        if (pos >= tokens.length || tokens[pos].kind === stopKind) {
          failure = {
            ok: false,
            kind: "syntax",
            error: `Expected a condition after "${tok.raw}".`,
          };
          return undefined;
        }
      } else {
        op = implicitOp;
      }

      const next = parseOperand(depth);
      if (!next || failure) return undefined;

      if (op === "and") hasAnd = true;
      else hasOr = true;
      ops.push({ op, rawSep: input.slice(prevEnd, next.start) });
      operands.push(next);
    }

    if (operands.length === 1) return operands[0].node;

    if (hasAnd && hasOr) {
      if (!includeSuggestions) {
        failure = {
          ok: false,
          kind: "ambiguous",
          error:
            "AND and OR are mixed without brackets. Choose which grouping you mean:",
        };
        return undefined;
      }
      const inBraces = stopKind === "rbrace";
      const andFirstRule = buildDisambiguated(
        input,
        operands,
        ops,
        inBraces,
        "and",
      );
      const orFirstRule = buildDisambiguated(
        input,
        operands,
        ops,
        inBraces,
        "or",
      );
      const describeCandidate = (rule: string): AmbiguousSuggestion => {
        const check = parseInternal(rule, false);
        return {
          rule,
          description: check.ok ? describeRule(check.tree) : rule,
        };
      };
      failure = {
        ok: false,
        kind: "ambiguous",
        error:
          "AND and OR are mixed without brackets. Choose which grouping you mean:",
        suggestions: [
          describeCandidate(andFirstRule),
          describeCandidate(orFirstRule),
        ],
      };
      return undefined;
    }

    return {
      type: hasOr ? "or" : "and",
      items: operands.map((o) => o.node),
    };
  }

  const tree = parseSequence("eof", "and", 0);
  if (failure) return failure;
  if (!tree) {
    return {
      ok: false,
      kind: "syntax",
      error: "Could not read this rule.",
    };
  }
  if (pos < tokens.length) {
    return {
      ok: false,
      kind: "syntax",
      error: `Unexpected "${tokens[pos].raw}".`,
    };
  }

  return { ok: true, tree, terms: termCount, depth: maxDepth };
}

/**
 * Escapes a value so nothing typed can break out of quotes, add an operator,
 * or escape the enclosing `in:inbox` scope.
 */
export function escapeGmailValue(raw: string): string {
  const clean = raw
    .replace(/[\x00-\x1F\x7F"\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return '""';
  if (SAFE_UNQUOTED.test(clean) && !clean.startsWith("-")) {
    return clean;
  }
  return `"${clean}"`;
}

function compileTerm(node: TermNode): string {
  if (!("value" in node)) {
    return node.field;
  }
  return `${node.field}:${escapeGmailValue(node.value)}`;
}

function compileNode(node: RuleNode): string {
  if (node.type === "term") return compileTerm(node);
  if (node.type === "and") {
    return node.items
      .map((child) =>
        child.type === "or" ? `(${compileNode(child)})` : compileNode(child),
      )
      .join(" ");
  }
  return node.items
    .map((child) =>
      child.type === "and" ? `(${compileNode(child)})` : compileNode(child),
    )
    .join(" OR ");
}

/**
 * Builds the Gmail search query strictly from the parsed tree.
 * Always scoped to `in:inbox`, with compound expressions wrapped in parentheses.
 */
export function toGmailQuery(tree: RuleNode): string {
  if (tree.type === "term") return `in:inbox ${compileTerm(tree)}`;
  return `in:inbox (${compileNode(tree)})`;
}

/**
 * Leaves out what these trays show, so that a message is in one place only.
 * One too many for a search is skipped: its mail then shows twice, not never.
 */
export function withoutTrays(trees: RuleNode[]): string {
  let query = "";
  for (const tree of trees) {
    const part =
      tree.type === "term" ? ` -${compileTerm(tree)}` : ` -(${compileNode(tree)})`;
    if (query.length + part.length <= MAX_RULE_LENGTH) query += part;
  }
  return query;
}

/** Formats a single term into editable rule-line syntax. */
export function formatRuleTerm(node: TermNode): string {
  if (!("value" in node)) {
    return node.field;
  }
  const value = node.value.trim();
  if (SAFE_UNQUOTED.test(value) && !value.startsWith("-")) {
    return `${node.field}:${value}`;
  }
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `${node.field}:"${escaped}"`;
}

/** Formats a RuleNode tree into a clean, unambiguous editable rule line. */
export function formatRuleLine(node: RuleNode): string {
  if (node.type === "term") return formatRuleTerm(node);
  if (node.type === "and") {
    return node.items
      .map((child) =>
        child.type === "or"
          ? `(${formatRuleLine(child)})`
          : formatRuleLine(child),
      )
      .join(" & ");
  }
  return node.items
    .map((child) =>
      child.type === "and"
        ? `(${formatRuleLine(child)})`
        : formatRuleLine(child),
    )
    .join(" | ");
}

function describeTermPhrase(node: TermNode): string {
  switch (node.field) {
    case "from":
      return `from ${node.value}`;
    case "to":
      return `to ${node.value}`;
    case "subject":
      return `with subject matching "${node.value}"`;
    case "label":
      return `labeled "${node.value}"`;
    case "has:attachment":
      return "with an attachment";
    case "is:unread":
      return "unread";
    case "is:starred":
      return "starred";
  }
}

function joinList(parts: string[], word: "and" | "or"): string {
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} ${word} ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, ${word} ${parts[parts.length - 1]}`;
}

function describeNode(node: RuleNode, parentType?: "and" | "or"): string {
  if (node.type === "term") return describeTermPhrase(node);
  const parts = node.items.map((child) => describeNode(child, node.type));
  const joined = joinList(parts, node.type);
  if (parentType && parentType !== node.type && node.items.length > 1) {
    return `(${joined})`;
  }
  return joined;
}

/** One plain English sentence explaining what the rule shows. */
export function describeRule(tree: RuleNode): string {
  if (tree.type === "term") {
    if (tree.field === "is:unread") return "Shows unread inbox mail.";
    if (tree.field === "is:starred") return "Shows starred inbox mail.";
    if (tree.field === "has:attachment")
      return "Shows inbox mail with an attachment.";
    return `Shows inbox mail ${describeTermPhrase(tree)}.`;
  }
  return `Shows inbox mail ${describeNode(tree)}.`;
}

export const MAX_SAVED_TRAYS = 20;
export const MAX_DISPLAYED_TRAYS = 5;
export const MAX_TRAY_NAME = 24;

export type CustomTray = {
  id: string;
  name: string;
  /** Exact rule line in the style the person typed. */
  rule: string;
  displayed: boolean;
};

export type ResolvedTray = CustomTray & {
  tree: RuleNode;
  /** Compiled Gmail search query, always scoped to `in:inbox`. */
  query: string;
};

export type TrayState = {
  showIcon: boolean;
  trays: ResolvedTray[];
};

export const NO_TRAYS: TrayState = Object.freeze({
  showIcon: true,
  trays: [],
});

export function normalizeAccount(address: string): string {
  return address.trim().toLowerCase();
}

export function validateTrayName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a tray name.";
  if (Array.from(trimmed).length > MAX_TRAY_NAME) {
    return `Tray name must be ${MAX_TRAY_NAME} characters or fewer.`;
  }
  return null;
}

const TRAY_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/** What is kept, without anything damaged or beyond the limits. */
export function cleanTrays(raw: unknown): TrayState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NO_TRAYS;
  }
  const record = raw as Record<string, unknown>;
  const showIcon = record.showIcon !== false;
  if (!Array.isArray(record.trays)) {
    return { showIcon, trays: [] };
  }
  const seenIds = new Set<string>();
  const trays: ResolvedTray[] = [];
  let displayedCount = 0;

  for (const item of record.trays) {
    if (trays.length >= MAX_SAVED_TRAYS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === "string" ? entry.id.trim() : "";
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const rule = typeof entry.rule === "string" ? entry.rule.trim() : "";
    if (!TRAY_ID_RE.test(id) || id.toLowerCase() === "inbox" || seenIds.has(id))
      continue;
    if (validateTrayName(name)) continue;
    const parsed = parseTrayRule(rule);
    if (!parsed.ok) continue;

    let displayed = entry.displayed === true;
    if (displayed && displayedCount >= MAX_DISPLAYED_TRAYS) {
      displayed = false;
    }
    if (displayed) displayedCount++;
    seenIds.add(id);
    trays.push({
      id,
      name,
      rule,
      displayed,
      tree: parsed.tree,
      query: toGmailQuery(parsed.tree),
    });
  }

  return { showIcon, trays };
}

/** What is written down of the trays: rules are read again from their text. */
export type SavedTrays = { showIcon: boolean; trays: CustomTray[] };
export function saveable(state: TrayState): SavedTrays {
  return {
    showIcon: state.showIcon,
    trays: state.trays.map(({ id, name, rule, displayed }) => ({
      id,
      name,
      rule,
      displayed,
    })),
  };
}
