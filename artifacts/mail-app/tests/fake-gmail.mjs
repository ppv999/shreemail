// A small mailbox that answers like Gmail, so checks need no Google account.
// It follows Google's published behaviour: bundled reads answered in any order,
// partial answers, a history of changes, page tokens, and its refusals.
const encode = (text) => Buffer.from(text).toString("base64url");

function decodeEncodedWords(value) {
  return value.replace(
    /=\?UTF-8\?B\?([^?]+)\?=/gi,
    (_, b64) => Buffer.from(b64, "base64").toString(),
  );
}

function parseRawMime(rawBase64Url) {
  const raw = Buffer.from(rawBase64Url, "base64url").toString();
  const sep = raw.indexOf("\r\n\r\n");
  const head = sep >= 0 ? raw.slice(0, sep) : raw;
  const bodyPart = sep >= 0 ? raw.slice(sep + 4) : "";
  const unfolded = head.replace(/\r\n[ \t]+/g, " ");
  const headers = {};
  for (const line of unfolded.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const val = line.slice(colon + 1).trim();
    headers[name] = val;
  }
  const encoding = (headers["content-transfer-encoding"] ?? "").toLowerCase();
  const text =
    encoding === "base64"
      ? Buffer.from(bodyPart.replace(/\s+/g, ""), "base64").toString()
      : bodyPart;
  const subject = decodeEncodedWords(
    (headers.subject ?? "").replace(/\?=\s+=\?UTF-8\?B\?/gi, "?==?UTF-8?B?"),
  );
  return {
    raw,
    to: headers.to ?? "",
    cc: headers.cc ?? "",
    bcc: headers.bcc ?? "",
    subject,
    inReplyTo: headers["in-reply-to"] ?? "",
    references: headers.references ?? "",
    text,
  };
}

/** The part of an answer that `fields` asks for, as in "id,payload(body/data)". */
function pick(value, fields) {
  let at = 0;
  const name = () => {
    const from = at;
    while (at < fields.length && !",/()".includes(fields[at])) at++;
    return fields.slice(from, at);
  };
  const one = () => {
    const key = name();
    if (fields[at] === "/") {
      at++;
      return [key, Object.fromEntries([one()])];
    }
    if (fields[at] !== "(") return [key, null];
    at++;
    const inner = {};
    while (fields[at] !== ")") {
      const [key, part] = one();
      inner[key] = part;
      if (fields[at] === ",") at++;
    }
    at++;
    return [key, inner];
  };
  const tree = {};
  while (at < fields.length) {
    const [key, part] = one();
    tree[key] = part;
    at++;
  }
  const cut = (value, tree) => {
    if (!tree || value === undefined) return value;
    if (Array.isArray(value)) return value.map((item) => cut(item, tree));
    return Object.fromEntries(
      Object.entries(tree)
        .filter(([key]) => value[key] !== undefined)
        .map(([key, part]) => [key, cut(value[key], part)]),
    );
  };
  return cut(value, tree);
}

