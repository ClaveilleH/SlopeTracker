#!/usr/bin/env bash
# Wrapper cron du collecteur : charge l'env, journalise, alerte si code != 0.
# Config optionnelle dans deploy/collect.env (ou $AURON_ENV_FILE) :
#   AURON_OUT_DIR, AURON_CHROMIUM, AURON_LOG, AURON_ALERT_CMD (ex. 'mail -s "Auron collecteur" moi@example.org' ;
#   sans elle, les alertes partent sur AURON_DISCORD_WEBHOOK, au plus une par jour et par code : deploy/alerte.sh)
#   AURON_DISCORD_WEBHOOK  URL secrète du webhook : si défini, la carte du jour est postée sur Discord après
#                          une collecte réussie (code 0), une seule fois par date. Un échec Discord est
#                          journalisé et alerté (AURON_ALERT_CMD) mais ne change pas le code de sortie.
#   AURON_DISCORD_ROLE_ID  id du rôle à mentionner dans le message (optionnel)
#   AURON_SITE_URL         URL publique du site, liée dans l'embed Discord (optionnel)
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${AURON_ENV_FILE:-$ROOT/deploy/collect.env}"
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi

# cron a un PATH minimal : charger nvm s'il est présent
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1

LOG="${AURON_LOG:-$ROOT/collector/collect.log}"
mkdir -p "$(dirname "$LOG")"

cd "$ROOT/collector" || exit 1
SORTIE=$(mktemp)
node collect.mjs "$@" 2>&1 | tee "$SORTIE" >>"$LOG"
code=${PIPESTATUS[0]}

if [ "$code" -ne 0 ] && [ "$code" -ne 5 ]; then
  case "$code" in
    2) why="bulletin pas à jour" ;;
    3) why="bulletin incomplet ou incohérent" ;;
    4) why="date du bulletin illisible : mise en page changée ?" ;;
    *) why="erreur technique" ;;
  esac
  msg="Auron collecteur : code $code ($why) le $(TZ=Europe/Paris date '+%F %H:%M')"
  echo "$msg - voir $LOG" >>"$LOG"
  # AURON_NO_ALERT_CODES="2" : pas d'alerte pour ces codes (essais matinaux où le bulletin peut être en retard)
  case " ${AURON_NO_ALERT_CODES:-} " in
    *" $code "*) ;;
    *) detail=$(grep -E 'AVERTISSEMENT|ERREUR|pas à jour' "$SORTIE" | sed -E 's/^[0-9T:.-]+Z //' | head -6)
       "$ROOT/deploy/alerte.sh" "auron-$code" "$msg${detail:+
$detail}" >>"$LOG" 2>&1 || echo "Échec de l'alerte" >>"$LOG" ;;
  esac
fi
rm -f "$SORTIE"

if [ "$code" -eq 0 ] && [ "$#" -eq 0 ] && [ -n "${AURON_DISCORD_WEBHOOK:-}" ]; then
  node discord.mjs >>"$LOG" 2>&1
  dcode=$?
  if [ "$dcode" -ne 0 ]; then
    msg="Auron collecteur : échec de l'envoi Discord (code $dcode) le $(TZ=Europe/Paris date '+%F %H:%M') - voir $LOG"
    echo "$msg" >>"$LOG"
    "$ROOT/deploy/alerte.sh" "auron-discord" "$msg" >>"$LOG" 2>&1 || echo "Échec de l'alerte" >>"$LOG"
  fi
fi
exit "$code"
