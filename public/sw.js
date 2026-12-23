// SoundXs Service Worker — Hardened PWA
const CACHE = "soundxs-v28";
const AUDIO_CACHE = "soundxs-audio-v1";
const LOCAL = [
  "/",
  "/index.html",
  "/soundxs-api-client.js",
  "/audio.js",
  "/icons.js",
  "/offline-fix.js",
  "/manifest.json",
  "/offline.html",
];
const CDN_HOSTS = [
  "cdn.tailwindcss.com",
  "unpkg.com",
  "cdn.jsdelivr.net",
  "cdnjs.cloudflare.com",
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

  // Kirim shortcut ke tab terbuka tanpa memasang fetch listener ganda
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
      caches.open(AUDIO_CACHE).then(c => c.match(req).then(hit => hit || fetch(req).catch(() => Response.error())))
    );
    return;
  }

  // CDN & cover art SoundCloud
  if (url.origin !== location.origin) {
    const isCdn = CDN_HOSTS.includes(url.hostname);
    const isArt = req.destination === "image" && /sndcdn\.com$/i.test(url.hostname);
    if (!isCdn && !isArt) return;
    e.respondWith(
      caches.match(req).then(hit => {
        const net = fetch(req).then(r => putCopy(req, r)).catch(() => hit);
        return hit || net;
      })
    );
    return;
  }

  // App shell: network-first, fallback cache
  e.respondWith(
    fetch(req).then(r => putCopy(req, r)).catch(async () => {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === "navigate") {
        return (await caches.match("/index.html")) ||
               (await caches.match("/")) ||
               (await caches.match("/offline.html")) ||
               new Response("<h1>Offline</h1>", { headers: { "Content-Type": "text/html" } });
      }
      return Response.error();
    })
  );
});

self.addEventListener("push", (e) => {
  let data = { title: "SoundXs", body: "Ada notifikasi baru", icon: "/avatar.jpg" };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch {}
  e.waitUntil(
    self.registration.showNotification(String(data.title || "SoundXs").slice(0, 80), {
      body: String(data.body || "").slice(0, 200),
      icon: typeof data.icon === "string" && data.icon.startsWith("/") ? data.icon : "/avatar.jpg",
      tag: data.tag || "soundxs-push",
      data,
      actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
      silent: false,
      vibrate: [100, 50, 100],
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const action = e.action;
  const payload = e.notification.data || {};
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(cs => {
      const existing = cs.find(c => c.url.includes(self.registration.scope));
      const target = existing || cs[0];
      const msg = { type: "notif-action", action, payload };
      if (target) {
        target.focus();
        target.postMessage(msg);
      } else {
        let openUrl = "/";
        if (action === "search") openUrl = "/?shortcut=search";
        if (action === "library") openUrl = "/?shortcut=library";
        clients.openWindow(openUrl).then(c => { if (c) c.postMessage(msg); });
      }
    })
  );
});

self.addEventListener("sync", (e) => {
  if (e.tag === "soundxs-sync-likes") {
    e.waitUntil(clients.matchAll().then(cs => cs.forEach(c => c.postMessage({ type: "bg-sync", tag: e.tag }))));
  }
});

self.addEventListener("periodicsync", (e) => {
  if (e.tag === "soundxs-refresh-picks") {
    e.waitUntil(clients.matchAll().then(cs => cs.forEach(c => c.postMessage({ type: "periodic-sync", tag: e.tag }))));
  }
});

self.addEventListener("message", (e) => {
  if (!e.data) return;

  if (e.data.type === "CACHE_AUDIO") {
    const { url, trackId } = e.data;
    if (!url || !trackId || !isAllowedCacheAudioUrl(url)) return;
    caches.open(AUDIO_CACHE).then(async c => {
      try {
        const existing = await c.match(url);
        if (existing) { e.source && e.source.postMessage({ type: "AUDIO_CACHED", trackId, cached: true }); return; }
        const res = await fetch(url);
        if (res.ok) {
          await c.put(url, res);
          e.source && e.source.postMessage({ type: "AUDIO_CACHED", trackId, cached: true });
        }
      } catch (err) {
        e.source && e.source.postMessage({ type: "AUDIO_CACHE_FAIL", trackId, error: err.message });
      }
    });
    return;
  }

  if (e.data.type === "CHECK_AUDIO_CACHE") {
    const { url, trackId } = e.data;
    if (!url || !isAllowedCacheAudioUrl(url)) return;
    caches.open(AUDIO_CACHE).then(async c => {
      const hit = await c.match(url);
      e.source && e.source.postMessage({ type: "AUDIO_CACHE_STATUS", trackId, cached: !!hit });
    });
    return;
  }

  if (e.data.type === "DELETE_AUDIO_CACHE") {
    const { url, trackId } = e.data;
    if (!url || !isAllowedCacheAudioUrl(url)) return;
    caches.open(AUDIO_CACHE).then(async c => {
      await c.delete(url);
      e.source && e.source.postMessage({ type: "AUDIO_CACHE_DELETED", trackId });
    });
    return;
  }

  if (e.data.type === "SKIP_WAITING") self.skipWaiting();
});
