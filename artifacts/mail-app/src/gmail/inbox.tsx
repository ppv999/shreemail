import {
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation } from "wouter";
import { PenLine, RefreshCw, Settings } from "lucide-react";
import { Mark, Notice, type NoticeState } from "@/components/mail/bits";
import { SendBar, useOutbox } from "@/components/mail/outbox";
import { Window } from "@/components/mail/overlays";
import { Personal } from "@/components/mail/personal";
import {
  SettingsWindow,
  type SettingsSection,
} from "@/components/mail/settings";
import type { Look } from "@/components/mail/swipe";
import { ComposeButton, SwipeHint } from "@/components/mail/thumb";
import { useReadingAttributes } from "@/hooks/use-reading";
import type { Ways } from "@/hooks/use-swipe";
import { useTheme } from "@/hooks/use-theme";
import { useBack } from "@/lib/back";
import { letGo } from "@/lib/focus";
import { fullTime } from "@/lib/mail";
import { canPredict } from "@/lib/read-queue";
import { modifier, switchKeys } from "@/lib/shortcut-key";
import { useStable } from "@/lib/stable";
import { byTouch } from "@/lib/touch";
import { hold } from "@/lib/unsent";
import { GmailActivity } from "./activity";
import type { Gmail, Message } from "./client";
import { GmailCompose, isDraftWritten, type Draft } from "./compose";
import { GmailList } from "./list";
import {
  gmailMessageUrl,
  MessageContextMenu,
  type MessageMenuActions,
} from "./menu";
import { answerTo, replyAllTo } from "./people";
import { textOf } from "./readable";
import { GmailReader } from "./reader";
import { useTrays } from "./trays";
import { TRAY_PANEL_ID, TraysBar, trayTabId } from "./trays-bar";
import { useGmailAhead } from "./use-gmail-ahead";
import { belongs, folders, useGmailList, type Folder } from "./use-gmail-list";

function formatForwarded(m: Message, bodyText: string) {
  const headerLines = [
    "---------- Forwarded message ---------",
    `From: ${m.from}`,
    `Date: ${fullTime(new Date(m.date).toISOString())}`,
    `Subject: ${m.subject || "(no subject)"}`,
    `To: ${m.to}`,
    ...(m.cc ? [`Cc: ${m.cc}`] : []),
  ];
  return `\n\n${headerLines.join("\n")}\n\n${bodyText}`;
}

const nothing = () => false;
type Unsent = { current: () => boolean };

