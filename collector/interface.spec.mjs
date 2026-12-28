// Exécuter avec npm run test:interface. Toutes les requêtes restent locales.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { jourParis } from './bulletin.mjs';

const site = new URL('../site/', import.meta.url);

test('cartes tactiles, filtres et reprise après une coupure', async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.AURON_CHROMIUM || undefined });
  t.after(() => browser.close());
  for (const [largeur, isola] of [[320, true], [390, false], [1440, true], [1024, false]]) {
    await t.test((isola ? 'Isola' : 'Auron') + ' ' + largeur + ' px', async () => {
      const mobile = largeur < 700;
      const page = await browser.newPage({ viewport: { width: largeur, height: 844 }, isMobile: mobile, hasTouch: mobile });
      page.setDefaultTimeout(5000);
      const erreurs = [];
      page.on('pageerror', (e) => erreurs.push(e.message));
      let disponible = false;
      await page.route('**/*', (route) => {
        const chemin = new URL(route.request().url()).pathname.slice(1) || 'index.html';
        if (chemin.endsWith('/bulletin.json')) {
          if (!disponible) return route.fulfill({ status: 503 });
          const exemple = JSON.parse(readFileSync(new URL(chemin.replace('bulletin.', 'bulletin.exemple.'), site)));
          return route.fulfill({ json: { ...exemple, exemple: false, date_bulletin: jourParis() } });
        }
        if (chemin.endsWith('bulletin-demain.json') || chemin.includes('archive/')) return route.fulfill({ status: 404 });
        return route.fulfill({ path: fileURLToPath(new URL(chemin, site)) });
      });
      const action = (selecteur) => mobile ? page.tap(selecteur) : page.click(selecteur);
      const dimensionsFond = () => page.locator('#plan').evaluate(async (img) => {
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
      });
      await page.goto('http://pistes.test/' + (isola ? '?station=isola-2000' : ''));
      await page.waitForSelector('#liste button');
      const relief = isola ? [2048, 1229] : [2056, 1619];
      assert.deepEqual(await dimensionsFond(), relief);
      assert.match(await page.textContent('#message'), /non confirmées/);
      assert.equal(await page.locator('#liste .ouverte').count(), 0);
      assert.equal(await page.isDisabled('#f-ouvertes'), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), largeur);
      await action('[data-type="piste"]');
      await page.fill('#recherche', isola ? 'louveteau' : 'traversee colombier');
      assert.equal(await page.locator('#liste button').count(), 1);
      await action('#liste button');
      await page.waitForSelector('#carte.zoome #svg .sel');
      disponible = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#alerte', { state: 'hidden' });
      assert.equal(await page.locator('#liste button[aria-pressed=true]').count(), 1);
      await action('#f-ouvertes');
      await action('#effacer');
      assert.equal(await page.locator('#liste button').count(), isola ? 18 : 13);
      const cadrage = () => page.locator('#scene').evaluate((scene) => scene.style.transform);
      const vue = await cadrage();
      await action('#b-fond');
      assert.match(await page.getAttribute('#plan', 'src'), /(?:plan\.jpg|isola\/plan\.webp)$/);
      assert.deepEqual(await dimensionsFond(), isola ? [2560, 1358] : [2048, 1448]);
      assert.equal(await cadrage(), vue);
      await action('#b-plein');
      await page.waitForSelector('dialog[open] #carte');
      await action('#b-plein');
      await action('#z-reset');
      await page.waitForSelector('#cadre-carte #carte:not(.zoome)');
      disponible = false;
      await page.reload();
      await page.waitForSelector('#liste button');
      assert.match(await page.textContent('#message'), /enregistré/);
      assert.match(await page.getAttribute('#plan', 'src'), /(?:plan\.jpg|isola\/plan\.webp)$/);
      await action('#b-fond');
      assert.deepEqual(await dimensionsFond(), relief);
      await page.goto(page.url() + (isola ? '&' : '?') + 'demo=1');
      await page.waitForSelector('#liste button');
      assert.match(await page.textContent('#message'), /Mode démo/);
      await action('#b-plein');
      const noms = (zoom) => page.locator('#fenetre').evaluate((carte, cible) => {
        const scene = document.getElementById('scene');
        const echelle = new DOMMatrix(getComputedStyle(scene).transform).a;
        const cadre = carte.getBoundingClientRect();
        carte.dispatchEvent(new WheelEvent('wheel', {
          clientX: cadre.x + cadre.width / 2, clientY: cadre.y + cadre.height / 2,
          deltaY: -Math.log(cible / echelle) / 0.0015, cancelable: true,
        }));
        return [...scene.querySelectorAll('.np:not(.np-halo)')].map((t) =>
          [t.textContent, t.getAttribute('transform'), t.style.fontSize]);
      }, zoom);
      const avant = await noms(0.76);
      assert.ok(avant.length > 0);
      assert.ok((await noms(1.15)).length > avant.length);
      // Même palier abordé dans le sens inverse, y compris au retour d'un pincement.
      assert.deepEqual(await noms(0.79), avant);
      assert.deepEqual(erreurs, []);
      await page.close();
    });
  }
});
