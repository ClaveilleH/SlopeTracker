import { spawnSync } from 'node:child_process';
import { lireDate } from './bulletin.mjs';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

// Coordonnées normalisées du bulletin. Les règles bleues délimitent les lignes.
const LARGEUR = 990, HAUTEUR = 1400;
const COL_PISTES = [39, 70, 250, 323, 395];
const COL_RM = [408, 585, 658];
const TABLEAUX = [
  { secteur: 'Lombarde', pistes: [236, 507], remontees: [394, 507], entete: true },
  { secteur: 'Pélevos', pistes: [538, 968], remontees: [539, 742] },
  { secteur: 'Saint Sauveur', pistes: [1013, 1351], remontees: [1013, 1126] },
];
const COULEURS = ['verte', 'bleue', 'rouge', 'noire'];
const TYPES_RM = ['TCD', 'TS', 'TK', 'TAPIS'];
const sansAccents = (texte) => texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const cle = (texte) => sansAccents(texte).replace(/[^a-z0-9]/g, '');
const VARIANTES_OCR = {
  jomartin: ['1omartin'], ouvertes: ['quvertes', 'cuvertes'], stadedeslalom: ['stadedeslalcm'],
  tsf4marmottes: ['tsf4amarmottes', 'tsfamarmottes'], tcd8mercantour: ['tcdemercantour'],
  tsd6valette: ['tsdevalette'], pisteageant: ['pisteageants'], calada: ['clarada'],
};

// Le bulletin est parfois diffusé directement en PDF. Garder la même géométrie
// et les mêmes contrôles pour les scans et les pages avec couche texte.
function decoder(buffer) {
  if (buffer.subarray(0, 5).toString() !== '%PDF-') {
    return jpeg.decode(buffer, { maxResolutionInMP: 12, maxMemoryUsageInMB: 128, tolerantDecoding: false });
  }
  const rendu = spawnSync('pdftoppm', ['-singlefile', '-scale-to', String(HAUTEUR * 2), '-png', '-'], {
    input: buffer, timeout: 15000, maxBuffer: 12 * 1024 * 1024,
  });
  if (rendu.error) throw new Error(`Conversion PDF impossible (poppler-utils) : ${rendu.error.message}`);
  if (rendu.status !== 0) throw new Error('Bulletin PDF illisible');
  return PNG.sync.read(rendu.stdout);
}

function pixels(buffer) {
  const { width, height, data } = decoder(buffer);
  if (width < LARGEUR || Math.abs(width / height - LARGEUR / HAUTEUR) > 0.015) {
    throw new Error('Dimensions du bulletin Isola inattendues');
  }
  const index = (x, y) => 4 * (Math.round(y * height / HAUTEUR) * width + Math.round(x * width / LARGEUR));
  return {
    gris(x, y) {
      const i = index(x, y);
      return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    },
    bleu(x, y) {
      const i = index(x, y);
      return data[i] < 120 && data[i + 2] > data[i] + 45 && data[i + 2] > data[i + 1] + 13;
    },
  };
}

function grille(image, colonnes, [haut, bas], tailles, nom, entete = false, couverture = 0.88) {
  const x0 = colonnes[0] + 4, x1 = colonnes.at(-1) - 4;
  const traits = [];
  let precedent = -Infinity;
  for (let y = haut - 4; y <= bas + 4; y++) {
    let bleus = 0;
    for (let x = x0; x < x1; x++) if (image.bleu(x, y)) bleus++;
    if (bleus < (x1 - x0) * couverture) continue;
    if (y > precedent + 1) traits.push(y);
    precedent = y;
  }
  if (!tailles.includes(traits.length - 1) || Math.abs(traits[0] - haut) > 4 || traits.some((y, i) => i && (y - traits[i - 1] < 18 || y - traits[i - 1] > 28))) {
    throw new Error(`Grille incomplète ou déplacée (${nom})`);
  }
  const y0 = traits[Number(entete)], y1 = traits.at(-1);
  for (const x of colonnes) {
    let bleus = 0;
    for (let y = y0; y < y1; y++) {
      if ([-2, -1, 0, 1, 2].some((dx) => image.bleu(x + dx, y))) bleus++;
    }
    if (bleus < (y1 - y0) * 0.85) throw new Error(`Colonne illisible (${nom})`);
  }
  return traits.slice(0, -1).map((y, i) => [y, traits[i + 1]]);
}

