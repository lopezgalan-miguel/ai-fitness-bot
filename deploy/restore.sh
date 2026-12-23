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
[[ -r $1/coach.sqlite && -d $1/config ]] || die "$1 no es una copia completa o no se puede leer"
copy=$(cd "$1" && pwd)
# Before touching anything: a damaged copy must not replace a database that works.
python3 -I - "$copy/coach.sqlite" 2> /dev/null <<'PY' || die "la base de datos de la copia está dañada, o falta python3 para comprobarla"
import pathlib, sqlite3, sys
db = sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri() + "?mode=ro", uri=True)
sys.exit(db.execute("PRAGMA integrity_check").fetchone()[0] != "ok")
PY
cd "$APP_DIR"
[[ -f docker-compose.yml ]] || die "$APP_DIR no es la carpeta del bot; no se restaura la copia"

# With sudo, the new folders belong to whoever owns the copy: the container's user.
own() { if [[ $EUID -eq 0 ]]; then chown --reference="$copy" "$@"; fi; }

if [[ $start == yes ]]; then
  # Same lock as update.sh: its rollback would put the old database back.
  if [[ ! -e backups/.lock ]]; then mkdir -p backups; touch backups/.lock; own backups backups/.lock; fi
  exec 9> backups/.lock
  flock -w 900 9 || die "hay un despliegue en curso; repite la restauración de la copia cuando acabe"
  # The bot must not write while its database is replaced.
  docker compose stop coach
fi

aside=data/antes-de-restaurar-$(date -u +%Y%m%dT%H%M%SZ)
set_aside() { # file, folder inside $aside
  [[ -e $1 ]] || return 0
  mkdir -p "$aside/$2"
  mv "$1" "$aside/$2"
  echo "restore: lo anterior queda en $aside/$2${2:+/}$(basename "$1")"
}

if [[ ! -d data ]]; then mkdir data; own data; fi
# Copied whole first, then renamed: a full disk does not leave half a database.
cp -p "$copy/coach.sqlite" data/.restaurando
# -wal and -shm belong to the old database: with the restored one they would corrupt it.
for file in coach.sqlite coach.sqlite-wal coach.sqlite-shm; do set_aside "data/$file" ""; done
mv data/.restaurando data/coach.sqlite
# Only config: the knowledge folder of older copies is now in git, and changing it would stop update.sh.
for file in "$copy"/config/*; do
  [[ -f $file ]] || continue
  target=config/$(basename "$file")
  cmp -s "$file" "$target" && continue
  set_aside "$target" config
  cp -p "$file" "$target"
done
[[ -d $copy/knowledge ]] && echo "restore: la carpeta knowledge de la copia no se toca: esos archivos vienen ahora con el código"
echo "restore: restaurada $copy"

if [[ $start == yes ]]; then
  docker compose up -d --build --wait --wait-timeout "$WAIT_SECONDS" ||
    die "la copia está en su sitio, pero el bot no arranca: mira docker compose logs coach. Lo anterior, si lo había, está en $aside"
fi