export default function GmailInbox({
  api,
  active = true,
  expired,
  address,
  tabs,
  from,
  told,
  onFront,
  unsent,
  close,
  signOut,
  disconnect,
}: {
  api: Gmail;
  /** False while another screen of the app is open. Pending sends carry on. */
  active?: boolean;
  expired: boolean;
  address: string;
  /** The mailboxes, for the top bar. */
  tabs?: ReactNode;
  /** Named above what is written, when there are several mailboxes. */
  from?: string;
  /** Something to tell that happened outside of this mailbox. */
  told?: string;
  /** Brings this mailbox to the front, from behind another one. */
  onFront?: () => void;
  /** Gets a way to ask whether something here is written but not sent. */
  unsent?: Unsent;
  close: () => void;
  signOut: () => Promise<void>;
  disconnect: () => Promise<void>;
}) {
  const readingAttributes = useReadingAttributes();
  useTheme();
  const ai = useContext(Personal);
  const [screen, go] = useLocation();
  const write = api.access === "modify";
  const trays = useTrays(address);
  const [folder, setFolder] = useState<Folder>("Inbox");
  const [activeTrayId, setActiveTrayId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [commands, setCommands] = useState(false);
  const [settings, setSettings] = useState<SettingsSection | null>(null);
  const [editTrayId, setEditTrayId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{
    message: Message;
    x: number;
    y: number;
    align?: "left" | "right";
    trigger?: HTMLElement | null;
  }>();
  const [deletingDraft, setDeletingDraft] = useState<Message>();
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [richDraft, setRichDraft] = useState<{
    url: string;
    subject: string;
  }>();
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [undoing, setUndoing] = useState<NoticeState & { run: () => void }>();
  const [online, setOnline] = useState(navigator.onLine);
  const activeTray = useMemo(
    () =>
      folder === "Inbox" && !query && activeTrayId
        ? (trays.displayedTrays.find((t) => t.id === activeTrayId) ?? null)
        : null,
    [folder, query, activeTrayId, trays.displayedTrays],
  );
  useEffect(() => {
    if (
      activeTrayId &&
      !trays.displayedTrays.some((t) => t.id === activeTrayId)
    ) {
      setActiveTrayId(null);
    }
  }, [activeTrayId, trays.displayedTrays]);
  // The choice follows its message when new mail moves it down the list.
  const [chosen, choose] = useState<{ id?: string; at: number }>({ at: 0 });
  const list = useGmailList(
    api,
    folder,
    query,
    reading ? chosen.id : undefined,
    active && !expired,
    activeTray,
  );
  const outbox = useOutbox<Draft>({
    blocked: expired || !write || !online,
    async deliver(message) {
      if (message.draftId) {
        await api.sendDraft(
          message.draftId,
          message.to,
          message.subject,
          message.text,
          message.reply,
          message.cc,
          message.thread,
        );
      } else if (message.cc || message.thread) {
        await api.send(
          message.to,
          message.subject,
          message.text,
          message.reply,
          message.cc,
          message.thread,
        );
      } else {
        await api.send(
          message.to,
          message.subject,
          message.text,
          message.reply,
        );
      }
      setNotice("Sent through Gmail.");
      if ((folder === "Sent" || folder === "Drafts") && !query)
        void list.refresh();
    },
    restore(message) {
      if (draft) return false;
      edit(message);
      return true;
    },
  });
  const pending = outbox.entries.length > 0;
  const queuedDraftIds = useMemo(
    () =>
      new Set(
        outbox.entries
          .map((item) => item.value.draftId)
          .filter((id): id is string => !!id),
      ),
    [outbox.entries],
  );
  const rows = useMemo(
    () =>
      queuedDraftIds.size && folder === "Drafts"
        ? list.rows.filter((m) => !m.draftId || !queuedDraftIds.has(m.draftId))
        : list.rows,
    [list.rows, queuedDraftIds, folder],
  );
  const found = rows.findIndex((m) => m.id === chosen.id);
  const index =
    found < 0 ? Math.max(0, Math.min(chosen.at, rows.length - 1)) : found;
  const current = rows[index] as Message | undefined;
  // Once shown, the highlight belongs to a message and not to a place in the
  // list. New mail then never slips under the next key.
  const here = list.settled ? current?.id : undefined;
  useEffect(() => {
    if (here && here !== chosen.id) choose({ id: here, at: index });
  }, [here, chosen.id]);

  const { direction, point } = useGmailAhead(
    api,
    rows,
    index,
    reading,
    active && online && !expired && !draft && folder !== "Drafts",
  );
  /** What is written now, without drawing the page for every key. */
  const writing = useRef<Draft>(undefined);
  const place = useRef(0);
  const moved = useRef({ at: 0, hurry: false });
  // Older mail loads by itself once the person is on the way to it.
  const used = useRef(false);
  const wantMore = useRef(false);
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  const expiredRef = useRef(expired);
  expiredRef.current = expired;
  const apiRef = useRef(api);
  apiRef.current = api;
  const addressRef = useRef(address);
  addressRef.current = address;
  const draftOpen = useRef(0);
  const openingDraft = useRef<{ token: number; id: string } | null>(null);
  const draftSession = useRef(0);
  const [session, setSession] = useState(0);
  const invalidateDraftOpen = () => {
    draftOpen.current++;
    openingDraft.current = null;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      invalidateDraftOpen();
    };
  }, []);
  useEffect(
    () => invalidateDraftOpen,
    [
      folder,
      activeTray?.id,
      activeTray?.rule,
      query,
      reading,
      active,
      expired,
      api,
      address,
    ],
  );
  const trayView = activeTray ? `${activeTray.id}\0${activeTray.rule}` : "";
  const seenTrayView = useRef(trayView);
  const [listReset, setListReset] = useState(0);
  useLayoutEffect(() => {
    if (seenTrayView.current === trayView) return;
    seenTrayView.current = trayView;
    setReading(false);
    resetList();
    setListReset((n) => n + 1);
  }, [trayView]);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  useEffect(() => () => hold(writing, false), []);
  const hasUnsent = useStable(
    () =>
      outbox.entries.length > 0 ||
      (!!writing.current && isDraftWritten(writing.current)),
  );
  useEffect(() => {
    if (!unsent) return;
    unsent.current = hasUnsent;
    return () => {
      unsent.current = nothing;
    };
  }, [unsent, hasUnsent]);
  useEffect(() => {
    if (told) setError(told);
  }, [told]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!undoing) return;
    const timer = window.setTimeout(() => setUndoing(undefined), 6000);
    return () => window.clearTimeout(timer);
  }, [undoing]);
  const openMessageId = reading ? current?.id : undefined;
  useEffect(() => {
    setMenu(undefined);
  }, [folder, activeTrayId, query, reading, draft, openMessageId]);
  useEffect(() => {
    if (!active || expired) {
      setSettings(null);
      setEditTrayId(null);
    }
  }, [active, expired]);
  const openSettings = useStable((section: SettingsSection = "appearance") => {
    ai?.prepare?.();
    setSettings(section);
  });
  const openTrayEditor = useStable((trayId: string) => {
    setEditTrayId(trayId);
    openSettings("trays");
  });
  const closeSettings = useStable(() => {
    setSettings(null);
    setEditTrayId(null);
    ai?.cancelSetup?.();
  });

  const problem = (e: unknown) =>
    setError(e instanceof Error ? e.message : "Gmail request failed.");
  function resetList() {
    invalidateDraftOpen();
    wantMore.current = false;
    setError("");
    setRichDraft(undefined);
    choose({ at: 0 });
    place.current = 0;
    direction.current = 1;
  }
  function show(next: Folder, search: string) {
    seenTrayView.current = "";
    resetList();
    setFolder(next);
    setActiveTrayId(null);
    setQuery(search);
  }
  function selectTray(trayId: string | null) {
    if (trayId === activeTrayId && folder === "Inbox" && !query) return;
    const nextTray = trayId
      ? (trays.displayedTrays.find((t) => t.id === trayId) ?? null)
      : null;
    seenTrayView.current = nextTray ? `${nextTray.id}\0${nextTray.rule}` : "";
    resetList();
    setFolder("Inbox");
    setActiveTrayId(trayId);
    setQuery("");
  }
  function advanceIfLeaves(message: Message) {
    const afterState = api.current(message);
    const leaves =
      !list.stays(afterState) &&
      (list.stays(message) ||
        (belongs(folder, message.labels) &&
          !belongs(folder, afterState.labels)));
    if (leaves && message.id === current?.id) {
      const after = rows[index + 1];
      const next = after ?? rows[index - 1];
      choose({ id: next?.id, at: after ? index : index - 1 });
      if (!next) setReading(false);
    }
  }
  async function openDraft(message: Message) {
    if (openingDraft.current?.id === message.id) return;
    setError("");
    setRichDraft(undefined);
    if (!write) {
      const url = gmailMessageUrl(address, message);
      window.open(url, "_blank", "noopener,noreferrer");
      setRichDraft({ url, subject: message.subject || "(no subject)" });
      return;
    }
    if (!online) {
      setError("Offline. Cannot open this draft right now.");
      return;
    }
    const token = ++draftOpen.current;
    const expectedApi = api;
    const expectedAddress = address;
    openingDraft.current = { token, id: message.id };
    const stale = () =>
      draftOpen.current !== token ||
      !mountedRef.current ||
      !activeRef.current ||
      expiredRef.current ||
      apiRef.current !== expectedApi ||
      addressRef.current !== expectedAddress ||
      !!writing.current;
    try {
      const draftId = message.draftId ?? (await api.findDraftId(message.id));
      if (stale()) return;
      if (!draftId) throw Error("This draft is no longer in Gmail.");
      const loaded = await api.getDraft(draftId);
      if (stale()) return;
      if (loaded.rich) {
        const url = gmailMessageUrl(address, message);
        window.open(url, "_blank", "noopener,noreferrer");
        setRichDraft({ url, subject: message.subject || "(no subject)" });
        return;
      }
      const baseline = {
        to: loaded.to,
        cc: loaded.cc,
        subject: loaded.subject,
        text: loaded.text,
      };
      edit({
        draftId: loaded.draftId,
        messageId: loaded.messageId,
        to: loaded.to,
        cc: loaded.cc,
        subject: loaded.subject,
        text: loaded.text,
        kind: loaded.inReplyTo ? "reply" : "new",
        thread: {
          threadId: loaded.threadId,
          inReplyTo: loaded.inReplyTo,
          references: loaded.references,
        },
        baseline,
      });
    } catch (e) {
      if (!stale()) problem(e);
    } finally {
      if (openingDraft.current?.token === token) openingDraft.current = null;
    }
  }
  function open(message: Message) {
    if (message.labels.includes("DRAFT")) {
      void openDraft(message);
      return;
    }
    invalidateDraftOpen();
    moved.current = { at: 0, hurry: false };
    choose({ id: message.id, at: rows.indexOf(message) });
    setRichDraft(undefined);
    setReading(true);
  }
  function move(delta: 1 | -1) {
    const next = rows[index + delta];
    if (!next) {
      if (delta > 0 && rows.length && list.more && !list.busy && !list.error) {
        used.current = true;
        list.older();
      }
      return;
    }
    used.current = true;
    if (delta > 0 && list.more && index + delta >= rows.length - 4)
      wantMore.current = true;
    const now = Date.now();
    moved.current = { at: now, hurry: now - moved.current.at < 150 };
    direction.current = delta;
    choose({ id: next.id, at: index + delta });
  }
  /** The change shows at once. If Gmail refuses, it is undone and explained. */
  function change(
    message: Message,
    add: string[],
    remove: string[],
    stay = false,
  ) {
    if (!write || !online) return;
    setError("");
    const job = api.labels(message.id, add, remove, message);
    if (!stay) advanceIfLeaves(message);
    list.restamp();
    job.catch(problem).finally(list.restamp);
    return job;
  }
  /** What a finger does can be taken back, as it slips more easily. */
  function touch(message: Message, add: string[], remove: string[]) {
    used.current = true;
    const job = change(message, add, remove);
    if (!job) return;
    if (add.includes("STARRED")) return setUndoing(undefined);
    const id = Date.now();
    setUndoing({
      id,
      text: add.length
        ? "Moved to inbox"
        : remove.includes("INBOX")
          ? "Archived"
          : "Star removed",
      undo: true,
      run() {
        setUndoing(undefined);
        change(api.current(message), remove, add);
      },
    });
    job.catch(() => setUndoing((now) => (now?.id === id ? undefined : now)));
  }
  function toggleStar(target: Message | undefined = current) {
    if (!target || target.labels.includes("DRAFT")) return;
    if (target.labels.includes("STARRED")) change(target, [], ["STARRED"]);
    else change(target, ["STARRED"], []);
  }
  function toggleUnread(target: Message | undefined = current) {
    if (!target || !write || !online || target.labels.includes("DRAFT")) return;
    if (target.labels.includes("UNREAD")) {
      change(target, [], ["UNREAD"]);
    } else {
      change(target, ["UNREAD"], []);
      if (reading && target.id === current?.id) setReading(false);
    }
  }
  function fileMessage(target: Message | undefined = current) {
    if (
      !target ||
      target.labels.includes("DRAFT") ||
      target.labels.includes("TRASH")
    )
      return;
    const how = byTouch() ? touch : change;
    if (target.labels.includes("INBOX")) how(target, [], ["INBOX"]);
    else how(target, ["INBOX"], []);
  }
  function untrashMessage(target: Message, restoreInbox = true) {
    if (!write || !online) return;
    setError("");
    const job = api.untrash(target.id, target, restoreInbox);
    advanceIfLeaves(target);
    list.restamp();
    job.catch(problem).finally(list.restamp);
    return job;
  }
  function trashMessage(target: Message | undefined = current) {
    if (!target || !write || !online) return;
    if (target.labels.includes("DRAFT")) {
      invalidateDraftOpen();
      setDeletingDraft(target);
      return;
    }
    if (target.labels.includes("TRASH")) return;
    setError("");
    const hadInbox = target.labels.includes("INBOX");
    const job = api.trash(target.id, target);
    advanceIfLeaves(target);
    list.restamp();
    job.catch(problem).finally(list.restamp);
    const id = Date.now();
    setUndoing({
      id,
      text: "Moved to trash",
      undo: true,
      run() {
        setUndoing(undefined);
        untrashMessage(api.current(target), hadInbox);
      },
    });
    job.catch(() => setUndoing((now) => (now?.id === id ? undefined : now)));
  }
  function keep(message: Draft) {
    writing.current = message;
    hold(writing, isDraftWritten(message));
  }
  function edit(message: Draft) {
    invalidateDraftOpen();
    keep(message);
    setSession(++draftSession.current);
    setDraft(message);
    setCommands(false);
    setMenu(undefined);
    setError("");
    setNotice("");
    setRichDraft(undefined);
  }
  function compose(reply?: Message, text = "") {
    if (!write) return;
    if (reply?.labels.includes("DRAFT")) return;
    const to = reply ? answerTo(reply) : "";
    const subject = reply
      ? /^re:/i.test(reply.subject)
        ? reply.subject
        : "Re: " + reply.subject
      : "";
    edit({
      reply,
      kind: reply ? "reply" : "new",
      to,
      cc: "",
      subject,
      text,
      baseline: reply ? { to, cc: "", subject, text: "" } : undefined,
    });
  }
  function composeReplyAll(target: Message | undefined = current) {
    if (!write || !target || target.labels.includes("DRAFT")) return;
    const { to, cc } = replyAllTo(target, address);
    const subject = /^re:/i.test(target.subject)
      ? target.subject
      : "Re: " + target.subject;
    edit({
      reply: target,
      kind: "replyAll",
      to,
      cc,
      subject,
      text: "",
      baseline: { to, cc, subject, text: "" },
    });
  }
  function composeForward(target: Message | undefined = current) {
    if (!write || !target || target.labels.includes("DRAFT")) return;
    const subject = /^fwd:/i.test(target.subject)
      ? target.subject
      : "Fwd: " + target.subject;
    const cached = api.peek(target.id);
    const files = api.attachments(target.id);
    if (cached !== undefined) {
      const bodyText = formatForwarded(target, textOf(cached));
      edit({
        kind: "forward",
        to: "",
        cc: "",
        subject,
        text: bodyText,
        baseline: { to: "", cc: "", subject, text: bodyText },
        attachmentsNotForwarded: files.length > 0 || target.hasAttachments,
      });
    } else {
      edit({
        kind: "forward",
        to: "",
        cc: "",
        subject,
        text: "",
        baseline: { to: "", cc: "", subject, text: "" },
        forwardFrom: target,
        attachmentsNotForwarded: target.hasAttachments,
      });
    }
  }
  function done() {
    writing.current = undefined;
    hold(writing, false);
    setDraft(undefined);
  }
  async function saveDraft(message: Draft) {
    const saved = message.draftId
      ? await api.updateDraft(
          message.draftId,
          message.to,
          message.subject,
          message.text,
          message.reply,
          message.cc,
          message.thread,
        )
      : await api.createDraft(
          message.to,
          message.subject,
          message.text,
          message.reply,
          message.cc,
          message.thread,
        );
    done();
    setNotice("Draft saved.");
    if (folder === "Drafts" && !query) void list.refresh();
    return saved;
  }
  async function deleteDraftById(draftId: string, messageId?: string) {
    invalidateDraftOpen();
    await api.deleteDraft(draftId, messageId);
    setNotice("Draft deleted.");
    if (folder === "Drafts" && !query) void list.refresh();
  }
  async function confirmDeleteDraftFromList() {
    if (!deletingDraft || deletingBusy) return;
    invalidateDraftOpen();
    setDeletingBusy(true);
    setError("");
    try {
      const draftId =
        deletingDraft.draftId ?? (await api.findDraftId(deletingDraft.id));
      if (!draftId) throw Error("This draft is no longer in Gmail.");
      await api.deleteDraft(draftId, deletingDraft.id);
      setDeletingDraft(undefined);
      setNotice("Draft deleted.");
      if (folder === "Drafts" && !query) void list.refresh();
    } catch (e) {
      setDeletingDraft(undefined);
      problem(e);
    } finally {
      setDeletingBusy(false);
    }
  }
  function send(message: Draft) {
    const taken = outbox.queue(message);
    if (taken) done();
    else
      setError(
        write
          ? "Not sent. Check your connection and try again."
          : "Not sent. Gmail is now linked as read only.",
      );
    return taken;
  }
  function findFrom(fromAddr: string) {
    setReading(false);
    show(folder, `from:${fromAddr}`);
  }
  const loadForward = useStable(async (message: Message) => {
    const body = await api.read(message.id);
    const files = api.attachments(message.id);
    return {
      text: formatForwarded(message, textOf(body)),
      hasAttachments: files.length > 0 || message.hasAttachments,
    };
  });

  const key = useStable((e: KeyboardEvent) => {
    // Escape has closed a window in front. The message behind it stays open.
    if (!active || expired || e.defaultPrevented || menu) return;
    // Another window than the one with the shortcuts has the keyboard.
    if (!commands && document.querySelector('[role="dialog"]')) return;
    if (!draft && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      setCommands((v) => !v);
      return;
    }
    if (
      draft ||
      document.querySelector('[role="dialog"]') ||
      e.isComposing ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      (e.target as HTMLElement)?.closest?.("input,textarea,select,button") ||
      (e.repeat && !["j", "k", "ArrowDown", "ArrowUp"].includes(e.key))
    )
      return;
    if (
      !reading &&
      current &&
      (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))
    ) {
      e.preventDefault();
      const rowEl = document.getElementById(`gmail-${current.id}`);
      const rect = rowEl?.getBoundingClientRect();
      setMenu({
        message: current,
        x: rect ? rect.left + Math.min(rect.width / 2, 160) : 120,
        y: rect ? rect.bottom : 120,
      });
      used.current = true;
      return;
    }
    switch (e.key) {
      case "j":
      case "ArrowDown":
        move(1);
        break;
      case "k":
      case "ArrowUp":
        move(-1);
        break;
      case "Enter":
        if (current) open(current);
        break;
      case "Escape":
        if (reading) setReading(false);
        else if (activeTray) selectTray(null);
        break;
      case "[":
      case "]": {
        if (
          reading ||
          folder !== "Inbox" ||
          query ||
          !trays.displayedTrays.length
        )
          return;
        const order: (string | null)[] = [
          null,
          ...trays.displayedTrays.map((t) => t.id),
        ];
        const at = order.indexOf(activeTray?.id ?? null);
        const step = e.key === "]" ? 1 : -1;
        selectTray(order[(at + step + order.length) % order.length]);
        break;
      }
      case "0": {
        if (
          reading ||
          folder !== "Inbox" ||
          query ||
          !trays.displayedTrays.length
        )
          return;
        selectTray(null);
        break;
      }
      case "1":
      case "2":
      case "3":
      case "4":
      case "5": {
        if (reading || folder !== "Inbox" || query) return;
        const target = trays.displayedTrays[Number(e.key) - 1];
        if (!target) return;
        selectTray(target.id);
        break;
      }
      case "s":
        toggleStar(current);
        break;
      case "u":
        toggleUnread(current);
        break;
      case "e":
        if (current?.labels.includes("INBOX")) fileMessage(current);
        break;
      case "#":
        if (current) trashMessage(current);
        break;
      case "z":
        if (undoing) undoing.run();
        else return;
        break;
      case "r":
        if (current && !current.labels.includes("DRAFT")) compose(current);
        break;
      case "a":
        if (current) composeReplyAll(current);
        break;
      case "f":
        if (current) composeForward(current);
        break;
      case "c":
        compose();
        break;
      case "/":
        document.getElementById("gmail-search")?.focus();
        break;
      case ",":
        openSettings("appearance");
        break;
      default:
        return;
    }
    used.current = true;
    e.preventDefault();
  });
  useEffect(() => {
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [key]);

  const seen = useStable((message: Message) => {
    if (message.labels.includes("UNREAD"))
      change(message, [], ["UNREAD"], true);
  });
  const openMessage = useStable(open);
  const openContext = useStable((message: Message, x: number, y: number) => {
    setMenu({ message, x, y });
  });
  const openReaderMenu = useStable((button: HTMLButtonElement) => {
    if (menu) {
      setMenu(undefined);
      return;
    }
    if (!current) return;
    const rect = button.getBoundingClientRect();
    setMenu({
      message: current,
      x: rect.right,
      y: rect.bottom + 4,
      align: "right",
      trigger: button,
    });
  });
  const requestDeleteDraft = useStable((message: Message) => {
    if (!write || !online) return;
    invalidateDraftOpen();
    setDeletingDraft(message);
  });
  const moveBy = useStable(move);
  const back = useStable(() => setReading(false));
  const reply = useStable(() => compose(current));
  const answer = useStable((text: string) => compose(current, text));
  const starIt = useStable(() => toggleStar(current));
  const unreadIt = useStable(() => toggleUnread(current));
  const trashIt = useStable(() => trashMessage(current));
  const fileIt = useStable(() => fileMessage(current));
  const newMessage = useStable(() => compose());
  const changeList = useStable(show);
  const pickTray = useStable(selectTray);
  const menuActions: MessageMenuActions = useMemo(
    () => ({
      write,
      online,
      address,
      onReply: (m) => compose(m),
      onReplyAll: (m) => composeReplyAll(m),
      onForward: (m) => composeForward(m),
      onFile: (m) => fileMessage(m),
      onTrash: (m) => trashMessage(m),
      onUntrash: (m) => untrashMessage(m, true),
      onToggleUnread: (m) => toggleUnread(m),
      onToggleStar: (m) => toggleStar(m),
      onFindFrom: (addr) => findFrom(addr),
      onOpenDraft: (m) => void openDraft(m),
      onDeleteDraft: (m) => requestDeleteDraft(m),
    }),
    [
      write,
      online,
      address,
      folder,
      activeTray,
      query,
      reading,
      rows,
      index,
      current,
    ],
  );
  const ways = useStable((message: Message): Ways => {
    if (!write || !online || message.labels.includes("DRAFT")) return {};
    const has = (label: string) => message.labels.includes(label);
    const way = (look: Look, add: string[], remove: string[]) => {
      const nextLabels = message.labels
        .filter((label) => !remove.includes(label))
        .concat(add);
      const nextMessage = { ...message, labels: nextLabels };
      return {
        look,
        leaves: !list.stays(nextMessage),
        run: () => touch(message, add, remove),
      };
    };
    return {
      left: has("TRASH")
        ? undefined
        : has("INBOX")
          ? way("archive", [], ["INBOX"])
          : folder === "Archived" && !query
            ? way("inbox", ["INBOX"], [])
            : undefined,
      right: has("STARRED")
        ? way("unstar", [], ["STARRED"])
        : way("star", ["STARRED"], []),
    };
  });
  const showing = active && !expired;
  useBack("folder", showing && folder !== "Inbox", () => show("Inbox", ""));
  useBack("tray", showing && folder === "Inbox" && !query && !!activeTray, () =>
    selectTray(null),
  );
  useBack("search", showing && !!query, () => show(folder, ""));
  useBack("message", showing && reading, () => setReading(false));
  const nearEnd = useStable(() => {
    if (!used.current || !list.more || list.busy || list.error) return;
    if (wantMore.current || (!activeTray && canPredict() && api.room())) {
      wantMore.current = false;
      list.older();
    }
  });
  // The list asks for itself. With a message open, going on from one to the
  // next must not end where the list was read to.
  const ending = reading && index >= rows.length - 12;
  useEffect(() => {
    if (ending) nearEnd();
  }, [ending, index, rows.length, list.more, list.busy, list.error]);
  const scrolled = useStable((atEnd: boolean) => {
    used.current = true;
    if (atEnd && list.more && !list.busy && !list.error) {
      wantMore.current = true;
      nearEnd();
    }
  });
  const leave = useStable((how: () => Promise<void>) => {
    how().catch(problem);
  });

  const label = ({ to, subject }: Draft) =>
    [to, subject].filter(Boolean).join(" · ");
  if (!active)
    // On another screen, what is on its way can still be seen and stopped.
    return pending ? (
      <div className="order-last shrink-0">
        <SendBar
          outbox={{
            ...outbox,
            undo(item) {
              outbox.undo(item);
              onFront?.();
              if (screen !== "/gmail") go("/gmail");
            },
          }}
          editing={!!draft}
          label={label}
        />
      </div>
    ) : null;
  if (expired) {
    const unsent = [
      ...(writing.current ? [writing.current] : []),
      ...outbox.entries.map((item) => item.value),
    ];
    return (
      <main className="pane-scroll mx-auto min-h-0 w-full max-w-xl flex-1 p-8">
        {from && <div className="ink mb-6 flex items-center p-2">{tabs}</div>}
        <h1 className="display text-[34px]">Gmail session ended</h1>
        <p className="my-4">
          Reconnect to continue.
          {unsent.length > 0 &&
            " Copy unsaved text before leaving this screen. Check Sent before retrying any pending delivery."}
        </p>
        {unsent.map((draft, index) => (
          <textarea
            key={index}
            readOnly
            aria-label="Unsaved draft"
            className="mb-4 h-64 w-full bg-muted p-3"
            value={`${draft.to}${draft.cc ? `\nCc: ${draft.cc}` : ""}\n${draft.subject}\n\n${draft.text}`}
          />
        ))}
        <button
          className="btn"
          onClick={() => {
            if (
              !unsent.length ||
              confirm(
                unsent.length === 1
                  ? "Leave and discard this draft?"
                  : "Leave and discard these drafts?",
              )
            )
              close();
          }}
        >
          Back to Gmail setup
        </button>
      </main>
    );
  }
  const trouble = error || list.error;
  const settingsOpen = settings !== null || !!ai?.needsSetup;
  const settingsInitial: SettingsSection = ai?.needsSetup
    ? "ai"
    : (settings ?? "appearance");
  return (
    <main
      {...readingAttributes}
      className="screen relative flex min-h-0 flex-col px-4 md:px-8"
    >
      {settingsOpen && (
        <SettingsWindow
          initial={settingsInitial}
          mode="gmail"
          onClose={closeSettings}
          trays={{
            address,
            displayedCount: trays.displayedTrays.length,
            editTrayId,
            onClearEditTray: () => setEditTrayId(null),
          }}
          ai={
            ai && ai.reload
              ? {
                  state: ai.state,
                  failed: !!ai.failed,
                  reload: ai.reload,
                }
              : undefined
          }
          account={{
            address,
            kind: write ? "Gmail" : "Read only",
            gmail: {
              pending,
              online,
              signOut: () => leave(signOut),
              disconnect: () => leave(disconnect),
            },
          }}
        />
      )}
      {commands && (
        <Window
          title="Gmail shortcuts"
          description="Available keyboard shortcuts"
          onClose={() => setCommands(false)}
          className="max-w-md"
        >
          <div className="pane-scroll space-y-3 p-5 text-sm">
            {[
              "J / K · Next / previous message",
              "Enter · Open",
              "Esc · Back",
              "[ / ] · Previous / next tray",
              "0 / 1–5 · Inbox / tray 1–5",
              ...(from ? [`${switchKeys} · Switch inbox`] : []),
              "/ · Search",
              ", · Settings",
              "Menu / Shift+F10 · Message menu (or Edit tray on a tray)",
              ...(write
                ? [
                    "C · Compose",
                    "R · Reply",
                    "A · Reply all",
                    "F · Forward",
                    "E · Archive",
                    "# · Move to trash",
                    "U · Mark read or unread",
                    "S · Star",
                    "Z · Undo",
                    `${modifier} J · Write with AI while composing`,
                    `${modifier} ; · Insert snippet while writing`,
                    `${modifier} Enter · Send`,
                  ]
                : []),
            ].map((row) => (
              <p key={row}>{row}</p>
            ))}
          </div>
        </Window>
      )}
      {deletingDraft && (
        <Window
          title="Delete this draft?"
          description="Confirm deleting a Gmail draft permanently"
          onClose={() => {
            if (!deletingBusy) setDeletingDraft(undefined);
          }}
          className="max-w-sm"
        >
          <div className="space-y-4 p-5 text-sm">
            <p className="text-muted-foreground">
              {deletingDraft.subject || "(no subject)"} will be removed from
              your Gmail drafts.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                className="btn"
                disabled={deletingBusy || !online}
                onClick={() => void confirmDeleteDraftFromList()}
              >
                {deletingBusy ? "Deleting…" : "Delete draft"}
              </button>
              <button
                type="button"
                autoFocus
                className="btn-quiet"
                disabled={deletingBusy}
                onClick={() => setDeletingDraft(undefined)}
              >
                Cancel
              </button>
            </div>
          </div>
        </Window>
      )}
      {!draft && (
        <Top
          address={address}
          write={write}
          tabs={tabs}
          several={!!from}
          onSettings={() => openSettings("appearance")}
        />
      )}
      {!online && (
        <p role="status" className="py-3">
          Offline. Only messages already in memory are available.
        </p>
      )}
      {trouble && (
        <p role="alert" className="py-2 text-destructive">
          {trouble}{" "}
          {!draft && (
            <button
              className="underline"
              onClick={() => {
                setError("");
                setReading(false);
                list.refresh();
              }}
            >
              Refresh inbox
            </button>
          )}
        </p>
      )}
      {notice && (
        <p role="status" className="py-2 text-primary">
          {notice}
        </p>
      )}
      {richDraft && !draft && (
        <p role="status" className="py-2 text-sm text-muted-foreground">
          {write
            ? "This draft has formatting, attachments, or Bcc from Gmail and opens in Gmail so nothing is lost."
            : "Read-only access cannot edit drafts."}{" "}
          <a
            className="text-link font-medium text-foreground"
            href={richDraft.url}
            target="_blank"
            rel="noreferrer"
          >
            Open in Gmail
          </a>
        </p>
      )}
      {draft ? (
        <GmailCompose
          key={session}
          draft={writing.current ?? draft}
          from={from}
          quote={() =>
            draft.reply ? textOf(api.peek(draft.reply.id)).slice(0, 6000) : ""
          }
          loadForward={loadForward}
          online={online}
          onChange={keep}
          onSend={send}
          onSaveDraft={saveDraft}
          onDeleteDraft={deleteDraftById}
          onDiscard={done}
        />
      ) : reading && current ? (
        <GmailReader
          api={api}
          message={current}
          address={address}
          online={online}
          hurry={moved.current.hurry}
          first={!index}
          last={index === rows.length - 1}
          menuActions={menuActions}
          menuOpen={!!menu}
          onMenu={openReaderMenu}
          onSeen={seen}
          onBack={back}
          onReply={reply}
          onAnswer={answer}
          onStar={starIt}
          onUnread={unreadIt}
          onTrash={trashIt}
          onFile={fileIt}
          onMove={moveBy}
        />
      ) : (
        <>
          <Bar
            folder={folder}
            query={query}
            write={write}
            blocked={!!list.busy || !online}
            show={changeList}
            onRefresh={list.refresh}
            onCompose={newMessage}
          />
          {folder === "Inbox" && !query && trays.displayedTrays.length > 0 && (
            <TraysBar
              trays={trays.displayedTrays}
              activeTrayId={activeTray?.id ?? null}
              showIcon={trays.showIcon}
              onSelect={pickTray}
              onEditTray={openTrayEditor}
            />
          )}
          <div
            role={
              folder === "Inbox" && !query && trays.displayedTrays.length > 0
                ? "tabpanel"
                : undefined
            }
            id={
              folder === "Inbox" && !query && trays.displayedTrays.length > 0
                ? TRAY_PANEL_ID
                : undefined
            }
            aria-labelledby={
              folder === "Inbox" && !query && trays.displayedTrays.length > 0
                ? trayTabId(activeTray?.id ?? null)
                : undefined
            }
            className="relative -mx-4 flex min-h-0 flex-1 md:-mx-8"
          >
            <GmailList
              key={`${folder} ${activeTray?.id ?? ""} ${activeTray?.rule ?? ""} ${query} ${listReset}`}
              rows={rows}
              index={index}
              place={place}
              busy={list.busy}
              settled={list.settled}
              more={list.more}
              failed={!!list.error}
              emptyText={
                activeTray ? `Nothing in ${activeTray.name}.` : undefined
              }
              point={point}
              onOpen={openMessage}
              onContextMenu={openContext}
              onDeleteDraft={write ? requestDeleteDraft : undefined}
              onOlder={list.older}
              onNearEnd={nearEnd}
              onScroll={scrolled}
              ways={ways}
              onRefresh={list.refresh}
            />
            {write && <ComposeButton onClick={newMessage} />}
            {write && rows.length > 0 && !undoing && folder !== "Drafts" && (
              <SwipeHint left="Archive" right="Star" />
            )}
            {folder === "Inbox" && !query && !activeTray && (
              <GmailActivity
                api={api}
                rows={rows}
                address={address}
                open={openMessage}
              />
            )}
          </div>
        </>
      )}
      {!draft && menu && (
        <MessageContextMenu
          message={api.current(menu.message)}
          x={menu.x}
          y={menu.y}
          align={menu.align}
          trigger={menu.trigger}
          actions={menuActions}
          onClose={() => setMenu(undefined)}
        />
      )}
      <SendBar outbox={outbox} editing={!!draft} label={label} />
      {undoing && !draft && (
        <Notice
          notice={undoing}
          onUndo={undoing.run}
          aboveOutbox={pending}
          aboveBar={reading}
        />
      )}
    </main>
  );
}