function lireCoche(image, [gauche, haut, droite, bas], nom) {
  const encre = [];
  for (let y = haut + 4; y < bas - 3; y++) {
    for (let x = gauche + 4; x < droite - 3; x++) if (image.gris(x, y) < 86) encre.push([x, y]);
  }
  if (!encre.length) return false;
  const xs = encre.map(([x]) => x), ys = encre.map(([, y]) => y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  // La colonne « Ouvertes » est vide ou contient une croix centrée.
  const quadrants = new Set(encre.map(([x, y]) => `${Math.sign(x - cx)}/${Math.sign(y - cy)}`));
  if (encre.length < 8 || maxX - minX < 3 || maxX - minX > 12 || maxY - minY < 4 || maxY - minY > 12 ||
      Math.abs(cx - (gauche + droite) / 2) > 7 || Math.abs(cy - (haut + bas) / 2) > 6 ||
      !['-1/-1', '-1/1', '1/-1', '1/1'].every((q) => quadrants.has(q))) {
    throw new Error(`Coche illisible (${nom})`);
  }
  return true;
}

// Une bande par passe Tesseract. Chaque extrait occupe sa propre ligne, y compris si l'OCR ne lit rien.
function lireTextes(image, extraits, seuil) {
  const pas = 56;
  const bande = new PNG({ width: 670, height: extraits.length * pas });
  bande.data.fill(255);
  for (const [i, cases] of extraits.entries()) {
    let debutX = 10;
    for (const [gauche, haut, droite, bas] of cases) {
      const w = 2 * (droite - gauche), h = 2 * (bas - haut);
      const debutY = i * pas + (pas - h) / 2;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (image.gris(gauche + x / 2, haut + y / 2) < seuil) {
            const p = 4 * ((debutY + y) * bande.width + debutX + x);
            bande.data.fill(0, p, p + 3);
          }
        }
      }
      debutX += w + 13;
    }
  }
  const ocr = spawnSync('tesseract', ['stdin', 'stdout', '-l', 'eng', '--dpi', '300', '--psm', '6', 'tsv'], {
    input: PNG.sync.write(bande), encoding: 'utf8', timeout: 20000,
  });
  if (ocr.error) throw new Error(`Tesseract indisponible : ${ocr.error.message}`);
  if (ocr.status !== 0) throw new Error(`Erreur Tesseract : ${ocr.stderr.trim()}`);
  const mots = Array.from({ length: extraits.length }, () => []);
  for (const ligne of ocr.stdout.split('\n')) {
    const [niveau, , , , , , , y, , h, , texte] = ligne.split('\t');
    if (niveau === '5' && texte?.trim()) mots[Math.floor((Number(y) + Number(h) / 2) / pas)]?.push(texte.trim());
  }
  return mots.map((ligne) => ligne.join(' '));
}

// Le bloc de récapitulation a changé de position indépendamment des tableaux.
function colonnesRecap(image) {
  for (const colonnes of [[705, 758, 811, 915], [695, 749, 803, 908]]) {
    const [x] = colonnes;
    let bleus = 0;
    for (let y = 858; y < 945; y++) {
      if ([-2, -1, 0, 1, 2].some((dx) => image.bleu(x + dx, y))) bleus++;
    }
    if (bleus > 70) return colonnes;
  }
  throw new Error('Récapitulatif introuvable');
}

