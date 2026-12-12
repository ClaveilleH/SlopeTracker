#!/usr/bin/env bash
# Lancé par le timer systemd à 7h30, 8h30 et 10h00 (heure de Paris).
# Ne relance pas la collecte si elle a déjà réussi aujourd'hui ; aux essais d'avant 10h,
# un bulletin pas encore publié (code 2) n'alerte pas.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
jour=$(TZ=Europe/Paris date +%F)
heure=$(TZ=Europe/Paris date +%H)
ok="$ROOT/collector/.ok-$jour"
[ -f "$ok" ] && exit 0
if [ "$heure" -lt 10 ]; then export AURON_NO_ALERT_CODES=2; fi
"$ROOT/deploy/collect.sh" && { rm -f "$ROOT"/collector/.ok-*; touch "$ok"; }
