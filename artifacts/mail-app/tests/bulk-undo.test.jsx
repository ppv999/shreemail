import { act } from "react";
import { createRoot } from "react-dom/client";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  getGetMailPageQueryKey,
  getMailPage,
  updateEmail,
} from "@workspace/api-client-react";
import { expect, test, vi } from "vitest";
import MailPage from "@/pages/mail";

// Keep MailPage, the mutation queue and the list cache real. Only control I/O.
vi.mock("@workspace/api-client-react", async (original) => ({
  ...(await original()),
  getMailPage: vi.fn(),
  updateEmail: vi.fn(),
}));

test("bulk archive rolls back one rejected message and Z restores only the two saved archives once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(360);
  localStorage.setItem("shreemail.panel", "hidden");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const inbox = getGetMailPageQueryKey({
    view: "inbox",
    category: "important",
  });
  const done = getGetMailPageQueryKey({ view: "done" });
  const rows = [1, 2, 3, 4].map((id) => ({
    id,
    subject: `Project ${id}`,
    body: "Complete message",
    fromEmail: "a@example.invalid",
    fromName: "Alex",
    toEmail: "b@example.invalid",
    category: "important",
    folder: "inbox",
    read: true,
    starred: false,
    snoozedUntil: null,
    receivedAt: new Date(Date.now() - id * 60000).toISOString(),
  }));
  const summary = {
    inboxUnread: 0,
    importantCount: 4,
    otherCount: 0,
    starredCount: 0,
    snoozedCount: 0,
  };
  const page = { rows, total: 4, summary, removed: [], sync: "initial" };
  client.setQueryData(inbox, page);
  client.setQueryData(done, { ...page, rows: [], total: 0 });
  // Reconciliation must not supply the missing row and mask a broken rollback.
  getMailPage.mockResolvedValue({
    ...page,
    rows: [],
    total: 2,
    summary: { ...summary, importantCount: 2 },
    sync: "reconciled",
  });
  const archive = { folder: "done", snoozedUntil: null };
  const restore = { folder: "inbox", snoozedUntil: null };
  const pending = new Map(rows.map((row) => [row.id, Promise.withResolvers()]));
  updateEmail.mockImplementation((id, patch) =>
    patch.folder === "done"
      ? pending.get(id).promise
      : Promise.resolve(rows[id - 1]),
  );
  const flush = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
  const press = (key) =>
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
  const visible = () =>
    Array.from(host.querySelectorAll('[id^="message-"]'), (row) => row.id);
  const notice = () =>
    host.querySelector('[data-testid="status-notice"]')?.textContent;
  try {
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <TooltipProvider>
            <MailPage />
          </TooltipProvider>
        </QueryClientProvider>,
      ),
    );
    await flush();
    const initial = rows.map((row) => `message-${row.id}`);
    expect(visible()).toEqual(initial);
    for (const key of ["x", "j", "x", "j", "x", "e"]) press(key);
    await flush();
    const archives = [
      [1, archive],
      [2, archive],
      [3, archive],
    ];
    expect(updateEmail.mock.calls).toEqual(archives);
    expect(visible()).toEqual(["message-4"]);
    await act(async () => {
      pending.get(3).resolve({ ...rows[2], ...archive });
      pending.get(2).reject(new Error("Archive rejected"));
      pending.get(1).resolve({ ...rows[0], ...archive });
    });
    await flush();
    expect(visible()).toEqual(["message-2", "message-4"]);
    expect(notice()).toContain(`"Project 2" didn't save, so it was put back`);
    expect(client.getQueryData(done).rows.map((row) => row.id)).toEqual([1, 3]);
    press("z");
    await flush();
    expect(visible()).toEqual(initial);
    expect(notice()).toBe("Undone");
    expect(client.getQueryData(done)).toMatchObject({ total: 0, rows: [] });
    expect(client.getQueryData(inbox)).toMatchObject({
      rows,
      total: 4,
      summary,
    });
    press("z");
    await flush();
    expect(updateEmail.mock.calls).toEqual([
      ...archives,
      [1, restore],
      [3, restore],
    ]);
  } finally {
    act(() => root.unmount());
    host.remove();
    client.clear();
    localStorage.removeItem("shreemail.panel");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
