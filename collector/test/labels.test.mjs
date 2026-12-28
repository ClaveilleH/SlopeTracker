import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AuronLabels = require('../../site/labels.js');
const here = (p) => new URL(p, import.meta.url);
const lire = (p) => JSON.parse(fs.readFileSync(here('../../site/data/' + p), 'utf8'));
const bulletin = lire('bulletin.exemple.json'), traces = lire('traces.json'), noms = lire('libelles-pistes.json');
const reference = JSON.parse(fs.readFileSync(here('../../shared/reference.json'), 'utf8'));

const titre = (s) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
// Mesure approchée (pas de canvas sous Node) : ~0,56 em par caractère, gras.
const measure = (t, g, fs) => t.length * fs * 0.56 * (g === 'piste-ouverte' ? 1.05 : 1) + (g.startsWith('rm') ? t.length * 0.06 * fs : 0);

function items() {
  const pts = {};
  for (const t of traces.traces || traces) pts[t.id] = t.points || [];
  const mkItems = (liste, kind, etats) => liste.filter((i) => (pts[i.id] || []).length >= 2).map((i) => {
    const ouv = etats?.[i.id]?.etat === 'ouverte';
    return { id: i.id, group: (kind === 'rm' ? 'rm' : 'piste') + (ouv ? '-ouverte' : '-fermee'), points: pts[i.id],
      text: noms[i.id] || titre(i.nom), couleur: kind === 'rm' ? 'rm' : i.couleur };
  });
  return [...mkItems(reference.pistes, 'piste', bulletin.pistes), ...mkItems(reference.remontees, 'rm', bulletin.remontees)];
}

test('toutes les pistes ouvertes du bulletin reçoivent un libellé', () => {
  const res = AuronLabels.placer(items(), {
    fs: { 'piste-ouverte': 19, 'rm-ouverte': 14, 'piste-fermee': 13, 'rm-fermee': 11.5 },
    measure,
  });
  const ouvertes = Object.entries(bulletin.pistes).filter(([, v]) => v.etat === 'ouverte').map(([k]) => k);
  assert.equal(ouvertes.length, 13);
  for (const id of ouvertes) assert.ok(res.some((r) => r.id === id && r.group === 'piste-ouverte'), 'libellé manquant : ' + id);
});

test('piste ouverte au tracé plus court que son nom : repli en texte droit', () => {
  const res = AuronLabels.placer([{ id: 'x', group: 'piste-ouverte', points: [[0, 0], [20, 10], [30, 40]], text: 'Un nom très très long', couleur: 'noire' }],
    { fs: { 'piste-ouverte': 19 }, measure });
  assert.equal(res.length, 1);
  assert.ok(res[0].droit);
  assert.equal(res[0].text, 'Un nom très très long');
});

const ligne = (y) => [[0, y], [180, y]];
const piste = { id: 'a', group: 'piste-ouverte', text: 'Les Nabines', points: ligne(28), rayon: 3 };
const options = { fs: { 'piste-ouverte': 12, 'rm-ouverte': 10 }, largeur: 180, hauteur: 56, measure };

test('une remontée sans libellé impose de changer de côté, même sur un segment long', () => {
  const obstacle = { id: 'b', group: 'rm-ouverte', points: ligne(12), rayon: 4 };
  const [nom] = AuronLabels.placer([piste, obstacle], options);
  assert.ok(nom.y > 28 + piste.rayon + nom.fs / 2);
  const [inverse] = AuronLabels.placer([piste, { ...obstacle, points: ligne(44) }], options);
  assert.ok(inverse.y < 28 - piste.rayon - inverse.fs / 2);
});

test('dans un couloir trop étroit, le nom réapparaît avec le zoom sans couper les traits', () => {
  const obstacle = { id: 'b', group: 'rm-ouverte', segments: [ligne(12), ligne(44)], rayon: 4 };
  assert.deepEqual(AuronLabels.placer([piste, obstacle], options), []);
  const [nom] = AuronLabels.placer([{ ...piste, rayon: 1.5 }, { ...obstacle, rayon: 2 }],
    { ...options, fs: { 'piste-ouverte': 6, 'rm-ouverte': 5 } });
  assert.equal(nom.text, piste.text);
  assert.ok(Math.abs(nom.y - 28) > 1.5 + nom.fs / 2);
  assert.ok(Math.abs(nom.y - 28) < 16 - 2 - nom.fs / 2);
});

test('deux noms occupent des côtés distincts et le troisième attend une place libre', () => {
  const res = AuronLabels.placer([piste, { ...piste, id: 'b' }, { ...piste, id: 'c' }], { ...options, largeur: 100 });
  assert.equal(res.length, 2);
  assert.ok((res[0].y - 28) * (res[1].y - 28) < 0);
});

test('un tronçon dégagé peut porter le nom quand le premier est encombré', () => {
  const obstacle = { id: 'b', group: 'rm-ouverte', segments: [ligne(12), ligne(44)], rayon: 4 };
  const res = AuronLabels.placer([{ ...piste, segments: [ligne(28), ligne(90)] }, obstacle], { ...options, hauteur: 120 });
  assert.equal(res.length, 1);
  assert.ok(res[0].y > 60);
});
