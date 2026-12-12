# SlopeTracker — pistes ouvertes à Auron et Isola 2000

Le site affiche les pistes, les remontées et l’enneigement d’Auron à l’accueil et d’Isola 2000 sur
`?station=isola-2000`. Le sélecteur permet de changer de station. Les deux cartes partagent le zoom,
la sélection d’un tracé, la liste par secteur et le filtre « Ouvertes seulement ».

Le collecteur d’Auron génère aussi une image du jour (`carte-du-jour.png`) et peut envoyer le résumé sur Discord.

> Site personnel et non officiel. Les données viennent du bulletin publié par la station ; seul le bulletin
> officiel fait foi.

## Fonctionnement

```
cron ─▶ deploy/collect.sh
          └─▶ collector/collect.mjs
                1. ouvre https://hiver.auron.com/bulletin-des-pistes/ dans Chromium (Playwright)
                2. récupère la page du bulletin (document Calaméo, en SVG)
                3. lit le texte du SVG (noms, ✓ / x, horaires, date, neige)
                   + analyse de pixels pour les coches présentes seulement dans l'image de fond
                   + détection des secteurs fermés (tampon « FERME »)
                4. écrit site/data/bulletin.json (+ archive du jour)
                5. génère site/data/carte-du-jour.png      (render-carte.mjs)
          └─▶ collector/discord.mjs  (si collecte OK et webhook configuré)
```

**Pourquoi Chromium ?** Calaméo, qui héberge le bulletin, ne sert la page qu'à un vrai navigateur : l'adresse
du SVG porte un jeton temporaire fabriqué par son lecteur JavaScript. Le collecteur charge donc la page comme un
visiteur. Chromium ne tourne que quelques dizaines de secondes par jour.

Le site lit `data/bulletin.json` et colore les tracés de `data/traces.json` (polylignes en pixels du plan
officiel) sur un fond de relief simplifié dérivé du plan.

