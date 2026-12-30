import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  changeGmail,
  type GmailMailbox,
  type GmailState,
} from "@workspace/api-client-react";
import { GmailAI } from "@/gmail/ai";
import {
  gmailClient,
  type Access,
  type Gmail,
  type Kept,
} from "@/gmail/client";
import GmailInbox from "@/gmail/inbox";
import { Top } from "@/gmail/inbox-bar";
import { askGmail, explain, linkKeys } from "@/gmail/link";
import { Mailboxes, type Inboxes } from "@/gmail/mailboxes";
import { Shell } from "@/components/shell";
import { dropInbox, keepInbox, keptInbox } from "@/lib/kept";
import { forget, remember, remembered } from "@/lib/linked";
import { knowMailboxes, knownMailboxes, takeMailbox } from "@/lib/mailboxes";
import { useLoaded } from "@/hooks/use-loaded";
import { useTheme } from "@/hooks/use-theme";
import { part } from "@/lib/part";
import { takeProblem } from "@/lib/problem";
import { canPredict } from "@/lib/read-queue";
import { isHere, leave } from "@/lib/session";
import { inboxNumber } from "@/lib/shortcut-key";
import { useStable } from "@/lib/stable";
import { useHeld } from "@/lib/unsent";

const loadLinking = () => import("@/gmail/linking");
const Setup = part(() => loadLinking().then((all) => ({ default: all.Setup })));
const loadAssistants = () => import("@/gmail/assistants");
const opening = <Shell label="Opening Gmail…" />;

const signOut = () => leave();
const pinned = (mailbox?: string) => (mailbox ? { mailbox } : {});

/** One opened mailbox, and whether something in it is written but not sent. */
type Slot = {
  key: number;
  id?: string;
  /** What was last known about it, also once it is no longer linked here. */
  box?: GmailMailbox;
  unsent: { current: () => boolean };
};
const slot = (key: number, id?: string): Slot => ({
  key,
  id,
  unsent: { current: () => false },
});
type View = { list: GmailMailbox[]; slots: Slot[]; front: number };
/**
 * All mailboxes of this person. Each one opened stays loaded behind the one in
 * front, with its own list, drafts and pending messages, so changing to it is
 * instant and nothing written in one can go out from another.
 */
