/* Chargement des données : réseau d'abord mais jamais bloquant, copie chiffrée gardée sur l'appareil, clé dérivée une seule fois.
   - status.json (minuscule, jamais mis en réserve par le navigateur) dit quelle version des données (d), des éléments fixes (f) et du code (c) est en ligne.
   - Rien n'est gardé en clair : la réserve « lb-data » ne contient que les fichiers chiffrés tels que publiés ; la clé est non extractible.
   - Une copie gardée n'est jamais présentée comme à jour : elle s'affiche avec l'heure de SON relevé et un bandeau. */
window.Chargement = (() => {
  const CODE = "c65cc2917b5f", STORE = "lb-data", MAX_STATUS = 2500, MAX_DATA = 6000, RECHECK = 5 * 60e3;
  const lim = (p, ms) => { let t; return Promise.race([p, new Promise(r => { t = setTimeout(r, ms, null); })]).finally(() => clearTimeout(t)); };
  const u8 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rows = t => t.split("\n").filter(Boolean).map(l => JSON.parse(l));
  const hash = async buf => [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
  const ls = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }, del: k => { try { localStorage.removeItem(k); } catch (e) {} } };
  const getStatus = () => fetch("status.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null);

  /* Réserve (Cache API) : clé d'un fichier = son empreinte, donc une entrée ne peut pas être « l'ancienne sous le nouveau nom ». */
  const open = () => window.caches ? lim(caches.open(STORE).catch(() => null), 1500) : Promise.resolve(null);
  const keep = async (c, k, body) => { try { if (c) await c.put(k, new Response(body)); } catch (e) { /* stockage plein ou refusé : on continue sans réserve */ } };
  const peek = async (c, k) => { try { const r = c && await c.match(k); return r ? await r.arrayBuffer() : null; } catch (e) { return null; } };
  async function get(c, url, h) {   // octets vérifiés par empreinte ; null si le réseau ne les donne pas
    const local = await peek(c, "lb/" + h); if (local) return local;
    for (const mode of ["no-cache", "reload"]) {
      try { const r = await fetch(url, { cache: mode }); if (!r.ok) return null; const b = await r.arrayBuffer(); if (await hash(b) === h) { await keep(c, "lb/" + h, b); return b; } } catch (e) { return null; }
      await new Promise(r => setTimeout(r, 1200));   // publication en cours : le statut est déjà neuf, le fichier pas encore
    }
    return null;
  }
  async function commit(c, st) {   // cette version est complète et lisible : elle devient la copie gardée, les précédentes partent
    if (!c) return; await keep(c, "lb/statut", JSON.stringify(st));
    try { const ok = new Set(["statut", st.d, st.f].map(x => new URL("lb/" + x, location.href).href)); for (const q of await c.keys()) if (!ok.has(q.url)) await c.delete(q); } catch (e) {}
  }

  /* Clé dérivée (600 000 tours) : gardée non extractible dans IndexedDB, retrouvée par le sel. Sans IndexedDB : recalculée, comme avant. */
  const idb = (mode, f) => lim(new Promise(res => { try {
    const o = indexedDB.open("lb", 1); o.onupgradeneeded = () => o.result.createObjectStore("cle"); o.onerror = o.onblocked = () => res(null);
    o.onsuccess = () => { const db = o.result; try { const t = db.transaction("cle", mode), q = f(t.objectStore("cle")); t.oncomplete = () => { db.close(); res(q && q.result || null); }; t.onerror = t.onabort = () => { db.close(); res(null); }; } catch (e) { db.close(); res(null); } };
  } catch (e) { res(null); } }), 1000);
  const keyId = o => o.salt + "|" + o.iter;
  const cachedKey = o => idb("readonly", s => s.get(keyId(o)));
  const saveKey = (o, k) => idb("readwrite", s => { s.clear(); s.put(k, keyId(o)); });
  const dropKeys = () => idb("readwrite", s => { s.clear(); });
  async function derive(o, pass) {
    const km = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt: u8(o.salt), iterations: o.iter, hash: "SHA-256" }, km, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  }
  const parse = buf => { const o = JSON.parse(new TextDecoder().decode(buf)); return { salt: o.salt, iter: o.iter, iv: u8(o.iv), ct: u8(o.ct) }; };
  /* Éléments fixes : binaire « LBF1 » + tours (4) + sel (16) + iv (12) + texte chiffré. */
  const parseFix = buf => { const b = new Uint8Array(buf), v = new DataView(buf); if (new TextDecoder().decode(b.subarray(0, 4)) !== "LBF1") throw new Error("format inconnu"); return { iter: v.getUint32(4), salt: btoa(String.fromCharCode(...b.subarray(8, 24))), iv: b.slice(24, 36), ct: b.subarray(36) }; };
  const unseal = async (o, key) => JSON.parse(await new Response(new Blob([await crypto.subtle.decrypt({ name: "AES-GCM", iv: o.iv }, key, o.ct)]).stream().pipeThrough(new DecompressionStream("gzip"))).text());

  /* Nouveau code en ligne : on l'installe AVANT de calculer quoi que ce soit, une seule tentative par ouverture. */
  async function updateCode(c) {
    try {
      const sw = navigator.serviceWorker; if (!sw || !sw.controller || !window.caches || sessionStorage.getItem("lb_maj") === c) return false;
      sessionStorage.setItem("lb_maj", c);
      const reg = await lim(sw.getRegistration(), 1000); if (!reg) return false;
      const end = Date.now() + 8000; let asked = false; reg.update().then(() => { asked = true; }, () => { asked = true; });
      while (Date.now() < end) {
        const busy = reg.installing || reg.waiting;
        if (!busy && await caches.has("lb-" + c) && reg.active && reg.active.state === "activated") { location.reload(); return true; }
        if (asked && !busy && !(await caches.has("lb-" + c))) return false;   // pas encore visible ou installation refusée : on garde le code actuel, cohérent
        await new Promise(r => setTimeout(r, 80));
      }
    } catch (e) {}
    return false;
  }

  const clear = async () => {   // aperçu local, données en clair (jamais sur le site public)
    const t = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + " : HTTP " + r.status); return rows(await r.text()); }, j = (u, d) => fetch(u).then(r => r.ok ? r.json() : d).catch(() => d);
    const [snaps, battles, pulses, loadouts, photos, crowd, regles] = await Promise.all([t("data/snapshots.jsonl"), t("data/battles.jsonl"), t("data/pulse.jsonl").catch(() => []), t("data/loadouts.jsonl").catch(() => []), j("data/photos.json", {}), j("data/crowd.json", null), j("assets/regles.json", null)]);
    return { snaps, battles, pulses, loadouts, photos, crowd, regles };
  };

  async function load(app, askPass) {
    if (!window.crypto?.subtle || typeof DecompressionStream === "undefined") { if (CODE.startsWith("__")) return clear(); throw new Error("navigateur trop ancien pour déchiffrer les données"); }
    const net = getStatus(), store = await open();
    let mem = null; try { const b = await peek(store, "lb/statut"); if (b) mem = JSON.parse(new TextDecoder().decode(b)); } catch (e) {}
    if (mem && !(await peek(store, "lb/" + mem.d))) mem = null;
    const now = () => (mem ? lim(net, MAX_STATUS) : net);
    const fetchAll = (async () => {   // démarre tout de suite, y compris pendant la saisie du code
      let st = await now(); if (st && !st.d) st = null;
      if (st && st.c && st.c !== CODE && !CODE.startsWith("__") && await updateCode(st.c)) return new Promise(() => {});
      const both = s => Promise.all([get(store, "data/data.enc", s.d), s.f ? get(store, "data/" + s.f + ".enc", s.f) : null]);
      if (st) { const w = both(st), r = mem ? await lim(w, MAX_DATA) : await w; if (r && r[0] && (r[1] || !st.f)) return { st, d: r[0], f: r[1], stale: false };
        if (!mem && r && r[0]) return { st, d: r[0], f: null, stale: false }; }
      if (mem) return { st: mem, d: await peek(store, "lb/" + mem.d), f: mem.f ? await peek(store, "lb/" + mem.f) : null, stale: true };
      try { const r = await fetch("data/data.enc", { cache: "no-cache" }); if (r.ok) return { st: null, d: await r.arrayBuffer(), f: null, stale: false }; } catch (e) {}   // site sans empreintes ou publication en cours : heure de relevé inconnue, donc non affichée
      return null;
    })();
    fetchAll.catch(() => {});
    let pass = ls.get("lb_pass"), err = "", key = null, fresh = false;
    const known = pass || mem || CODE.startsWith("__") ? null : askPass(app, "");   // première visite : le code est demandé sans attendre le téléchargement
    if (known) pass = await known;
    const got = await fetchAll; if (!got) { if (CODE.startsWith("__")) return clear(); throw new Error("réseau indisponible"); }
    const blob = parse(got.d); key = await cachedKey(blob);
    let D = null;
    while (!D) {
      if (!key) { if (!pass) pass = await askPass(app, err); key = await derive(blob, pass); fresh = true; }
      try { D = await unseal(blob, key); }
      catch (e) { if (e.name !== "OperationError") throw e; if (fresh) { err = "Code incorrect."; ls.del("lb_pass"); pass = null; } else await dropKeys(); key = null; }   // clé gardée périmée (code changé) : on repart du code
    }
    if (fresh) { ls.set("lb_pass", pass); saveKey(blob, key).catch(() => {}); }
    let F = D;   // ancien format : tout est dans data.enc
    if (got.f) try { const o = parseFix(got.f); F = await unseal(o, keyId(o) === keyId(blob) ? key : await derive(o, pass)); } catch (e) { console.error("éléments fixes", e); F = D; }
    if (got.st && !got.stale) commit(store, got.st).catch(() => {});
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    const js = (x, d) => x ? JSON.parse(x) : d;
    return { snaps: rows(D.s), battles: rows(D.b), loadouts: D.lo ? rows(D.lo) : [], pulses: D.p ? JSON.parse(D.p).map(x => ({ tag: x[0], at: x[1], trophies: x[2], ranked_elo: x[3], ...x[4] })) : [],
      photos: js(F.ph, {}), font: F.fn || null, edition: js(F.ed, null), regles: js(F.ru, null), crowd: js(F.cr, null), status: got.st, stale: got.stale, partial: !!(got.st && got.st.f && !got.f) };
  }

  /* Après l'affichage : prévient d'un relevé plus récent, sans jamais redessiner tout seul. L'écran, le défilement et la sélection restent à la personne. */
  function watch({ status, stale, partial, when, onStatus, saveView }) {
    if (!status || !status.d) return; let last = Date.now(), busy = false, bar = null;
    const show = (txt, btn) => {
      if (!bar) { bar = document.createElement("div"); bar.id = "maj"; bar.setAttribute("role", "status"); document.body.appendChild(bar); }
      bar.innerHTML = ""; const s = document.createElement("span"); s.textContent = txt; bar.appendChild(s);
      if (btn) { const b = document.createElement("button"); b.type = "button"; b.textContent = "Actualiser"; b.onclick = () => { b.disabled = true; try { sessionStorage.removeItem("lb_maj"); } catch (e) {} try { saveView(); } catch (e) {} location.reload(); }; bar.appendChild(b); }
    };
    const old = () => show("Version enregistrée, relevé du " + when(status.at) + ". Réseau lent ou absent.", false);
    const check = async () => {
      if (busy) return; busy = true; last = Date.now();
      try {
        const st = await lim(getStatus(), 15000); if (!st || !st.d) return;
        if (st.d === status.d && st.f === status.f && (!st.c || st.c === CODE)) {   // mêmes données : seule l'heure de vérification avance
          if (partial) { if (await get(await open(), "data/" + st.f + ".enc", st.f)) show("Photos et une disponibles.", true); return; }
          status = st; stale = false; const c = await open(); await commit(c, st); if (bar) { bar.remove(); bar = null; } onStatus(st); return; }
        const c = await open(); await Promise.all([get(c, "data/data.enc", st.d), st.f ? get(c, "data/" + st.f + ".enc", st.f) : null]);   // préparé d'avance : le bouton est immédiat
        show(st.d === status.d && st.f === status.f ? "Nouvelle version de l'app disponible." : "Nouveau relevé disponible" + (st.at ? " (" + when(st.at) + ")" : "") + ".", true);
      } catch (e) {} finally { busy = false; }
    };
    if (stale) old();
    if (stale || partial) setTimeout(check, 1500);
    addEventListener("online", check);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && (stale || Date.now() - last > RECHECK)) check(); });
  }
  return { load, watch, CODE };
})();
/* Le service worker est inscrit tout de suite (avant : après le calcul), pour que l'app s'ouvre hors ligne dès la première visite. */
try { if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {}); } catch (e) {}
