// Keeps Handcut working without a connection. The build fills in the version and the list of files.
const VERSION = '__VERSION__';
const SHELL = __SHELL__;
const CACHE = `handcut-${VERSION}`;
/** The hand tracker is 20 MB and rarely changes, so a new version of the page does not throw it away. */
const TRACKER = 'handcut-tracker-__TRACKER__';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => names.filter((n) => n.startsWith('handcut-') && n !== CACHE && n !== TRACKER))
      .then((old) => Promise.all(old.map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

/** The page itself: newest first, the kept one without a connection. Everything else: kept first, it never changes. */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin || request.headers.has('range')) return;
  const name = /\/(models|mediapipe)\//.test(pathname) ? TRACKER : CACHE;
  const keep = (response) => {
    if (response.status === 200) {
      const copy = response.clone();
      event.waitUntil(caches.open(name).then((cache) => cache.put(request, copy)));
    }
    return response;
  };
  event.respondWith(
    request.mode === 'navigate'
      ? fetch(request)
          .then(keep)
          .catch(() => caches.match('./', { ignoreVary: true }))
      : // servers say the answer may vary with who asks, but these files never do
        caches.match(request, { ignoreVary: true }).then((kept) => kept ?? fetch(request).then(keep)),
  );
});
