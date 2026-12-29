/**
 * What a page asks our server first. The script in index.html sends it at once,
 * beside the download of the code, and the app picks up the answer here.
 * vite.config.ts reads this too.
 */
export const firstRequest: Record<string, string> = {
  "/inbox": "/api/emails/snapshot?view=inbox&category=important",
  // With the mailbox that was open last, for somebody who linked several.
  "/gmail": "/api/gmail",
};

type Early = { who: string; url: string; answer: Promise<Response> };

/** The answer asked for ahead: once, for the same person, while it is fresh. */
export function early(url: string, person: string | undefined) {
  const page = globalThis as { early?: Early };
  const found = page.early;
  if (found?.url !== url) return;
  page.early = undefined;
  if (found.who !== person || performance.now() > 30_000) return;
  return found.answer;
}
