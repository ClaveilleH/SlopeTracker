// Extraction du bulletin d'Auron : fonctions pures (texte SVG + buffer PNG + référence) -> objet bulletin.
// 1) couche texte du SVG (noms, coches, horaires, date, neige, récapitulatif)
// 2) analyse de pixels du rendu PNG pour les coches absentes du texte et le tampon « FERME »
import { PNG } from 'pngjs';
import { parseTarifs } from './tarifs.mjs';

const PITCH = 21.9;           // pas des lignes du tableau (coordonnées SVG)
const FIRST_ROW_DY = 43.6;    // ligne 1 d'un secteur = y de l'en-tête « Ouverte » + 43,6
export const RISQUES = { 1: 'faible', 2: 'limité', 3: 'marqué', 4: 'fort', 5: 'très fort' };
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];

// Colonnes (x SVG) des cellules « Ouverte » / « Fermée »
const COLS = {
  piste: { open: [236, 268], closed: [297, 330], nameX: [30, 72] },
  lift: { open: [650, 682], closed: [710, 740], nameX: [425, 500] },
};
const STAMP_GUTTER = [345, 383]; // gouttière entre tableau pistes et remontées : vide sauf tampon
const PIXEL_MIN = 40;            // nb de pixels (à l'échelle 2) pour valider une coche
const STAMP_DENSITY = 0.03;      // part de pixels noirs dans la gouttière => tampon

export const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

// Depuis le 18/12/2026, Calaméo retire les espaces du texte et les remplace par un décalage
// horizontal par caractère (attribut dx, ~3,6 unités pour une espace) : on les rétablit.
const SPACE_DX = 1.5;
function withSpaces(t, attrs) {
  const dx = attrs.match(/\sdx="([^"]*)"/);
  if (!dx) return t;
  const offsets = dx[1].trim().split(/[\s,]+/).map(Number);
  return Array.from(t).map((c, i) => (i > 0 && offsets[i] > SPACE_DX && c !== ' ' ? ' ' + c : c)).join('').trim();
}

export function readTexts(svg) {
  const items = [];
  for (const [, attrs, body] of svg.matchAll(/<text([^>]*)>([\s\S]*?)<\/text>/g)) {
    const m = attrs.match(/matrix\(\s*\S+\s+\S+\s+\S+\s+\S+\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\)/);
    const t = withSpaces(decode(body), attrs);
    if (m && t) items.push({ x: +m[1], y: +m[2], t });
  }
  return items;
}

/** Compte les pixels d'un rectangle (coordonnées SVG) qui satisfont f(r,g,b). */
function makePixels(png, scale) {
  return (x0, x1, y0, y1, f) => {
    let n = 0;
    for (let y = Math.max(0, Math.round(y0 * scale)); y < Math.min(png.height, y1 * scale); y++) {
      for (let x = Math.max(0, Math.round(x0 * scale)); x < Math.min(png.width, x1 * scale); x++) {
        const i = (y * png.width + x) * 4;
        if (f(png.data[i], png.data[i + 1], png.data[i + 2])) n++;
      }
    }
    return n;
  };
}
const isGreen = (r, g, b) => g > r + 40 && g > b + 40;
const isRed = (r, g, b) => r > g + 80 && r > b + 80;
const isBlack = (r, g, b) => Math.max(r, g, b) < 70 && Math.max(r, g, b) - Math.min(r, g, b) < 30;

/**
 * Détermine la ligne y (SVG) de chaque élément de `list` (ordre = ordre du bulletin) :
 * ancres = noms trouvés dans le texte, sinon 1re ligne du secteur (en-tête « Ouverte »),
 * puis extrapolation au pas de 21,9 depuis l'ancre la plus proche du même secteur.
 */
