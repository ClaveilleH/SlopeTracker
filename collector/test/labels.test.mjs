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
    off: { 'piste-ouverte': 10, 'rm-ouverte': 8, 'piste-fermee': 5, 'rm-fermee': 5 },
    measure, obstacles: [],
  });
  const ouvertes = Object.entries(bulletin.pistes).filter(([, v]) => v.etat === 'ouverte').map(([k]) => k);
  assert.equal(ouvertes.length, 13);
  for (const id of ouvertes) assert.ok(res.some((r) => r.id === id && r.group === 'piste-ouverte'), 'libellé manquant : ' + id);
});

test('piste ouverte au tracé plus court que son nom : repli en texte droit', () => {
  const res = AuronLabels.placer([{ id: 'x', group: 'piste-ouverte', points: [[0, 0], [20, 10], [30, 40]], text: 'Un nom très très long', couleur: 'noire' }],
    { fs: { 'piste-ouverte': 19 }, off: { 'piste-ouverte': 10 }, measure, obstacles: [] });
  assert.equal(res.length, 1);
  assert.ok(res[0].droit);
});
