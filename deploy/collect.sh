#!/usr/bin/env bash
# Wrapper cron du collecteur : charge l'env, journalise, alerte si code != 0.
# Config optionnelle dans deploy/collect.env (ou $AURON_ENV_FILE) :
#   AURON_OUT_DIR, AURON_CHROMIUM, AURON_LOG, AURON_ALERT_CMD (ex. 'mail -s "Auron collecteur" moi@example.org')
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
node collect.mjs "$@" >>"$LOG" 2>&1
code=$?

if [ "$code" -ne 0 ]; then
  case "$code" in
    2) why="bulletin pas à jour" ;;
    3) why="bulletin incomplet ou incohérent" ;;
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

if [ "$code" -eq 0 ] && [ "$#" -eq 0 ] && [ -n "${AURON_DISCORD_WEBHOOK:-}" ]; then
  node discord.mjs >>"$LOG" 2>&1
  dcode=$?
  if [ "$dcode" -ne 0 ]; then
    msg="Auron collecteur : échec de l'envoi Discord (code $dcode) le $(date '+%F %H:%M') - voir $LOG"
    echo "$msg" >>"$LOG"
    if [ -n "${AURON_ALERT_CMD:-}" ]; then
      printf '%s\n' "$msg" | bash -c "$AURON_ALERT_CMD" auron-alert "$msg" || echo "Échec de AURON_ALERT_CMD" >>"$LOG"
    fi
  fi
fi
exit "$code"
