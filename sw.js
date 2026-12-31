/*
 * Service worker: makes the app installable and usable offline.
 *
 * - The page itself (navigations) is network-first, so a published update is picked up the next time the
 *   app is opened online. If the network is slow (3 s) or offline, the last saved copy is used.
 * - Scripts, styles, icons and the manifest are cache-first by full URL. index.html links them with ?v=,
 *   so a release (bump ?v= in index.html) simply makes new URLs; older copies of the same file are deleted.
 * - Other sites (the word-list downloads from raw.githubusercontent.com) are not touched: the lists
 *   already live in localStorage.
 *
 * Bump CACHE only when this file's caching logic changes, not for normal releases.
 */
const CACHE = 'sk-app-1';
const NAV_TIMEOUT_MS = 3000;
const SHELL = './';

/** Same-origin files referenced by index.html (scripts, stylesheet, manifest, icons). */
function assetsIn(html) {
  const urls = new Set(['./manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png']);
  for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) urls.add(new URL(m[1], self.registration.scope).href);
  return Array.from(urls).map((u) => new URL(u, self.registration.scope).href);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch(SHELL, { cache: 'reload' });
    if (!res.ok) throw new Error('could not fetch the app page: ' + res.status);
    const html = await res.clone().text();
    await cache.put(SHELL, res);
    await Promise.all(assetsIn(html).map(async (url) => {
      const r = await fetch(url, { cache: 'reload' });
      if (r.ok) await cache.put(url, r);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

/** Keep only the newest copy of a file: drop cached entries with the same path but another ?v=. */
async function pruneOtherVersions(cache, url) {
  const u = new URL(url);
  for (const req of await cache.keys()) {
    const k = new URL(req.url);
    if (k.origin === u.origin && k.pathname === u.pathname && k.search !== u.search) await cache.delete(req);
  }
}

async function networkFirstPage(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS)),
    ]);
    if (res.ok) await cache.put(SHELL, res.clone());
    return res;
  } catch (e) {
    return (await cache.match(SHELL)) || (await cache.match(request)) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    await cache.put(request, res.clone());
    await pruneOtherVersions(cache, request.url);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return; // leave other sites alone
  event.respondWith(req.mode === 'navigate' ? networkFirstPage(req) : cacheFirst(req));
});
