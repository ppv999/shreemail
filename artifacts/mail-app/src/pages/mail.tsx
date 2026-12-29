import {
  ExtraSnippets,
  AssistantBar,
  useAssistants,
} from "@/components/mail/connections";
import { getEmail } from "@workspace/api-client-react";
import {
  Personal,
  Tools,
  usePersonal,
  type Tool,
} from "@/components/mail/personal";
import { SettingsWindow } from "@/components/mail/settings";
import {
  saveDraft,
  discardDraft,
  type MailDraft,
} from "@workspace/api-client-react";
import { SendBar, useOutbox } from "@/components/mail/outbox";
import { ComposeButton, SwipeHint } from "@/components/mail/thumb";
import { useReadingAttributes } from "@/hooks/use-reading";
import { useReadAhead } from "@/hooks/use-read-ahead";
import { Activity, useVisits } from "@/components/mail/activity";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from "react";
import type {
  Email,
  EmailUpdate,
  ListEmailsParams,
} from "@workspace/api-client-react";
import { Notice, SAMPLE_SENT, type NoticeState } from "@/components/mail/bits";
import {
  ChordHint,
  Drawer,
  ListHeader,
  Rail,
  SearchHeader,
  SelectionHeader,
} from "@/components/mail/chrome";
import { Composer } from "@/components/mail/composer";
import { MessageList } from "@/components/mail/message-list";
import { Help, Palette, RemindMe } from "@/components/mail/overlays";
import { Reader, ZeroState } from "@/components/mail/reader";
import { useApply, useMailbox, useSend } from "@/hooks/use-mailbox";
import { useTheme } from "@/hooks/use-theme";
import {
  arrange,
  belongs,
  can,
  inlineDraft,
  inverse,
  isSnoozed,
  untilTime,
  VIEWS,
  type ActionId,
  type Category,
  type Draft,
  type InlineKind,
  type View,
} from "@/lib/mail";
import { remembered } from "@/lib/linked";
import { canPredict } from "@/lib/read-queue";
import { useBack } from "@/lib/back";
import { useStable } from "@/lib/stable";
import { byTouch } from "@/lib/touch";
import { cn } from "@/lib/utils";

type Overlay =
  | Tool
  | "ai"
  | "palette"
  | "help"
  | "remind"
  | "drawer"
  | "settings"
  | null;
type Change = { email: Email; patch: EmailUpdate };

const EMPTY_DRAFT: Draft = { toEmail: "", subject: "", body: "" };
const NONE: ReadonlySet<number> = new Set();