function locateRows(list, nameItems, headerY, warnings) {
  const used = new Set();
  let lastY = -Infinity;
  const anchors = new Map(); // index -> y
  list.forEach((ref, i) => {
    const cand = nameItems.find((c) => !used.has(c) && norm(c.t) === norm(ref.nom) && c.y > lastY);
    if (cand) { used.add(cand); anchors.set(i, cand.y); lastY = cand.y; }
  });
  const ys = list.map((ref, i) => {
    if (anchors.has(i)) return { y: anchors.get(i), from: 'texte' };
    const same = [...anchors].filter(([j]) => list[j].secteur === ref.secteur);
    if (same.length) {
      const [j, yj] = same.reduce((a, b) => (Math.abs(b[0] - i) < Math.abs(a[0] - i) ? b : a));
      // interpolation linéaire si une ancre existe de chaque côté, sinon pas fixe
      const before = same.filter(([k]) => k < i).pop();
      const after = same.find(([k]) => k > i);
      if (before && after) return { y: before[1] + ((after[1] - before[1]) * (i - before[0])) / (after[0] - before[0]), from: 'interpolation' };
      return { y: yj + (i - j) * PITCH, from: 'interpolation' };
    }
    const h = headerY[ref.secteur];
    if (h == null) { warnings.push(`Ligne introuvable pour « ${ref.nom} » (${ref.secteur})`); return { y: null, from: null }; }
    const first = list.findIndex((r) => r.secteur === ref.secteur);
    return { y: h + FIRST_ROW_DY + (i - first) * PITCH, from: 'interpolation' };
  });
  // contrôle de cohérence des ancres d'un même secteur (pas régulier)
  for (const [j, yj] of anchors) {
    for (const [k, yk] of anchors) {
      if (k > j && list[k].secteur === list[j].secteur && Math.abs(yk - yj - (k - j) * PITCH) > 6) {
        warnings.push(`Pas irrégulier entre « ${list[j].nom} » et « ${list[k].nom} » : tableau modifié ou nom mal associé`);
      }
    }
  }
  return ys;
}

