import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import {
  getGetMailPageQueryKey,
  getMailPage,
  updateEmail,
} from "@workspace/api-client-react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useApply, useMailbox } from "@/hooks/use-mailbox";
import { inverse } from "@/lib/mail";

vi.mock("@workspace/api-client-react", async (original) => ({
  ...(await original()),
  updateEmail: vi.fn(),
  getMailPage: vi.fn(),
}));

const email = {
  id: 42,
  folder: "inbox",
  category: "important",
  snoozedUntil: null,
  read: false,
  starred: false,
  receivedAt: "2026-07-14T12:00:00Z",
  fromEmail: "sender@example.invalid",
  subject: "Meeting",
  body: "Preview",
};
const summary = {
  inboxUnread: 1,
  importantCount: 1,
  otherCount: 0,
  starredCount: 0,
  snoozedCount: 0,
};
const key = getGetMailPageQueryKey;
const inbox = key({ view: "inbox", category: "important" });
const starred = key({ view: "starred" });
const done = key({ view: "done" });
const search = key({ view: "all", q: "meeting" });
const activity = key({
  view: "all",
  context: JSON.stringify({ address: email.fromEmail, ids: [] }),
});

let client, root, host, apply, writes;
function Harness() {
  apply = useApply();
  return null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  writes = [];
  updateEmail.mockReset().mockImplementation(() => {
    const write = Promise.withResolvers();
    writes.push(write);
    return write.promise;
  });
  client = new QueryClient();
  for (const list of [inbox, starred, done, search, activity]) {
    const rows = list === starred || list === done ? [] : [email];
    client.setQueryData(list, {
      rows,
      total: rows.length,
      summary,
      removed: [],
      sync: "initial",
    });
  }
  host = document.createElement("div");
  root = createRoot(host);
  act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  vi.unstubAllGlobals();
});

function expectLists(row, invalidated = false) {
  const inInbox = row.folder === "inbox";
  const counts = {
    ...summary,
    inboxUnread: Number(inInbox && !row.read),
    importantCount: Number(inInbox),
    starredCount: Number(row.starred),
  };
  for (const [list, present] of [
    [inbox, inInbox],
    [done, !inInbox],
    [starred, row.starred],
    [search, true],
  ]) {
    expect(client.getQueryData(list)).toMatchObject({
      rows: present ? [row] : [],
      total: Number(present),
      summary: counts,
      sync: "initial",
    });
    expect(client.getQueryState(list).isInvalidated).toBe(invalidated);
  }
  expect(client.getQueryData(activity).rows).toEqual([row]);
}

test.each(["none", "star", "archive", "undo"])(
  "read → star → archive → immediate undo, rejected write: %s",
  async (failure) => {
    const read = { read: true };
    const star = { starred: true };
    const archive = { folder: "done", snoozedUntil: null };
    const current = () => client.getQueryData(inbox).rows[0];

    const reading = apply(current(), read);
    expectLists({ ...email, ...read });
    const starring = apply(current(), star);
    const beforeArchive = { ...email, ...read, ...star };
    expectLists(beforeArchive);
    const undo = inverse(current(), archive);
    const archiving = apply(current(), archive);
    expectLists({ ...beforeArchive, ...archive });
    const undoing = apply(client.getQueryData(done).rows[0], undo);
    expectLists(beforeArchive);

    // Each reply reflects only the patches accepted so far, not later intent.
    let saved = email;
    const calls = [];
    for (const [action, patch, result] of [
      ["read", read, reading],
      ["star", star, starring],
      ["archive", archive, archiving],
      ["undo", { folder: "inbox", snoozedUntil: null }, undoing],
    ]) {
      await act(async () => {});
      calls.push([email.id, patch]);
      expect(updateEmail.mock.calls).toEqual(calls);
      const pending = writes.at(-1);
      if (failure === action) {
        pending.reject(new Error("Write rejected"));
      } else {
        saved = { ...saved, ...patch };
        pending.resolve(saved);
      }
      expect(await result).toBe(action !== failure);
      // No stale response or rollback may repaint over the pending undo.
      if (action !== "undo") expectLists(beforeArchive);
    }
    expectLists(
      {
        ...email,
        read: true,
        starred: failure !== "star",
        folder: failure === "undo" ? "done" : "inbox",
      },
      failure !== "none",
    );
    expect(updateEmail).toHaveBeenCalledTimes(4);
  },
);

