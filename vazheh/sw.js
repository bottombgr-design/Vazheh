// On the local host the server sends the headers itself: an old cached copy removes itself.
const LOCAL = ["127.0.0.1", "localhost"].includes(self.location.hostname);
// Offline app shell, plus the COOP / COEP headers that WebAssembly threads need on static hosts.
// Change VERSION when any app file changes. Speech packs live in their own cache (js/store.js).
const VERSION = "vazheh-app-v11";
const SHELL = [
  "./", "index.html", "styles.css", "manifest.webmanifest",
  "js/app.js", "js/catalog.js", "js/store.js", "js/engine.js", "js/asr-worker.js", "js/helper-worker.js",
  "js/worklet.js", "js/audio.js", "js/media.js", "js/progress.js", "js/persian.js", "js/correct.js", "js/server.js", "js/orb.js", "js/i18n.js",
  "js/vendor/mediabunny.min.mjs",
  "img/orb.webp", "img/ring.webp", "img/core.webp", "icons/favicon.png", "icons/icon-192.png",
  "fonts/vazirmatn.woff2", "fonts/inter.woff2",
  "engine/tinyasr.wasm", "engine/tinyasr-relaxed.wasm", "engine/tinyasr-mt.wasm", "engine/tinyasr-mt-relaxed.wasm",
];
self.addEventListener("install", e => e.waitUntil((LOCAL ? Promise.resolve() : caches.open(VERSION).then(c => c.addAll(SHELL))).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(LOCAL
  ? caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("vazheh-app-")).map(k => caches.delete(k))))
    .then(() => self.registration.unregister())
    .then(() => self.clients.matchAll({ type: "window" }))
    .then(list => list.forEach(c => c.navigate(c.url)))
  : caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("vazheh-app-") && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (LOCAL || req.method !== "GET" || new URL(req.url).origin !== location.origin || req.url.includes("/models/")) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const res = (await cache.match(req, { ignoreSearch: true })) || (await fetch(req));
    const h = new Headers(res.headers);
    h.set("Cross-Origin-Opener-Policy", "same-origin");
    h.set("Cross-Origin-Embedder-Policy", "require-corp");
    h.set("Cross-Origin-Resource-Policy", "same-origin");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  })());
});
