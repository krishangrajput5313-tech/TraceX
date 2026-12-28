// Uses the newest files when online, and the saved copy when offline.
const CACHE = 'tracex-v1';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'mystery.js', 'extra.js', 'align.js', 'manifest.json', 'icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))));
self.addEventListener('fetch', e => e.respondWith(
  fetch(e.request).then(res => {
    const copy = res.clone();
    if (res.ok) caches.open(CACHE).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request))
));
