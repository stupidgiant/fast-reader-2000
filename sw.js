// Offline support: the whole app is stored on the device the first time you open it.
// Bump VERSION whenever any file changes, so devices pick up the update.
const VERSION = 'stillword-3.6.0';
const FILES = [
  './', './index.html', './styles.css', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './vendor/pdf.min.js', './vendor/pdf.worker.min.js', './vendor/fflate.js',
  './vendor/fonts/zen-kaku-gothic-new-latin-400-normal.woff2', './vendor/fonts/zen-kaku-gothic-new-latin-500-normal.woff2', './vendor/fonts/zen-kaku-gothic-new-latin-700-normal.woff2',
  './vendor/fonts/opendyslexic-latin-400-normal.woff2', './vendor/fonts/opendyslexic-latin-700-normal.woff2',
  './vendor/fonts/atkinson-hyperlegible-latin-400-normal.woff2', './vendor/fonts/atkinson-hyperlegible-latin-700-normal.woff2',
  './vendor/fonts/lexend-latin-400-normal.woff2', './vendor/fonts/lexend-latin-700-normal.woff2',
  './vendor/fonts/literata-latin-400-normal.woff2', './vendor/fonts/literata-latin-700-normal.woff2',
  './src/main.js', './src/store.js', './src/dictionary.js', './src/stats.js', './src/text.js', './src/book.js', './src/timing.js',
  './src/import/index.js', './src/import/pdf.js', './src/import/pdf-clean.js', './src/import/epub.js',
  './src/sync/drive.js', './src/sync/sync.js', './src/sync/merge.js', './src/sync/journal.js', './src/sync/auth.js',
  './src/ui/gestures.js', './src/ui/views.js',
];

self.addEventListener('install', event => {
  // cache: 'reload' skips the browser's own short-term cache, so an update never stores stale copies of files.
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
// The app asks for this after you tap "Update now".
self.addEventListener('message', event => { if (event.data === 'activate-now') self.skipWaiting(); });
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('stillword-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return; // Google sign-in and Drive go straight to the network
  event.respondWith(caches.match(event.request, { ignoreSearch: true }).then(hit => hit || fetch(event.request)));
});
