#!/usr/bin/env bash
# Restores a copy made by the bot (copias/AAAA-MM-DD): the database and the author's files.
# What was there before is set aside in data/antes-de-restaurar-<fecha>, never deleted.
# Usage: deploy/restore.sh [--sin-arrancar] copias/AAAA-MM-DD
set -euo pipefail
umask 077

APP_DIR=${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}
WAIT_SECONDS=${WAIT_SECONDS:-180}
die() { echo "restore: $*" >&2; exit 1; }

start=yes
if [[ ${1:-} == --sin-arrancar ]]; then start=no; shift; fi
[[ $# -eq 1 ]] || die "indica la carpeta de la copia, por ejemplo copias/2026-01-15"
[[ -r $1/coach.sqlite && -d $1/config && -d $1/knowledge ]] || die "$1 no es una copia completa o no se puede leer"
copy=$(cd "$1" && pwd)
cd "$APP_DIR"
[[ -f docker-compose.yml ]] || die "$APP_DIR no es la carpeta del bot; no se restaura la copia"

# The bot must not write while its database is replaced.
if [[ $start == yes ]]; then docker compose stop coach; fi

aside=data/antes-de-restaurar-$(date -u +%Y%m%dT%H%M%SZ)
set_aside() { # file, folder inside $aside
  [[ -e $1 ]] || return 0
  mkdir -p "$aside/$2"
  mv "$1" "$aside/$2"
  echo "restore: lo anterior queda en $aside/$2${2:+/}$(basename "$1")"
}

mkdir -p data
# -wal and -shm belong to the old database: with the restored one they would corrupt it.
for file in coach.sqlite coach.sqlite-wal coach.sqlite-shm; do set_aside "data/$file" ""; done
cp -p "$copy/coach.sqlite" data/coach.sqlite
for folder in config knowledge; do
  for file in "$copy/$folder"/*; do
    [[ -f $file ]] || continue
    target=$folder/$(basename "$file")
    cmp -s "$file" "$target" && continue
    set_aside "$target" "$folder"
    cp -p "$file" "$target"
  done
done
echo "restore: restaurada $copy"

if [[ $start == yes ]]; then docker compose up -d --build --wait --wait-timeout "$WAIT_SECONDS"; fi
