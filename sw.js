// Service worker : garde l'appli en cache pour qu'elle marche hors ligne.
// 9400819a57 est remplacé par build-web.sh à chaque build : un nouveau numéro
// déclenche la mise à jour automatique chez les élèves (au prochain lancement avec internet).
var CACHE = 'plankyoku-9400819a57';
var FILES = [
  './', 'index.html', 'style.css', 'app.js', 'plan.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
].concat(["img/jun-tsuki.jpg","img/seiken-gyaku-tsuki.jpg","img/seiken-mae-gedan-barai-1.jpg","img/seiken-mae-gedan-barai-2.jpg","img/seiken-morote-tsuki.jpg","img/seiken-oi-tsuki.jpg"]); // illustrations des kihons, listées par build-web.sh

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // cache: 'reload' contourne le cache HTTP pour récupérer les fichiers à jour.
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// D'abord le cache (marche sans réseau), sinon le réseau.
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function (r) {
    return r || fetch(e.request);
  }));
});
