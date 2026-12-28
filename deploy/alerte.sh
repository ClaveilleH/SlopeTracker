#!/usr/bin/env bash
# Envoie une alerte d'échec de collecte, au plus une fois par jour et par clé.
# Usage : deploy/alerte.sh <cle> <message>   (ex. cle = auron-2, isola-1)
# Commande : AURON_ALERT_CMD si défini (message en $1 et sur stdin), sinon le webhook Discord (collector/alerte.mjs).
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${AURON_ENV_FILE:-$ROOT/deploy/collect.env}"
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
cle="$1"; msg="$2"
jour=$(TZ=Europe/Paris date +%F)
marque="$ROOT/collector/.alerte-$jour-$cle"
[ -f "$marque" ] && exit 0
if [ -n "${AURON_ALERT_CMD:-}" ]; then
  printf '%s\n' "$msg" | bash -c "$AURON_ALERT_CMD" auron-alert "$msg"
elif [ -n "${AURON_DISCORD_WEBHOOK:-}" ]; then
  node "$ROOT/collector/alerte.mjs" "$msg"
else
  echo "alerte : aucun canal configuré (AURON_ALERT_CMD ou AURON_DISCORD_WEBHOOK)" >&2; exit 1
fi || exit 1
# marques des jours précédents effacées, celle-ci posée
for f in "$ROOT"/collector/.alerte-*; do case "$f" in *"-$jour-"*) ;; *) rm -f "$f" ;; esac; done
touch "$marque"
