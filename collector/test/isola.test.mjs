import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import jpeg from 'jpeg-js';
import { collecterIsola, trouverImageBulletin } from '../collect-isola.mjs';

const PAGE = 'https://isola2000.com/bulletin-pistes/';
const IMAGE = 'https://isola2000.com/wp-content/uploads/2026/12/12-12-26.jpg';
const HTML = `<img src="/logo.jpg"><main id="contenu"><div class="acf-titre"><h1>Bulletin des pistes</h1></div>
  <div class="acf-texte"><p><img src="${IMAGE}" srcset="/mini.jpg 320w"></p></div></main>`;
const JOUR = () => new Date('2026-12-11T23:30:00Z'); // Le 12 à Paris.
const LIVE = JSON.stringify({ date_bulletin: '2026-12-12', exemple: false, recupere_le: '2026-12-12T06:30:00.000Z' });
const exemple = JSON.parse(fs.readFileSync(new URL('../../site/data/isola-2000/bulletin.exemple.json', import.meta.url), 'utf8'));

function dossierTemporaire(t) {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'slopetracker-isola-'));
  t.after(() => fs.rmSync(dossier, { recursive: true, force: true }));
  return dossier;
}

function source(image) {
  return async (url) => {
    assert.ok(url === PAGE || url === IMAGE);
    return new Response(url === PAGE ? HTML : image);
  };
}

test('repère le JPEG original dans le bulletin officiel', () => {
  assert.equal(trouverImageBulletin(HTML), IMAGE);
  assert.throws(() => trouverImageBulletin(HTML.replace(IMAGE, '/logo.png')), /Adresse inattendue/);
  assert.throws(() => trouverImageBulletin(HTML.replace('Bulletin des pistes', 'Présentation')), /introuvable/);
});

test('l’exemple identifie toutes les lignes du bulletin et reproduit les compteurs', () => {
  const reference = JSON.parse(fs.readFileSync(new URL('../../site/data/isola-2000/reference.json', import.meta.url), 'utf8'));
  assert.equal(exemple.exemple, true);
  assert.deepEqual(exemple.neige, { min_cm: 40, max_cm: 60 });
  for (const [type, total, ouvertes] of [['pistes', 45, 18], ['remontees', 18, 7]]) {
    const etats = Object.values(exemple[type]).map((i) => i.etat);
    assert.equal(etats.length, total);
    assert.equal(etats.filter((etat) => etat === 'ouverte').length, ouvertes);
    assert.deepEqual(Object.keys(exemple[type]), reference[type].map((i) => i.id));
  }
});

test('les tentatives Isola conservent le JSON en cas d’erreur réseau ou de JPEG illisible', async (t) => {
  const dossier = dossierTemporaire(t);
  const fichier = path.join(dossier, 'bulletin.json');
  fs.writeFileSync(fichier, LIVE);
  await assert.rejects(collecterIsola({ dossier, fetcher: async () => { throw new Error('Connexion interrompue'); } }), /Connexion interrompue/);
  assert.equal(fs.readFileSync(fichier, 'utf8'), LIVE);
  await assert.rejects(collecterIsola({ dossier, fetcher: source('Image incomplète') }));
  assert.equal(fs.readFileSync(fichier, 'utf8'), LIVE);
  const resultat = await collecterIsola({
    dossier, horloge: JOUR, ignorerSiAJour: true, fetcher: () => { assert.fail('Le bulletin du jour est déjà collecté'); },
  });
  assert.equal(resultat.code, 0);
});

const imageTest = process.env.ISOLA_TEST_IMAGE;
test('rejoue le JPEG officiel du 12 décembre et refuse un bulletin périmé, une ligne manquante ou un compteur incohérent', { skip: !imageTest }, async (t) => {
  const dossier = dossierTemporaire(t);
  const fichier = path.join(dossier, 'bulletin.json');
  const image = fs.readFileSync(imageTest);
  const options = { dossier, horloge: JOUR, fetcher: source(image) };
  const resultat = await collecterIsola(options);
  assert.equal(resultat.code, 0);
  const original = fs.readFileSync(fichier, 'utf8');
  const bulletin = JSON.parse(original);
  for (const champ of ['date_bulletin', 'neige', 'resume', 'pistes', 'remontees']) {
    assert.deepEqual(bulletin[champ], exemple[champ]);
  }
  assert.equal(bulletin.exemple, false);

  const demain = () => new Date('2026-12-12T23:30:00Z');
  assert.equal((await collecterIsola({ ...options, horloge: demain, ignorerSiAJour: true })).code, 2);
  assert.equal(fs.readFileSync(fichier, 'utf8'), original);

  const sansZone = ([x0, y0, x1, y1]) => {
    const pixels = jpeg.decode(image);
    const gauche = Math.round(x0 * pixels.width / 990), droite = Math.round(x1 * pixels.width / 990);
    const haut = Math.round(y0 * pixels.height / 1400), bas = Math.round(y1 * pixels.height / 1400);
    for (let y = haut; y < bas; y++) pixels.data.fill(255, 4 * (y * pixels.width + gauche), 4 * (y * pixels.width + droite));
    return jpeg.encode(pixels, 95).data;
  };
  const sansLouveteau = sansZone([73, 263, 247, 278]);
  await assert.rejects(collecterIsola({ ...options, fetcher: source(sansLouveteau) }), /Ligne « Louveteau » illisible/);
  const sansCocheChapelle = sansZone([276, 309, 298, 323]);
  await assert.rejects(collecterIsola({ ...options, fetcher: source(sansCocheChapelle) }), /Compteurs incohérents/);
  assert.equal(fs.readFileSync(fichier, 'utf8'), original);
});

