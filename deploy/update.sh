#!/usr/bin/env bash
# Pull-based deployment: installs the latest commit of origin/main once its CI is green.
# Runs from a copy in /usr/local/bin (see README), driven by ai-fitness-bot-update.timer.
# Any failure after stopping the bot restores the previous commit, image and database.
set -euo pipefail
umask 077

APP_DIR=${APP_DIR:-$HOME/ai-fitness-bot}
API_URL=${API_URL:-https://api.github.com/repos/lopezgalan-miguel/ai-fitness-bot}
KEEP_BACKUPS=${KEEP_BACKUPS:-10}
WAIT_SECONDS=${WAIT_SECONDS:-180}
IMAGE=ai-fitness-bot-coach

log() { echo "update: $*"; }
die() { echo "update: $*" >&2; exit 1; }

cd "$APP_DIR"
mkdir -p backups
exec 9> backups/.lock
flock -n 9 || exit 0

git fetch --quiet origin main
old=$(git rev-parse HEAD)
new=$(git rev-parse origin/main)
[[ $old != "$new" ]] || exit 0
# A commit that already failed here is not retried; a newer one is.
[[ $(cat backups/.failed 2>/dev/null || true) != "$new" ]] || exit 0

# Local edits to tracked files are never overwritten.
git diff --quiet HEAD || die "hay cambios locales en archivos del repositorio; no se actualiza"
git merge-base --is-ancestor "$old" "$new" || die "main no es continuación de lo desplegado; no se actualiza"

ci=$(curl -fsS --max-time 20 "$API_URL/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$new&per_page=1" |
  python3 -I -c 'import json,sys; r=json.load(sys.stdin)["workflow_runs"]; print((r[0]["conclusion"] or "pending") if r else "pending")')
case $ci in
  success) ;;
  pending) log "CI en curso para ${new:0:12}"; exit 0 ;;
  *) log "CI de ${new:0:12}: $ci; no se despliega"; exit 0 ;;
esac

backup=backups/$(date -u +%Y%m%dT%H%M%SZ)-${old:0:12}
stopped=no
rollback() {
  trap - ERR INT TERM
  set +e
  log "falla el despliegue de ${new:0:12}; se vuelve a ${old:0:12}"
  echo "$new" > backups/.failed
  if [[ $stopped == yes ]]; then
    docker compose logs --tail 40 coach
    docker compose stop coach
  fi
  (umask 022; git reset --quiet --hard "$old")
  docker tag "$IMAGE:previous" "$IMAGE:latest"
  if [[ $stopped == yes ]]; then
    if [[ -f $backup/complete ]]; then
      rm -f data/coach.sqlite data/coach.sqlite-wal data/coach.sqlite-shm
      cp -p "$backup"/coach.sqlite* data/
    fi
    docker compose up -d --no-build --force-recreate --wait --wait-timeout "$WAIT_SECONDS" ||
      log "ATENCIÓN: la versión anterior tampoco arranca"
  fi
  exit 1
}

log "desplegando ${new:0:12} (antes ${old:0:12})"
docker tag "$IMAGE:latest" "$IMAGE:previous"
trap rollback ERR INT TERM
# Tracked files are mounted in the container: they must stay readable by its user.
(umask 022; git merge --quiet --ff-only "$new")
docker compose build --quiet

# The bot is stopped for the copy, so the SQLite files are consistent.
stopped=yes
docker compose stop coach
mkdir "$backup"
cp -p data/coach.sqlite* "$backup"/
touch "$backup/complete"
docker compose up -d --no-build --wait --wait-timeout "$WAIT_SECONDS"
trap - ERR INT TERM

rm -f backups/.failed
find backups -mindepth 1 -maxdepth 1 -type d | sort | head -n -"$KEEP_BACKUPS" | xargs -r rm -rf --
docker image prune -f --filter "label=com.docker.compose.project=ai-fitness-bot" > /dev/null || true
log "desplegado ${new:0:12}"
