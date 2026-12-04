// La Kurwa - service worker: offline play and "install as an app" (PWA).
// Registered by js/pwa.js (only over http / https, and only after the storage notice was accepted).
// Scope: the game/ folder; it also caches ../gfx/ because every request of a controlled page goes through it.
//   dist build (sw-files.js written by tools/build.js): every file is stored on install; requests are answered from
//     the cache first (the game works offline); a new build = a new LK_BUILD = a new cache, the old one is deleted.
//   source tree (LK_BUILD 'dev'): network first, the cache is only the offline fallback (edits show at once).
// Saved games live in IndexedDB / localStorage - this worker never touches them.
'use strict';
importScripts('sw-files.js');
const CACHE = 'lakurwa-' + self.LK_BUILD;
const DEV = self.LK_BUILD === 'dev';

self.addEventListener('install', ev => {
  ev.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const res = await Promise.allSettled((self.LK_FILES || []).map(f => c.add(new Request(f, { cache: 'reload' }))));
    // a file did not come (network hiccup): this install fails - the old, complete cache stays in use and the
    // browser tries again later (a half cache must never replace a whole one)
    if (res.some(r => r.status === 'rejected')) { await caches.delete(CACHE); throw new Error('La Kurwa: some files could not be stored for offline play'); }
    await self.skipWaiting();                                  // the game loads everything at start: safe to switch now
  })());
});

self.addEventListener('activate', ev => {
  ev.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('lakurwa-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  ev.respondWith(DEV ? networkFirst(req) : cacheFirst(req));
});

async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (e) {
    if (req.mode === 'navigate') { const page = await c.match('index.html'); if (page) return page; }
    throw e;
  }
}
async function networkFirst(req) {
  const c = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}
