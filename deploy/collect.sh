#!/usr/bin/env bash
# Wrapper cron du collecteur : charge l'env, journalise, alerte si code != 0.
# Config optionnelle dans deploy/collect.env (ou $AURON_ENV_FILE) :
#   AURON_OUT_DIR, AURON_CHROMIUM, AURON_LOG, AURON_ALERT_CMD (ex. 'mail -s "Auron collecteur" moi@example.org')
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${AURON_ENV_FILE:-$ROOT/deploy/collect.env}"
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi

# cron a un PATH minimal : charger nvm s'il est présent
[ -s "$HOME/.nvm/nvm.sh" ] && . "$HOME/.nvm/nvm.sh" >/dev/null 2>&1

LOG="${AURON_LOG:-$ROOT/collector/collect.log}"
mkdir -p "$(dirname "$LOG")"

cd "$ROOT/collector" || exit 1
node collect.mjs "$@" >>"$LOG" 2>&1
code=$?

if [ "$code" -ne 0 ]; then
  case "$code" in
    2) why="bulletin pas à jour" ;;
    3) why="états inconnus" ;;
    *) why="erreur technique" ;;
  esac
  msg="Auron collecteur : code $code ($why) le $(date '+%F %H:%M') - voir $LOG"
  echo "$msg" >>"$LOG"
  # AURON_NO_ALERT_CODES="2" : pas d'alerte pour ces codes (essais matinaux où le bulletin peut être en retard)
  case " ${AURON_NO_ALERT_CODES:-} " in *" $code "*) exit "$code" ;; esac
  if [ -n "${AURON_ALERT_CMD:-}" ]; then
    # le message est passé en argument $1 et sur stdin de la commande
    printf '%s\n' "$msg" | bash -c "$AURON_ALERT_CMD" auron-alert "$msg" || echo "Échec de AURON_ALERT_CMD" >>"$LOG"
  fi
fi
exit "$code"
