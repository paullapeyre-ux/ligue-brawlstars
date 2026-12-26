/* Service worker : l'application (code) s'ouvre depuis l'appareil, sans attendre le réseau ; les données sont gérées par chargement.js.
   V et SHELL (empreinte SHA-256 de chaque fichier) sont écrits par build_site.js : une version ne s'installe que complète et identique
   à celle publiée ; sinon l'ancienne reste en place et le navigateur réessaie à l'ouverture suivante. */
const V = "lb-c65cc2917b5f", SHELL = {"index.html": "f51f7b2166588fb83753360cecfbc5e8d0fb37b5c854a9c58b2181a5d35504cb", "chargement.js": "5a3b264824edaae9eaee7ebeda080731bd4e138afd68c4f6376e56610e51ec60", "compete.js": "3b82d88cfc49aa64a8dfa6ceaddf71243d8742f1bddb483a3a738b9870b23a03", "impact.js": "5303d731158c66aae384052732f16d4c32289dd0b721a921d640fdbbad0737b5", "v3.js": "626dbe2322379b7dc9837427c6f334bcf52a3d1eacb5809ec95d38f483453c53", "metrics.js": "bb8c6440310a9c0787bd36a4db6ae9651a6ee8d32528d28e738729e9ad0d016d", "strategie.js": "b3fd090ff1a0e26bffb13c268ec7158fe680a6cb28496796d8838191c9c051be", "rounds.json": "ad1a87a783b1451b7751139423a1e15aa4abfa916389eb180ce9fcdc903ad017", "manifest.webmanifest": "6853b3323e86c55dc773804cc14f438d18be9a1fc6f11ea4499d9b24488b7752"}, DATA = "lb-data";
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
