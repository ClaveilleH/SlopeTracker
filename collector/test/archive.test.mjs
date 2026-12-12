import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { purgerArchive } from '../archive.mjs';

test('purgerArchive ne garde que les images du jour et tous les JSON', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-'));
  const fichiers = [
    '2026-12-11.png', '2026-12-11.svg', '2026-12-11-carte.png', '2026-12-11.json', '.discord-2026-12-11.sent',
    '2026-12-12.png', '2026-12-12.svg', '2026-12-12-carte.png', '2026-12-12.json', '.discord-2026-12-12.sent',
    'autre.txt',
  ];
  for (const f of fichiers) fs.writeFileSync(path.join(d, f), 'x');

  const supprimes = purgerArchive(d, '2026-12-12');

  assert.deepEqual(supprimes.sort(), ['.discord-2026-12-11.sent', '2026-12-11-carte.png', '2026-12-11.png', '2026-12-11.svg']);
  assert.deepEqual(fs.readdirSync(d).sort(), [
    '.discord-2026-12-12.sent', '2026-12-11.json', '2026-12-12-carte.png', '2026-12-12.json',
    '2026-12-12.png', '2026-12-12.svg', 'autre.txt',
  ]);
  fs.rmSync(d, { recursive: true, force: true });
});

test('purgerArchive sans dossier ne plante pas', () => {
  assert.deepEqual(purgerArchive('/chemin/inexistant/archive', '2026-12-12'), []);
});
