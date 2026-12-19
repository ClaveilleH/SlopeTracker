#!/usr/bin/env node
// Génère l'image du jour : fond simplifié + tracés + bulletin.json, pistes ouvertes en évidence.
// Usage : node render-carte.mjs [dossier-data]   (défaut : AURON_OUT_DIR ou ../site/data)
// Env   : AURON_CHROMIUM (chemin d'un Chromium, sinon celui de Playwright)
// Sorties : carte-du-jour.png et archive/AAAA-MM-JJ-carte.png dans le dossier data.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(HERE, '..', 'site');
const W = 2048, H = 1448;
const COUL = { verte: '#1fa24a', bleue: '#1a73e8', rouge: '#e02424', noire: '#111', autre: '#a15cf0' };
const FONT = 'system-ui,"DejaVu Sans",Arial,sans-serif';
// Script de la page de rendu : place les noms (mêmes règles que le site) et les écrit en <textPath>.
const NOMS_JS = `(() => {
  const D = __DONNEES__, NS = 'http://www.w3.org/2000/svg';
  const cv = document.createElement('canvas').getContext('2d');
  const POIDS = { 'piste-ouverte': '700 ', 'piste-fermee': '500 ', 'rm-ouverte': 'small-caps 600 ', 'rm-fermee': 'small-caps 600 ' };
  const mesurer = (t, g, fs) => { cv.font = POIDS[g] + fs + 'px ${FONT}'; return cv.measureText(t).width + (g.startsWith('rm') ? t.length * 0.06 * fs : 0); };
  const taille = (t) => ({ secteur: 21, lieu: 19, sommet: 17 }[t] || 0);
  const res = AuronLabels.placer(D.items, {
    fs: { 'piste-ouverte': 19, 'rm-ouverte': 14, 'piste-fermee': 13, 'rm-fermee': 11.5 },
    off: { 'piste-ouverte': 10, 'rm-ouverte': 8, 'piste-fermee': 5, 'rm-fermee': 5 },
    measure: mesurer, obstacles: AuronLabels.obstaclesTexte(D.libelles, taille),
  });
  const g = document.getElementById('noms'), defs = document.createElementNS(NS, 'defs');
  g.append(defs);
  const mk = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  for (const r of res) {
    if (!r.droit) defs.append(mk('path', { id: 'np-' + r.id, d: r.d, fill: 'none' }));
    for (const halo of [true, false]) {
      const t = mk('text', { class: 'np np-' + r.group + ' np-' + r.couleur + (halo ? ' np-halo' : ''), style: 'font-size:' + r.fs + 'px;stroke-width:' + (r.fs * 0.3) + 'px' });
      if (r.droit) {
        t.setAttribute('x', r.x); t.setAttribute('y', r.y + r.fs * 0.32);
        t.setAttribute('transform', 'rotate(' + r.angle + ' ' + r.x + ' ' + r.y + ')');
        t.textContent = r.text;
      } else {
        const tp = mk('textPath', { href: '#np-' + r.id, startOffset: '50%', dy: -r.off });
        tp.textContent = r.text; t.append(tp);
      }
      g.append(t);
    }
  }
  window.__nomsPlaces = res.length;
})();`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function libDate(b) {
  if (b.libelle_date) return b.libelle_date;
  const [y, m, d] = b.date_bulletin.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** Construit la page HTML/SVG de l'image du jour (fond en data-URL, aucun accès réseau). */
export function construireHtml({ bulletin, reference, traces, libelles, fondDataUrl, nomsPistes = {}, labelsJs = fs.readFileSync(path.join(SITE, 'labels.js'), 'utf8') }) {
  const pts = {};
  for (const t of traces.traces || traces) pts[t.id] = t.points || [];
  const items = [
    ...reference.pistes.map((p) => ({ ...p, kind: 'piste', e: bulletin.pistes?.[p.id] })),
    ...reference.remontees.map((r) => ({ ...r, kind: 'rm', e: bulletin.remontees?.[r.id] })),
  ].filter((i) => (pts[i.id] || []).length >= 2);
  const d = (i) => 'M' + pts[i.id].map((p) => p.join(' ')).join('L');
  const etat = (i) => i.e?.etat || 'inconnu';
  // remontée : câble + motif du type (mêmes familles que le site : cabines, pylônes, perches, pointillés)
  const motifRm = (chemin, type, coul, k, attr = '') => {
    const t = String(type || '').toUpperCase();
    const p = (w, extra = '') => `<path d="${chemin}" stroke="${coul}" stroke-width="${w * k}"${extra}${attr}/>`;
    if (t === 'TPH' || t.startsWith('TC')) return p(4.6) + p(11, ` style="stroke-linecap:butt" stroke-dasharray="${9 * k} 26"`);
    if (t.startsWith('TK')) return p(3) + p(13, ` style="stroke-linecap:butt" stroke-dasharray="${2.8 * k} 16"`);
    if (t.startsWith('TAPIS')) return p(4, ' stroke-dasharray="0.1 7"');
    return p(3.6) + p(9, ' stroke-dasharray="0 26"');
  };
  let fermees = '', pistes = '', rms = '';
  for (const i of items) {
    const ouv = etat(i) === 'ouverte';
    if (i.kind === 'piste') {
      if (ouv) pistes += `<path d="${d(i)}" stroke="#fff" stroke-width="12" stroke-opacity=".95"/><path d="${d(i)}" stroke="${COUL[i.couleur] || COUL.autre}" stroke-width="7"/>`;
      else fermees += `<path d="${d(i)}" stroke="#5d6874" stroke-width="2.6" stroke-opacity=".5"${etat(i) === 'inconnu' ? ' stroke-dasharray="4 6"' : ''}/>`;
    } else if (ouv) {
      rms += `<path d="${d(i)}" stroke="#fff" stroke-width="8" stroke-opacity=".85"/>` + motifRm(d(i), i.type, '#10161d', 1);
    } else fermees += motifRm(d(i), i.type, '#6b7682', 0.6, ' stroke-opacity=".55"');
  }
  const labs = (libelles.libelles || []).map((l) => {
    const y = l.alt ? l.y - 4 : l.y;
    const cls = 'l-' + l.type;
    return `<text class="${cls}" x="${l.x}" y="${y}">${esc(l.texte)}${l.alt ? `<tspan class="alt" x="${l.x}" dy="1.15em">${esc(l.alt)}</tspan>` : ''}</text>`;
  }).join('');
  // Noms des pistes : placés dans la page (mesure du texte réelle) par site/labels.js, partagé avec le site.
  const titreCasse = (s) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
  const donneesNoms = {
    items: items.map((i) => ({
      id: i.id, group: (i.kind === 'rm' ? 'rm' : 'piste') + (etat(i) === 'ouverte' ? '-ouverte' : '-fermee'),
      points: pts[i.id], text: nomsPistes[i.id] || titreCasse(i.nom), couleur: i.kind === 'rm' ? 'rm' : i.couleur,
    })),
    libelles: libelles.libelles || [],
  };
  const nb = (kind) => items.length && Object.values(kind).filter((x) => x.etat === 'ouverte').length;
  const pO = bulletin.resume?.pistes_ouvertes ?? nb(bulletin.pistes), rO = bulletin.resume?.remontees_ouvertes ?? nb(bulletin.remontees);
  const n = bulletin.neige;
  const neige = n ? `${n.min_cm === n.max_cm ? n.min_cm : n.min_cm + '–' + n.max_cm} cm` : '–';
  const cpt = (v, l) => `<div class="c"><b>${esc(v)}</b><span>${l}</span></div>`;
  return `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><style>
html,body{margin:0;background:#e2eefc}
body{width:${W}px;height:${H}px;position:relative;overflow:hidden;font-family:system-ui,"DejaVu Sans",Arial,sans-serif}
img,svg{position:absolute;left:0;top:0;width:${W}px;height:${H}px}
svg path{fill:none;stroke-linecap:round;stroke-linejoin:round}
text{text-anchor:middle;paint-order:stroke;stroke:#fff;stroke-opacity:.8;stroke-width:4px;stroke-linejoin:round;fill:#27384a;font-size:17px;font-weight:600}
.alt{font-weight:400;fill:#51647a;font-size:16px}
.l-secteur{font-size:21px;font-weight:800;letter-spacing:.12em;fill:#15395f}
.l-lieu{font-size:19px;font-weight:700;fill:#15395f}
.np{text-anchor:middle;stroke:none;font-family:${FONT}}
.np.np-halo{fill:#fff;stroke:#fff;stroke-opacity:.92;stroke-linejoin:round;stroke-linecap:round}
.np-halo.np-piste-fermee,.np-halo.np-rm-fermee{opacity:.75}
.np-piste-ouverte{font-weight:700}
.np-piste-ouverte.np-verte{fill:#0d6a2e}.np-piste-ouverte.np-bleue{fill:#0c4aa6}.np-piste-ouverte.np-rouge{fill:#b01212}.np-piste-ouverte.np-noire{fill:#000}.np-piste-ouverte.np-autre{fill:#6a2fb8}
.np-piste-fermee{font-weight:500;fill:#6b7682;stroke-opacity:.75}
.np-rm-ouverte,.np-rm-fermee{font-variant:small-caps;font-weight:600;letter-spacing:.06em}
.np-rm-ouverte{fill:#33414f}.np-rm-fermee{fill:#7d8793;stroke-opacity:.7}
.titre{position:absolute;left:40px;top:34px;color:#0b4f8a}
.titre h1{margin:0;font-size:58px;line-height:1.05}.titre h1 span{font-weight:400;opacity:.8}
.titre p{margin:6px 0 0;font-size:30px;text-transform:capitalize;color:#27384a}
.cpts{position:absolute;right:40px;top:34px;display:flex;gap:14px}
.c{background:#0b4f8a;color:#fff;border-radius:16px;padding:12px 26px;text-align:center;min-width:170px}
.c b{display:block;font-size:46px;line-height:1.1}.c span{font-size:19px;opacity:.9}
.leg{position:absolute;left:40px;bottom:30px;background:rgba(255,255,255,.92);border-radius:14px;padding:12px 20px;display:flex;gap:22px;font-size:21px;color:#27384a;align-items:center}
.leg .ico{position:static;width:44px;height:14px;vertical-align:middle;margin-right:8px}
.leg i{display:inline-block;width:34px;height:8px;border-radius:4px;vertical-align:middle;margin-right:8px}
.src{position:absolute;right:30px;bottom:14px;font-size:15px;color:#45566a}
</style>
<img src="${fondDataUrl}">
<svg id="svg" viewBox="0 0 ${W} ${H}"><g>${fermees}</g><g>${labs}</g><g>${pistes}</g><g>${rms}</g><g id="noms"></g></svg>
<div class="titre"><h1>Auron <span>pistes ouvertes</span></h1><p>${esc(libDate(bulletin))}</p></div>
<div class="cpts">${cpt(`${pO} / ${reference.pistes.length}`, 'pistes ouvertes')}${cpt(`${rO} / ${reference.remontees.length}`, 'remontées ouvertes')}${cpt(neige, 'neige')}</div>
<div class="leg"><span><i style="background:#1fa24a"></i>Verte</span><span><i style="background:#1a73e8"></i>Bleue</span><span><i style="background:#e02424"></i>Rouge</span><span><i style="background:#111"></i>Noire</span><span><svg class="ico" viewBox="0 0 44 14"><g fill="none" stroke="#10161d"><path d="M2 7H42" stroke-width="4"/><path d="M2 7H42" stroke-width="10" stroke-dasharray="7 9" style="stroke-linecap:butt"/></g></svg>Télécabine</span><span><svg class="ico" viewBox="0 0 44 14"><g fill="none" stroke="#10161d"><path d="M2 7H42" stroke-width="3"/><path d="M4 7H42" stroke-width="8" stroke-linecap="round" stroke-dasharray="0 12"/></g></svg>Télésiège</span><span><svg class="ico" viewBox="0 0 44 14"><g fill="none" stroke="#10161d"><path d="M2 7H42" stroke-width="2.5"/><path d="M4 7H42" stroke-width="12" stroke-dasharray="2.5 9" style="stroke-linecap:butt"/></g></svg>Téléski</span><span><i style="background:#8a949f;height:3px"></i>Fermée</span></div>
<div class="src">Bulletin officiel d'Auron · tracés approximatifs · site non officiel</div>
<script>${labelsJs.replace(/<\/script/gi, '<\\/script')}</script>
<script>${NOMS_JS.replace('__DONNEES__', () => JSON.stringify(donneesNoms).replace(/</g, '\\u003c'))}</script>
</html>`;
}

/** Rend l'image du jour. Retourne les chemins écrits. */
export async function renderCarte({ outDir, browser: externe } = {}) {
  const out = path.resolve(outDir || process.env.AURON_OUT_DIR || path.join(SITE, 'data'));
  const bulletin = readJSON(path.join(out, 'bulletin.json'));
  const statique = (f, ...autres) => readJSON([path.join(out, f), path.join(SITE, 'data', f), ...autres].find((x) => fs.existsSync(x)));
  const reference = statique('reference.json', path.join(HERE, '..', 'shared', 'reference.json'));
  const traces = statique('traces.json');
  const libelles = statique('libelles.json');
  const nomsPistes = statique('libelles-pistes.json');
  const fond = fs.readFileSync(path.join(SITE, 'assets', 'fond.webp'));
  const html = construireHtml({ bulletin, reference, traces, libelles, nomsPistes, fondDataUrl: `data:image/webp;base64,${fond.toString('base64')}` });
  const browser = externe || await chromium.launch({ executablePath: process.env.AURON_CHROMIUM || undefined, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    const png = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: W, height: H } });
    await page.close();
    const jour = bulletin.date_bulletin || new Date().toISOString().slice(0, 10);
    const principal = path.join(out, 'carte-du-jour.png');
    const archive = path.join(out, 'archive', `${jour}-carte.png`);
    fs.mkdirSync(path.dirname(archive), { recursive: true });
    for (const f of [principal, archive]) { fs.writeFileSync(f + '.tmp', png); fs.renameSync(f + '.tmp', f); }
    return [principal, archive];
  } finally {
    if (!externe) await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  renderCarte({ outDir: process.argv[2] }).then((f) => console.log('Image du jour :', f.join(', ')), (e) => { console.error('ERREUR rendu carte', e); process.exit(1); });
}
