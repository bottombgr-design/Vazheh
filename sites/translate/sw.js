// Offline app shell, plus the COOP / COEP headers that the speech engine's threads need on static hosts.
// Change VERSION when any app file changes. Language files live in their own caches.
const VERSION = "vazheh-tr-app-v1";
const SHELL = [
  "./", "index.html", "styles.css", "manifest.webmanifest",
  "js/app.js", "js/languages.js", "js/translator.js", "js/tt-worker.js", "js/tt-sizes.js", "js/subtitles.js",
  "js/catalog.js", "js/store.js", "js/server.js", "js/engine.js", "js/asr-worker.js", "js/helper-worker.js",
  "js/worklet.js", "js/audio.js", "js/media.js", "js/vendor/mediabunny.min.mjs",
  "img/sphere.webp", "icons/favicon.png", "icons/icon-192.png", "fonts/vazirmatn.woff2", "fonts/inter.woff2",
  "engine/tinyasr.wasm", "engine/tinyasr-relaxed.wasm", "engine/tinyasr-mt.wasm", "engine/tinyasr-mt-relaxed.wasm",
  "engine-tt/tinytranslate.wasm", "engine-tt/tinytranslate-relaxed.wasm", "engine-tt/NOTICE.txt",
];
self.addEventListener("install", e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith("vazheh-tr-app-") && k !== VERSION).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin || /\/(tt-)?models\//.test(req.url)) return;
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