export function parseBulletinIsola(buffer, reference) {
  const image = pixels(buffer);
  const extraits = [[[345, 66, 665, 92]], [[370, 113, 655, 135]]];
  const textesAttendus = [];
  const ajouterTexte = (caseTexte, attendu) => {
    textesAttendus.push({ i: extraits.length, attendu });
    extraits.push([caseTexte]);
  };
  const pistes = {}, remontees = {};
  const compteurs = { pistes: Object.fromEntries(COULEURS.map((c) => [c, 0])), remontees: Object.fromEntries(TYPES_RM.map((t) => [t, 0])) };
  for (const [kind, colonnes, n, resultats] of [['pistes', COL_PISTES, 1, pistes], ['remontees', COL_RM, 0, remontees]]) {
    const [gauche, separation, droite] = colonnes.slice(n);
    for (const table of TABLEAUX) {
      const items = reference[kind].filter((i) => i.secteur === table.secteur);
      const tailles = [items.length + Number(!!table.entete)];
      const pelevos = items.findIndex((i) => i.id === 'rm-tcd4-pelevos');
      if (pelevos >= 0) tailles.push(items.length - 1);
      const lignes = grille(image, colonnes, table[kind], tailles, `${table.secteur}, ${kind}`, table.entete);
      if (table.entete) {
        const [y0, y1] = lignes.shift();
        ajouterTexte([separation + 4, y0 + 3, droite - 4, y1 - 3], 'Ouvertes');
      }
      // Seule variante admise : TCD4 absent à Pélevos. L'OCR doit confirmer
      // chaque libellé, notamment les deux lignes qui suivent la suppression.
      if (lignes.length < items.length) {
        const [absent] = items.splice(pelevos, 1);
        resultats[absent.id] = { etat: 'inconnu', methode: 'absent' };
      }
      for (const [i, item] of items.entries()) {
        const [y0, y1] = lignes[i];
        ajouterTexte([gauche + 2, y0 + 3, separation - 3, y1 - 3], item.nom);
        const ouverte = lireCoche(image, [separation, y0, droite, y1], item.nom);
        resultats[item.id] = { etat: ouverte ? 'ouverte' : 'fermee', methode: 'pixels' };
        if (ouverte) compteurs[kind][item.couleur || item.type]++;
      }
    }
  }

  const recap = extraits.length;
  const colonnes = colonnesRecap(image);
  const [a, b, c, d] = colonnes;
  // Une cellule colorée peut recouvrir un quart du trait bleu.
  const [, ...lignesRecap] = grille(image, colonnes, [832, 945], [5], 'récapitulatif', true, 0.75);
  for (const [y0, y1] of lignesRecap) {
    extraits.push([[a + 3, y0 + 3, b - 4, y1 - 3], [b + 3, y0 + 3, c - 4, y1 - 3], [c + 57, y0 + 3, d - 3, y1 - 3]]);
  }

  // Sur une ligne illisible, réessayer avec un autre contraste sans jamais
  // deviner un libellé, un chiffre ou une coche.
  const passes = {};
  function lire(i, reconnaitre, champ) {
    for (const seuil of [120, 100, 145]) {
      passes[seuil] ??= lireTextes(image, extraits, seuil);
      const valeur = reconnaitre(passes[seuil][i]);
      if (valeur) return valeur;
    }
    throw new Error(`${champ} : ${passes[120][i] || '(vide)'}`);
  }
  const { date_bulletin } = lire(0, lireDate, 'Date du bulletin illisible');
  const neige = lire(1, (t) => sansAccents(t).match(/^bas\s*(\d{1,3})\s*cm\s*haut\s*(\d{1,3})\s*cm$/), 'Enneigement illisible');
  for (const { i, attendu } of textesAttendus) {
    const nom = cle(attendu);
    lire(i, (t) => cle(t) === nom || VARIANTES_OCR[nom]?.includes(cle(t)), `Ligne « ${attendu} » illisible ou déplacée`);
  }
  const annonces = {};
  for (const [i, type] of TYPES_RM.entries()) {
    const lu = lire(recap + i, (t) => t.match(/^(TCD|TS|TK|TAPIS) (\d{1,2}) (\d{1,2})$/i), `Récapitulatif illisible (${type})`);
    annonces[type] = Number(lu[2]);
    if (lu[1].toUpperCase() !== type || Number(lu[3]) !== compteurs.pistes[COULEURS[i]]) {
      throw new Error(`Compteurs incohérents avec les coches (${type} / ${COULEURS[i]})`);
    }
  }

  const rm = compteurs.remontees;
  // Les bulletins des 28 et 29 décembre comptent un TK sous TCD.
  // N'accepter que ce transfert précis, à total constant, dans la grille courte.
  const transfert = remontees['rm-tcd4-pelevos']?.methode === 'absent'
    && annonces.TCD === rm.TCD + 1 && annonces.TK === rm.TK - 1;
  if (annonces.TS !== rm.TS || annonces.TAPIS !== rm.TAPIS ||
      (!transfert && (annonces.TCD !== rm.TCD || annonces.TK !== rm.TK))) {
    throw new Error('Compteurs incohérents avec les coches des remontées');
  }
  const [bas, haut] = neige.slice(1).map(Number);
  const compter = (items) => Object.values(items).filter((i) => i.etat === 'ouverte').length;
  return {
    date_bulletin,
    neige: { min_cm: Math.min(bas, haut), max_cm: Math.max(bas, haut) },
    pistes, remontees,
    avertissements: transfert ? ['Répartition TK/TCD différente du récapitulatif, total vérifié.'] : [],
    resume: {
      pistes_ouvertes: compter(pistes), pistes_total: reference.pistes.length,
      remontees_ouvertes: compter(remontees), remontees_total: reference.remontees.length,
    },
  };
}
