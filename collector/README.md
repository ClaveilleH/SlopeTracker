# Collecteur du bulletin des pistes d'Auron

Charge https://hiver.auron.com/bulletin-des-pistes/ avec Chromium (Playwright), récupère la page SVG
Calaméo, la rend en PNG 2262x3200 et en extrait l'état de chaque piste/remontée
(texte du SVG, puis analyse de pixels pour les coches absentes du texte et le tampon « FERME »).

## Installation

```bash
cd collector
npm install
npx playwright install --with-deps chromium   # VPS ; ou : export AURON_CHROMIUM=/chemin/vers/chrome
```

## Lancement

```bash
node collect.mjs                       # collecte en ligne
node collect.mjs --from-svg ../shared/exemple-bulletin-2026-12-12.svg   # rejeu hors ligne (pas de test de date)
npm test                               # node --test
```

Variables : `AURON_OUT_DIR` (défaut `../site/data`), `AURON_CHROMIUM` (Chromium à utiliser).
Écrit `bulletin.json` (atomique) et `archive/AAAA-MM-JJ.{json,png,svg}` dans `AURON_OUT_DIR`.
Format : voir `../shared/CONTRACT.md`. Les anomalies sont listées dans `avertissements`.

## Codes de sortie

| code | sens |
|------|------|
| 0 | bulletin du jour, tous les états déterminés |
| 1 | erreur technique (réseau, Calaméo, Chromium...) |
| 2 | bulletin pas à jour (date différente d'aujourd'hui) ; JSON écrit quand même |
| 3 | au moins un état `inconnu` ; JSON écrit quand même |

## Publication Discord

`node discord.mjs [--force] [--dry-run]` poste `carte-du-jour.png` + un résumé (mention du rôle, pistes/remontées
ouvertes, neige, secteurs fermés) sur un webhook Discord. Un seul envoi par `date_bulletin` (état dans
`archive/.discord-AAAA-MM-JJ.sent`) ; `--force` renvoie, `--dry-run` affiche le payload sans rien envoyer.
Sans image, le message part en texte seul avec un avertissement. 429 : une nouvelle tentative après `retry_after`.
L'URL du webhook est masquée dans les logs. Code de sortie non nul en cas d'échec.

| variable | rôle |
|----------|------|
| `AURON_DISCORD_WEBHOOK` | URL secrète du webhook (à mettre dans `deploy/collect.env`, hors git) |
| `AURON_DISCORD_ROLE_ID` | id du rôle à mentionner (`allowed_mentions` limité à ce rôle) |
| `AURON_SITE_URL` | lien du site dans l'embed (optionnel) |

`deploy/collect.sh` lance `discord.mjs` après une collecte de code 0 si `AURON_DISCORD_WEBHOOK` est défini ;
un échec est journalisé et alerté via `AURON_ALERT_CMD` sans changer le code de sortie.
