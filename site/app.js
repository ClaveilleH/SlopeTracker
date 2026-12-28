"use strict";
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const isola = params.get("station") === "isola-2000";
  const demo = params.get("demo") === "1";
  const W = 2048, H = isola ? 1087 : 1448;
  const station = isola ? "isola-2000" : "auron";
  const nomStation = isola ? "Isola 2000" : "Auron";
  const donnees = isola ? "data/isola-2000/" : "data/";
  const COULEURS = { verte: "Verte", bleue: "Bleue", rouge: "Rouge", noire: "Noire", autre: "Hors piste / autre" };
  // familles de remontées, dessinées différemment sur la carte (voir .marques dans style.css)
  const famille = (type) => {
    const t = String(type || "").toUpperCase();
    if (t === "TPH" || t.startsWith("TC")) return "cabine";
    if (t.startsWith("TS")) return "siege";
    if (t.startsWith("TK")) return "teleski";
    if (t.startsWith("TAPIS")) return "tapis";
    return "autre";
  };
  const NOM_TYPE = (type) => {
    const t = String(type || "").toUpperCase();
    return t === "TPH" ? "Téléphérique" : { cabine: "Télécabine", siege: "Télésiège", teleski: "Téléski", tapis: "Tapis", autre: "Remontée" }[famille(t)];
  };
  const ETATS = { ouverte: "Ouverte", fermee: "Fermée", inconnu: "État inconnu" };

  const S = { libelles: [], nomsPistes: {}, cleLib: "", recherche: "", type: "tout", planOfficiel: false, ref: null, bulletin: null, items: [], byId: {}, ouvertesSeulement: false, sel: null };
  const view = { k: 1, x: 0, y: 0, fit: 1 };

  const getJSON = async (url) => {
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout?.(12000) });
    if (!r.ok) throw new Error(url + " : HTTP " + r.status);
    return r.json();
  };

  function heureParis() {
    const h = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).formatToParts(new Date()).find((p) => p.type === "hour");
    return Number(h && h.value);
  }
  const lendemain = (jour) => new Date(Date.parse(jour) + 86400000).toISOString().slice(0, 10); // "AAAA-MM-JJ"
  // les stations publient le bulletin du lendemain en fin d'après-midi : normal à partir de 17h
  const HEURE_BULLETIN_LENDEMAIN = 17;
  function aujourdhuiParis() {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
  // ---------- hors saison ----------
  const SITES = { auron: "https://hiver.auron.com/", "isola-2000": "https://isola2000.com/" };
  const SEUIL_BULLETIN_JOURS = 5;
  const joursEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000); // dates "AAAA-MM-JJ"

  /** Config de saison.json : tout ce qui est invalide retombe sur « auto ». */
  function lireSaison(cfg) {
    const ok = cfg && typeof cfg === "object" && ["auto", "ouverte", "fermee"].includes(cfg.etat);
    return { etat: ok ? cfg.etat : "auto", message: ok && typeof cfg.message === "string" ? cfg.message.trim() : "" };
  }

  /**
   * Faut-il afficher l'écran « hors saison » ?
   * - etat "fermee" : toujours ; etat "ouverte" : jamais ;
   * - etat "auto" : de mai à novembre inclus ET bulletin réel absent ou vieux de plus de 5 jours.
   * (En hiver, un bulletin périmé garde l'avertissement « Bulletin périmé ».)
   * @param etat "auto" | "ouverte" | "fermee"
   * @param jour  date du jour à Paris, "AAAA-MM-JJ"
   * @param dateBulletin date du bulletin réel "AAAA-MM-JJ", ou null s'il n'y en a pas
   */
  function horsSaison(etat, jour, dateBulletin) {
    if (etat === "fermee") return true;
    if (etat === "ouverte") return false;
    const mois = Number(jour.slice(5, 7));
    const horsMois = mois >= 5 && mois <= 11;
    const perime = !dateBulletin || joursEntre(dateBulletin, jour) > SEUIL_BULLETIN_JOURS;
    return horsMois && perime;
  }
  window.__horsSaison = horsSaison;

  function ecranHorsSaison(saison, bulletinReel) {
    document.body.classList.add("hs-actif");
    $("date-bulletin").textContent = "Saison terminée";
    $("alerte").hidden = true;
    ["c-pistes", "c-rm", "c-neige"].forEach((id) => { $(id).textContent = "–"; });
    $("forfait").hidden = true;
    $("avalanche").hidden = true;
    $("par-couleur").hidden = true;
    $("hs-titre").textContent = "La saison est terminée à " + nomStation;
    $("hs-texte").textContent = saison.message || "À la saison prochaine !";
    const d = bulletinReel && bulletinReel.date_bulletin;
    $("hs-dernier").hidden = !d;
    if (d) $("hs-dernier").textContent = "Dernier bulletin : " + fmtDate(d);
    $("hs-officiel").href = SITES[station];
    $("hs-officiel").textContent = "Site officiel d'" + nomStation;
    $("hs-autre").href = isola ? "./" : "?station=isola-2000";
    $("hs-autre").textContent = "Voir " + (isola ? "Auron" : "Isola 2000");
    $("hors-saison").hidden = false;
  }

  const fmtDate = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  };

  // ---------- données ----------
  function construire(ref, tr, b) {
    const segments = {};
    // Les deux éditions du plan d'Isola ont leurs propres repères.
    const sx = W / tr.width, sy = H / tr.height;
    for (const t of tr.traces || tr) {
      const lignes = (t.segments || [t.points || []]).filter((p) => p.length >= 2);
      segments[t.id] = sx === 1 && sy === 1 ? lignes :
        lignes.map((ligne) => ligne.map(([x, y]) => [x * sx, y * sy]));
    }
    S.items = [];
    const etat = (kind, id) => {
      const e = b && b[kind] && b[kind][id];
      return e || { etat: "inconnu" };
    };
    for (const p of ref.pistes) S.items.push({ ...p, kind: p.type === "piste" ? "piste" : "autre", segments: segments[p.id] || [], ...etatDe(etat("pistes", p.id)) });
    for (const r of ref.remontees) S.items.push({ ...r, kind: "rm", couleur: null, segments: segments[r.id] || [], ...etatDe(etat("remontees", r.id)) });
    for (const it of S.items) {
      it.libelle = S.nomsPistes[it.id] || titre(it.nom);
      it.recherche = [it.libelle, it.nom, it.secteur, it.couleur || it.type].map(normaliser);
    }
    S.byId = Object.fromEntries(S.items.map((i) => [i.id, i]));
  }
  const etatDe = (e) => ({ etat: e.etat || "inconnu", horaires: e.horaires || "" });

  const normaliser = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const visible = (it) => (!S.ouvertesSeulement || it.etat === "ouverte") &&
    (S.type === "tout" || S.type === it.kind) && it.recherche.some((s) => s.includes(S.recherche));

  function entete({ b, exemple, sauvegarde, prevision }) {
    const jour = aujourdhuiParis();
    $("date-bulletin").textContent = b ? (prevision ? "Demain, " : "") + fmtDate(b.date_bulletin) : "Bulletin indisponible";
    const ancien = b && !prevision && b.date_bulletin !== jour;
    let message = "";
    if (!b) message = "Ouvertures non confirmées. La carte se mettra à jour dès réception du bulletin.";
    else if (exemple) message = "Mode démo. Les ouvertures affichées sont un exemple.";
    else if (ancien) message = "Bulletin périmé. Les ouvertures du jour ne sont pas confirmées.";
    else if (sauvegarde) message = "Dernier bulletin enregistré sur cet appareil.";
    $("alerte").hidden = !message;
    $("message").textContent = message;
    const image = $("image-jour");
    image.hidden = true;
    // La page principale de la station peut déjà contenir les prévisions du lendemain.
    // Conserver cette page pour la vérification, et lier le document exact s'il existe.
    const source = (url) => { $("source").href = $("officiel").href = url; };
    source($("verifier").href);
    if (isola && b && !exemple && !ancien &&
        /^https:\/\/isola2000\.com\/wp-content\/uploads\/.+\.(?:jpe?g|png|pdf)(?:[?#].*)?$/i.test(b.source?.image)) {
      source(b.source.image);
    }
    if (!isola && b && !exemple && !ancien && !sauvegarde) {
      const documentJour = donnees + "archive/" + b.date_bulletin + ".png";
      fetch(documentJour, { method: "HEAD" }).then((r) => {
        if (S.bulletin === b && r.ok) source(documentJour);
      }).catch(() => {});
      // Le rendu est facultatif. Éviter un lien cassé ou l'image de la veille.
      image.href = donnees + "archive/" + b.date_bulletin + "-carte.png";
      fetch(image.href, { method: "HEAD" }).then((r) => {
        if (S.bulletin === b && r.ok) image.hidden = false;
      }).catch(() => {});
    }
    $("legende-inconnue").hidden = !S.items.some((i) => i.etat === "inconnu");

    for (const [id, kind] of [["c-pistes", "piste"], ["c-rm", "rm"]]) {
      const liste = S.items.filter((i) => i.kind === kind);
      const total = document.createElement("span");
      total.textContent = " / " + liste.length;
      $(id).replaceChildren(b ? String(liste.filter((i) => i.etat === "ouverte").length) : "–", total);
    }
    const n = b?.neige;
    $("c-neige").textContent = n ? (n.min_cm === n.max_cm ? n.min_cm : n.min_cm + "–" + n.max_cm) + " cm" : "–";
    afficherForfait(b?.tarifs);
    afficherAvalanche(b?.avalanche);
    afficherParCouleur(b ? S.items.filter((i) => i.kind === "piste") : null);
  }

  // Pistes ouvertes par couleur : « 16/17 bleues »…
  function afficherParCouleur(pistes) {
    const ul = $("par-couleur");
    ul.innerHTML = "";
    ul.hidden = !pistes;
    if (!pistes) return;
    [["verte", "vertes"], ["bleue", "bleues"], ["rouge", "rouges"], ["noire", "noires"]].forEach(([c, nom]) => {
      const de = pistes.filter((i) => i.couleur === c);
      if (!de.length) return;
      const li = document.createElement("li");
      const i = document.createElement("i"); i.className = "dot " + c;
      const b = document.createElement("b"); b.textContent = de.filter((x) => x.etat === "ouverte").length;
      li.title = nom;
      const couleur = document.createElement("span");
      couleur.textContent = " " + nom;
      li.append(i, b, "/" + de.length, couleur);
      ul.appendChild(li);
    });
  }

  // Risque d'avalanche (échelle européenne 1 à 5)
  function afficherAvalanche(a) {
    const ok = !!(a && a.niveau >= 1 && a.niveau <= 5);
    $("avalanche").hidden = !ok;
    if (!ok) return;
    $("c-avalanche").textContent = a.niveau + "/5";
    $("ava-pastille").className = "ava ava-" + a.niveau;
    $("ava-libelle").textContent = "avalanche" + (a.libelle ? " · " + a.libelle : "");
    $("avalanche").title = "Risque d’avalanche " + a.niveau + " sur 5" + (a.libelle ? " (" + a.libelle + ")" : "") + " d’après le bulletin de la station";
  }

  // Prix du forfait : tarif journée adulte (1re colonne du bulletin), grille complète en infobulle.
  const prix = (v) => (typeof v === "number" ? v.toFixed(2).replace(".", ",").replace(",00", "") + " €" : v == null ? "?" : String(v).toLowerCase());
  function afficherForfait(t) {
    const j = t && t.journee && t.journee.normal;
    $("forfait").hidden = !(j && j.adulte != null);
    if ($("forfait").hidden) return;
    $("c-forfait").textContent = prix(j.adulte);
    const lignes = [];
    [["journee", "Journée"], ["demi_journee", "Demi-journée"]].forEach(([k, nom]) => {
      const s = t[k];
      if (!s) return;
      ["normal", "decouverte"].forEach((c) => {
        const g = s[c];
        if (g) lignes.push(nom + " " + (g.libelle || c).toLowerCase() + " : adulte " + prix(g.adulte) + ", ados " + prix(g.ados) + ", enfant " + prix(g.enfant));
      });
    });
    $("forfait").title = lignes.join("\n");
  }

  // ---------- SVG ----------
  const chemin = (points) => "M" + points.map((p) => p.join(" ")).join("L");

  function dessiner() {
    const svg = $("svg");
    svg.innerHTML = "";
    const gF = mk("g"), gP = mk("g"), gR = mk("g");
    const gN = mk("g", { id: "noms-pistes", class: "noms-pistes" });
    svg.append(gF, gP, gR, gN);
    S.cleLib = "";
    const ordre = (a, b) => rang(a) - rang(b);
    function rang(i) { return i.etat === "ouverte" ? 2 : i.etat === "inconnu" ? 1 : 0; }
    // fermées/inconnues d'abord (dessous), ouvertes ensuite (dessus) ; remontées ouvertes tout en haut
    for (const it of S.items.slice().sort(ordre)) {
      if (!it.segments.length || !visible(it)) continue;
      const d = it.segments.map(chemin).join(" ");
      const cls = it.kind === "rm" ? "rm f-" + famille(it.type) : "piste";
      const etat = it.etat === "ouverte" ? "" : it.etat === "fermee" ? "ferme" : "inconnu";
      const g = mk("g");
      const halo = mk("path", { d, class: ["halo", cls, etat].join(" ") });
      const tr = mk("path", { d, class: ["trace", cls, etat, it.couleur || ""].join(" ") });
      g.append(halo, tr);
      if (it.kind === "rm") g.append(mk("path", { d, class: ["marques", "f-" + famille(it.type), etat].join(" ") }));
      g.dataset.id = it.id;
      (it.etat !== "ouverte" ? gF : it.kind === "rm" ? gR : gP).append(g);
    }
    appliquerSel();
    placerNoms();
  }

  // ---------- noms des pistes (le long des tracés, labels.js) ----------
  const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  function placerNoms() {
    const gN = $("noms-pistes");
    const sc = view.fit * view.k;
    if (!gN || !S.items.length || !sc || !window.AuronLabels?.dessiner) return;
    // Dimensionner pour le plus petit zoom du palier. On conserve ainsi la
    // marge des traits et le même placement en zoomant et en dézoomant.
    const seuil = [0.8, 0.6, 0.5, 0.32, 0.23].find((s) => sc >= s) || 0;
    const palier = Math.max(seuil, 1.1 ** Math.floor(Math.log(sc) / Math.log(1.1)));
    const cle = palier + "|" + S.sel;
    if (cle === S.cleLib) return;
    S.cleLib = cle;
    const u = 1 / palier, loin = sc < 0.32, px = loin ? 10.5 : 11.5;
    const items = [];
    const tailleRM = { cabine: 5, siege: 4, teleski: 6, tapis: 2, autre: 2 };
    for (const it of S.items) {
      if (!it.segments.length || !visible(it)) continue;
      const ouv = it.etat === "ouverte", rm = it.kind === "rm";
      const nom = sc >= 0.23 && (ouv || sc >= 0.8) && (!rm || sc >= 0.5 || S.type === "rm");
      // Demi-épaisseurs à l'écran, pylônes et surlignage compris (style.css).
      const rayonRM = rm && tailleRM[famille(it.type)] * (loin || !ouv ? 0.67 : 1);
      const rayon = it.id === S.sel ? 6.5 : rayonRM || (!ouv ? 1 : loin ? 1.75 : 3);
      items.push({ id: it.id, group: (rm ? "rm" : "piste") + (ouv ? "-ouverte" : "-fermee"),
        segments: it.segments, rayon: rayon * u, text: nom ? it.libelle : null, couleur: rm ? "rm" : it.couleur });
    }
    window.AuronLabels.dessiner(gN, items, {
      font: FONT, libelles: S.libelles, largeur: W, hauteur: H, loin, compact: sc < 0.6,
      fs: { "piste-ouverte": px * u, "rm-ouverte": (px - 1.5) * u, "piste-fermee": (px - 1.5) * u, "rm-fermee": (px - 2) * u,
        secteur: (loin ? 10 : 13) * u, lieu: loin ? 0 : 12 * u, sommet: loin ? 0 : 10.5 * u },
    });
  }
  function mk(t, a) { const e = document.createElementNS(NS, t); for (const k in a || {}) e.setAttribute(k, a[k]); return e; }
  function appliquerSel() {
    document.querySelectorAll("#svg g[data-id]").forEach((g) => g.classList.toggle("sel", g.dataset.id === S.sel));
    document.querySelectorAll(".lignes button").forEach((btn) => btn.setAttribute("aria-pressed", String(btn.dataset.id === S.sel)));
  }

  // ---------- info-bulle ----------
  function infoHTML(it) {
    const t = document.createElement("div");
    const l1 = document.createElement("div"); l1.className = "ligne";
    const nom = document.createElement("strong"); nom.textContent = it.libelle;
    const bd = document.createElement("span"); bd.className = "badge " + it.etat; bd.textContent = ETATS[it.etat];
    l1.append(nom, bd);
    const l2 = document.createElement("div"); l2.className = "sous";
    const parts = [];
    if (it.kind === "piste") parts.push("Piste " + COULEURS[it.couleur].toLowerCase());
    if (it.kind === "autre") parts.push("Activité");
    if (it.kind === "rm") parts.push(NOM_TYPE(it.type));
    parts.push("secteur " + it.secteur);
    if (it.kind === "rm" && it.horaires) parts.push("horaires " + it.horaires);
    if (it.etat === "inconnu" && S.bulletin) parts.push("absente du bulletin");
    if (it.note) parts.push(it.note);
    if (!it.segments.length) parts.push("tracé non disponible sur la carte");
    l2.textContent = parts.join(" · ");
    t.append(l1, l2);
    return t;
  }
  const titre = (s) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
  function montrerInfo(id, fixe) {
    const it = S.byId[id];
    const box = $("info");
    if (!it) { box.hidden = true; return; }
    $("detail").replaceChildren(infoHTML(it));
    $("fermer").hidden = !fixe;
    box.classList.toggle("fixe", !!fixe);
    box.hidden = false;
  }
  function cacherInfo() { if (!S.sel) $("info").hidden = true; }

  function choisir(id, centrer) {
    S.sel = id === S.sel && !centrer ? null : id;
    appliquerSel();
    if (S.sel) {
      montrerInfo(S.sel, true);
      if (centrer) centrerSur(S.byId[S.sel]);
    } else $("info").hidden = true;
    placerNoms();
  }

  // ---------- liste ----------
  function liste() {
    const el = $("liste");
    el.replaceChildren();
    el.scrollTop = 0;
    let n = 0;
    for (const sec of S.ref.secteurs) {
      const ferme = S.bulletin && S.bulletin.secteurs && S.bulletin.secteurs[sec] === "ferme";
      const items = S.items.filter((i) => i.secteur === sec && visible(i));
      if (!items.length) continue;
      const all = S.items.filter((i) => i.secteur === sec);
      const d = document.createElement("details");
      d.className = "secteur" + (ferme ? " ferme" : "");
      d.open = !ferme || !!S.recherche;
      const sm = document.createElement("summary");
      const p = all.filter((i) => i.kind === "piste"), r = all.filter((i) => i.kind === "rm");
      const o = (a) => a.filter((i) => i.etat === "ouverte").length;
      sm.innerHTML = '<span class="titre"></span><small></small><svg class="icone" aria-hidden="true"><use href="assets/icons.svg#chevron-down"/></svg>';
      sm.firstChild.textContent = sec + (ferme ? " (secteur fermé)" : "");
      sm.querySelector("small").textContent = !S.bulletin ? "" : o(p) + "/" + p.length + " pistes · " + o(r) + "/" + r.length + " remontées";
      d.append(sm);
      for (const [lab, kind] of [["Pistes", "piste"], ["Remontées", "rm"], ["Autres activités", "autre"]]) {
        const sub = items.filter((i) => i.kind === kind);
        if (!sub.length) continue;
        const h = document.createElement("div"); h.className = "sous-titre"; h.textContent = lab;
        const ul = document.createElement("ul"); ul.className = "lignes";
        sub.sort((a, b) => (a.etat === "ouverte" ? 0 : 1) - (b.etat === "ouverte" ? 0 : 1));
        for (const it of sub) {
          n++;
          const li = document.createElement("li");
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.id = it.id;
          const dot = document.createElement("i"); dot.className = "dot " + (it.kind === "rm" ? "rm" : it.couleur);
          const nm = document.createElement("span"); nm.className = "nom";
          nm.textContent = it.libelle;
          const sm2 = document.createElement("small");
          const bits = [];
          if (it.kind === "piste") bits.push(COULEURS[it.couleur]);
          if (it.kind === "rm") bits.push(NOM_TYPE(it.type));
          if (it.horaires) bits.push(it.horaires);
          if (S.bulletin && it.etat === "inconnu") bits.push("Absente du bulletin");
          sm2.textContent = bits.join(" · ");
          if (!it.segments.length) { const s = document.createElement("span"); s.className = "sans"; s.textContent = (bits.length ? " · " : "") + "pas sur la carte"; sm2.append(s); }
          if (bits.length || !it.segments.length) nm.append(sm2);
          const b = document.createElement("span"); b.className = "badge " + it.etat; b.textContent = ETATS[it.etat];
          btn.append(dot, nm, b);
          btn.addEventListener("click", () => {
            choisir(it.id, true);
            $("carte").scrollIntoView({ block: "nearest" });
          });
          li.append(btn);
          ul.append(li);
        }
        d.append(h, ul);
      }
      el.append(d);
    }
    $("vide").hidden = n > 0;
    $("f-compte").textContent = n + " résultat" + (n > 1 ? "s" : "");
    appliquerSel();
  }

  function brancherFiltres() {
    const filtre = $("f-ouvertes"), champ = $("recherche");
    const types = document.querySelectorAll("[data-type]");
    function filtrer() {
      filtre.disabled = !S.bulletin;
      if (filtre.disabled) filtre.checked = false;
      S.recherche = normaliser(champ.value);
      S.ouvertesSeulement = filtre.checked;
      $("effacer").hidden = !champ.value;
      for (const b of types) b.setAttribute("aria-pressed", String(b.dataset.type === S.type));
      if (S.sel && !visible(S.byId[S.sel])) { choisir(null); reset(); }
      cacherInfo();
      dessiner(); liste();
    }
    filtre.onchange = champ.oninput = filtrer;
    for (const b of types) b.onclick = () => { S.type = b.dataset.type; filtrer(); };
    $("effacer").onclick = () => { champ.value = ""; filtrer(); champ.focus(); };
    $("reinitialiser").onclick = () => {
      filtre.checked = false;
      S.type = "tout";
      champ.value = "";
      filtrer();
      champ.focus();
    };
    const retour = $("retour-carte");
    new IntersectionObserver(([entree]) => {
      retour.hidden = entree.isIntersecting || entree.boundingClientRect.top >= 0;
    }).observe($("cadre-carte"));
    retour.onclick = () => {
      $("carte").scrollIntoView({ block: "start" });
      $("carte").focus({ preventScroll: true });
    };
    return filtrer;
  }

  // ---------- zoom / déplacement ----------
  function appliquerVue() {
    const sc = view.fit * view.k;
    $("scene").style.transform = "translate(" + view.x + "px," + view.y + "px) scale(" + sc + ")";
    $("svg").style.setProperty("--u", String(1 / Math.max(sc, 0.0001)));
    $("svg").classList.toggle("loin", sc < 0.32);
    $("carte").classList.toggle("zoome", view.k > 1);
    $("z-moins").disabled = view.k === 1;
    $("z-plus").disabled = view.k === 8;
    placerNoms();
  }
  function limiter() {
    const c = $("fenetre"), cw = c.clientWidth, ch = c.clientHeight, sc = view.fit * view.k;
    const w = W * sc, h = H * sc, m = 60;
    view.x = w <= cw ? (cw - w) / 2 : Math.min(m, Math.max(cw - w - m, view.x));
    view.y = h <= ch ? (ch - h) / 2 : Math.min(m, Math.max(ch - h - m, view.y));
  }
  function reset() {
    const c = $("fenetre");
    view.fit = Math.min(c.clientWidth / W, c.clientHeight / H);
    view.k = 1; view.x = 0; view.y = 0;
    limiter(); appliquerVue();
  }
  function zoomAutour(px, py, facteur) {
    const nk = Math.min(8, Math.max(1, view.k * facteur));
    const f = nk / view.k;
    view.x = px - (px - view.x) * f;
    view.y = py - (py - view.y) * f;
    view.k = nk;
    limiter(); appliquerVue();
  }
  function centrerSur(it) {
    if (!it || !it.segments.length) return;
    const points = it.segments.flat();
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const c = $("fenetre");
    const hauteur = Math.max(80, c.clientHeight - $("info").offsetHeight - 24);
    const k = Math.min(5, Math.max(1.2, Math.min(c.clientWidth / ((x1 - x0 + 200) * view.fit), hauteur / ((y1 - y0 + 120) * view.fit))));
    view.k = k;
    const sc = view.fit * k;
    view.x = c.clientWidth / 2 - ((x0 + x1) / 2) * sc;
    view.y = (c.clientHeight - $("info").offsetHeight) / 2 - ((y0 + y1) / 2) * sc;
    limiter(); appliquerVue();
  }

  // Choisir le segment le plus proche, y compris au croisement de plusieurs
  // pistes. Les grandes zones tactiles ne doivent pas se masquer entre elles.
  function proche(px, py, rayon) {
    const sc = view.fit * view.k;
    const x = (px - view.x) / sc, y = (py - view.y) / sc;
    let distance = rayon, id = null;
    for (const it of S.items) {
      if (!visible(it)) continue;
      for (const points of it.segments) {
        for (let j = 1; j < points.length; j++) {
          const [x0, y0] = points[j - 1], [x1, y1] = points[j];
          const dx = x1 - x0, dy = y1 - y0;
          const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
          const d = sc * Math.hypot(x - x0 - dx * t, y - y0 - dy * t) - (it.etat === "ouverte" ? 2 : 0);
          if (d < distance) { distance = d; id = it.id; }
        }
      }
    }
    return id;
  }

  function brancherCarte() {
    const c = $("fenetre"), carte = $("carte");
    const ptrs = new Map();
    const loc = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let deplace = 0;
    const glisser = (dx, dy) => {
      view.x += dx; view.y += dy;
      limiter(); appliquerVue();
    };
    c.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || ptrs.size >= 2) return;
      carte.focus({ preventScroll: true });
      c.setPointerCapture(e.pointerId);
      ptrs.set(e.pointerId, loc(e));
      deplace = ptrs.size === 1 ? 0 : 99;
      cacherInfo();
    });
    c.addEventListener("pointermove", (e) => {
      const p = loc(e);
      if (!ptrs.has(e.pointerId)) {
        if (e.pointerType === "mouse" && !S.sel) {
          const id = proche(...p, 8);
          c.classList.toggle("survol", !!id);
          if (id) montrerInfo(id, false); else cacherInfo();
        }
        return;
      }
      const old = ptrs.get(e.pointerId);
      ptrs.set(e.pointerId, p);
      const dx = p[0] - old[0], dy = p[1] - old[1];
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const autre = a === p ? b : a;
        const d = Math.hypot(old[0] - autre[0], old[1] - autre[1]);
        view.x += dx / 2; view.y += dy / 2;
        if (d > 0) zoomAutour((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1]) / d);
      } else {
        deplace += Math.abs(dx) + Math.abs(dy);
        if (deplace > 6) { c.classList.add("glisse"); glisser(dx, dy); }
      }
    });
    const fin = (e) => {
      if (!ptrs.delete(e.pointerId)) return;
      c.classList.remove("glisse");
      if (!ptrs.size && deplace <= 6 && e.type === "pointerup") {
        const souris = e.pointerType === "mouse";
        const id = proche(...loc(e), souris ? 8 : 18);
        choisir(id);
        if (!S.sel) return;
        if (!souris && view.k < 2) centrerSur(S.byId[S.sel]);
        // Révéler la ligne correspondante sans déplacer la page sur téléphone.
        const ligne = $("liste").querySelector('[aria-pressed="true"]');
        if (ligne && window.matchMedia("(min-width: 901px)").matches && !dialogue.open) {
          ligne.closest("details").open = true;
          const liste = $("liste");
          liste.scrollTop += ligne.getBoundingClientRect().top - liste.getBoundingClientRect().top - liste.clientHeight / 2;
        }
      }
    };
    c.addEventListener("pointerup", fin);
    c.addEventListener("pointercancel", fin);
    c.addEventListener("lostpointercapture", fin);
    c.addEventListener("pointerleave", cacherInfo);
    c.addEventListener("wheel", (e) => {
      if (!dialogue.open && view.k === 1 && (e.deltaY > 0 || !carte.matches(":focus-within"))) return;
      e.preventDefault();
      zoomAutour(...loc(e), Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    }, { passive: false });

    const zoom = (facteur) => zoomAutour(c.clientWidth / 2, c.clientHeight / 2, facteur);
    const actions = {
      "+": () => zoom(1.5), "=": () => zoom(1.5), "-": () => zoom(1 / 1.5), "0": () => { choisir(null); reset(); },
      ArrowUp: () => glisser(0, 60), ArrowDown: () => glisser(0, -60),
      ArrowLeft: () => glisser(60, 0), ArrowRight: () => glisser(-60, 0),
    };
    carte.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && S.sel) { e.preventDefault(); choisir(null); }
      else if (Object.hasOwn(actions, e.key)) { e.preventDefault(); actions[e.key](); }
    });
    $("z-plus").onclick = actions["+"];
    $("z-moins").onclick = actions["-"];
    $("z-reset").onclick = actions["0"];
    $("fermer").onclick = () => { choisir(null); carte.focus({ preventScroll: true }); };

    // Le même plan est déplacé dans une boîte de dialogue plein écran.
    // Conserver le centre quand le téléphone pivote ou que la carte est agrandie.
    const dialogue = $("plein"), agrandir = $("b-plein");
    function boutonPlein(actif) {
      agrandir.title = actif ? "Réduire la carte" : "Agrandir la carte";
      agrandir.setAttribute("aria-label", agrandir.title);
      agrandir.querySelector("use").setAttribute("href", "assets/icons.svg#" + (actif ? "minimize" : "maximize"));
      agrandir.focus({ preventScroll: true });
    }
    agrandir.onclick = () => {
      if (dialogue.open) return dialogue.close();
      dialogue.append(carte);
      dialogue.showModal();
      boutonPlein(true);
      redimensionner();
      if (view.k === 1 && c.clientHeight > c.clientWidth) zoom(Math.min(2.5, c.clientHeight / (H * view.fit)));
    };
    dialogue.onclose = () => { $("cadre-carte").append(carte); boutonPlein(false); };
    reset();
    let w = c.clientWidth, h = c.clientHeight;
    function redimensionner() {
      if (!c.clientWidth || !c.clientHeight) return;
      const fit = Math.min(c.clientWidth / W, c.clientHeight / H);
      view.x = c.clientWidth / 2 + (view.x - w / 2) * fit / view.fit;
      view.y = c.clientHeight / 2 + (view.y - h / 2) * fit / view.fit;
      w = c.clientWidth; h = c.clientHeight; view.fit = fit;
      limiter(); appliquerVue();
    }
    new ResizeObserver(redimensionner).observe(c);
  }

  function brancherFond(changement) {
    const cle = station + "-fond";
    const bouton = $("b-fond");
    function afficher() {
      const off = S.planOfficiel;
      const plan = $("plan");
      const domaine = isola ? "isola" : "auron";
      plan.className = off ? "" : "relief " + domaine;
      plan.src = off ? (isola ? "assets/isola/plan.webp" : "assets/plan.jpg") : "assets/fond-" + domaine + ".webp";
      plan.alt = (off ? "Plan officiel · " : "Relief du domaine · ") + nomStation;
      bouton.querySelector("span").textContent = off ? "Fond simplifié" : "Plan officiel";
      $("carte").classList.toggle("plan-off", off);
    }
    try { S.planOfficiel = localStorage.getItem(cle) === "plan"; } catch { /* Facultatif. */ }
    bouton.onclick = () => {
      S.planOfficiel = !S.planOfficiel;
      try { localStorage.setItem(cle, S.planOfficiel ? "plan" : "simple"); } catch { /* Facultatif. */ }
      afficher();
      changement();
    };
    afficher();
  }

  function brancherMaj(actualiser) {
    const bouton = $("b-maj"), msg = $("maj-etat");
    bouton.hidden = demo;
    bouton.onclick = async () => {
      bouton.disabled = true;
      msg.hidden = false;
      msg.textContent = "Lecture du bulletin en cours…";
      try {
        const r = await fetch("api/maj/" + station, { method: "POST", cache: "no-store" });
        const resultat = await r.json().catch(() => ({}));
        if (r.ok && resultat.ok || r.status === 429) await actualiser();
        if ([404, 405, 501].includes(r.status)) {
          // Hébergement statique ou aperçu local sans serveur de collecte.
          await actualiser();
          msg.textContent = "Dernier bulletin disponible relu.";
        } else msg.textContent = resultat.message || resultat.erreur || "Échec de la mise à jour.";
      } catch {
        msg.textContent = "Serveur de mise à jour injoignable.";
      } finally {
        bouton.disabled = false;
      }
    };
  }

  async function init() {
    document.title = nomStation + " · Carte des pistes | SlopeTracker";
    $("nom-station").textContent = nomStation;
    document.querySelector('[data-station="' + station + '"]').setAttribute("aria-current", "page");
    document.querySelectorAll("[data-pour-station]").forEach((el) => { el.hidden = el.dataset.pourStation !== station; });
    if (isola) {
      document.body.classList.add("isola");
      $("source").href = "https://isola2000.com/bulletin-pistes/";
    }
    $("officiel").href = $("verifier").href = $("source").href;
    $("credit").href = isola ? "https://isola2000.com/domaine-skiable/" : "https://hiver.auron.com/domaine-skiable/#planpistes";
    $("credit").textContent = "Station " + (isola ? "d’Isola 2000" : "d’Auron") + " / SEM des Cimes du Mercantour";
    if (isola) $("credit").textContent = "Isola 2000 · Les Stations Nice Côte d’Azur";
    $("scene").style.width = W + "px";
    $("scene").style.height = H + "px";
    $("svg").setAttribute("viewBox", "0 0 " + W + " " + H);
    try {
      const lire = (f) => getJSON(donnees + f);
      const [ref, tr, labs, noms, relief, cfg] = await Promise.all([
        lire("reference.json"), lire("traces.json"), lire("libelles.json").catch(() => ({})),
        isola ? {} : lire("libelles-pistes.json").catch(() => ({})),
        isola ? lire("traces-relief.json") : null, lire("saison.json").catch(() => null),
      ]);
      S.ref = ref;
      S.libelles = labs.libelles || [];
      S.nomsPistes = noms;
      const filtrer = brancherFiltres();
      const saison = lireSaison(cfg);
      let dernier, enCours = false, dateChoisie = null;
      function afficher() {
        if (!dernier) return;
        const jour = aujourdhuiParis();
        const actuel = dernier.b?.date_bulletin === jour;
        const prevision = !!dernier.demain && (!actuel || dateChoisie === dernier.demain.date_bulletin);
        const bu = prevision ? { b: dernier.demain, prevision } : dernier;
        $("b-jour").hidden = !dernier.demain || !actuel;
        $("b-jour").textContent = prevision ? "Aujourd’hui" : "Demain";
        S.bulletin = bu.b;
        construire(ref, S.planOfficiel || !isola ? tr : relief, bu.b);
        entete(bu);
        filtrer();
        if (S.sel) montrerInfo(S.sel, true);
      }
      $("b-jour").onclick = () => {
        dateChoisie = S.bulletin === dernier.demain ? null : dernier.demain.date_bulletin;
        afficher();
      };
      brancherFond(afficher);
      brancherCarte();
      brancherMaj(actualiser);
      // Conserver filtres, sélection et cadrage lors d'une actualisation.
      async function actualiser() {
        if (enCours || (demo && dernier)) return;
        const jour = aujourdhuiParis();
        enCours = true;
        try {
          const bu = await window.chargerBulletin({ station, ref, jour, lire, stockage: () => localStorage, demo,
            lendemain: heureParis() >= HEURE_BULLETIN_LENDEMAIN ? lendemain(jour) : null });
          if (params.get("hors-saison") === "1" || (!demo && horsSaison(saison.etat, jour, bu.b?.date_bulletin))) {
            ecranHorsSaison(saison, bu.b);
            return;
          }
          document.body.classList.remove("hs-actif");
          $("hors-saison").hidden = true;
          if (!bu.b && dernier?.b) {
            bu.b = dernier.b;
            bu.sauvegarde = true;
          }
          if (dernier?.jour === jour && bu.b?.date_bulletin === dernier.b?.date_bulletin &&
              bu.b?.recupere_le === dernier.b?.recupere_le && bu.sauvegarde === dernier.sauvegarde &&
              bu.demain?.recupere_le === dernier.demain?.recupere_le) return;
          dernier = { ...bu, jour };
          afficher();
        } finally {
          enCours = false;
        }
      }
      await actualiser();
      const verifier = () => { if (!document.hidden) actualiser(); };
      window.addEventListener("online", verifier);
      document.addEventListener("visibilitychange", verifier);
      // Au premier démarrage, la collecte locale peut encore être en cours.
      if (!demo && dernier?.b?.date_bulletin !== aujourdhuiParis()) setTimeout(verifier, 15000);
      setInterval(verifier, 5 * 60 * 1000);
    } catch (err) {
      console.error(err);
      $("date-bulletin").textContent = "Erreur de chargement";
      $("alerte").hidden = false;
      $("message").textContent = "Chargement impossible. Vérifiez votre connexion et rechargez la page.";
    }
  }
  init();
})();
