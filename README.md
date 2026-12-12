# SlopeTracker — carte des pistes ouvertes d'Auron

Chaque matin, SlopeTracker récupère le bulletin officiel d'ouverture des pistes de la station d'Auron
(Alpes-Maritimes), en extrait l'état de chaque piste et remontée, et met à jour :

- un **site statique** : carte des pistes avec les pistes ouvertes en évidence, liste par secteur, zoom, mobile d'abord ;
- une **image du jour** (`carte-du-jour.png`) ;
- un **message Discord** avec l'image, la mention d'un rôle et un résumé (« 13/49 pistes, 8/18 remontées, neige 40–50 cm »).

Tout tourne avec de simples scripts Node lancés par cron : aucune IA ni service payant à l'exécution.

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

## Structure

| dossier | contenu |
|---|---|
| `collector/` | collecte (`collect.mjs`), extraction (`parse.mjs`), image du jour (`render-carte.mjs`), Discord (`discord.mjs`), tests |
| `site/` | site statique sans build : `index.html`, `app.js`, `labels.js`, `style.css`, éditeur de tracés `editeur.html` |
| `site/data/` | `reference.json` (liste des pistes/remontées), `traces.json`, `libelles*.json`, `bulletin.exemple.json` |
| `site/tools/fond.py` | génération du fond de relief simplifié à partir du plan |
| `deploy/` | wrapper cron `collect.sh`, `crontab.example`, `nginx.example.conf` |
| `shared/` | contrat de données (`CONTRACT.md`), méthode de tracé, exemples de bulletin |

## Lancer en local

Prérequis : Node 20+ (testé avec Node 26).

```bash
cd collector
npm install
npx playwright install chromium        # ou : export AURON_CHROMIUM=/chemin/vers/chrome
node collect.mjs                        # collecte du bulletin du jour → ../site/data/
npm test                                # tests (rejeu sur le bulletin d'exemple du 12/12/2026)

cd ../site && python3 -m http.server 8000   # puis http://localhost:8000
```

Sans collecte, le site retombe sur `data/bulletin.exemple.json`.

Rejouer un bulletin sauvegardé sans réseau : `node collect.mjs --from-svg ../shared/exemple-bulletin-2026-12-12.svg`.

## Installation sur un VPS

```bash
# 1. Code
sudo git clone https://github.com/ClaveilleH/SlopeTracker.git /opt/siteAuron
cd /opt/siteAuron/collector
npm ci
npx playwright install --with-deps chromium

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

# 4. Planification (timer systemd, fuseau Europe/Paris) — adapter User et chemins dans le .service
sudo cp /opt/siteAuron/deploy/systemd/slopetracker.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now slopetracker.timer

# 5. Site : derrière Traefik (deploy/docker-compose.example.yml + nginx.docker.conf)
#    ou nginx classique (deploy/nginx.example.conf)
```

Le timer lance `deploy/tick.sh` à 7h30, 8h30 et 10h00 (heure de Paris, changements d'heure compris) : la
collecte n'est relancée que si elle n'a pas encore réussi dans la journée. Avec un cron qui gère `CRON_TZ`
(cronie), `deploy/crontab.example` fait la même chose. Chaque collecte supprime les images des jours
précédents dans `site/data/archive/` (les JSON d'historique restent). Les alertes « bulletin pas à jour » ne partent qu'au dernier essai ; les erreurs techniques
alertent à chaque fois.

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

### Codes de sortie du collecteur

| code | sens |
|---|---|
| 0 | bulletin du jour, tous les états déterminés |
| 1 | erreur technique (réseau, Calaméo, Chromium…) |
| 2 | bulletin pas encore à jour (le JSON est écrit quand même) |
| 3 | au moins un état indéterminé (le JSON est écrit quand même) |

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

## Crédits

- Données : [bulletin des pistes d'Auron](https://hiver.auron.com/bulletin-des-pistes/), SEM des Cimes du Mercantour.
- Plan des pistes © Station d'Auron / SEM des Cimes du Mercantour (voir `site/assets/SOURCE.md`) ; le fond de
  relief simplifié en est dérivé.