test("a second message saves independently and failure reconciles once after both queues drain", async () => {
  const second = { ...email, id: 41, subject: "Meeting follow-up" };
  const lists = [inbox, starred, done, search, activity];
  for (const list of lists) {
    client.setQueryData(list, (page) => {
      const rows = page.rows.length ? [email, second] : [];
      return {
        ...page,
        rows,
        total: rows.length,
        summary: { ...summary, inboxUnread: 2, importantCount: 2 },
      };
    });
  }
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const read = { read: true };
  const star = { starred: true };
  const archive = { folder: "done", snoozedUntil: null };
  const firstRead = apply(email, read);
  const firstStar = apply({ ...email, ...read }, star);
  const secondStar = apply(second, star);
  await act(async () => {});
  expect(updateEmail.mock.calls).toEqual([
    [email.id, read],
    [second.id, star],
  ]);

  // Finish two actions on the second message before releasing the first write.
  const savedSecond = { ...second, ...star };
  writes[1].resolve(savedSecond);
  expect(await secondStar).toBe(true);
  const secondArchive = apply(savedSecond, archive);
  await act(async () => {});
  expect(updateEmail).toHaveBeenNthCalledWith(3, second.id, archive);
  expect(client.getQueryData(done).rows).toEqual([
    { ...savedSecond, ...archive },
  ]);
  writes[2].reject(new Error("Archive rejected"));
  expect(await secondArchive).toBe(false);
  const expected = [{ ...email, ...read, ...star }, savedSecond];
  expect(client.getQueryData(inbox).rows).toEqual(expected);
  expect(client.getQueryData(done).rows).toEqual([]);
  expect(invalidate).not.toHaveBeenCalled();

  // The first queue is not empty when its head resolves: the star is still pending.
  writes[0].resolve({ ...email, ...read });
  expect(await firstRead).toBe(true);
  await act(async () => {});
  expect(updateEmail).toHaveBeenNthCalledWith(4, email.id, star);
  expect(invalidate).not.toHaveBeenCalled();
  for (const list of lists)
    expect(client.getQueryState(list).isInvalidated).toBe(false);
  writes[3].resolve(expected[0]);
  expect(await firstStar).toBe(true);
  expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: key() });
  for (const list of lists) {
    expect(client.getQueryState(list).isInvalidated).toBe(true);
    expect(client.getQueryData(list).rows).toEqual(
      list === done ? [] : expected,
    );
  }
  expect(client.getQueryData(inbox).summary).toEqual({
    ...summary,
    importantCount: 2,
    starredCount: 2,
  });
  expect(updateEmail).toHaveBeenCalledTimes(4);
});

function InboxStatus() {
  const list = useMailbox({ view: "inbox", category: "important" });
  apply = useApply();
  return (
    <output>
      {list.data[0].starred ? "Starred" : "Unstarred"}:{" "}
      {list.summary.starredCount} / {list.total}
    </output>
  );
}

test.each(["before", "after"])(
  "a stale inbox refresh arriving %s save cannot undo a new star",
  async (when) => {
    const stale = Promise.withResolvers();
    // Simulate a transport which still delivers its response after cancellation.
    getMailPage.mockReset().mockReturnValueOnce(stale.promise);
    const original = client.getQueryData(inbox);
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <InboxStatus />
        </QueryClientProvider>,
      ),
    );
    expect(host.textContent).toBe("Unstarred: 0 / 1");
    expect(getMailPage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        view: "inbox",
        category: "important",
        since: "initial",
      }),
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(client.isFetching()).toBe(1);
    const saved = { ...email, starred: true };
    const check = async () => {
      // React Query batches notifications on the next timer turn.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(host.textContent).toBe("Starred: 1 / 1");
      expectLists(saved);
    };
    const saving = apply(email, { starred: true });
    await check();
    const deliver = async () => {
      await act(async () => {
        stale.resolve({ ...original, sync: "older-response" });
      });
      await check();
    };
    if (when === "before") await deliver();
    writes[0].resolve(saved);
    expect(await saving).toBe(true);
    await check();
    if (when === "after") await deliver();
    expect(client.isFetching()).toBe(0);
    expect(updateEmail).toHaveBeenCalledExactlyOnceWith(email.id, {
      starred: true,
    });
  },
);

test.each(["immediate", "post-save"])(
  "%s Trash Undo restores only previous activity positions before save",
  async (timing) => {
    const sender = key({
      view: "all",
      context: JSON.stringify({
        address: email.fromEmail,
        ids: [],
        fromOnly: true,
      }),
    });
    const absent = key({
      view: "all",
      context: JSON.stringify({ address: email.fromEmail, ids: [43] }),
    });
    const newer = { ...email, id: 43 };
    const older = { ...email, id: 41 };
    const preview = { ...email, body: "Activity preview", truncated: true };
    const page = client.getQueryData(activity);
    client.setQueryData(activity, { ...page, rows: [newer, preview, older] });
    client.setQueryData(sender, { ...page, rows: [preview, older] });
    client.setQueryData(absent, { ...page, rows: [older] });
    const patch = { folder: "trash", snoozedUntil: null };
    const trashed = { ...email, ...patch };
    const trash = apply(email, patch);
    const saveTrash = async () => {
      await act(async () => {});
      writes[0].resolve(trashed);
      expect(await trash).toBe(true);
    };
    if (timing === "post-save") await saveTrash();
    expect(client.getQueryData(activity).rows).toEqual([newer, older]);
    expect(client.getQueryData(sender).rows).toEqual([older]);
    const updated = { ...newer, starred: true };
    client.setQueryData(activity, { ...page, rows: [updated, older] });
    const undo = apply(trashed, inverse(email, patch));
    const check = (restored) => {
      expect(client.getQueryData(activity).rows).toEqual([
        updated,
        restored,
        older,
      ]);
      expect(client.getQueryData(sender).rows).toEqual([restored, older]);
      expect(client.getQueryData(absent).rows).toEqual([older]);
    };
    check(preview);
    if (timing === "immediate") await saveTrash();
    await act(async () => {});
    check(preview);
    writes[1].resolve(email);
    expect(await undo).toBe(true);
    check(email);
  },
);

