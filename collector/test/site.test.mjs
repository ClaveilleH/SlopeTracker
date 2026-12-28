import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const { chargerBulletin } = createRequire(import.meta.url)('../../site/bulletin.js');
const lireJson = (f) => JSON.parse(fs.readFileSync(new URL('../../site/data/' + f, import.meta.url), 'utf8'));
const ref = lireJson('reference.json');
const exemple = lireJson('bulletin.exemple.json');
const jour = '2026-12-28';
const bulletin = { ...exemple, date_bulletin: jour, exemple: false };
const panne = async () => { throw new Error('Hors connexion'); };

test('cache des bulletins par station : une erreur, une date future ou une régression ne remplacent pas la dernière lecture', async () => {
  const memoire = new Map();
  const stockage = () => ({ getItem: (k) => memoire.get(k), setItem: (k, v) => memoire.set(k, v) });
  const options = { station: 'auron', ref, jour, stockage };
  assert.deepEqual(await chargerBulletin({ ...options, lire: async () => bulletin }), { b: bulletin });
  const invalides = [null, { ...bulletin, date_bulletin: '2026-12-29' }, { ...bulletin, date_bulletin: '2026-12-27' },
    { ...bulletin, exemple: true }, { ...bulletin, date_bulletin: null }, { ...bulletin, pistes: {} },
    { ...bulletin, recupere_le: '2026-12-11T19:00Z' }, { ...bulletin, neige: null }];
  for (const invalide of invalides) {
    assert.deepEqual(await chargerBulletin({ ...options, lire: async () => invalide }), { b: bulletin, sauvegarde: true });
  }
  assert.deepEqual(await chargerBulletin({ ...options, lire: panne }), { b: bulletin, sauvegarde: true });
  const autre = await chargerBulletin({ ...options, station: 'isola-2000', lire: panne });
  assert.equal(autre.b, null);
  const demain = { ...bulletin, date_bulletin: '2026-12-29' };
  await chargerBulletin({ ...options, jour: demain.date_bulletin, lire: async () => demain });
  assert.deepEqual((await chargerBulletin({ ...options, jour: demain.date_bulletin, lire: panne })).b, demain);
});

test('sans stockage ni bulletin, aucun exemple ne remplace les ouvertures du jour', async () => {
  const options = { station: 'auron', ref, jour, stockage: () => { throw new Error('Stockage bloqué'); } };
  assert.deepEqual(await chargerBulletin({ ...options, lire: async () => bulletin }), { b: bulletin });
  const lire = async (f) => f === 'bulletin.json' ? panne() : exemple;
  assert.deepEqual(await chargerBulletin({ ...options, lire }), { b: null });
  assert.deepEqual(await chargerBulletin({ ...options, lire: async () => ({ ...bulletin, exemple: true }) }), { b: null });
  assert.deepEqual(await chargerBulletin({ ...options, lire, demo: true }), { b: exemple, exemple: true });
});

test('Isola : identifiants et coordonnées du plan, aucun doublon de tracé', () => {
  const { pistes, remontees } = lireJson('isola-2000/reference.json');
  const { traces, width, height } = lireJson('isola-2000/traces.json');
  const attendus = new Set([...pistes, ...remontees].map((p) => p.id));
  for (const { id, points } of traces) {
    assert.ok(attendus.delete(id), id);
    assert.ok(points.length >= 2, id);
    for (const [x, y] of points) assert.ok(x >= 0 && x <= width && y >= 0 && y <= height, id);
  }
  assert.deepEqual([...attendus], ['acces-chalets-merc']);
});
