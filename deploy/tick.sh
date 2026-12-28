#!/usr/bin/env bash
# Lancé par le timer systemd à 7h30, 8h30 et 10h00 (heure de Paris), et par le bouton « Mettre à jour »
# du site (deploy/maj-serveur.mjs) avec --force.
# Usage : tick.sh [isola] [--force]
# Ne relance pas la collecte si elle a déjà réussi aujourd'hui (sauf --force) ; aux essais d'avant 10h,
# un bulletin pas encore publié (code 2) n'alerte pas. Une seule collecte à la fois par station (verrou).
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
station=auron; force=0
for a in "$@"; do case "$a" in isola) station=isola ;; --force) force=1 ;; esac; done
exec 9>"$ROOT/collector/.verrou-$station"
flock -w 600 9 || { echo "Collecte $station déjà en cours" >&2; exit 1; }
jour=$(TZ=Europe/Paris date +%F)
heure=$(TZ=Europe/Paris date +%H)
if [ "$station" = isola ]; then
  [ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
  opt=--skip-current; [ "$force" = 1 ] && opt=
  sortie=$(node "$ROOT/collector/collect-isola.mjs" $opt 2>&1); code=$?
  printf '%s\n' "$sortie"
  # code 2 (bulletin pas encore publié) : alerte seulement au dernier essai, à 10h
  if [ "$code" -ne 0 ] && [ "$code" -ne 5 ] && { [ "$code" -ne 2 ] || [ "$heure" -ge 10 ]; }; then
    "$ROOT/deploy/alerte.sh" "isola-$code" "Isola collecteur : code $code le $(TZ=Europe/Paris date '+%F %H:%M')
$(printf '%s\n' "$sortie" | sed -E 's/^[0-9T:.-]+Z //' | tail -3)"
  fi
  exit "$code"
fi
ok="$ROOT/collector/.ok-$jour"
[ -f "$ok" ] && [ "$force" = 0 ] && exit 0
if [ "$heure" -lt 10 ]; then export AURON_NO_ALERT_CODES=2; fi
"$ROOT/deploy/collect.sh" && { rm -f "$ROOT"/collector/.ok-*; touch "$ok"; }