export function parseBulletin(svg, pngBuffer, reference) {
  const warnings = [];
  const items = readTexts(svg);
  const png = PNG.sync.read(pngBuffer);
  const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const scale = png.width / (vb ? +vb[1] : 1131);
  const count = makePixels(png, scale);

  // --- date et neige
  const dateItem = items.map((i) => i.t.match(/^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+(\d{1,2})\s+(\S+)\s+(\d{4})$/i)).find(Boolean);
  let date_bulletin = null;
  let libelle_date = null;
  if (dateItem) {
    libelle_date = dateItem[0];
    const mo = MONTHS.indexOf(norm(dateItem[3]).toLowerCase());
    if (mo >= 0) date_bulletin = `${dateItem[4]}-${String(mo + 1).padStart(2, '0')}-${dateItem[2].padStart(2, '0')}`;
  }
  if (!date_bulletin) warnings.push('Date du bulletin introuvable');
  const sn = items.map((i) => i.t.match(/mini\s*:\s*(\d+)\s*cm\s+maxi\s*:\s*(\d+)\s*cm/i)).find(Boolean);
  const neige = sn ? { min_cm: +sn[1], max_cm: +sn[2] } : null;
  if (!neige) warnings.push('Hauteur de neige introuvable');

  // risque d'avalanche (échelle européenne 1 à 5), encadré « Risque N » ; jamais bloquant
  const ra = items.map((i) => i.t.match(/^Risque\s*:?\s*([1-5])\b/i)).find(Boolean);
  const avalanche = ra ? { niveau: +ra[1], libelle: RISQUES[+ra[1]] } : null;
  if (!avalanche) warnings.push('Risque d\'avalanche introuvable');

  // --- secteurs : titres et en-têtes de colonnes
  const titles = {};
  for (const s of reference.secteurs) {
    const t = items.find((i) => norm(i.t) === `SECTEUR ${norm(s)}`);
    if (t) titles[s] = t.y; else warnings.push(`Titre du secteur « ${s} » introuvable`);
  }
  const headerYs = items.filter((i) => i.t === 'Ouverte' && i.x < 300).map((i) => i.y).sort((a, b) => a - b);
  const headerY = {};
  for (const s of reference.secteurs) {
    if (titles[s] == null) continue;
    // en-tête « Ouverte » = premier après le titre du secteur
    const h = headerYs.find((y) => y > titles[s]);
    if (h != null) headerY[s] = h;
  }
  const sorted = Object.entries(titles).sort((a, b) => a[1] - b[1]);
  const range = (s) => {
    const k = sorted.findIndex(([n]) => n === s);
    if (k < 0) return null;
    return [titles[s] - 5, k + 1 < sorted.length ? sorted[k + 1][1] - 5 : 1590];
  };

  // --- lignes de chaque piste / remontée
  // tri stable par secteur : le « 3 TAPIS » est en fin de liste dans la référence mais en ligne 11 de Las Donnas
  const bySector = (l) => l.map((r, i) => [r, i]).sort((a, b) => reference.secteurs.indexOf(a[0].secteur) - reference.secteurs.indexOf(b[0].secteur) || a[1] - b[1]).map(([r]) => r);
  const pistesRef = bySector(reference.pistes);
  const liftsRef = bySector(reference.remontees);
  const pNames = items.filter((i) => i.x >= COLS.piste.nameX[0] && i.x <= COLS.piste.nameX[1] && i.y > 240);
  const lNames = items.filter((i) => i.x >= COLS.lift.nameX[0] && i.x <= COLS.lift.nameX[1] && i.y > 240);
  const pRows = locateRows(pistesRef, pNames, headerY, warnings);
  const lRows = locateRows(liftsRef, lNames, headerY, warnings);

  // --- tampon « FERME » : noir dans la gouttière entre les deux tableaux
  const secteurs = {};
  for (const s of reference.secteurs) {
    const r = range(s);
    if (!r) { secteurs[s] = 'ouvert'; continue; }
    // colonne par colonne : une colonne noire sur plus de la moitié de la hauteur est un trait vertical
    // (bordures de la bande « PISTES FORFAIT DECOUVERTE » ajoutée le 18/12/2026), pas le tampon
    const h = (r[1] - r[0]) * scale;
    let black = 0, cols = 0;
    for (let x = STAMP_GUTTER[0]; x < STAMP_GUTTER[1]; x += 1 / scale) {
      const n = count(x, x + 1 / scale, r[0], r[1], isBlack);
      cols++;
      if (n < h / 2) black += n;
    }
    secteurs[s] = black / (cols * h) > STAMP_DENSITY ? 'ferme' : 'ouvert';
  }

  // --- état d'une ligne : texte, puis pixels
  const textMark = (y, kind, side) => {
    const [x0, x1] = COLS[kind][side];
    const m = items.find((i) => (i.t === '✓' || i.t.toLowerCase() === 'x') && i.x >= x0 - 8 && i.x <= x1 + 8 && Math.abs(i.y - (y + 3.2)) < 6);
    return m ? m.t : null;
  };
  const state = (ref, row, kind, warn) => {
    if (row.y == null) return { etat: 'inconnu', methode: null };
    const y = row.y;
    const open = count(...COLS[kind].open, y - 8, y + 10, isGreen) >= PIXEL_MIN;
    const closed = count(...COLS[kind].closed, y - 8, y + 10, isRed) >= PIXEL_MIN;
    const tOpen = textMark(y, kind, 'open') === '✓';
    const tClosed = textMark(y, kind, 'closed') !== null;
    let etat = 'inconnu';
    let methode = null;
    if (tOpen !== tClosed) { etat = tOpen ? 'ouverte' : 'fermee'; methode = 'texte'; }
    else if (open !== closed) { etat = open ? 'ouverte' : 'fermee'; methode = 'pixels'; }
    if (methode === 'texte' && open !== closed && open !== tOpen) warn(`${ref.nom} : texte et pixels en désaccord (texte retenu)`);
    if (tOpen && tClosed) warn(`${ref.nom} : coches « ouverte » et « fermée » toutes deux présentes dans le texte`);
    if (etat === 'inconnu') warn(`${ref.nom} : état indéterminé`);
    return { etat, methode };
  };
  const warn = (m) => warnings.push(m);
  const sectorClosed = (ref) => secteurs[ref.secteur] === 'ferme';

  // secteur tamponné FERME : tout est fermé ; on signale seulement une coche « ouverte » contradictoire
  const closedBySector = (ref, row, kind) => {
    if (row.y != null && count(...COLS[kind].open, row.y - 8, row.y + 10, isGreen) >= PIXEL_MIN) {
      warn(`${ref.nom} : coche ouverte dans un secteur tamponné FERME (fermée retenue)`);
    }
    return { etat: 'fermee', methode: 'secteur-ferme' };
  };

  const pistes = {};
  pistesRef.forEach((ref, i) => {
    pistes[ref.id] = sectorClosed(ref) ? closedBySector(ref, pRows[i], 'piste') : state(ref, pRows[i], 'piste', warn);
  });

  const remontees = {};
  liftsRef.forEach((ref, i) => {
    const row = lRows[i];
    const hours = row.y == null ? null : items
      .filter((c) => c.x > 430 && c.x < 645 && Math.abs(c.y - row.y) < 3 && /^\d+h/i.test(c.t))
      .sort((a, b) => a.x - b.x).map((c) => c.t).join(' ') || null;
    let s;
    if (sectorClosed(ref)) s = closedBySector(ref, row, 'lift');
    else if (row.y != null && items.some((c) => c.x > 600 && c.x < 700 && Math.abs(c.y - row.y) < 8 && /^R[ée]serv/i.test(c.t))) {
      s = { etat: 'fermee', methode: 'texte' }; // tapis « Réservés ESF » : pas ouvert au public
    } else s = state(ref, row, 'lift', warn);
    if (s.etat === 'ouverte' && !hours) warn(`${ref.nom} : horaires introuvables`);
    remontees[ref.id] = { etat: s.etat, horaires: hours, methode: s.methode };
  });

  // --- lignes du bulletin absentes de la référence (nouvelle piste / remontée)
  const known = (rows, y) => rows.some((r) => r.y != null && Math.abs(r.y - y) < 8);
  for (const i of items) {
    if (i.y < 240 || i.y > 1590) continue;
    if (i.x > 39 && i.x < 43 && /^[VBRN]$/.test(i.t) && !known(pRows, i.y)) {
      const nom = items.find((n) => n.x > 55 && n.x < 72 && Math.abs(n.y - i.y) < 3);
      warn(`Piste du bulletin absente de la référence : ${nom ? nom.t : '?'} (couleur ${i.t}, y=${i.y})`);
    }
    if (i.x > 385 && i.x < 412 && /^T[A-Za-z]{1,2}$/.test(i.t) && !known(lRows, i.y)) {
      const nom = items.find((n) => n.x > 430 && n.x < 500 && Math.abs(n.y - i.y) < 3);
      warn(`Remontée du bulletin absente de la référence : ${i.t} ${nom ? nom.t : '?'} (y=${i.y})`);
    }
  }

  // --- récapitulatif : ouvertes par couleur / par type
  const pc = { verte: 0, bleue: 0, rouge: 0, noire: 0 };
  pistesRef.forEach((r) => { if (r.type === 'piste' && pistes[r.id].etat === 'ouverte') pc[r.couleur]++; });
  const lc = { 'Télécorde/ Tapis': 0, TK: 0, TS: 0, 'TPH/TC': 0 };
  liftsRef.forEach((r) => {
    if (remontees[r.id].etat !== 'ouverte') return;
    lc[{ TPH: 'TPH/TC', TC: 'TPH/TC', TS: 'TS', TK: 'TK' }[r.type] ?? 'Télécorde/ Tapis']++;
  });
  const near = (x0, x1, y, dy = 3) => items.find((c) => c.x >= x0 && c.x <= x1 && Math.abs(c.y - y) < dy && /^\d+$/.test(c.t));
  let recapOk = false;
  for (const [letter, couleur] of [['V', 'verte'], ['B', 'bleue'], ['R', 'rouge'], ['N', 'noire']]) {
    const l = items.find((c) => c.x > 780 && c.x < 800 && c.t === letter && c.y > 560 && c.y < 720);
    const n = l && near(860, 880, l.y);
    if (!n) continue;
    recapOk = true;
    if (+n.t !== pc[couleur]) warn(`Récapitulatif : ${n.t} piste(s) ${couleur}(s) annoncée(s), ${pc[couleur]} trouvée(s)`);
  }
  for (const label of Object.keys(lc)) {
    const l = items.find((c) => c.x > 900 && c.x < 1000 && norm(c.t) === norm(label) && c.y > 560 && c.y < 720);
    const n = l && near(1040, 1070, l.y);
    if (!n) continue;
    recapOk = true;
    if (+n.t !== lc[label]) warn(`Récapitulatif : ${n.t} remontée(s) ${label} annoncée(s), ${lc[label]} trouvée(s)`);
  }
  if (!recapOk) warn('Récapitulatif des totaux introuvable : vérification impossible');

  const resume = {
    pistes_ouvertes: Object.values(pc).reduce((a, b) => a + b, 0),
    remontees_ouvertes: Object.values(lc).reduce((a, b) => a + b, 0),
  };
  // --- tarifs du forfait : jamais bloquant, au pire des valeurs null et des avertissements
  const t = parseTarifs(items, png, scale);
  warnings.push(...t.avertissements);

  return { date_bulletin, libelle_date, neige, avalanche, secteurs, pistes, remontees, resume, tarifs: t.tarifs, avertissements: warnings };
}