export const Top = memo(function Top({
  address,
  write,
  tabs,
  several,
  onSettings,
}: {
  address: string;
  write: boolean;
  tabs?: ReactNode;
  several?: boolean;
  onSettings?: () => void;
}) {
  return (
    <header className="ink -mx-4 flex items-center gap-1 px-4 py-2 dark:border-b md:-mx-8 md:gap-2 md:px-8">
      <Link
        href="/inbox"
        title="Trial inbox"
        aria-label="Trial inbox"
        className="mr-1 inline-flex shrink-0 items-center justify-center pointer-coarse:size-11"
      >
        <Mark className="size-8" />
      </Link>
      {!several && (
        <span className="min-w-0 truncate text-sm">
          {address || "Gmail"}
          {!write && address && (
            <span className="text-muted-foreground"> · Read only</span>
          )}
        </span>
      )}
      {tabs}
      {onSettings && (
        <button
          type="button"
          className="icon-button ml-auto"
          aria-label="Settings"
          title="Settings (,)"
          onClick={onSettings}
        >
          <Settings size={18} strokeWidth={1.6} />
        </button>
      )}
    </header>
  );
});

const Bar = memo(function Bar({
  folder,
  query,
  write,
  blocked,
  show,
  onRefresh,
  onCompose,
}: {
  folder: Folder;
  query: string;
  write: boolean;
  blocked: boolean;
  show: (folder: Folder, query: string) => void;
  onRefresh: () => Promise<void>;
  onCompose: () => void;
}) {
  const [input, setInput] = useState(query);
  // Keep search box in sync with programmatic searches and Back.
  useEffect(() => {
    setInput(query);
  }, [query]);
  return (
    <div
      className="flex h-14 shrink-0 items-center gap-2 border-b sm:gap-3"
      onClick={letGo}
    >
      <select
        aria-label="Folder"
        className="display h-10 shrink-0 bg-background text-[17px] pointer-coarse:h-11 sm:text-[22px]"
        value={folder}
        onChange={(e) => {
          setInput("");
          show(e.target.value as Folder, "");
          e.target.blur();
        }}
      >
        {Object.keys(folders).map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
      <form
        className="flex min-w-0 flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (input.trim() !== query) show(folder, input.trim());
          (document.activeElement as HTMLElement)?.blur();
        }}
      >
        <input
          id="gmail-search"
          type="search"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (!e.target.value && query) show(folder, "");
          }}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            // Back to the list, where J and K move again.
            e.preventDefault();
            setInput("");
            if (query) show(folder, "");
            e.currentTarget.blur();
          }}
          placeholder="Search all Gmail"
          className="min-w-0 flex-1 rounded-[2px] bg-muted px-3 py-2 pointer-coarse:min-h-11"
        />
      </form>
      <button
        className="icon-button"
        disabled={blocked}
        aria-label="Refresh"
        onClick={() => void onRefresh()}
      >
        <RefreshCw size={17} />
      </button>
      {write && (
        <button
          className="icon-button max-md:hidden"
          aria-label="Compose"
          onClick={onCompose}
        >
          <PenLine size={18} />
        </button>
      )}
    </div>
  );
});
