// Keeps the app's own files in the browser, so that it opens without waiting
// for the server. Never mail, never anything about a person.
// vite.config.ts fills in what is in capitals.
const base = BASE;
const files = FILES;
const pages = PAGES;
const mine = "shreemail-app-";
const name = mine + RELEASE;
const day = 86_400_000;
const checked = base + "checked";

// Only Chrome and its relatives say that a page is being reloaded; Safari
// tells nothing. Without it a reload could show the old release for ever, so
// other browsers ask the server for the page and keep only its files.
const seesReload = "isReloadNavigation" in Request.prototype;

const note = (cache) => cache.put(checked, new Response(String(Date.now())));

/** All files of this release, or none: a page never meets another's files. */
async function fetchAll() {
  const known = await caches.has(name);
  const cache = await caches.open(name);
  try {
    const page = await fetch(base, { cache: "no-cache" });
    const digest = await crypto.subtle.digest(
      "SHA-256",
      await page.clone().arrayBuffer(),
    );
    const found = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    // While a release is under way, the old server can still answer.
    if (!page.ok || page.redirected || found !== VERSION)
      throw new Error("The page is of another release.");
    await cache.addAll(files);
    await cache.put(base, page);
    await note(cache);
  } catch (error) {
    if (!known) await caches.delete(name);
    throw error;
  }
}
self.addEventListener("install", (event) => {
  // Requests that are never answered from here need not wake this script.
  const routes = async () =>
    event.addRoutes?.([
      { condition: { urlPattern: "/api/*" }, source: "network" },
      {
        condition: {
          urlPattern: new URLPattern({ hostname: "gmail.googleapis.com" }),
        },
        source: "network",
      },
    ]);
  // Older browsers ask below.
  event.waitUntil(routes().catch(() => {}));
  event.waitUntil(fetchAll().then(() => self.skipWaiting()));
});

/** When a kept release was last known to be the newest. */
async function lastCheck(cache) {
  const noted = await cache.match(checked);
  return noted ? Number(await noted.text()) : 0;
}

self.addEventListener("activate", (event) => {
  const tidy = async () => {
    const all = (await caches.keys()).filter(
      (key) => key.startsWith(mine) && key !== name,
    );
    const old = await Promise.all(
      all.map(async (key) => ({
        key,
        last: await lastCheck(await caches.open(key)),
      })),
    );
    // Tabs still open on the release before find their files a while longer.
    old.sort((a, b) => b.last - a.last);
    await Promise.all(old.slice(1).map(({ key }) => caches.delete(key)));
  };
  event.waitUntil(tidy());
});

/** Looks for a newer release, at most once a day beyond the browser's own. */
async function check(cache, last) {
  if (Date.now() - last < day) return;
  await self.registration.update();
  const { installing, waiting } = self.registration;
  if (!installing && !waiting) await note(cache);
}

async function open(event) {
  const { request } = event;
  // Reloading always asks the server.
  if (!seesReload || request.isReloadNavigation)
    return fetch(request).catch(async (error) => {
      const page = await (await caches.open(name)).match(base);
      if (page) return page;
      throw error;
    });
  const cache = await caches.open(name);
  const [page, last] = await Promise.all([cache.match(base), lastCheck(cache)]);
  event.waitUntil(check(cache, last).catch(() => {}));
  // Not checked for a week: too old to open without asking.
  if (!page || !(Date.now() - last < 7 * day))
    return fetch(request).catch((error) => {
      if (page) return page;
      throw error;
    });
  return page;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (request.mode === "navigate") {
    if (pages.includes(url.pathname)) event.respondWith(open(event));
  } else if (url.pathname.startsWith(base + "assets/"))
    event.respondWith(
      caches
        .match(request.url, { ignoreVary: true })
        .then((found) => found ?? fetch(request)),
    );
});
