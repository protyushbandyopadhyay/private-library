/* The Private Library: offline app shell.
   Bump CACHE_VERSION whenever you deploy new files so devices pick them up. */
const CACHE_VERSION = "private-library-v1";

const SHELL = [
  "./", "index.html", "manifest.json",
  "css/style.css",
  "js/app.js",
  "js/vendor/jszip.min.js", "js/vendor/epub.min.js",
  "js/vendor/pdf.mjs", "js/vendor/pdf.worker.mjs",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(cache => Promise.all(SHELL.map(url => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Stale-while-revalidate for same-origin GETs. */
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.open(CACHE_VERSION).then(async cache => {
      const cached = await cache.match(request);

      const network = fetch(request)
        .then(response => {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => cached || (request.mode === "navigate" ? cache.match("index.html") : undefined));

      return cached || network;
    })
  );
});
