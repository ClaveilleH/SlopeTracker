import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';

const SCRIPT = new URL('../discord.mjs', import.meta.url).pathname;
const EXEMPLE = new URL('../../site/data/bulletin.exemple.json', import.meta.url).pathname;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ROLE = '123456789012345678';

function outDir({ image = true } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'auron-discord-'));
  fs.copyFileSync(EXEMPLE, path.join(d, 'bulletin.json'));
  if (image) fs.writeFileSync(path.join(d, 'carte-du-jour.png'), PNG);
  return d;
}

// Faux webhook : enregistre les requêtes, réponses scriptées (défaut 204).
async function fakeServer(responses = []) {
  const reqs = [];
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const r = new Request('http://x/', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body });
    const form = await r.formData();
    reqs.push({ url: req.url, form });
    const resp = responses.shift() || { status: 204 };
    res.writeHead(resp.status, { 'content-type': 'application/json' });
    res.end(resp.body ? JSON.stringify(resp.body) : '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { reqs, url: `http://127.0.0.1:${server.address().port}/api/webhooks/1/SECRET-TOKEN`, close: () => server.close() };
}

function run(args, env) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SCRIPT, ...args], { env: { PATH: process.env.PATH, ...env } }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
}

test('envoi multipart : payload_json, fichier, mention du rôle, anti-doublon, --force', async () => {
  const srv = await fakeServer(); const dir = outDir();
  const env = { AURON_OUT_DIR: dir, AURON_DISCORD_WEBHOOK: srv.url, AURON_DISCORD_ROLE_ID: ROLE, AURON_SITE_URL: 'https://auron.example.org' };
  const r1 = await run([], env);
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(srv.reqs.length, 1);
  const form = srv.reqs[0].form;
  const payload = JSON.parse(form.get('payload_json'));
  assert.ok(payload.content.startsWith(`<@&${ROLE}> `));
  assert.match(payload.content, /samedi 12 décembre 2026/);
  assert.match(payload.content, /13\/\d+ pistes, 8\/\d+ remontées ouvertes, neige 40–50 cm/);
  assert.match(payload.content, /Secteur fermé : Lieuson/);
  assert.deepEqual(payload.allowed_mentions.roles, [ROLE]);
  assert.deepEqual(payload.allowed_mentions.parse, []);
  assert.equal(payload.embeds[0].image.url, 'attachment://carte-du-jour.png');
  assert.equal(payload.embeds[0].url, 'https://auron.example.org');
  const file = form.get('files[0]');
  assert.equal(file.name, 'carte-du-jour.png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PNG);
  assert.ok(fs.existsSync(path.join(dir, 'archive', '.discord-2026-12-12.sent')));
  assert.ok(!r1.stdout.includes('SECRET-TOKEN') && !r1.stderr.includes('SECRET-TOKEN'));

  const r2 = await run([], env);
  assert.equal(r2.code, 0); assert.equal(srv.reqs.length, 1, 'pas de doublon');
  assert.match(r2.stdout, /déjà envoyé/);
  const r3 = await run(['--force'], env);
  assert.equal(r3.code, 0); assert.equal(srv.reqs.length, 2, '--force renvoie');
  srv.close();
});

test('--dry-run : rien envoyé, pas d\'état, URL jamais affichée', async () => {
  const srv = await fakeServer(); const dir = outDir();
  const r = await run(['--dry-run'], { AURON_OUT_DIR: dir, AURON_DISCORD_WEBHOOK: srv.url, AURON_DISCORD_ROLE_ID: ROLE });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(srv.reqs.length, 0);
  assert.match(r.stdout, /"allowed_mentions"/);
  assert.ok(!r.stdout.includes('SECRET-TOKEN') && !r.stdout.includes(srv.url));
  assert.ok(!fs.existsSync(path.join(dir, 'archive', '.discord-2026-12-12.sent')));
  srv.close();
});

test('429 : une nouvelle tentative après retry_after, puis succès', async () => {
  const srv = await fakeServer([{ status: 429, body: { retry_after: 0.05 } }]); const dir = outDir();
  const r = await run([], { AURON_OUT_DIR: dir, AURON_DISCORD_WEBHOOK: srv.url, AURON_DISCORD_ROLE_ID: ROLE });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(srv.reqs.length, 2);
  assert.ok(srv.reqs[1].form.get('files[0]'));
  srv.close();
});

test('429 persistant : échec, code 1, pas d\'état, URL masquée', async () => {
  const srv = await fakeServer([{ status: 429, body: { retry_after: 0.01 } }, { status: 429, body: { retry_after: 0.01 } }]); const dir = outDir();
  const r = await run([], { AURON_OUT_DIR: dir, AURON_DISCORD_WEBHOOK: srv.url });
  assert.equal(r.code, 1);
  assert.equal(srv.reqs.length, 2);
  assert.ok(!fs.existsSync(path.join(dir, 'archive', '.discord-2026-12-12.sent')));
  assert.ok(!(r.stdout + r.stderr).includes('SECRET-TOKEN'));
  srv.close();
});

test('erreur HTTP 500 : code 1', async () => {
  const srv = await fakeServer([{ status: 500, body: { message: 'boom' } }]);
  const r = await run([], { AURON_OUT_DIR: outDir(), AURON_DISCORD_WEBHOOK: srv.url });
  assert.equal(r.code, 1); assert.match(r.stderr, /HTTP 500/);
  srv.close();
});

test('image absente : texte seul avec avertissement', async () => {
  const srv = await fakeServer();
  const r = await run([], { AURON_OUT_DIR: outDir({ image: false }), AURON_DISCORD_WEBHOOK: srv.url, AURON_DISCORD_ROLE_ID: ROLE });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /absente/);
  const form = srv.reqs[0].form;
  assert.equal(form.get('files[0]'), null);
  assert.equal(JSON.parse(form.get('payload_json')).embeds, undefined);
  srv.close();
});

test('connexion refusée : code 1 sans fuite de l\'URL', async () => {
  const r = await run([], { AURON_OUT_DIR: outDir(), AURON_DISCORD_WEBHOOK: 'http://127.0.0.1:1/api/webhooks/1/SECRET-TOKEN' });
  assert.equal(r.code, 1);
  assert.ok(!(r.stdout + r.stderr).includes('SECRET-TOKEN'));
});