À Isola 2000, `npm run collect:isola` lit le JPEG original publié dans le bulletin prévisionnel. Tesseract
lit la date, la hauteur de neige, les libellés des lignes et le récapitulatif. Le collecteur lit les croix
dans la colonne « Ouvertes » et confronte les résultats aux compteurs imprimés par couleur de piste et par
type de remontée. Un bulletin complet pour le jour de Paris est publié par remplacement atomique de
`site/data/isola-2000/bulletin.json`. Un bulletin périmé, une lecture incomplète ou une panne réseau
laissent le précédent fichier en place. Le site signale sa date si elle est passée. [Bulletin officiel d’Isola 2000](https://isola2000.com/bulletin-pistes/)

## Hors saison

Quand une station est fermée, le site remplace la carte et la liste par un écran « La saison est terminée ».
Chaque station a un fichier commité `site/data/saison.json` (Auron) ou `site/data/isola-2000/saison.json` :

```json
{ "etat": "auto", "message": "Réouverture prévue mi-décembre 2027" }
```

- `etat` : `"auto"` (défaut, aussi si le fichier manque ou est invalide), `"ouverte"` (jamais d’écran hors saison) ou `"fermee"` (toujours).
- `message` : texte libre optionnel, affiché à la place de « À la saison prochaine ! ».
- En mode `auto`, l’écran apparaît de mai à novembre (heure de Paris) quand le bulletin réel manque ou date de plus de 5 jours.
  Un bulletin périmé en hiver garde l’avertissement habituel.
- `?hors-saison=1` force l’écran pour tester (`?station=isola-2000&hors-saison=1` pour Isola 2000).

## Structure

| dossier | contenu |
|---|---|
| `collector/` | collecte (`collect.mjs`), extraction (`parse.mjs`), image du jour (`render-carte.mjs`), Discord (`discord.mjs`), tests |
| `site/` | site statique sans build : `index.html`, `app.js`, `labels.js`, `style.css`, éditeur de tracés `editeur.html` |
| `site/data/` | `reference.json` (liste des pistes/remontées), `traces.json`, `libelles*.json`, `bulletin.exemple.json` |
| `site/data/isola-2000/` | référence d’Isola 2000, tracés OpenStreetMap projetés, exemple du 12 décembre 2026 |
| `site/tools/fond.py` | génération du fond de relief simplifié à partir du plan |
| `deploy/` | wrapper cron `collect.sh`, `crontab.example`, `nginx.example.conf` |
| `shared/` | contrat de données (`CONTRACT.md`), méthode de tracé, exemples de bulletin |

## Lancer en local

La collecte requiert Node 20+, Chromium pour Auron et Tesseract 5 avec les données `eng` pour Isola 2000.
Sur Debian ou Ubuntu, ces données sont disponibles avec `tesseract-ocr` et `tesseract-ocr-eng`.

```bash
cd collector
npm ci
npx playwright install chromium        # ou : export AURON_CHROMIUM=/chemin/vers/chrome
npm run collect                         # Auron → ../site/data/
npm run collect:isola                   # Isola 2000 → ../site/data/isola-2000/
npm test

cd ../site && python3 -m http.server 8000   # puis http://localhost:8000
```

Ouvrir [Auron](http://localhost:8000/) ou [Isola 2000](http://localhost:8000/?station=isola-2000).
Chaque station dispose d’un bulletin d’exemple signalé à l’écran si le JSON collecté est absent.

Pour rejouer Auron hors ligne depuis `collector/`, lancer `node collect.mjs --from-svg ../shared/exemple-bulletin-2026-12-12.svg`.
Pour Isola 2000, enregistrer le [JPEG officiel du 12 décembre 2026](https://isola2000.com/wp-content/uploads/2026/12/12-12-26.jpg) et lancer
`npm run --silent collect:isola -- --from-image /chemin/12-12-26.jpg`. La commande écrit le JSON d’exemple
sur la sortie standard. Le résultat attendu est de 18 pistes ouvertes sur 45, 7 remontées sur 18 et 40 à 60 cm de neige.
`ISOLA_TEST_IMAGE=/chemin/12-12-26.jpg npm test` exécute aussi les tests d’intégration sur ce JPEG.

## Installation sur un VPS

```bash
# 1. Code
sudo git clone https://github.com/alexbertho/SlopeTracker.git /opt/siteAuron
cd /opt/siteAuron/collector
npm ci
npx playwright install --with-deps chromium
sudo apt-get install tesseract-ocr tesseract-ocr-eng  # Debian / Ubuntu

# 2. Configuration (fichier hors git, à créer à la main)
cat > /opt/siteAuron/deploy/collect.env <<'EOF'
AURON_DISCORD_WEBHOOK="https://discord.com/api/webhooks/…"
AURON_DISCORD_ROLE_ID="…"
# AURON_SITE_URL="https://pistes.example.org"
# AURON_ALERT_CMD='mail -s "SlopeTracker" moi@example.org'
EOF
chmod 600 /opt/siteAuron/deploy/collect.env

# 3. Test manuel
/opt/siteAuron/deploy/collect.sh; echo "code=$?"
npm run collect:isola; echo "code=$?"

# 4. Planification (timer systemd, fuseau Europe/Paris) — adapter User et chemins dans le .service
sudo cp /opt/siteAuron/deploy/systemd/slopetracker* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now slopetracker.timer slopetracker-isola.timer

# 5. Site : derrière Traefik (deploy/docker-compose.example.yml + nginx.docker.conf)
#    ou nginx classique (deploy/nginx.example.conf)
```

Les deux timers déclenchent des tentatives indépendantes à 7 h 30, 8 h 30 et 10 h, heure de Paris.
Une réussite dispense la station de ses tentatives suivantes dans la journée. `deploy/crontab.example`
propose les mêmes horaires avec un cron qui gère `CRON_TZ` (cronie). Les sorties d’Isola 2000 sont
consultables avec `journalctl -u slopetracker-isola.service` sous systemd ou dans `collector/collect-isola.log` sous cron.

À Auron, les collectes purgent les anciennes images d’archive et conservent les JSON d’historique.
Les alertes de bulletin en retard partent au dernier essai. Les erreurs techniques alertent à chaque essai.

### Variables de configuration

| variable | rôle |
|---|---|
| `AURON_OUT_DIR` | dossier de sortie (défaut `site/data`) |
| `AURON_CHROMIUM` | chemin d'un Chromium à utiliser (sinon celui de Playwright) |
| `AURON_LOG` | fichier de log (défaut `collector/collect.log`) |
| `AURON_ALERT_CMD` | commande d'alerte, reçoit le message en `$1` et sur stdin |
| `AURON_NO_ALERT_CODES` | codes de sortie sans alerte (ex. `2` pour les premiers essais du matin) |
| `AURON_DISCORD_WEBHOOK` | URL secrète du webhook Discord |
| `AURON_DISCORD_ROLE_ID` | id du rôle mentionné |
| `AURON_SITE_URL` | lien du site dans le message Discord (optionnel) |
| `ISOLA_OUT_DIR` | dossier de sortie d’Isola 2000 (défaut `site/data/isola-2000`) |

### Codes de sortie

| Code | Auron | Isola 2000 |
|---|---|---|
| 0 | Bulletin du jour complet | Bulletin du jour complet |
| 1 | Erreur technique | Erreur technique ou bulletin illisible. Le dernier JSON est conservé. |
| 2 | Bulletin daté d’un autre jour. Le JSON est écrit. | Bulletin daté d’un autre jour. Le dernier JSON est conservé. |
| 3 | État indéterminé. Le JSON est écrit. | |

## Discord

`node collector/discord.mjs [--dry-run] [--force]` : un seul envoi par bulletin (`--force` pour renvoyer),
`--dry-run` affiche le message sans l'envoyer. La mention est limitée au rôle configuré. L'URL du webhook n'est
jamais affichée dans les logs.

## Corriger les tracés

Ouvrir `site/editeur.html` (servi en local), choisir une piste, cliquer pour ajouter des points, glisser pour les
déplacer, puis exporter le JSON et remplacer `site/data/traces.json`. Les coordonnées sont en pixels du plan
officiel (2048×1448). Pistes encore sans tracé : parc de luge, remontées Colombier et Gaudissart, tapis.

Si la station modifie son bulletin (nouvelle piste, nouveau nom), mettre à jour `site/data/reference.json` :
une piste inconnue apparaît dans les `avertissements` de `bulletin.json`.

À Isola 2000, les identifiants de `site/data/isola-2000/reference.json` relient les lignes du bulletin
aux voies OSM référencées dans `traces.json`. Les pistes Front de Neige, Accès Chalets Merc. et Piste de
Compétition figurent dans la liste avec leur état et la mention « pas sur la carte ». Un changement de
mise en page, d’ordre ou de libellé dans le bulletin peut nécessiter une mise à jour de la référence et
du lecteur `collector/parse-isola.mjs`.

## Crédits

- Données : [bulletin des pistes d'Auron](https://hiver.auron.com/bulletin-des-pistes/), SEM des Cimes du Mercantour.
- Plan des pistes © Station d'Auron / SEM des Cimes du Mercantour (voir `site/assets/SOURCE.md`) ; le fond de
  relief simplifié en est dérivé.
- Tracés d’Isola 2000 © contributeurs OpenStreetMap, sous licence ODbL 1.0. La relation et les identifiants
  de voies figurent dans `site/data/isola-2000/traces.json`. [Relation OSM](https://www.openstreetmap.org/relation/3545221) · [Attribution](https://www.openstreetmap.org/copyright) · [Licence ODbL](https://opendatacommons.org/licenses/odbl/1-0/)
