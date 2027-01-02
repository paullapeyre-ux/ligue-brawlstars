/* Service worker : l'application (code) s'ouvre depuis l'appareil, sans attendre le réseau ; les données sont gérées par chargement.js.
   V et SHELL (empreinte SHA-256 de chaque fichier) sont écrits par build_site.js : une version ne s'installe que complète et identique
   à celle publiée ; sinon l'ancienne reste en place et le navigateur réessaie à l'ouverture suivante. */
const V = "lb-8f36bd1bf1cb", SHELL = {"index.html": "856031ac6ced5da61dae485ec6f4330050f43ae7f1d5c265063cf5108904bb43", "chargement.js": "d2e79f9cbbaaeff07a6c730e07475157a5ff61d63cfcd119627a7dd79936aec4", "compete.js": "b5227980fe0cea54c9a3204be8e7574e338141fcf86ea559df488c1527e8080b", "impact.js": "5303d731158c66aae384052732f16d4c32289dd0b721a921d640fdbbad0737b5", "v3.js": "0b0974b7251fc5abae45bf669c3807661883d03de2d24400317ef6841fa609b5", "metrics.js": "bb8c6440310a9c0787bd36a4db6ae9651a6ee8d32528d28e738729e9ad0d016d", "strategie.js": "b3fd090ff1a0e26bffb13c268ec7158fe680a6cb28496796d8838191c9c051be", "equipe.js": "74137e4bab4003d54f5de6402e8b2d261ef48ba22bb33b1ae81d9828bde4fcfb", "bilan.js": "46af959494cc63c4d16fe740e220a00ba3e07f9f97d49617f3d34d261f6ce1ad", "palmares.js": "2b94a8a3bfc2508695012dc0bbe6c96763ac329e73eab182671ff013caa2bb67", "notif.js": "032ec3e01e793e245a6d9bc7403e984aacd1468a205ec7c7c54839958b642d8d", "rounds.json": "ad1a87a783b1451b7751139423a1e15aa4abfa916389eb180ce9fcdc903ad017", "manifest.webmanifest": "6853b3323e86c55dc773804cc14f438d18be9a1fc6f11ea4499d9b24488b7752"}, DATA = "lb-data";
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
self.addEventListener("install", e => e.waitUntil((async () => {
  const got = await Promise.all(Object.entries(SHELL).map(async ([f, h]) => {
    const r = await fetch(f, { cache: "no-cache" }); if (!r.ok) throw new Error(f + " : HTTP " + r.status);
    const b = await r.arrayBuffer(); if (hex(await crypto.subtle.digest("SHA-256", b)) !== h) throw new Error(f + " : publication en cours");
    return [f, new Response(b, { headers: { "content-type": r.headers.get("content-type") || "application/octet-stream" } })];
  }));
  const c = await caches.open(V); await Promise.all(got.map(([f, r]) => c.put(f, r))); await self.skipWaiting();
})()));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("lb-") && k !== V && k !== DATA).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url), base = new URL("./", location.href).pathname;
  if (e.request.method !== "GET" || u.origin !== location.origin || !u.pathname.startsWith(base)) return;
  const f = u.pathname.slice(base.length) || "index.html"; if (!(f in SHELL)) return;   // status.json et data/ : jamais servis d'ici
  e.respondWith(caches.open(V).then(c => c.match(f)).then(r => r || fetch(e.request)));
});
/* Notifications : le message arrive chiffré jusqu'à l'appareil. Toujours en afficher une, sinon le navigateur retire l'autorisation. */
self.addEventListener("push", e => { let m = {}; try { m = e.data.json(); } catch (x) {}
  e.waitUntil(self.registration.showNotification(String(m.title || "La Fine Équipe").slice(0, 80), { body: String(m.body || "Du nouveau dans la ligue.").slice(0, 300), icon: "icon-192.png", tag: String(m.tag || "ligue"), renotify: true, lang: "fr" })); });
self.addEventListener("notificationclick", e => { e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(L => { const c = L.find(x => x.url.startsWith(self.registration.scope)); return c ? c.focus() : self.clients.openWindow("./"); })); });