export function fakeGmail({ address = "me@example.invalid" } = {}) {
  const box = new Map();
  const drafts = new Map();
  const log = [];
  const asked = [];
  let step = 1000;
  let oldest = 1000;
  const record = (change) => log.push({ id: String(++step), ...change });
  const gmail = {
    /** Every message, by its id. */
    box,
    /** Every draft, by its draft id -> message id. */
    drafts,
    /** Every single request, bundled or not, in the order they came. */
    asked,
    /** How many requests travelled. A bundle is one. */
    trips: 0,
    keys: new Set(["good"]),
    /** Answers a request with a refusal when this returns a status. */
    refuse: () => undefined,
    /** Forgets old changes, as Gmail does after a while. */
    forget: () => void (oldest = step),
    add(message) {
      const m = {
        labels: ["INBOX", "UNREAD"],
        from: "Sender <sender@example.invalid>",
        to: address,
        subject: "Subject " + message.id,
        text: "Text of " + message.id,
        date: Date.now(),
        ...message,
      };
      m.threadId ??= "t-" + m.id;
      box.set(m.id, m);
      if (m.labels.includes("DRAFT")) {
        const draftId = m.draftId ?? "d-" + m.id;
        m.draftId = draftId;
        drafts.set(draftId, m.id);
      }
      record({ messagesAdded: [{ message: { id: m.id } }] });
      return m;
    },
    addDraft(draft = {}) {
      const id = draft.id ?? "dm" + ++step;
      const draftId = draft.draftId ?? "d" + step;
      return gmail.add({
        from: address,
        to: "",
        subject: "",
        text: "",
        ...draft,
        id,
        draftId,
        labels: ["DRAFT"],
      });
    },
    relabel(id, added, removed) {
      const m = box.get(id);
      m.labels = m.labels
        .filter((label) => !removed.includes(label))
        .concat(added.filter((label) => !m.labels.includes(label)));
      const change = (labelIds) => [
        { message: { id, threadId: m.threadId, labelIds: m.labels }, labelIds },
      ];
      if (added.length) record({ labelsAdded: change(added) });
      if (removed.length) record({ labelsRemoved: change(removed) });
    },
    remove(id) {
      const m = box.get(id);
      if (m?.draftId) drafts.delete(m.draftId);
      box.delete(id);
      record({ messagesDeleted: [{ message: { id } }] });
    },
    respond,
    async fetch(input, init) {
      if (init?.signal?.aborted) {
        throw new DOMException("The operation was aborted.", "AbortError");
      }
      const work = respond(
        init.method,
        new URL(input),
        new Headers(init.headers),
        init.body,
      );
      const result = init?.signal
        ? await new Promise((resolve, reject) => {
            const onAbort = () =>
              reject(
                new DOMException("The operation was aborted.", "AbortError"),
              );
            init.signal.addEventListener("abort", onAbort, { once: true });
            work.then(
              (val) => {
                init.signal.removeEventListener("abort", onAbort);
                resolve(val);
              },
              (err) => {
                init.signal.removeEventListener("abort", onAbort);
                reject(err);
              },
            );
          })
        : await work;
      const { status, headers, body } = result;
      return new Response(body, { status, headers });
    },
  };

  function matchTerm(m, raw) {
    const not = raw.startsWith("-");
    const text = not ? raw.slice(1) : raw;
    const colon = text.indexOf(":");
    if (colon > 0) {
      const op = text.slice(0, colon).toLowerCase();
      let val = text.slice(colon + 1);
      if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
        val = val.slice(1, -1);
      }
      const lower = val.toLowerCase();
      let found = false;
      if (op === "in" || op === "is") {
        found =
          lower === "anywhere" ||
          m.labels.includes({ drafts: "DRAFT" }[lower] ?? lower.toUpperCase());
      } else if (op === "label") {
        found = m.labels.some((l) => l.toLowerCase() === lower);
      } else if (op === "from") {
        found = (m.from ?? "").toLowerCase().includes(lower);
      } else if (op === "to") {
        found = `${m.to ?? ""} ${m.cc ?? ""}`.toLowerCase().includes(lower);
      } else if (op === "subject") {
        found = (m.subject ?? "").toLowerCase().includes(lower);
      } else if (op === "has" && lower === "attachment") {
        found = (m.attachments?.length ?? 0) > 0 || !!m.hasAttachments;
      } else {
        found = `${m.from} ${m.subject} ${m.text}`.toLowerCase().includes(lower);
      }
      return found !== not;
    }
    const word =
      text.startsWith('"') && text.endsWith('"') && text.length >= 2
        ? text.slice(1, -1)
        : text;
    const found = `${m.from} ${m.subject} ${m.text}`
      .toLowerCase()
      .includes(word.toLowerCase());
    return found !== not;
  }

  function tokenizeQuery(q) {
    const out = [];
    let i = 0;
    while (i < q.length) {
      while (i < q.length && /\s/.test(q[i])) i++;
      if (i >= q.length) break;
      const ch = q[i];
      if ("(){}".includes(ch) || (ch === "-" && "({".includes(q[i + 1] ?? " "))) {
        out.push(ch);
        i++;
        continue;
      }
      let tok = "";
      let inQuote = false;
      while (i < q.length) {
        const c = q[i];
        if (c === '"') {
          inQuote = !inQuote;
          tok += c;
          i++;
          continue;
        }
        if (!inQuote && (/\s/.test(c) || "(){}".includes(c))) break;
        tok += c;
        i++;
      }
      if (tok) out.push(tok);
    }
    return out;
  }

  const matches = (m, q) => {
    const tokens = tokenizeQuery(q);
    if (!tokens.length) return true;
    let pos = 0;
    const parseExpr = (stop, implicitOr = false) => {
      const orBranches = [];
      let andItems = [];
      while (pos < tokens.length && tokens[pos] !== stop) {
        let tok = tokens[pos];
        // A minus before a bracket leaves out what all of it finds.
        const not = tok === "-";
        if (not) tok = tokens[++pos];
        if (tok === "OR") {
          pos++;
          orBranches.push(andItems);
          andItems = [];
          continue;
        }
        if (tok === "AND") {
          pos++;
          continue;
        }
        let val;
        if (tok === "(") {
          pos++;
          val = parseExpr(")", false);
          if (tokens[pos] === ")") pos++;
        } else if (tok === "{") {
          pos++;
          val = parseExpr("}", true);
          if (tokens[pos] === "}") pos++;
        } else {
          pos++;
          val = matchTerm(m, tok);
        }
        if (not) val = !val;
        if (implicitOr) {
          orBranches.push([val]);
        } else {
          andItems.push(val);
        }
      }
      if (andItems.length) orBranches.push(andItems);
      return orBranches.some((branch) => branch.every(Boolean));
    };
    return parseExpr(null, false);
  };
  const page = (all, query, size) => {
    const from = Number(query.get("pageToken") ?? 0);
    const to = from + Number(query.get("maxResults") ?? size);
    return [all.slice(from, to), to < all.length ? String(to) : undefined];
  };
  function item(m, query) {
    const wanted = query.getAll("metadataHeaders").map((h) => h.toLowerCase());
    const headers = [
      ["From", m.from],
      ["To", m.to],
      ...(m.cc ? [["Cc", m.cc]] : []),
      ...(m.bcc ? [["Bcc", m.bcc]] : []),
      ["Subject", m.subject],
      ["Message-ID", m.messageId ?? `<${m.id}@example.invalid>`],
      ["X-Padding", "x".repeat(200)],
      ...(m.replyTo ? [["Reply-To", m.replyTo]] : []),
      ...(m.inReplyTo ? [["In-Reply-To", m.inReplyTo]] : []),
      ...(m.references ? [["References", m.references]] : []),
      [
        "Content-Type",
        m.opened
          ? "multipart/report; report-type=disposition-notification"
          : (m.type ??
            (m.html || m.attachments?.length || m.parts
              ? "multipart/alternative"
              : "text/plain; charset=UTF-8")),
      ],
    ].map(([name, value]) => ({ name, value }));
    const part = (mimeType, text) => ({
      mimeType,
      filename: "",
      body: { size: text.length, data: encode(text) },
    });
    const attachmentPart = (a) => {
      const raw = Buffer.isBuffer(a.data)
        ? a.data
        : Buffer.from(a.data ?? "");
      const headers = [];
      if (a.contentId) headers.push({ name: "Content-ID", value: a.contentId });
      if (a.disposition)
        headers.push({ name: "Content-Disposition", value: a.disposition });
      return {
        mimeType: a.mimeType ?? "application/octet-stream",
        filename: a.filename ?? "",
        ...(headers.length ? { headers } : {}),
        body: a.inlineData
          ? { size: a.size ?? raw.length, data: raw.toString("base64url") }
          : { size: a.size ?? raw.length, attachmentId: a.id },
      };
    };
    const full = query.get("format") !== "metadata";
    const isSimplePlain =
      !m.parts && !m.opened && !m.html && !(m.attachments?.length > 0);
    return {
      id: m.id,
      threadId: m.threadId,
      labelIds: m.labels,
      snippet: (m.snippet ?? m.text).slice(0, 100).replace(/'/g, "&#39;"),
      internalDate: String(m.date),
      sizeEstimate: 4000,
      payload: {
        mimeType: isSimplePlain ? "text/plain" : "multipart/alternative",
        headers: headers.filter(
          (h) => full || wanted.includes(h.name.toLowerCase()),
        ),
        ...(full
          ? isSimplePlain
            ? {
                filename: "",
                body: {
                  size: (m.text ?? "").length,
                  data: encode(m.text ?? ""),
                },
              }
            : {
                parts: m.parts
                  ? m.parts
                  : m.opened
                    ? [
                        part("text/plain", "Your message was opened."),
                        part(
                          "message/disposition-notification",
                          `Final-Recipient: rfc822; ${m.opened}\r\nDisposition: manual-action/MDN-sent-manually; displayed\r\n`,
                        ),
                      ]
                    : [
                        ...(m.text !== undefined
                          ? [part("text/plain", m.text)]
                          : []),
                        ...(m.html ? [part("text/html", m.html)] : []),
                        ...(m.attachments ?? []).map(attachmentPart),
                      ],
              }
          : {}),
      },
    };
  }
  function answer(method, url, body) {
    const path = url.pathname.replace("/gmail/v1/users/me/", "");
    const query = url.searchParams;
    const [, attMsgId, attId] =
      /^messages\/([^/]+)\/attachments\/([^/]+)$/.exec(path) ?? [];
    if (method === "GET" && attMsgId && attId) {
      const target = box.get(attMsgId);
      const att = target?.attachments?.find((a) => a.id === attId);
      if (!att) return;
      const raw = Buffer.isBuffer(att.data)
        ? att.data
        : Buffer.from(att.data ?? "");
      return { size: att.size ?? raw.length, data: raw.toString("base64url") };
    }
    if (path === "profile")
      return { emailAddress: address, historyId: String(step) };
    if (method === "GET" && path === "messages") {
      const everywhere = query.get("includeSpamTrash") === "true";
      const all = [...box.values()]
        .filter((m) => everywhere || !m.labels.includes("TRASH"))
        .filter((m) => matches(m, query.get("q") ?? ""))
        .sort((a, b) => b.date - a.date);
      const [found, nextPageToken] = page(all, query, 100);
      return {
        messages: found.map((m) => ({ id: m.id, threadId: m.threadId })),
        nextPageToken,
        resultSizeEstimate: all.length,
      };
    }
    const [, threadId] = /^threads\/([^/]+)$/.exec(path) ?? [];
    if (method === "GET" && threadId) {
      const all = [...box.values()]
        .filter((m) => m.threadId === threadId)
        .sort((a, b) => a.date - b.date);
      if (!all.length) return;
      return {
        id: threadId,
        historyId: String(step),
        messages: all.map((m) => item(m, query)),
      };
    }
    if (method === "GET" && path === "drafts") {
      const all = [...drafts.entries()]
        .map(([draftId, msgId]) => ({ draftId, m: box.get(msgId) }))
        .filter(({ m }) => m && !m.labels.includes("TRASH"))
        .sort((a, b) => b.m.date - a.m.date);
      const [found, nextPageToken] = page(all, query, 100);
      return {
        drafts: found.map(({ draftId, m }) => ({
          id: draftId,
          message: { id: m.id, threadId: m.threadId },
        })),
        nextPageToken,
        resultSizeEstimate: all.length,
      };
    }
    if (method === "POST" && path === "drafts") {
      const parsed = parseRawMime(body.message.raw);
      const draftId = "d" + ++step;
      const msgId = "dm" + step;
      const m = gmail.add({
        id: msgId,
        draftId,
        threadId: body.message.threadId || "t-" + msgId,
        labels: ["DRAFT"],
        from: address,
        to: parsed.to,
        cc: parsed.cc,
        bcc: parsed.bcc,
        subject: parsed.subject,
        text: parsed.text,
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        raw: parsed.raw,
        date: Date.now(),
      });
      return {
        id: draftId,
        message: { id: m.id, threadId: m.threadId, labelIds: m.labels },
      };
    }
    if (method === "POST" && path === "drafts/send") {
      const existingId = drafts.get(body.id);
      if (!existingId) return;
      const existing = box.get(existingId);
      drafts.delete(body.id);
      if (existing) box.delete(existingId);
      const rawStr = body.message?.raw
        ? Buffer.from(body.message.raw, "base64url").toString()
        : (existing?.raw ?? "");
      const parsed = body.message?.raw
        ? parseRawMime(body.message.raw)
        : existing;
      const sent = gmail.add({
        id: "sent" + step,
        threadId: body.message?.threadId || existing?.threadId,
        labels: ["SENT"],
        from: address,
        to: parsed?.to ?? "",
        cc: parsed?.cc ?? "",
        bcc: parsed?.bcc ?? "",
        subject: parsed?.subject ?? "",
        text: parsed?.text ?? "",
        raw: rawStr,
      });
      return { id: sent.id, threadId: sent.threadId, labelIds: sent.labels };
    }
    const [, draftId] = /^drafts\/([^/]+)$/.exec(path) ?? [];
    if (draftId) {
      const msgId = drafts.get(draftId);
      const m = msgId && box.get(msgId);
      if (!m) return;
      if (method === "GET") return { id: draftId, message: item(m, query) };
      if (method === "PUT") {
        const parsed = parseRawMime(body.message.raw);
        m.to = parsed.to;
        m.cc = parsed.cc;
        m.bcc = parsed.bcc;
        m.subject = parsed.subject;
        m.text = parsed.text;
        m.inReplyTo = parsed.inReplyTo;
        m.references = parsed.references;
        m.raw = parsed.raw;
        if (body.message.threadId) m.threadId = body.message.threadId;
        m.date = Date.now();
        record({ messagesAdded: [{ message: { id: m.id } }] });
        return {
          id: draftId,
          message: { id: m.id, threadId: m.threadId, labelIds: m.labels },
        };
      }
      if (method === "DELETE") {
        drafts.delete(draftId);
        box.delete(msgId);
        record({ messagesDeleted: [{ message: { id: msgId } }] });
        return { deleted: true };
      }
    }
    if (path === "history") {
      const start = Number(query.get("startHistoryId"));
      if (start < oldest) return;
      const [found, nextPageToken] = page(
        log.filter((change) => Number(change.id) > start),
        query,
        100,
      );
      return {
        history: found.length ? found : undefined,
        historyId: String(step),
        nextPageToken,
      };
    }
    if (method === "POST" && path === "messages/send") {
      const parsed = parseRawMime(body.raw);
      const sent = gmail.add({
        id: "sent" + step,
        threadId: body.threadId,
        labels: ["SENT"],
        from: address,
        to: parsed.to,
        cc: parsed.cc,
        bcc: parsed.bcc,
        subject: parsed.subject,
        text: parsed.text,
        raw: parsed.raw,
      });
      return { id: sent.id, threadId: body.threadId, labelIds: sent.labels };
    }
    const [, id, action] =
      /^messages\/([^/]+)(\/(?:modify|trash|untrash))?$/.exec(path) ?? [];
    const m = box.get(id);
    if (!m) return;
    if (action === "/modify") {
      gmail.relabel(id, body.addLabelIds, body.removeLabelIds);
      return { id, threadId: m.threadId, labelIds: m.labels };
    }
    if (action === "/trash") {
      gmail.relabel(id, ["TRASH"], ["INBOX"]);
      return { id, threadId: m.threadId, labelIds: m.labels };
    }
    if (action === "/untrash") {
      gmail.relabel(id, [], ["TRASH"]);
      return { id, threadId: m.threadId, labelIds: m.labels };
    }
    return item(m, query);
  }
  async function single(method, url, body, key) {
    const request = { method, url, path: url.pathname.split("/me/")[1], body };
    if (!gmail.keys.has(key)) return [401, { error: { code: 401 } }];
    asked.push(request);
    const refused = await gmail.refuse(request);
    if (refused)
      return [
        refused,
        {
          error: {
            code: refused,
            message:
              refused === 403 ? "User Rate Limit Exceeded" : "Not this time",
          },
        },
      ];
    const data = answer(method, url, body);
    if (!data) return [404, { error: { code: 404 } }];
    if (method === "DELETE") return [204, undefined];
    const fields = url.searchParams.get("fields");
    return [200, fields ? pick(data, fields) : data];
  }
  async function respond(method, url, headers, body) {
    if (url.origin !== "https://gmail.googleapis.com")
      throw Error("Not Gmail: " + url.origin);
    gmail.trips++;
    const key = headers.get("authorization")?.replace("Bearer ", "");
    if (url.pathname !== "/batch/gmail/v1") {
      const [status, data] = await single(
        method,
        url,
        body && JSON.parse(body),
        key,
      );
      return {
        status,
        headers:
          status === 204
            ? {}
            : { "Content-Type": "application/json; charset=UTF-8" },
        body: status === 204 ? null : JSON.stringify(data),
      };
    }
    const mark = /boundary=(\S+)/.exec(headers.get("content-type"))[1];
    const parts = body.split(`--${mark}`).slice(1, -1);
    if (parts.length > 100) throw Error("Gmail takes 100 at a time");
    const answers = await Promise.all(
      parts.map(async (part) => {
        const [, name] = /^Content-ID: <(.+)>/im.exec(part);
        const [, method, path] = /\r\n\r\n(GET) (\S+)\r\n/.exec(part);
        const [status, data] = await single(
          method,
          new URL(path, url.origin),
          undefined,
          key,
        );
        return `Content-Type: application/http\r\nContent-ID: <response-${name}>\r\n\r\nHTTP/1.1 ${status} ${status === 200 ? "OK" : "Refused"}\r\nContent-Type: application/json; charset=UTF-8\r\nVary: Origin\r\n\r\n${JSON.stringify(data, null, 2)}\r\n`;
      }),
    );
    return {
      status: 200,
      headers: { "Content-Type": "multipart/mixed; boundary=batch_a-b_c" },
      // Google may answer in any order.
      body:
        answers
          .reverse()
          .map((part) => "--batch_a-b_c\r\n" + part)
          .join("") + "--batch_a-b_c--",
    };
  }
  return gmail;
}
