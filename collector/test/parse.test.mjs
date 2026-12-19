import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseBulletin } from '../parse.mjs';

const here = (p) => new URL(p, import.meta.url);
const svg = fs.readFileSync(here('../../shared/exemple-bulletin-2026-12-12.svg'), 'utf8');
const png = fs.readFileSync(here('./fixtures/exemple-2026-12-12.png')); // rendu 2262x3200 du SVG
const reference = JSON.parse(fs.readFileSync(here('../../shared/reference.json'), 'utf8'));

const PISTES_OUVERTES = ['les-nabines', 'les-vallons', 'traversee-colombier', 'traversee-2000', 'baudric', 'ciavalet',
  'la-combe-des-abris', 'bouchiet', 'champ-roulon', 'la-baisse', 'les-courtils', 'butieres', 'riounet'];
const REMONTEES_OUVERTES = ['rm-teleriou', 'rm-las-donnas', 'rm-abris', 'rm-blainon', 'rm-nabines', 'rm-dome', 'rm-haute-plane', 'rm-butieres'];

const ouvertes = (o) => Object.entries(o).filter(([, v]) => v.etat === 'ouverte').map(([k]) => k);
const r = parseBulletin(svg, png, reference);

test('date, neige, secteurs', () => {
  assert.equal(r.date_bulletin, '2026-12-12');
  assert.equal(r.libelle_date, 'Samedi 12 Décembre 2026');
  assert.deepEqual(r.neige, { min_cm: 40, max_cm: 50 });
  assert.deepEqual(r.avalanche, { niveau: 1, libelle: 'faible' });
  assert.deepEqual(r.secteurs, { 'Las Donnas': 'ouvert', 'Sauma Longue': 'ouvert', Demandols: 'ouvert', Lieuson: 'ferme' });
});

test('pistes ouvertes = vérité terrain, aucune inconnue', () => {
  assert.deepEqual(ouvertes(r.pistes).sort(), [...PISTES_OUVERTES].sort());
  assert.equal(Object.keys(r.pistes).length, reference.pistes.length);
  assert.ok(Object.values(r.pistes).every((p) => p.etat !== 'inconnu'));
});

test('remontées ouvertes = vérité terrain, horaires lus', () => {
  assert.deepEqual(ouvertes(r.remontees).sort(), [...REMONTEES_OUVERTES].sort());
  assert.equal(Object.keys(r.remontees).length, reference.remontees.length);
  assert.ok(Object.values(r.remontees).every((p) => p.etat !== 'inconnu'));
  assert.equal(r.remontees['rm-teleriou'].horaires, '8h30-17h30');
  assert.equal(r.remontees['rm-ubac'].horaires, '10h30-11h30 /14h30-15h45');
  assert.equal(r.remontees['rm-tapis'].horaires, null);
});

test('totaux = récapitulatif du bulletin, sans avertissement', () => {
  assert.deepEqual(r.resume, { pistes_ouvertes: 13, remontees_ouvertes: 8 });
  assert.deepEqual(r.avertissements, []);
});

test('secteur Lieuson : tout fermé (secteur-ferme)', () => {
  for (const p of reference.pistes.filter((x) => x.secteur === 'Lieuson')) {
    assert.deepEqual(r.pistes[p.id], { etat: 'fermee', methode: 'secteur-ferme' }, p.id);
  }
  for (const l of reference.remontees.filter((x) => x.secteur === 'Lieuson')) {
    assert.equal(r.remontees[l.id].methode, 'secteur-ferme', l.id);
  }
});

test('méthodes : pistes lues par pixels quand la coche n\'est pas dans le texte', () => {
  assert.equal(r.pistes['les-nabines'].methode, 'texte');
  for (const id of ['champ-roulon', 'la-baisse', 'les-courtils', 'baudric', 'traversee-2000']) assert.equal(r.pistes[id].methode, 'pixels', id);
  assert.equal(r.remontees['rm-haute-plane'].methode, 'pixels');
});

