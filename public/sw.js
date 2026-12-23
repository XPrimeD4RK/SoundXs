// SoundXs Service Worker — Hardened PWA
const CACHE = "soundxs-v31";
const AUDIO_CACHE = "soundxs-audio-v1";
const LOCAL = [
  "/",
  "/index.html",
  "/styles.css",
  "/app.js",
  "/soundxs-api-client.js",
  "/audio.js",
  "/icons.js",
  "/offline-fix.js",
  "/manifest.json",
  "/offline.html",
  "/avatar.jpg",
];
const CDN_HOSTS = [
  "cdn.jsdelivr.net",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
];
const ALLOWED_AUDIO_HOST_RE = /(^|\.)(sndcdn\.com|soundcloud\.cloud|soundcloud\.com)$/i;

function isAllowedCacheAudioUrl(raw) {
  try {
    const u = new URL(raw, self.location.origin);
    if (u.origin === self.location.origin) return u.pathname.startsWith("/api/audio");
    return u.protocol === "https:" && ALLOWED_AUDIO_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(LOCAL.map(u => c.add(u).catch(() => {})));
  })());
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(k => k !== CACHE && k !== AUDIO_CACHE).map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

function putCopy(req, res) {
  if (res && (res.ok || res.type === "opaque")) {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
  }
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);

  if (url.origin === location.origin && url.searchParams.has("shortcut")) {
    const shortcut = url.searchParams.get("shortcut");
    e.waitUntil(
      clients.matchAll({ type: "window" }).then(cs => {
        if (cs.length) cs[0].postMessage({ type: "shortcut", value: shortcut });
      })
    );
  }

  // Jangan pernah cache respons /api/
  if (url.origin === location.origin && url.pathname.startsWith("/api/")) return;

  // Audio offline cache
  if (req.destination === "audio" && isAllowedCacheAudioUrl(req.url)) {
    e.respondWith(
      caches.open(AUDIO_CACHE).then(c =>
        c.match(req).then(hit => hit || fetch(req).then(r => {
          if (r.ok && r.status === 200) c.put(req, r.clone()).catch(() => {});
          return r;
        }))
      )
    );
    return;
  }

  // App shell navigations: network first, fallback to cache/offline.html
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then(r => putCopy(req, r)).catch(() =>
        caches.match(req).then(hit => hit || caches.match("/index.html") || caches.match("/offline.html"))
      )
    );
    return;
  }

  // Same-origin static assets: stale-while-revalidate
  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req).then(hit => {
        const net = fetch(req).then(r => putCopy(req, r)).catch(() => hit);
        return hit || net;
      })
    );
    return;
  }

  // Approved font/HLS CDNs
  if (CDN_HOSTS.some(h => url.hostname.endsWith(h))) {
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(r => putCopy(req, r)).catch(() => hit))
    );
  }
});