// Depuis le 18/12/2026 : bulletin publié en PNG, récapitulatif déplacé, lignes « découverte » surlignées.
test('bulletin PNG du 19 décembre : ouvertures conformes au récapitulatif', async () => {
  const { parseBulletinIsola } = await import('../parse-isola.mjs');
  const reference = JSON.parse(fs.readFileSync(new URL('../../site/data/isola-2000/reference.json', import.meta.url), 'utf8'));
  const b = parseBulletinIsola(fs.readFileSync(new URL('./fixtures/isola-2026-12-19.png', import.meta.url)), reference);
  assert.equal(b.date_bulletin, '2026-12-19');
  assert.deepEqual(b.neige, { min_cm: 60, max_cm: 80 });
  assert.deepEqual(b.avalanche, { niveau: 3, libelle: 'marqué' });
  assert.deepEqual(b.resume, { pistes_ouvertes: 28, pistes_total: 45, remontees_ouvertes: 12, remontees_total: 18 });
  const ouvertes = (o) => Object.entries(o).filter(([, v]) => v.etat === 'ouverte').map(([k]) => k).sort();
  assert.deepEqual(ouvertes(b.remontees), ['rm-tapis-front-de-neige', 'rm-tcd8-mercantour', 'rm-tk-belvedere', 'rm-tk-chastillon',
    'rm-tk-front-de-neige', 'rm-tk-plateau', 'rm-tk-roubines', 'rm-tk-saint-sauveur', 'rm-tsd6-combe-grosse', 'rm-tsd6-valette',
    'rm-tsf2-merlier', 'rm-tsf4-marmottes']);
  for (const id of ['petit-parc', 'le-lac', 'colonel-cuggia', 'blanchon', 'bartavelle', 'lou-mesclun']) assert.equal(b.pistes[id].etat, 'fermee', id);
});

test('accepte une image PNG du bulletin', () => {
  const png = 'https://isola2000.com/wp-content/uploads/2026/12/19-12-26-bulletin-2.png';
  assert.equal(trouverImageBulletin(HTML.replace(IMAGE, png)), png);
});

// 20/12/2026 : « TCD4 PELEVOS » a disparu du tableau ; le récapitulatif annonce 2 TCD (1 cochée) et 5 TK (6 cochés).
test('bulletin du 20 décembre : remontée absente déduite du récapitulatif, contradictions signalées', async () => {
  const { parseBulletinIsola } = await import('../parse-isola.mjs');
  const reference = JSON.parse(fs.readFileSync(new URL('../../site/data/isola-2000/reference.json', import.meta.url), 'utf8'));
  const b = parseBulletinIsola(fs.readFileSync(new URL('./fixtures/isola-2026-12-20.jpg', import.meta.url)), reference);
  assert.equal(b.date_bulletin, '2026-12-20');
  assert.deepEqual(b.avalanche, { niveau: 3, libelle: 'marqué' });
  assert.deepEqual(b.remontees['rm-tcd4-pelevos'], { etat: 'ouverte', methode: 'recapitulatif' });
  assert.equal(b.remontees['rm-tk-les-parcs'].etat, 'fermee');
  assert.equal(b.remontees['rm-tk-plateau'].etat, 'ouverte');
  assert.deepEqual(b.avertissements, ['TCD4 Pélevos absente du bulletin', 'Récapitulatif : 5 TK annoncée(s), 6 cochée(s)']);
  assert.deepEqual(b.resume, { pistes_ouvertes: 28, pistes_total: 45, remontees_ouvertes: 13, remontees_total: 18 });
});