test('ligne sans aucun texte : retrouvée par interpolation + pixels', () => {
  // on retire tout le texte de « LES VALLONS » (nom, lettre, coche)
  const stripped = svg.replace(/<text[^>]*matrix\([^)]* 3(?:3[6-9]|4[0-2])\.\d+\)[^>]*>[\s\S]*?<\/text>/g,
    (m) => (/transform="matrix\([^)]* (41\.29|60\.45|248\.46) 3/.test(m) ? '' : m));
  assert.ok(stripped.length < svg.length);
  const r2 = parseBulletin(stripped, png, reference);
  assert.deepEqual(r2.pistes['les-vallons'], { etat: 'ouverte', methode: 'pixels' });
  assert.deepEqual(ouvertes(r2.pistes).sort(), [...PISTES_OUVERTES].sort());
});

test('totaux incohérents => avertissement', () => {
  const bad = svg.replace(/(>)9(<\/text>)/, '$110$2');
  const r3 = parseBulletin(bad, png, reference);
  assert.ok(r3.avertissements.some((w) => w.startsWith('Récapitulatif')), r3.avertissements.join('|'));
});

// Bulletin du 19/12/2026 : Calaméo ne met plus d'espaces dans le texte (décalages dx à la place)
// et la gouttière entre les tableaux de Las Donnas contient une bande bordée de traits noirs.
test('bulletin 2026-12-19 : espaces rétablis depuis dx, pas de faux tampon FERME', () => {
  const svg19 = fs.readFileSync(here('../../shared/exemple-bulletin-2026-12-19.svg'), 'utf8');
  const png19 = fs.readFileSync(here('./fixtures/exemple-2026-12-19.png'));
  const r19 = parseBulletin(svg19, png19, reference);
  assert.equal(r19.date_bulletin, '2026-12-19');
  assert.equal(r19.libelle_date, 'Samedi 19 Décembre 2026');
  assert.deepEqual(r19.neige, { min_cm: 50, max_cm: 80 });
  assert.deepEqual(r19.avalanche, { niveau: 3, libelle: 'marqué' });
  assert.deepEqual(r19.secteurs, { 'Las Donnas': 'ouvert', 'Sauma Longue': 'ouvert', Demandols: 'ouvert', Lieuson: 'ouvert' });
  assert.deepEqual(r19.resume, { pistes_ouvertes: 26, remontees_ouvertes: 15 });
  assert.deepEqual(r19.avertissements, []);
  assert.equal(r19.pistes.riou.etat, 'fermee');
  assert.equal(r19.remontees['rm-colombier'].etat, 'fermee');
});

test('tarifs 2026-12-12 : cellules lues dans l\'image (OCR), OFFERT fusionné sur les deux colonnes', () => {
  assert.deepEqual(r.tarifs, {
    journee: {
      normal: { libelle: 'DF 20 %', adulte: 35.2, ados: 29.6, enfant: 'OFFERT' },
      decouverte: { libelle: 'F.DECOUVERTE', adulte: 30.8, ados: 23.6, enfant: 'OFFERT' },
    },
    demi_journee: {
      normal: { libelle: 'DF 20 %', adulte: 28.2, ados: 23.7, enfant: 'OFFERT' },
      decouverte: { libelle: 'F.DECOUVERTE', adulte: 24.6, ados: 18.9, enfant: 'OFFERT' },
    },
  });
});

test('tarifs 2026-12-19 : découverte commun adultes + ados, demi-journée enfant lue par OCR', () => {
  const r19 = parseBulletin(fs.readFileSync(here('../../shared/exemple-bulletin-2026-12-19.svg'), 'utf8'),
    fs.readFileSync(here('./fixtures/exemple-2026-12-19.png')), reference);
  assert.deepEqual(r19.tarifs, {
    journee: {
      normal: { libelle: 'NORMAL', adulte: 44, ados: 37, enfant: 33.7 },
      decouverte: { libelle: 'F.DECOUVERTE', adulte: 30.8, ados: 30.8, enfant: 23.6 },
    },
    demi_journee: {
      normal: { libelle: 'NORMAL', adulte: 35.2, ados: 29.6, enfant: 27 },
      decouverte: { libelle: 'F.DECOUVERTE', adulte: 24.6, ados: 24.6, enfant: 18.9 },
    },
  });
});

test('tarifs absents : null et avertissement, sans casser le reste', () => {
  const sans = svg.replace(/>TARIFS </, '>XXXX<');
  const r4 = parseBulletin(sans, png, reference);
  assert.equal(r4.tarifs, null);
  assert.ok(r4.avertissements.some((w) => w.startsWith('Tarifs')));
  assert.deepEqual(r4.resume, { pistes_ouvertes: 13, remontees_ouvertes: 8 });
});