test("bulk Trash Undo preserves activity order when the older message was removed first", async () => {
  const newer = { ...email, id: 43 };
  const older = { ...email, id: 41 };
  const rows = [newer, email, older];
  client.setQueryData(activity, (page) => ({ ...page, rows }));
  const batch = [email, newer];
  const patch = { folder: "trash" };
  const trash = batch.map((row) => apply(row, patch));
  expect(client.getQueryData(activity).rows).toEqual([older]);
  const undo = batch.map((row) =>
    apply({ ...row, ...patch }, inverse(row, patch)),
  );
  expect(client.getQueryData(activity).rows).toEqual(rows);
  await act(async () => {});
  batch.forEach((row, i) => writes[i].resolve({ ...row, ...patch }));
  await Promise.all(trash);
  await act(async () => {});
  batch.forEach((row, i) => writes[i + batch.length].resolve(row));
  expect(await Promise.all(undo)).toEqual([true, true]);
  expect(client.getQueryData(activity).rows).toEqual(rows);
});

test("rejected Trash Undo removes the restored preview before refresh returns", async () => {
  const refresh = Promise.withResolvers();
  const observer = new QueryObserver(client, {
    queryKey: activity,
    staleTime: Infinity,
    queryFn: () => refresh.promise,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    const patch = { folder: "trash" };
    const trashed = { ...email, ...patch };
    const trash = apply(email, patch);
    await act(async () => {});
    writes[0].resolve(trashed);
    expect(await trash).toBe(true);
    const undo = apply(trashed, inverse(email, patch));
    expect(observer.getCurrentResult().data.rows).toEqual([email]);
    await act(async () => {});
    writes[1].reject(new Error("Restore rejected"));
    expect(await undo).toBe(false);
    expect(observer.getCurrentResult().isFetching).toBe(true);
    expect(observer.getCurrentResult().data.rows).toEqual([]);
    expect(client.getQueryData(inbox).rows).toEqual([]);
    refresh.resolve({ ...client.getQueryData(activity), sync: "fresh" });
    await act(async () => {});
  } finally {
    unsubscribe();
  }
});

test("failed Trash restores only prior activity memberships in order before refresh returns", async () => {
  const sender = key({
    view: "all",
    context: JSON.stringify({
      address: email.fromEmail,
      ids: [],
      fromOnly: true,
    }),
  });
  const unrelated = key({
    view: "all",
    context: JSON.stringify({
      address: "other@example.invalid",
      ids: [],
      fromOnly: true,
    }),
  });
  const newer = { ...email, id: 43 };
  const older = { ...email, id: 41 };
  const preview = { ...email, body: "Activity preview", truncated: true };
  const seed = (list, rows) =>
    client.setQueryData(list, {
      ...client.getQueryData(activity),
      rows,
      total: rows.length,
    });
  seed(activity, [newer, preview, older]);
  seed(sender, [preview, older]);
  seed(unrelated, [older]);
  const refresh = Promise.withResolvers();
  const observer = new QueryObserver(client, {
    queryKey: activity,
    staleTime: Infinity,
    queryFn: () => refresh.promise,
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    const trash = apply(email, { folder: "trash" });
    await act(async () => {});
    expect(observer.getCurrentResult().data.rows).toEqual([newer, older]);
    expect(client.getQueryData(sender).rows).toEqual([older]);
    // A rollback must not replace other edits made since the removal.
    const updated = { ...newer, starred: true };
    seed(activity, [updated, older]);
    writes[0].reject(new Error("Trash rejected"));
    expect(await trash).toBe(false);
    expect(observer.getCurrentResult().isFetching).toBe(true);
    expect(observer.getCurrentResult().data.rows).toEqual([
      updated,
      preview,
      older,
    ]);
    expect(client.getQueryData(sender).rows).toEqual([preview, older]);
    expect(client.getQueryData(unrelated).rows).toEqual([older]);
    refresh.resolve({ ...client.getQueryData(activity), sync: "fresh" });
    await act(async () => {});
    expect(observer.getCurrentResult().data).toMatchObject({
      sync: "fresh",
      rows: [updated, preview, older],
    });
  } finally {
    unsubscribe();
  }
});