export default function GmailPage({
  owner,
  active,
}: {
  owner: string;
  active: boolean;
}) {
  const [came] = useState(() => ({
    problem: takeProblem(),
    mailbox: takeMailbox(),
    known: knownMailboxes(owner),
  }));
  const [view, setView] = useState<View>(() => {
    const list = came.known?.list ?? [];
    const first = slot(0, came.mailbox ?? list[0]?.id);
    first.box = list.find(({ id }) => id === first.id);
    return { list, slots: [first], front: 0 };
  });
  // Answers for several mailboxes can come at once, so each change starts from
  // the last one and not from what is drawn.
  const latest = useRef(view);
  const last = useRef(0);
  const [settled, setSettled] = useState(false);
  const [told, setTold] = useState("");
  const [adding, setAdding] = useState(false);
  const [Add, setAdd] =
    useState<Awaited<ReturnType<typeof loadLinking>>["AddMailbox"]>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const problem = useRef(came.problem);
  const { list, slots, front } = view;
  const open = slots.find(({ key }) => key === front)?.id;
  // One that was disconnected keeps its tab while something in it is unsent.
  const shown = useMemo(
    () => [
      ...list,
      ...slots.flatMap(({ id, box }) =>
        box && !list.some((one) => one.id === id) ? [box] : [],
      ),
    ],
    [list, slots],
  );
  const several = shown.length > 1;
  const assistants = useLoaded(loadAssistants, settled);

  /**
   * The server has an order of its own. The person's is kept here, and another
   * tab may have changed it. What is new goes last.
   */
  function inOrder(list: GmailMailbox[]) {
    const order = (knownMailboxes(owner) ?? latest.current).list;
    const place = ({ id }: GmailMailbox) =>
      order.findIndex((one) => one.id === id) >>> 0;
    return [...list].sort((a, b) => place(a) - place(b));
  }
  function change(next: Partial<View>) {
    const { slots, front, ...rest } = { ...latest.current, ...next };
    const list = inOrder(rest.list);
    latest.current = {
      list,
      front,
      slots: slots
        .map((one) => ({
          ...one,
          box:
            list.find(({ id }) => id === one.id) ??
            (one.box && { ...one.box, linked: false }),
        }))
        .filter(
          ({ key, id, unsent }) =>
            key === front ||
            !id ||
            list.some((one) => one.id === id) ||
            unsent.current(),
        ),
    };
    setView(latest.current);
  }
  /**
   * Keeps on this device which mailboxes there are. When the server has just
   * said so, what is kept of any other goes.
   */
  function note(fresh = false) {
    if (!isHere(owner)) return;
    const { list } = latest.current;
    knowMailboxes(owner, list);
    const kept = fresh ? keptInbox(owner) : undefined;
    if (kept && !list.some((one) => one.linked && one.address === kept.address))
      dropInbox();
  }

  useEffect(() => {
    // Google's page keeps this one waiting in memory. Coming back frees it.
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  useEffect(() => {
    if (active) document.title = "Gmail · ShreeMail";
  }, [active]);

  const choose = useStable((id: string) => {
    const { slots } = latest.current;
    const there = slots.find((one) => one.id === id);
    const next = there ?? slot(++last.current, id);
    change({ slots: there ? slots : [...slots, next], front: next.key });
    setTold("");
  });
  const move = useStable((from: number, to: number) => {
    const list = [...latest.current.list];
    const now = list.findIndex(({ id }) => id === shown[from]?.id);
    if (now < 0) return;
    list.splice(to, 0, ...list.splice(now, 1));
    latest.current = { ...latest.current, list };
    note();
    change({});
  });
  /** What the server said about the mailbox in this slot, and about the rest. */
  const heard = useStable((key: number, found: GmailState) => {
    const { mailbox, mailboxes = [] } = found;
    change({
      list: mailboxes,
      slots: latest.current.slots.map((one) =>
        one.key === key && mailbox ? { ...one, id: mailbox } : one,
      ),
    });
    note(!found.linked || !!found.mailboxes);
    if (key === latest.current.front && found.linked) setSettled(true);
    // Adding another one did not work out: say so where it was begun.
    if (problem.current && mailboxes.some((one) => one.linked)) {
      add();
      setNotice(problem.current);
    }
    problem.current = "";
  });
  /**
   * This slot's mailbox is no longer linked here. Another one takes over, if
   * there is one: this says whether.
   */
  const gone = useStable(
    (key: number, list: GmailMailbox[], why: string = "") => {
      let { slots, front } = latest.current;
      list = inOrder(list);
      slots = slots.filter((one) => one.key !== key);
      if (key === front) {
        const id = (list.find((one) => one.linked) ?? list[0])?.id;
        const next = slots.find((one) =>
          id ? one.id === id : one.unsent.current(),
        );
        if (!next && !id) return false;
        if (!next) slots = [...slots, slot(++last.current, id)];
        front = next?.key ?? last.current;
        setTold(why);
      }
      change({ list, slots, front });
      note(true);
      return true;
    },
  );
  const link = useStable(async (access: Access, mailbox?: string) => {
    setBusy(true);
    setNotice("");
    try {
      const { url } = await changeGmail({
        action: "start",
        access,
        ...pinned(mailbox),
      });
      // What it knew is out of date when the person comes back.
      if (!list.some((one) => one.linked)) forget();
      location.assign(url!);
    } catch (error) {
      setNotice(explain(error));
      setBusy(false);
    }
  });
  const add = useStable(() => {
    setNotice("");
    setTold("");
    setAdding(true);
    loadLinking().then(
      (all) => setAdd(() => all.AddMailbox),
      () => {
        setAdding(false);
        setTold(
          "That did not open. Check your connection or reload, then try again.",
        );
      },
    );
  });

  const key = useStable((e: KeyboardEvent) => {
    if (!active || !several || e.defaultPrevented) return;
    const asked = shown[inboxNumber(e) - 1];
    if (!asked || document.querySelector('[role="dialog"]')) return;
    e.preventDefault();
    choose(asked.id);
  });
  useEffect(() => {
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [key]);

  // Once the one in front has opened, the others follow quietly behind it.
  const waiting = list.filter(
    ({ id, linked }) => linked && !slots.some((one) => one.id === id),
  );
  const next = settled && active ? waiting[0]?.id : undefined;
  useEffect(() => {
    if (!next) return;
    const timer = window.setTimeout(() => {
      const { slots } = latest.current;
      if (document.hidden || !canPredict()) return;
      if (!slots.some((one) => one.id === next))
        change({ slots: [...slots, slot(++last.current, next)] });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [next]);

  const tabs = useMemo(
    () => (
      <Mailboxes
        list={shown}
        open={open}
        onOpen={choose}
        onMove={move}
        onAdd={add}
      />
    ),
    [shown, open, choose, move, add],
  );
  const inboxes = useMemo(
    () => ({ list: shown, open, choose, add }),
    [shown, open, choose, add],
  );
  return (
    <>
      {slots.map(({ key, id, box, unsent }) => (
        <Mailbox
          key={key}
          owner={owner}
          active={active && key === front}
          front={key === front}
          first={!list.length || id === list[0].id}
          id={id}
          known={box}
          several={several}
          unsent={unsent}
          tabs={tabs}
          inboxes={inboxes}
          told={key === front ? told : ""}
          problem={key ? "" : came.problem}
          notice={notice}
          busy={busy}
          onFront={() => id && choose(id)}
          onHeard={(found) => heard(key, found)}
          onGone={(left, why) => gone(key, left, why)}
          onLink={link}
        />
      ))}
      {assistants && <assistants.AssistantAsks active={active} />}
      {active && adding && Add && (
        <Add
          notice={notice}
          busy={busy}
          onLink={link}
          onClose={() => {
            setAdding(false);
            setNotice("");
          }}
        />
      )}
    </>
  );
}

/** Stays in place while something else is open, so nothing pending is lost. */
function Mailbox({
  owner,
  active,
  front,
  first,
  id,
  known,
  several,
  unsent,
  tabs,
  inboxes,
  told,
  problem,
  notice: linking,
  busy,
  onFront,
  onHeard,
  onGone,
  onLink,
}: {
  owner: string;
  active: boolean;
  front: boolean;
  /** The one that opens next time, so its list is the one to keep. */
  first: boolean;
  /** Which mailbox. Not known yet for somebody with only one. */
  id?: string;
  /** What this device or the server last said about it. */
  known?: GmailMailbox;
  several: boolean;
  unsent: Slot["unsent"];
  tabs: ReactNode;
  inboxes: Inboxes;
  told: string;
  /** Why the trip to Google that led here did not work out. */
  problem: string;
  /** What went wrong on the way to Google. */
  notice: string;
  busy: boolean;
  onFront: () => void;
  onHeard: (found: GmailState) => void;
  onGone: (left: GmailMailbox[], why?: string) => boolean;
  onLink: (access: Access, mailbox?: string) => void;
}) {
  const [state, setState] = useState<GmailState>();
  const [api, setApi] = useState<Gmail>();
  const [ended, setEnded] = useState(false);
  const [notice, setNotice] = useState("");
  const running = useRef<Gmail>(undefined);
  const alive = useRef(true);
  // Whose mail is on screen, also before the server has said so.
  const [address, setAddress] = useState("");
  const shown = useRef(address);
  // Another mailbox starts with a screen of its own.
  const [turn, setTurn] = useState(0);
  // Whether its list may be kept: not once the link has ended.
  const keeps = useRef(false);
  const inFront = useRef(front);
  inFront.current = front;
  /** Takes out the kept list, unless it is of another mailbox. */
  function dropKept() {
    if (keptInbox(owner)?.address === shown.current) dropInbox();
  }
  function show(next = "") {
    shown.current = next;
    setAddress(next);
  }

  function stop() {
    running.current?.close();
    running.current = undefined;
    setApi(undefined);
    setEnded(false);
  }
  function begin(link: Promise<GmailState>, access: Access, kept?: Kept) {
    running.current?.close();
    const next = gmailClient(
      linkKeys(link, learn, id),
      access,
      () => {
        if (running.current !== next) return;
        setEnded(true);
        keeps.current = false;
        dropKept();
      },
      kept,
    );
    running.current = next;
    keeps.current = true;
    setEnded(false);
    setApi(next);
  }
  /** Opens the mailbox, or the page for linking one. */
  const learn = useStable((found: GmailState) => {
    if (!alive.current) return;
    // Its place was taken or it was disconnected elsewhere. Others are left.
    const missing = !found.linked && !found.mailbox;
    const others = several || !!found.mailboxes?.length;
    if (inFront.current && isHere(owner)) remember(owner, found);
    if (missing && others && !unsent.current())
      if (onGone(found.mailboxes ?? [])) return running.current?.close();
    onHeard(found);
    setState(found);
    const access = found.access ?? "readonly";
    if (found.linked) {
      // The list kept here may be of a mailbox linked before this one.
      const other = !!shown.current && shown.current !== found.address;
      if (other) {
        dropKept();
        // Something written in that mailbox must not go out from this one.
        if (unsent.current()) {
          running.current?.close();
          setEnded(true);
          return;
        }
        setTurn((now) => now + 1);
      }
      show(found.address);
      if (other || running.current?.access !== access)
        begin(Promise.resolve(found), access);
    }
    // Whatever is written stays on screen, to be copied.
    else if (unsent.current()) setEnded(true);
    else stop();
  });
  async function check() {
    try {
      learn(await askGmail(id));
    } catch (error) {
      if (alive.current) setNotice(explain(error));
    }
  }
  /** Whether this mailbox is still linked, as far as this device knows. */
  function stays() {
    const linked = remembered(owner);
    const others = knownMailboxes(owner);
    return (
      !!linked &&
      linked !== "none" &&
      (!others ||
        others.list.some((one) => one.linked && one.address === shown.current))
    );
  }
  // The last moment a browser promises before a page may be gone.
  const keep = useStable(() => {
    if (!document.hidden || !shown.current || !keeps.current) return;
    if (!first || known?.linked === false) return;
    // Asked again here: not every browser tells one tab about another.
    if (!isHere(owner) || !stays()) return;
    if (id && (knownMailboxes(owner)?.list[0].id ?? id) !== id) return;
    const inbox = running.current?.keep();
    if (inbox) keepInbox(owner, shown.current, inbox);
  });
  useEffect(() => {
    alive.current = true;
    // Somebody without a mailbox needs that screen next: fetch it meanwhile.
    if (!id && remembered(owner) === "none") void loadLinking().catch(() => {});
    if (problem) setNotice(problem);
    // Straight back from Google, only the server knows what there is now.
    const last = known
      ? known.linked && known.access
      : id
        ? undefined
        : remembered(owner);
    if (!last || last === "none" || problem) void check();
    // Linked last time: open the mailbox now and hear the details later.
    // The list explains a server that does not answer.
    else {
      const stored = keptInbox(owner);
      const kept =
        !known || stored?.address === known.address ? stored : undefined;
      show(known?.address ?? kept?.address);
      begin(askGmail(id), last, kept);
    }
    document.addEventListener("visibilitychange", keep);
    // Another tab unlinked this mailbox, perhaps to link another one.
    const unlinked = () => {
      if (!stays()) keeps.current = false;
    };
    window.addEventListener("storage", unlinked);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", keep);
      window.removeEventListener("storage", unlinked);
      running.current?.close();
      running.current = undefined;
    };
  }, []);
  const disconnect = useStable(async () => {
    const left = await changeGmail({
      action: "unlink",
      ...pinned(id),
    });
    if (isHere(owner)) remember(owner, left);
    stop();
    const why = left.shared
      ? "Disconnected here. Someone else on ShreeMail linked this address too, and that link stays. To end all access, remove ShreeMail in your Google Account connections."
      : left.revoked === false
        ? "Disconnected here. Google did not confirm, so remove ShreeMail in your Google Account connections too."
        : "Google access revoked.";
    if (onGone(left.mailboxes ?? [], left.revoked ? "" : why)) return;
    onHeard(left);
    setState(left);
    setNotice(why);
  });

  if (api)
    return (
      <GmailAI owner={owner} active={active && !ended}>
        <GmailInbox
          key={turn}
          api={api}
          active={active}
          expired={ended}
          address={address}
          tabs={tabs}
          inboxes={inboxes}
          from={several ? address : undefined}
          told={told}
          onFront={onFront}
          unsent={unsent}
          close={() => {
            stop();
            void check();
          }}
          signOut={signOut}
          disconnect={disconnect}
        />
      </GmailAI>
    );
  if (!active) return null;
  if (!state && !notice && (id || remembered(owner) !== "none")) return opening;
  if (several || (!state && id))
    return (
      <Closed
        address={known?.address ?? ""}
        ended={!!state}
        notice={linking || notice || told}
        busy={busy}
        tabs={tabs}
        onLink={() => onLink(known?.access ?? "readonly", id)}
        onAgain={() => {
          setNotice("");
          void check();
        }}
        onRemove={() =>
          disconnect().catch((error) => setNotice(explain(error)))
        }
      />
    );
  return (
    <Suspense fallback={opening}>
      <Setup
        state={state}
        notice={linking || notice}
        busy={busy}
        onLink={(access) => {
          setNotice("");
          onLink(access, id);
        }}
      />
    </Suspense>
  );
}

/** One of several mailboxes that does not open. The others stay in reach. */
function Closed({
  address,
  ended,
  notice,
  busy,
  tabs,
  onLink,
  onAgain,
  onRemove,
}: {
  address: string;
  /** Google ended the link. Otherwise the server did not answer. */
  ended: boolean;
  notice: string;
  busy: boolean;
  tabs: ReactNode;
  onLink: () => void;
  onAgain: () => void;
  onRemove: () => void;
}) {
  useTheme();
  // Google's page takes the place of this one, and of what is unsent.
  const held = useHeld() && ended;
  return (
    <main className="screen flex min-h-0 flex-col px-4 md:px-8">
      <Top address={address} write several tabs={tabs} />
      <section className="max-w-xl py-10">
        <h1 className="display text-[34px]">
          {ended ? "Link ended" : "Not open yet"}
        </h1>
        {ended && (
          <p className="my-4">
            Google no longer accepts the link to {address}. Continue with Google
            to link it again.
          </p>
        )}
        <p role="status" className="my-4 text-sm font-medium">
          {held
            ? "A message is still unsent. Send or discard it first."
            : notice}
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            className="btn"
            disabled={busy || held}
            onClick={ended ? onLink : onAgain}
          >
            {ended ? "Continue with Google" : "Try again"}
          </button>
          {ended && (
            <button className="btn-quiet" disabled={busy} onClick={onRemove}>
              Remove this inbox
            </button>
          )}
        </div>
      </section>
    </main>
  );
}
