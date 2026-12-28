// Géométrie commune à la carte interactive et à l'image du jour, en unités du plan.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.AuronLabels = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const ORDRE = ['piste-ouverte', 'rm-ouverte', 'piste-fermee', 'rm-fermee'];

  // Rectangle orienté autour de (x, y), de demi-longueur a et demi-hauteur b.
  // Les traits sont des rectangles prolongés à chaque bout pour couvrir les jonctions.
  function boite(x, y, ux, uy, a, b) {
    return { x, y, ux, uy, a, b,
      rx: a * Math.abs(ux) + b * Math.abs(uy), ry: b * Math.abs(ux) + a * Math.abs(uy) };
  }

  // Deux rectangles sont disjoints si leurs projections sur l'un des quatre
  // axes ne se croisent pas. Une simple boîte horizontale écarterait à tort
  // deux libellés parallèles dans une pente.
  function heurte(p, q) {
    const dx = p.x - q.x, dy = p.y - q.y;
    if (Math.abs(dx) >= p.rx + q.rx || Math.abs(dy) >= p.ry + q.ry) return false;
    const c = Math.abs(p.ux * q.ux + p.uy * q.uy), s = Math.abs(p.ux * q.uy - p.uy * q.ux);
    return Math.abs(dx * p.ux + dy * p.uy) < p.a + c * q.a + s * q.b &&
      Math.abs(dx * p.uy - dy * p.ux) < p.b + s * q.a + c * q.b &&
      Math.abs(dx * q.ux + dy * q.uy) < q.a + c * p.a + s * p.b &&
      Math.abs(dx * q.uy - dy * q.ux) < q.b + s * p.a + c * p.b;
  }

  // Ne comparer un candidat qu'aux obstacles des cases qu'il traverse.
  function grille(pas, largeur, hauteur) {
    const cases = new Map();
    function parcourir(b, ajouter) {
      const x0 = Math.floor((b.x - b.rx) / pas), x1 = Math.floor((b.x + b.rx) / pas);
      const y0 = Math.floor((b.y - b.ry) / pas), y1 = Math.floor((b.y + b.ry) / pas);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const cle = x + ',' + y;
        const liste = cases.get(cle);
        if (ajouter) {
          if (liste) liste.push(b); else cases.set(cle, [b]);
        } else if (liste) {
          for (const q of liste) if (heurte(b, q)) return false;
        }
      }
      return true;
    }
    return {
      ajouter: (b) => parcourir(b, true),
      libre: (b) => (!largeur || (b.x >= b.rx && b.x + b.rx <= largeur)) &&
        (!hauteur || (b.y >= b.ry && b.y + b.ry <= hauteur)) && parcourir(b, false),
    };
  }

  // Conserver les segments réels, même pour les pistes dont le nom est masqué.
  function preparer(points, rayon, espace) {
    const distances = [0];
    let len = 0;
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1], dx = points[i][0] - x, dy = points[i][1] - y;
      const d = Math.hypot(dx, dy);
      if (d) espace.ajouter(boite(x + dx / 2, y + dy / 2, dx / d, dy / d, d / 2 + rayon, rayon));
      len += d;
      distances.push(len);
    }
    function point(s) {
      let i = 1;
      while (i < points.length - 1 && distances[i] < s) i++;
      const t = (s - distances[i - 1]) / (distances[i] - distances[i - 1] || 1);
      const [x, y] = points[i - 1];
      return [x + t * (points[i][0] - x), y + t * (points[i][1] - y)];
    }
    return { points, distances, len, point };
  }

  // Réserver la largeur mesurée, une marge pour le rendu SVG et le halo blanc.
  function dimensions(largeur, fs) {
    return { largeur, fs, a: largeur * 0.52 + fs * 0.22, b: fs * 0.72 };
  }

  // Le mot reste d'un seul tenant, parallèle à une portion peu courbée.
  // Essayer les deux côtés, en tenant compte de la courbure sous le mot.
  function chercher(traces, taille, rayon, espace, portion = 1) {
    const { largeur, fs, a, b } = taille;
    let best = null;
    for (const tr of traces) {
      const span = Math.min(tr.len, largeur * portion);
      const reste = tr.len - span;
      const n = Math.min(40, 2 * Math.ceil(reste / (2 * fs)));
      for (let i = 0; i <= n; i++) {
        const debut = n ? reste * i / n : 0, fin = debut + span;
        const [x, y] = tr.point(debut), [x2, y2] = tr.point(fin);
        const dx = x2 - x, dy = y2 - y, d = Math.hypot(dx, dy);
        if (d < span * 0.78) continue;
        const sens = dx < 0 ? -1 : 1;
        const ux = sens * dx / d, uy = sens * dy / d;
        const mx = x + dx / 2, my = y + dy / 2;
        let bas = 0, haut = 0;
        for (let j = 1; j < tr.points.length && tr.distances[j] < fin; j++) {
          if (tr.distances[j] <= debut) continue;
          const p = tr.points[j], h = (p[0] - x) * uy - (p[1] - y) * ux;
          bas = Math.min(bas, h);
          haut = Math.max(haut, h);
        }
        // Favoriser les portions droites, peu inclinées et proches du milieu.
        const score = (haut - bas) / fs + 0.3 * Math.abs(uy) + 0.45 * Math.abs((debut + fin) / tr.len - 1);
        if (best && score >= best.score) continue;
        for (const cote of [1, -1]) {
          const courbe = cote === 1 ? haut : -bas;
          for (const marge of [0.06, 0.42, 0.8]) {
            const cout = score + courbe / fs + marge;
            if (best && cout >= best.score) break;
            const h = cote * (rayon + b + courbe + marge * fs);
            const boiteNom = boite(mx + h * uy, my - h * ux, ux, uy, a, b);
            if (!espace.libre(boiteNom)) continue;
            best = { boite: boiteNom, score: cout, angle: Math.atan2(uy, ux) * 180 / Math.PI };
            break;
          }
        }
      }
    }
    return best;
  }

  // Aux carrefours, un nom horizontal peut tenir à côté du départ ou de
  // l'arrivée, là où le tracé est trop court ou trop sinueux pour le porter.
  function aCote(traces, taille, rayon, espace) {
    const { fs, a, b } = taille;
    for (const marge of [0.1, 0.55, 1]) {
      const d = rayon + marge * fs;
      for (const decalage of [0, 0.5, -0.5, 1, -1]) {
        for (const tr of traces) {
          for (const [x, y] of tr.points) {
            for (const sens of [-1, 1]) {
              const r = boite(x + decalage * a, y + sens * (b + d), 1, 0, a, b);
              if (espace.libre(r)) return { boite: r, angle: 0 };
              if (decalage === 0) {
                const c = boite(x + sens * (a + d), y, 1, 0, a, b);
                if (espace.libre(c)) return { boite: c, angle: 0 };
              }
            }
          }
        }
      }
    }
    return null;
  }

  // Garder les repères près de leur ancre, avec de la place pour l'altitude.
  const DECALAGES = [[0, 0], [0, -1], [0, 1], [0, -2], [0, 2], [-2, 0], [2, 0],
    [-2, -2], [2, -2], [-2, 2], [2, 2], [0, -3]];
  function reperes(opts, espace, res) {
    for (const l of opts.libelles || []) {
      const fs = opts.fs[l.type];
      if (!fs) continue;
      const w = Math.max(opts.measure(l.texte, l.type, fs), l.alt ? opts.measure(l.alt, 'alt', fs * 0.9) : 0);
      for (const [dx, dy] of DECALAGES) {
        const x = l.x + dx * fs;
        const y = l.y - (l.alt ? 4 : 0) + dy * fs;
        const b = boite(x, y + (l.alt ? 0.2 : -0.32) * fs, 1, 0, w * 0.52 + fs * 0.2, fs * (l.alt ? 1.26 : 0.73));
        if (!espace.libre(b)) continue;
        espace.ajouter(b);
        res.push({ ...l, x, y, fs });
        break;
      }
    }
  }

  /** Un élément sans texte réserve son tracé. Toutes les mesures sont en unités du plan. */
  function placer(items, opts) {
    const espace = grille(Math.max(1, ...Object.values(opts.fs)) * 5, opts.largeur, opts.hauteur);
    const candidats = [], res = [];
    for (const it of items) {
      const g = it.group, fs = opts.fs[g];
      const rayon = it.rayon ?? fs * (g.endsWith('fermee') ? 0.1 : 0.3);
      const traces = (it.segments || [it.points]).filter(Boolean)
        .map((p) => preparer(p, rayon, espace)).filter((tr) => tr.len > 0);
      if (!it.text || !fs || !traces.length) continue;
      const longueur = Math.max(...traces.map((tr) => tr.len));
      const largeur = opts.measure(it.text, g, fs);
      if (largeur > longueur && (g !== 'piste-ouverte' || (opts.compact && longueur < largeur * 0.8))) continue;
      candidats.push({ it, traces, rayon, fs, largeur, place: longueur / largeur });
    }
    reperes(opts, espace, res);
    // À priorité égale, réserver d'abord les rares emplacements des pistes courtes.
    candidats.sort((a, b) => ORDRE.indexOf(a.it.group) - ORDRE.indexOf(b.it.group) || a.place - b.place);
    for (const c of candidats) {
      const { it, traces, rayon } = c;
      let fs = c.fs;
      let choix = chercher(traces, dimensions(c.largeur, fs), rayon, espace);
      if (!choix && it.group === 'piste-ouverte') {
        // Réduire légèrement la police avant d'autoriser un dépassement aux extrémités.
        fs *= 0.9;
        const petite = dimensions(opts.measure(it.text, it.group, fs), fs);
        choix = chercher(traces, petite, rayon, espace) ||
          chercher(traces, petite, rayon, espace, 0.65) || aCote(traces, petite, rayon, espace);
      }
      // Si aucune position ne convient, attendre le prochain palier de zoom.
      if (!choix) continue;
      espace.ajouter(choix.boite);
      res.push({ id: it.id, group: it.group, text: it.text, couleur: it.couleur, fs,
        droit: true, x: choix.boite.x, y: choix.boite.y, angle: choix.angle });
    }
    return res;
  }

  const POIDS = { 'piste-ouverte': '700', 'piste-fermee': '500', 'rm-ouverte': 'small-caps 600',
    'rm-fermee': 'small-caps 600', secteur: '800', sommet: '600', lieu: '700', alt: '400' };

  /** Même police et même ligne de base pour la mesure, le site et l'export PNG. */
  function dessiner(g, items, opts) {
    const ctx = document.createElement('canvas').getContext('2d');
    function measure(texte, groupe, fs) {
      ctx.font = POIDS[groupe] + ' ' + fs + 'px ' + opts.font;
      const espacement = groupe.startsWith('rm') ? 0.06 : groupe === 'secteur' ? (opts.loin ? 0.03 : 0.12) : 0;
      return ctx.measureText(texte).width + texte.length * fs * espacement;
    }
    function mk(nom, attrs) {
      const e = document.createElementNS('http://www.w3.org/2000/svg', nom);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      return e;
    }
    const halos = mk('g'), textes = mk('g');
    for (const r of placer(items, { ...opts, measure })) {
      if (r.type) {
        const t = mk('text', { class: 'lib lib-' + r.type, x: r.x, y: r.y, style: 'font-size:' + r.fs + 'px' });
        t.textContent = r.texte;
        if (r.alt) {
          const alt = mk('tspan', { class: 'alt', x: r.x, dy: '1.15em' });
          alt.textContent = r.alt;
          t.append(alt);
        }
        textes.append(t);
        continue;
      }
      // Un bloc tourné évite les lettres comprimées ou tronquées par un textPath.
      const t = mk('text', {
        class: 'np np-' + r.group + ' np-' + r.couleur, 'data-id': r.id,
        transform: 'translate(' + r.x + ' ' + r.y + ') rotate(' + r.angle + ')',
        y: r.fs * 0.32, style: 'font-size:' + r.fs + 'px;stroke-width:' + r.fs * 0.32 + 'px',
      });
      t.textContent = r.text;
      const halo = t.cloneNode(true);
      halo.classList.add('np-halo');
      halos.append(halo);
      textes.append(t);
    }
    g.replaceChildren(halos, textes);
  }

  return { placer, dessiner };
});