/** Anywhere typing happens, including the buttons of a message being written. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    !!target.closest("input, textarea, select, form"));

export default function MailPage({
  owner = "",
  account,
}: {
  owner?: string;
  account?: React.ReactNode;
}) {
  const vipKey = "shreemail.vip:" + owner;
  const [panel, setPanel] = useState(() => {
    try {
      return localStorage.getItem("shreemail.panel") !== "hidden";
    } catch {
      return true;
    }
  });
  // Keep the message column free of distractions without changing the inbox shelf.
  const [readerPanel, setReaderPanel] = useState(() => {
    try {
      const preference = localStorage.getItem("shreemail.readerPanel");
      return (
        (preference ?? localStorage.getItem("shreemail.panel")) === "visible"
      );
    } catch {
      return false;
    }
  });
  const [vip, setVip] = useState(false);
  const [aiDraft, setAiDraft] = useState(false);
  const [contacts, setContacts] = useState<string[]>(() => {
    try {
      const data = JSON.parse(localStorage.getItem(vipKey) || "[]");
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  });
  const toggleVip = (address: string) => {
    const next = contacts.includes(address)
      ? contacts.filter((a) => a !== address)
      : [...contacts, address];
    setContacts(next);
    try {
      localStorage.setItem(vipKey, JSON.stringify(next));
    } catch {
      say("VIP changes will last for this session only.");
    }
  };
  const [view, setView] = useState<View>("inbox");
  const [category, setCategory] = useState<Category>("important");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [cursorId, setCursorId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<number>>(NONE);
  const [composing, setComposing] = useState(() =>
    new URLSearchParams(location.search).has("compose"),
  );
  const [inline, setInline] = useState<InlineKind | null>(null);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [reminding, setReminding] = useState<Email[]>([]);
  const [chord, setChord] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [theme, setTheme] = useTheme();

  const searchRef = useRef<HTMLInputElement>(null);
  const [editing, edit] = useState<MailDraft>();
  const drafts = useRef(new Map<string, Draft>());
  const undos = useRef<Change[][]>([]);
  const lastIndex = useRef(0);
  const beforeSearch = useRef<number | null>(null);
  const noticeId = useRef(0);
  const chordTimer = useRef<number | undefined>(undefined);

  const term = searchOpen ? query.trim() : "";
  const params: ListEmailsParams = searchOpen
    ? { view: "all", ...(term ? { q: term } : {}) }
    : { view, ...(view === "inbox" && !vip ? { category } : {}) };
  const list = useMailbox(
    term && term !== activeQuery
      ? { view: "all" }
      : vip && !searchOpen
        ? { ...params, senders: JSON.stringify(contacts) }
        : params,
  );
  const [linked, setLinked] = useState<Email | null>(null);
  const [pending, setPending] = useState<{
    identity: string;
    id: number;
    reader: boolean;
  } | null>(null);
  const pendingSearch =
    !!term && (term !== activeQuery || list.data === undefined);
  // Search previews synchronously. Never show matches from the previous query.
  const localIndex = useMemo(
    () =>
      searchOpen
        ? list.mail?.map((e) => ({
            e,
            text: [e.fromName, e.fromEmail, e.toEmail, e.subject, e.body]
              .join("\n")
              .toLowerCase(),
          }))
        : undefined,
    [searchOpen, list.mail],
  );
  const visible = useMemo(() => {
    if (!pendingSearch) return list.data;
    const needle = term.toLowerCase();
    return localIndex
      ?.filter((row) => row.text.includes(needle))
      .map((row) => row.e);
  }, [pendingSearch, term, localIndex, list.data]);
  const summary = list.summary;
  const apply = useApply();

  // An empty search box shows a prompt rather than the whole mailbox.
  const awaitingQuery = searchOpen && !term;
  const loaded = useMemo(
    () =>
      awaitingQuery
        ? []
        : arrange(
            (visible ?? []).filter(
              (e) => searchOpen || !vip || contacts.includes(e.fromEmail),
            ),
            params.view,
          ),
    [awaitingQuery, visible, params.view, searchOpen, vip, contacts],
  );
  // A sidebar link can refer to a message much older than the loaded prefix.
  // Open it independently rather than pulling every intervening page.
  const detached =
    linked && linked.id === openId && !loaded.some((e) => e.id === linked.id)
      ? linked
      : null;
  const emails = detached ? [detached] : loaded;
  const offsets = useMemo(
    () => new Map(emails.map((email, i) => [email.id, i])),
    [emails],
  );
  const found = cursorId === null ? -1 : (offsets.get(cursorId) ?? -1);
  const index =
    found >= 0
      ? found
      : Math.max(0, Math.min(lastIndex.current, emails.length - 1));
  const current: Email | undefined = emails[index];
  const openEmail =
    openId === null ? undefined : emails[offsets.get(openId) ?? -1];
  const ahead = useReadAhead(emails, index, openEmail);
  const message = ahead.message;
  const lastOpened = useRef<number | null>(null);
  const visits = useVisits(message?.id, owner);
  useEffect(() => {
    document.title = "Inbox · ShreeMail";
  }, []);
  const picked = selected.size ? emails.filter((e) => selected.has(e.id)) : [];
  const targets = openEmail
    ? [openEmail]
    : picked.length > 0
      ? picked
      : current
        ? [current]
        : [];

  useEffect(() => {
    lastIndex.current = index;
  }, [index]);

  useEffect(() => {
    const next = query.trim();
    if (next === activeQuery) return;
    const timer = window.setTimeout(() => setActiveQuery(next), next ? 120 : 0);
    return () => window.clearTimeout(timer);
  }, [query, activeQuery]);

  // An open message can leave the list by itself, e.g. after a refresh.
  const listReady = pendingSearch ? !!visible?.length : list.data !== undefined;
  const openMissing = openId !== null && listReady && !openEmail;
  useEffect(() => {
    if (openMissing) {
      setOpenId(null);
      setInline(null);
    }
  }, [openMissing]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => () => window.clearTimeout(chordTimer.current), []);

  const say = useCallback(
    (text: string, extra: Partial<NoticeState> = {}) =>
      setNotice({ id: ++noticeId.current, text, ...extra }),
    [],
  );

  // G or the folder drawer means a folder is next. Have them all on the way.
  const choosing = chord || overlay === "drawer";
  const warm = list.warm;
  useEffect(() => {
    if (!choosing || !warm || !canPredict()) return;
    for (const { id } of VIEWS) if (id !== "inbox") warm({ view: id });
  }, [choosing, warm]);

  const personal = usePersonal(owner, say);
  const controls = useAssistants(
    owner,
    contacts,
    setContacts,
    theme,
    setTheme,
    overlay === "ai" || overlay === "settings",
  );
  const change = async (changes: Change[]) => {
    const saved = await Promise.all(
      changes.map(({ email, patch }) => apply(email, patch)),
    );
    const failed = changes.filter((_, i) => !saved[i]);
    if (failed.length === 0) return;
    const ids = new Set(failed.map((c) => c.email.id));
    undos.current = undos.current
      .map((batch) => batch.filter((c) => !ids.has(c.email.id)))
      .filter((batch) => batch.length > 0);
    say(
      failed.length === 1
        ? `That change to "${failed[0].email.subject || "(no subject)"}" didn't save, so it was put back.`
        : `${failed.length} changes didn't save, so they were put back.`,
      { error: true },
    );
  };

  const openMessage = (email: Email) => {
    setPending(null);
    setCursorId(email.id);
    setOpenId(email.id);
    setInline(null);
    setSelected(NONE);
  };
  // Fetching ahead must never mark a message read. Wait until the full body is visible.
  useEffect(() => {
    if (!openEmail) {
      lastOpened.current = null;
      return;
    }
    if (!message || composing || lastOpened.current === message.id) return;
    lastOpened.current = message.id;
    if (!message.read) void change([{ email: message, patch: { read: true } }]);
  }, [message?.id, openEmail?.id, composing]);

  const closeReader = () => {
    setLinked(null);
    setPending(null);
    setOpenId(null);
    setInline(null);
  };

  /**
   * Make a change to one or more messages. `message` offers an undo, and
   * `advance` steps an open message on even when it stays in this list.
   */
  const commit = (changes: Change[], message?: string, advance = false) => {
    if (changes.length === 0) return;
    const leaving = new Set(
      changes
        .filter(({ email, patch }) =>
          params.q
            ? (patch.folder ?? email.folder) === "trash"
            : !belongs({ ...email, ...patch }, params),
        )
        .map((c) => c.email.id),
    );
    const text = message ?? (leaving.size > 0 ? "Star removed" : null);
    if (text) {
      undos.current.push(
        changes.map(({ email, patch }) => ({
          email: { ...email, ...patch },
          patch: inverse(email, patch),
        })),
      );
      if (undos.current.length > 30) undos.current.shift();
      say(changes.length > 1 ? `${text}: ${changes.length} messages` : text, {
        undo: true,
      });
      setSelected(NONE);
    }
    if (detached) {
      const edit = changes.find((c) => c.email.id === detached.id);
      if (edit) setLinked({ ...detached, ...edit.patch });
    }
    void change(changes);

    const here = current ? leaving.has(current.id) : false;
    const stays = (e: Email) => !leaving.has(e.id);
    let next: Email | undefined;
    for (let i = index + 1; i < emails.length; i++) {
      if (stays(emails[i])) {
        next = emails[i];
        break;
      }
    }
    if (openEmail) {
      if (!here && !advance) return;
      if (next) {
        openMessage(next);
        return;
      }
      closeReader();
    }
    if (here) {
      const previous = emails.slice(0, index).reverse().find(stays);
      setCursorId((next ?? previous)?.id ?? null);
    }
  };

  const undo = () => {
    const last = undos.current.pop();
    if (!last) return;
    void change(last);
    if (!openEmail) setCursorId(last[0].email.id);
    say("Undone");
  };

  const leaveSearch = () => {
    setSearchOpen(false);
    setQuery("");
    setActiveQuery("");
  };

  const goView = (next: View) => {
    setOverlay(null);
    setComposing(false);
    leaveSearch();
    setVip(false);
    setView(next);
    setCursorId(null);
    setSelected(NONE);
    closeReader();
    lastIndex.current = 0;
  };

  const goCategory = (next: Category) => {
    goView("inbox");
    setCategory(next);
  };

  const goVip = () => {
    goView("inbox");
    setVip(true);
  };
  const switchSplit = (back = false) => {
    if (vip) return goCategory(back ? "other" : "important");
    if (contacts.length && category === (back ? "important" : "other"))
      return goVip();
    goCategory(category === "important" ? "other" : "important");
  };

  const act = (action: ActionId, on: Email[] = targets) => {
    const able = on.filter((e) => can(action, e));
    if (able.length === 0) return;
    const all = (patch: EmailUpdate): Change[] =>
      able.map((email) => ({ email, patch }));
    switch (action) {
      case "done":
        commit(
          all({ folder: "done", snoozedUntil: null }),
          "Marked done",
          true,
        );
        break;
      case "trash":
        commit(
          all({ folder: "trash", snoozedUntil: null }),
          "Moved to Trash",
          true,
        );
        break;
      case "inbox":
        commit(
          all({ folder: "inbox", snoozedUntil: null }),
          able.every(isSnoozed)
            ? "Reminder cancelled, back in Inbox"
            : "Moved to Inbox",
        );
        break;
      case "star":
        commit(all({ starred: !able.every((e) => e.starred) }));
        break;
      case "unread":
        commit(all({ read: !able.some((e) => e.read) }));
        break;
      case "snooze":
        setReminding(able);
        setOverlay("remind");
        break;
      case "reply":
      case "forward":
        if (able.length !== 1) return;
        if (openEmail?.id !== able[0].id) openMessage(able[0]);
        setInline(action);
        break;
    }
  };

  const toggleSelect = (email: Email) => {
    setCursorId(email.id);
    const next = new Set(picked.map((e) => e.id));
    if (!next.delete(email.id)) next.add(email.id);
    setSelected(next);
  };

  // Keep a boundary keystroke until the next page arrives, but never carry it
  // into another search, selection, or reader session.
  useEffect(() => {
    if (!pending) return;
    if (
      pending.identity !== list.identity ||
      pending.id !== current?.id ||
      pending.reader !== !!openEmail ||
      list.isError
    ) {
      setPending(null);
      if (list.isError)
        say("Could not load more mail. Try again.", { error: true });
      return;
    }
    const next = emails[index + 1];
    if (next) {
      setPending(null);
      if (openEmail) openMessage(next);
      else setCursorId(next.id);
    } else if (list.hasMore) list.loadMore();
    else setPending(null);
  }, [
    pending,
    list.identity,
    list.hasMore,
    list.loadMore,
    list.isError,
    current?.id,
    openEmail,
    index,
    emails,
  ]);
  const move = (step: 1 | -1) => {
    setPending(null);
    if (
      step === 1 &&
      !detached &&
      current &&
      index === emails.length - 1 &&
      list.hasMore
    ) {
      if (list.isError) {
        void list.refetch();
        return;
      }
      ahead.direction.current = 1;
      setPending({
        identity: list.identity,
        id: current.id,
        reader: !!openEmail,
      });
      list.loadMore();
      return;
    }
    const next = emails[index + step];
    if (!next) return;
    ahead.direction.current = step;
    if (openEmail) openMessage(next);
    else setCursorId(next.id);
  };

  /** Open a message that may live in another view, moving there if needed. */
  const openAnywhere = (email: Email) => {
    if (!offsets.has(email.id)) {
      if (email.folder === "inbox" && !isSnoozed(email))
        goCategory(email.category);
      else goView(isSnoozed(email) ? "snoozed" : email.folder);
    }
    setLinked(email);
    openMessage(email);
  };

  useEffect(() => {
    const id = Number(new URLSearchParams(location.search).get("message"));
    if (!owner || !Number.isSafeInteger(id) || id <= 0) return;
    let cancelled = false;
    getEmail(id)
      .then((e) => {
        if (!cancelled) openAnywhere(e);
      })
      .catch(() => {
        if (!cancelled) say("This message is unavailable.");
      });
    return () => {
      cancelled = true;
    };
  }, [owner]);
  const openSearch = () => {
    setOverlay(null);
    setComposing(false);
    closeReader();
    setSelected(NONE);
    if (!searchOpen) {
      beforeSearch.current = cursorId;
      setSearchOpen(true);
    }
    window.setTimeout(() => {
      searchRef.current?.focus();
      searchRef.current?.select();
    }, 0);
  };

  const closeSearch = () => {
    leaveSearch();
    setSelected(NONE);
    setCursorId(beforeSearch.current);
  };

  const compose = () => {
    setOverlay(null);
    setAiDraft(false);
    setComposing(true);
  };

  /** Close a composer, keeping whatever was typed for next time. */
  const shelve = (
    key: string,
    blank: Draft,
    close: () => void,
    shortcut: string,
  ) => {
    close();
    const draft = drafts.current.get(key);
    if (
      draft &&
      (draft.body.trim() ||
        draft.subject !== blank.subject ||
        draft.toEmail !== blank.toEmail)
    )
      say(
        "Draft kept while ShreeMail is open." +
          (byTouch() ? "" : ` Press ${shortcut} to pick it up.`),
      );
  };

  const closeCompose = () =>
    shelve("new", EMPTY_DRAFT, () => setComposing(false), "C");

  const stopChord = () => {
    window.clearTimeout(chordTimer.current);
    setChord(false);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    const mod = e.metaKey || e.ctrlKey;

    if ((inline && message) || composing) return;
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setOverlay((o) => (o === "palette" ? null : "palette"));
      return;
    }
    if (overlay || isTyping(e.target)) return;
    if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      undo();
      return;
    }
    if (mod || e.altKey || e.key === "Shift") return;
    // Leave Enter and Space to a control that has keyboard focus.
    if (
      (e.key === "Enter" || e.key === " ") &&
      e.target instanceof HTMLElement &&
      e.target.closest("button, a")
    )
      return;

    const letter = /^[a-z]$/i.test(e.key);
    const key = letter
      ? (e.shiftKey ? "Shift+" : "") + e.key.toLowerCase()
      : e.key;

    if (chord) {
      stopChord();
      const target = VIEWS.find((v) => v.chord === key);
      if (target) {
        e.preventDefault();
        goView(target.id);
        return;
      }
    }

    const listOnly = (fn: () => void) => (openEmail ? undefined : fn);
    const run: Record<string, (() => void) | undefined> = {
      j: () => move(1),
      ArrowDown: () => move(1),
      k: () => move(-1),
      ArrowUp: () => move(-1),
      ArrowLeft: listOnly(() => setOverlay("drawer")),
      Enter: openEmail
        ? () => act("reply")
        : () => current && openMessage(current),
      Tab:
        !openEmail && !searchOpen && view === "inbox"
          ? () => switchSplit(e.shiftKey)
          : undefined,
      e: () => act("done"),
      "Shift+e": () => act("inbox"),
      h: () => act("snooze"),
      u: () => act("unread"),
      s: () => act("star"),
      "#": () => act("trash"),
      x: listOnly(() => current && toggleSelect(current)),
      r: () => act("reply"),
      f: () => act("forward"),
      c: compose,
      z: undo,
      "/": openSearch,
      ",": () => setOverlay("settings"),
      "?": () => setOverlay("help"),
      g: () => {
        setChord(true);
        window.clearTimeout(chordTimer.current);
        chordTimer.current = window.setTimeout(() => setChord(false), 1600);
      },
      Escape: () => {
        if (openEmail) {
          if (inline) setInline(null);
          else closeReader();
        } else if (picked.length > 0) setSelected(NONE);
        else if (searchOpen) closeSearch();
      },
    };
    const handler = Object.hasOwn(run, key) ? run[key] : undefined;
    if (!handler) return;
    e.preventDefault();
    // Holding a key may scroll the list, but must never repeat an action.
    if (e.repeat && !["j", "k", "ArrowDown", "ArrowUp"].includes(key)) return;
    handler();
  };

  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    // Capture, because an open tooltip would otherwise swallow Escape.
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  const onSearchKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeSearch();
    } else if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      if (!query.trim()) return;
      setActiveQuery(query.trim());
      e.currentTarget.blur();
    }
  };

  /** Mouse clicks never take focus, so the next keystroke still goes to the list. */
  const keepKeyboard = (e: MouseEvent<HTMLDivElement>) => {
    const el = e.target;
    if (!(el instanceof Element) || !e.currentTarget.contains(el)) return;
    if (el.closest("form") || !el.closest("button, [data-row]")) return;
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  };

  const send = useSend();
  const outbox = useOutbox<{
    draft: Draft;
    source?: Email;
    kind?: InlineKind;
    quote?: string;
    saved?: MailDraft;
  }>({
    async deliver({ draft, quote, saved }) {
      const body = [draft.body.trimEnd(), quote].filter(Boolean).join("\n\n");
      await send.mutateAsync({
        data: {
          ...draft,
          body,
          ...(saved ? { draft: { id: saved.id, version: saved.version } } : {}),
        },
      });
      say(SAMPLE_SENT);
    },
    restore({ draft, kind, source, saved }) {
      if (composing || inline) return false;
      if (saved) {
        edit(saved);
        drafts.current.set(saved.id, draft);
        compose();
        return true;
      }
      const key = kind && source ? `${kind}-${source.id}` : "new";
      const existing = drafts.current.get(key);
      if (existing) {
        say(
          "Finish or discard your other draft first. This one is still here.",
        );
        return false;
      }
      drafts.current.set(key, draft);
      setNotice(null);
      setOverlay(null);
      if (kind && source) {
        openAnywhere(source);
        setInline(kind);
      } else compose();
      return true;
    },
  });

  function persistence(
    key: string,
    kind: MailDraft["kind"],
    quote: string,
    close: () => void,
    sourceId?: number,
    previous?: MailDraft,
  ) {
    if (!owner) return undefined;
    return async (draft: Draft, action: "save" | "discard" | "copy") => {
      const ref = previous
        ? { id: previous.id, version: previous.version }
        : undefined;
      if (action === "discard") {
        if (ref) await discardDraft(ref);
        say("Draft discarded.");
      } else if (
        previous ||
        draft.body.trim() ||
        (!sourceId && (draft.subject || draft.toEmail)) ||
        drafts.current.has(key)
      ) {
        await saveDraft({
          toEmail: draft.toEmail,
          subject: draft.subject,
          body: draft.body,
          kind,
          quote,
          sourceId,
          previous: action === "copy" ? undefined : ref,
        });
        say("Saved in Drafts.");
      }
      drafts.current.delete(key);
      close();
    };
  }
  const inlineComposer = () => {
    if (!inline || !message) return null;
    const key = `${inline}-${message.id}`;
    const { draft: blank, quote } = inlineDraft(inline, message);
    const close = () => setInline(null);
    return (
      <Composer
        key={key}
        persist={persistence(key, inline, quote, close, message.id)}
        kind={inline}
        quote={quote}
        initial={drafts.current.get(key) ?? blank}
        saved={blank}
        onChange={(draft) => drafts.current.set(key, draft)}
        onClose={() =>
          shelve(key, blank, close, inline === "reply" ? "R" : "F")
        }
        onDiscard={() => {
          drafts.current.delete(key);
          close();
        }}
        onQueue={(draft) => {
          outbox.queue({ draft, kind: inline, source: message, quote });
          drafts.current.delete(key);
          close();
          setNotice(null);
        }}
      />
    );
  };

  const readingAttributes = useReadingAttributes();
  const detailsVisible = openEmail ? readerPanel : panel;
  const togglePanel = () => {
    const next = !detailsVisible;
    if (openEmail) setReaderPanel(next);
    else setPanel(next);
    try {
      if (
        !openEmail &&
        localStorage.getItem("shreemail.readerPanel") === null
      ) {
        localStorage.setItem(
          "shreemail.readerPanel",
          readerPanel ? "visible" : "hidden",
        );
      }
      localStorage.setItem(
        openEmail ? "shreemail.readerPanel" : "shreemail.panel",
        next ? "visible" : "hidden",
      );
    } catch {
      say("Layout preference not saved.");
    }
  };
  // The bars, the list and the side panel are memoised. Handlers that keep
  // their identity let them sit still while the cursor moves.
  const on = {
    inbox: useStable(() => goView("inbox")),
    settings: useStable(() => setOverlay("settings")),
    palette: useStable(() => setOverlay("palette")),
    drawer: useStable(() => setOverlay("drawer")),
    help: useStable(() => setOverlay("help")),
    panel: useStable(togglePanel),
    vip: useStable(goVip),
    view: useStable(goView),
    category: useStable(goCategory),
    search: useStable(openSearch),
    compose: useStable(compose),
    select: useStable(toggleSelect),
    open: useStable(openMessage),
    openAnywhere: useStable(openAnywhere),
    action: useStable((action: ActionId, email: Email) => act(action, [email])),
    retry: useStable(() => void list.refetch()),
    refresh: useStable(() => list.refetch()),
  };
  useBack("folder", view !== "inbox", () => goView("inbox"));
  useBack("search", searchOpen, closeSearch);
  useBack("selection", picked.length > 0, () => setSelected(NONE));
  useBack("message", !!openEmail, closeReader);
  const zero =
    view === "inbox" &&
    !searchOpen &&
    listReady &&
    !list.hasMore &&
    !list.isError &&
    emails.length === 0;

  const editorKey = editing?.id ?? "new";
  const closeEditor = () => {
    edit(undefined);
    setComposing(false);
  };
  return (
    <ExtraSnippets.Provider value={controls.state?.profile?.snippets ?? []}>
      <Personal.Provider
        value={
          owner
            ? {
                owner,
                state: personal.data,
                setup: () => setOverlay("ai"),
                reply: (email, text) => {
                  const key = `reply-${email.id}`;
                  if (drafts.current.has(key)) {
                    say("An existing reply is open. Save it first.");
                    return;
                  }
                  drafts.current.set(key, {
                    ...inlineDraft("reply", email).draft,
                    body: text,
                  });
                  setInline("reply");
                },
              }
            : null
        }
      >
        <div
          {...readingAttributes}
          onMouseDown={keepKeyboard}
          className="screen relative flex w-full flex-col overflow-hidden"
        >
          {!composing && !(inline && message) && (
            <Rail
              onInbox={on.inbox}
              onSettings={on.settings}
              showPanel={!composing}
              panel={detailsVisible}
              togglePanel={on.panel}
              onPalette={on.palette}
            />
          )}
          <div className="flex min-h-0 flex-1">
            <main className="relative min-h-0 min-w-0 flex-1">
              {/* Kept in place under an open message so its scroll position survives. */}
              <div
                className={cn(
                  "absolute inset-0 flex flex-col",
                  (openEmail || composing) && "invisible",
                )}
              >
                {picked.length > 0 ? (
                  <SelectionHeader
                    emails={picked}
                    onAction={(action) => act(action, picked)}
                    onClear={() => setSelected(NONE)}
                  />
                ) : searchOpen ? (
                  <SearchHeader
                    query={query}
                    matches={term && !pendingSearch ? list.total : null}
                    searchStatus={
                      pendingSearch
                        ? list.isError
                          ? "Local results only"
                          : "Searching…"
                        : undefined
                    }
                    inputRef={searchRef}
                    onQuery={(value) => {
                      setQuery(value);
                      setCursorId(null);
                      lastIndex.current = 0;
                    }}
                    onKeyDown={onSearchKey}
                    onClose={closeSearch}
                  />
                ) : (
                  <ListHeader
                    vip={vip}
                    onVip={on.vip}
                    onView={on.view}
                    view={view}
                    category={category}
                    summary={summary}
                    onSearch={on.search}
                    onCategory={on.category}
                    onMenu={on.drawer}
                    onCompose={on.compose}
                  />
                )}
                {zero && vip ? (
                  <p className="ml-[52px] mt-4 max-w-[56ch] text-[15px] text-muted-foreground md:ml-16">
                    No VIP messages here. Open a message and choose Add to VIP
                    beside the sender.
                  </p>
                ) : zero ? (
                  <ZeroState
                    category={category}
                    summary={summary}
                    onCategory={goCategory}
                  />
                ) : awaitingQuery ? (
                  <p
                    className="max-w-[56ch] pl-[52px] pr-6 pt-3 leading-relaxed text-muted-foreground md:pl-[64px]"
                    data-testid="text-search-prompt"
                  >
                    Find a person, a subject or any words in a message. Every
                    folder except Trash is searched.
                  </p>
                ) : (
                  <MessageList
                    loadMore={detached ? undefined : list.loadMore}
                    anticipate={ahead.anticipate}
                    view={view}
                    searching={searchOpen}
                    emails={emails}
                    index={index}
                    selected={selected}
                    loading={!listReady && !list.isError}
                    error={list.isError}
                    activeQuery={term}
                    onSelect={on.select}
                    onOpen={on.open}
                    onAction={on.action}
                    onRetry={on.retry}
                    onRefresh={on.refresh}
                  />
                )}
                <ComposeButton onClick={on.compose} />
                {emails.length > 0 && !notice && (
                  <SwipeHint left="Done" right="Remind me" />
                )}
              </div>
              {openEmail && (
                <div
                  className={cn(
                    "absolute inset-0",
                    (composing || (inline && message)) && "invisible",
                  )}
                >
                  <Reader
                    panel={readerPanel}
                    vip={contacts.includes(openEmail.fromEmail)}
                    onVip={() => toggleVip(openEmail.fromEmail)}
                    email={message ?? openEmail}
                    loading={!message}
                    failed={!message && ahead.error}
                    onRetry={() => void ahead.retry()}
                    position={index + 1}
                    total={
                      detached ? 1 : Math.max(list.total ?? 0, emails.length)
                    }
                    onAction={on.action}
                    onMove={move}
                    onClose={closeReader}
                    onOpenOther={on.openAnywhere}
                  />
                </div>
              )}
              {!composing && inlineComposer()}
              {composing && (
                <Composer
                  key={editorKey}
                  persist={persistence(
                    editorKey,
                    editing?.kind ?? "new",
                    editing?.quote ?? "",
                    closeEditor,
                    editing?.sourceId,
                    editing,
                  )}
                  kind={editing?.kind ?? "new"}
                  quote={editing?.quote}
                  startWithAI={aiDraft}
                  initial={
                    drafts.current.get(editorKey) ?? editing ?? EMPTY_DRAFT
                  }
                  saved={editing ?? EMPTY_DRAFT}
                  onChange={(draft) => drafts.current.set(editorKey, draft)}
                  onClose={closeCompose}
                  onDiscard={() => {
                    drafts.current.delete(editorKey);
                    closeEditor();
                  }}
                  onQueue={(draft) => {
                    outbox.queue({
                      draft,
                      saved: editing,
                      quote: editing?.quote,
                    });
                    drafts.current.delete(editorKey);
                    closeEditor();
                    setNotice(null);
                  }}
                />
              )}
            </main>
            {panel && !openEmail && !composing && (
              <Activity
                visits={visits}
                anticipate={ahead.anticipate}
                open={on.openAnywhere}
                help={on.help}
                current={current}
              />
            )}
          </div>
          {owner && (
            <AssistantBar
              controls={controls}
              review={() => setOverlay("ai")}
            />
          )}
          <SendBar
            trial
            outbox={outbox}
            editing={composing || !!inline}
            label={({ draft }) =>
              [draft.toEmail, draft.subject].filter(Boolean).join(" · ")
            }
          />
          <Notice
            notice={notice}
            onUndo={undo}
            aboveOutbox={!!outbox.entries.length}
            aboveBar={!!openEmail && !composing && !inline}
          />
        </div>

        {overlay === "remind" && reminding.length > 0 && (
          <RemindMe
            emails={reminding}
            onClose={() => setOverlay(null)}
            onPick={(date) => {
              const snoozedUntil = date.toISOString();
              setOverlay(null);
              commit(
                reminding.map((email) => ({
                  email,
                  patch: { folder: "inbox", snoozedUntil },
                })),
                `Reminder set for ${untilTime(snoozedUntil)}`,
                true,
              );
            }}
          />
        )}
        {overlay === "palette" && (
          <Palette
            // On a phone no row stands out, so commands are for an open message.
            targets={
              composing || (byTouch() && !openEmail && !picked.length)
                ? []
                : targets
            }
            reading={!!openEmail && !composing}
            selecting={picked.length > 0}
            inboxList={
              !openEmail && !composing && !searchOpen && view === "inbox"
            }
            canUndo={undos.current.length > 0}
            theme={theme}
            onClose={() => setOverlay(null)}
            onAction={(action) => {
              setOverlay(null);
              act(action);
            }}
            onOpen={() => {
              setOverlay(null);
              if (current) openMessage(current);
            }}
            onMove={(step) => {
              setOverlay(null);
              move(step);
            }}
            onSelect={() => {
              setOverlay(null);
              if (current) toggleSelect(current);
            }}
            onClearSelection={() => {
              setOverlay(null);
              setSelected(NONE);
            }}
            onBack={() => {
              setOverlay(null);
              closeReader();
            }}
            onView={goView}
            onSplit={() => switchSplit()}
            onReaderAI={
              owner && message && openEmail
                ? (action) => {
                    if (
                      !personal.data?.available ||
                      personal.data.active === "none"
                    ) {
                      setOverlay("ai");
                      return;
                    }
                    setOverlay(null);
                    const button = document.querySelector<HTMLButtonElement>(
                      `[data-reader-ai="${action}"]`,
                    );
                    button?.click();
                    button?.scrollIntoView({ block: "nearest" });
                  }
                : undefined
            }
            onWrite={
              composing
                ? undefined
                : () => {
                    compose();
                    setAiDraft(true);
                  }
            }
            onCompose={compose}
            onSearch={openSearch}
            onUndo={() => {
              setOverlay(null);
              undo();
            }}
            onTool={owner ? setOverlay : undefined}
            onSettings={() => setOverlay("settings")}
            onHelp={() => setOverlay("help")}
            onMenu={() => setOverlay("drawer")}
            onTheme={(next) => {
              setTheme(next);
              setOverlay(null);
            }}
          />
        )}
        {overlay === "drawer" && (
          <Drawer
            gmail={
              owner &&
              (["readonly", "modify"].includes(remembered(owner) ?? "")
                ? "Gmail"
                : "Add Gmail")
            }
            view={view}
            summary={summary}
            onView={goView}
            onTool={owner ? setOverlay : undefined}
            onHelp={() => setOverlay("help")}
            onClose={() => setOverlay(null)}
          />
        )}
        {(overlay === "settings" || overlay === "ai") && (
          <SettingsWindow
            initial={overlay === "ai" ? "ai" : "appearance"}
            mode="trial"
            onClose={() => setOverlay(null)}
            ai={
              owner
                ? {
                    state: personal.data,
                    failed: personal.isError,
                    reload: () => personal.refetch(),
                  }
                : undefined
            }
            assistants={owner ? controls : undefined}
            account={
              owner
                ? {
                    trial: {
                      gmailLabel: ["readonly", "modify"].includes(
                        remembered(owner) ?? "",
                      )
                        ? "Gmail"
                        : "Add Gmail",
                      controls: account,
                    },
                  }
                : undefined
            }
          />
        )}
        {(overlay === "ask" || overlay === "drafts") && (
          <Tools
            key={overlay}
            tool={overlay}
            close={() => setOverlay(null)}
            open={(e) => {
              setOverlay(null);
              openAnywhere(e);
            }}
            edit={(d) => {
              edit(d);
              compose();
            }}
            pending={outbox.entries.map((e) => e.value.saved?.id ?? "")}
          />
        )}
        {overlay === "help" && <Help onClose={() => setOverlay(null)} />}
        {chord && <ChordHint view={view} />}
      </Personal.Provider>
    </ExtraSnippets.Provider>
  );
}
