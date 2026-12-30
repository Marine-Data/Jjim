// Garde l'appli en cache pour qu'elle s'ouvre vite avec le partage de connexion.
// Les données (Supabase) ne passent jamais par ce cache.
// À chaque mise en ligne : même numéro ici et dans index.html (?v=…), sinon la page neuve charge l'ancien code.
const CACHE = "jjim-v8";
const SHELL = ["./", "index.html", "app.css?v=8", "app.js?v=8", "config.js?v=8", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const isShell = url.origin === location.origin || url.href.startsWith("https://cdn.jsdelivr.net/");
  if (!isShell) return;
  // Page : réseau d'abord (pour recevoir les mises à jour), cache si hors ligne.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put("./", copy)); return r; })
      .catch(() => caches.match("./")));
    return;
  }
  // Fichiers : cache tout de suite, mise à jour en arrière-plan.
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
