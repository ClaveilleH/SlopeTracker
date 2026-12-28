import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lireArchive, publierAuron } from '../collect.mjs';
import { lireDate, recuperer } from '../bulletin.mjs';

const svg = fs.readFileSync(new URL('../../shared/exemple-bulletin-2026-12-12.svg', import.meta.url), 'utf8');
const png = fs.readFileSync(new URL('fixtures/exemple-2026-12-12.png', import.meta.url));

test('date compacte, accents, jour de semaine et calendrier', () => {
  assert.equal(lireDate('Mardi29décembre2026').date_bulletin, '2026-12-29');
  assert.equal(lireDate('Lundi29décembre2026'), null);
  assert.equal(lireDate('Dimanche 31 Février 2027'), null);
});

test('Auron : espaces Calaméo absents, minuit à Paris, refus sans écraser les données et archives', (t) => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'auron-'));
  t.after(() => fs.rmSync(dossier, { recursive: true, force: true }));
  const compact = svg.replace(/(<text [^>]+>)([^<]+)/g, (_, tag, texte) => tag + texte.replace(/\s/g, ''));
  const options = { dossier, png, svg: compact, maintenant: new Date('2026-12-11T23:30Z') };
  assert.equal(publierAuron(options), 0);
  const lire = (f) => fs.readFileSync(path.join(dossier, f), 'utf8');
  const original = lire('bulletin.json');
  const b = JSON.parse(original);
  assert.equal(b.date_bulletin, '2026-12-12');
  assert.equal(b.secteurs.Lieuson, 'ferme');
  assert.equal(b.resume.pistes_ouvertes, 13);
  assert.equal(b.resume.pistes_total, 45);
  assert.equal(b.neige.max_cm, 50);
  assert.throws(() => publierAuron({ ...options, exemple: true }), /bulletin réel/);
  assert.equal(publierAuron({ ...options, maintenant: new Date('2026-12-12T23:05Z') }), 2);
  assert.equal(publierAuron({ ...options, svg: svg.replace('Samedi', 'XXX') }), 4);
  assert.equal(publierAuron({ ...options, svg: svg.replace('>9</text>', '>10</text>') }), 3);
  assert.equal(publierAuron({ ...options, maintenant: new Date('2026-12-11T19:00Z') }), 5);
  assert.equal(JSON.parse(lire('bulletin-demain.json')).date_bulletin, '2026-12-12');
  assert.equal(lire('bulletin.json'), original);
  assert.equal(lire('archive/2026-12-12.json'), original);
  assert.equal(lire('archive/2026-12-12.svg'), compact);
});

test('abandon après trois échecs réseau', async () => {
  let essais = 0;
  await assert.rejects(recuperer(() => { essais++; throw new Error('panne'); }, [0, 0]), /panne/);
  assert.equal(essais, 3);
});

test('Auron : le SVG archivé doit être daté du jour et passer les contrôles de publication', async (t) => {
  const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'auron-archive-'));
  t.after(() => fs.rmSync(dossier, { recursive: true, force: true }));
  const base = 'https://exemple.fr/data/archive';
  const doc = await lireArchive(base, '2026-12-12', async (url) => {
    assert.equal(url, base + '/2026-12-12.svg');
    return new Response(svg);
  });
  const options = { ...doc, dossier, png };
  assert.equal(publierAuron({ ...options, maintenant: new Date('2026-12-13T04:00Z') }), 2);
  assert.equal(fs.existsSync(path.join(dossier, 'bulletin.json')), false);
  assert.equal(publierAuron({ ...options, maintenant: new Date('2026-12-12T20:00Z') }), 0);
  const b = JSON.parse(fs.readFileSync(path.join(dossier, 'bulletin.json')));
  assert.deepEqual(b.source, doc.source);
  assert.equal(b.exemple, false);
  assert.equal(fs.existsSync(path.join(dossier, 'archive/2026-12-12.svg')), false);
  await assert.rejects(lireArchive(base, '2026-12-12', async () => new Response('<html>')), /illisible/);
});
