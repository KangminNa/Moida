#!/bin/sh
# 전체 백업 되돌리기 (docs/설치.md 7장): scripts/backup.sh가 만든 폴더 하나를 빈 서버에.
#
#   sh scripts/restore.sh /백업/폴더/moida-20261225T030000Z
#
# 관리자 계정이 있는 서버에는 되돌리지 않는다. 먼저 .env에 그때의 서버 키를 넣는다. 다 되돌린 뒤 서버를 켠다
set -eu
umask 077
[ $# -eq 1 ] && [ -d "$1" ] || { echo "쓰는 법: sh scripts/restore.sh <백업 폴더 하나 (moida-…)>" >&2; exit 2; }
from=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
. scripts/backup-key.sh
stop() { echo "✖ $1" >&2; exit 1; }
value() { sed -n "s/^$1=\([0-9a-z]*\)\$/\1/p" "$from/moida-backup.txt"; }

[ -f "$from/SHA256SUMS" ] && [ -f "$from/moida-backup.txt" ] || stop "백업 폴더가 아니거나 끝내지 못한 백업이에요: $from"
(cd "$from" && sums db.dump files.tar moida-backup.txt) | cmp -s - "$from/SHA256SUMS" || stop "백업 파일이 바뀌었거나 깨졌어요"
[ "$(value format)" = 1 ] || stop "이 버전이 모르는 백업 형식이에요"
latest=$(value migration)
[ -n "$latest" ] && ls db/migrations plugins/*/migrations | grep -q "^${latest}_" ||
  stop "백업이 지금 코드보다 새것이에요. git pull 뒤 다시 해 주세요 (마이그레이션 $latest)"
[ "$(key_mark)" = "$(value key)" ] ||
  stop "서버 키가 백업할 때와 달라요. .env의 MOIDA_SECRET_KEY에 그때의 키를 넣어 주세요"

docker compose up -d --wait db
db() { docker compose exec -T db sh -c "$1"; }
people=$(db 'psql -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT to_regclass('"'account.users'"') IS NOT NULL"')
[ "$people" = f ] || people=$(db 'psql -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT count(*) > 0 FROM account.users"')
[ "$people" = f ] || stop "이미 관리자 계정이 있는 서버예요. 빈 서버에만 되돌려요"

echo "서버를 멈추고 DB를 되돌리고 있어요"
docker compose stop
docker compose up -d --wait db
db 'dropdb --force -U "$POSTGRES_USER" --maintenance-db=template1 "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" --maintenance-db=template1 -T template0 "$POSTGRES_DB"'
docker compose exec -T db sh -c 'exec pg_restore --exit-on-error --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < "$from/db.dump"
echo "파일을 되돌리고 있어요"
docker compose run --rm --no-deps -T --entrypoint tar server -C /data/blobs -xf - < "$from/files.tar"

echo "✔ 되돌렸어요. 서버를 켜 주세요: docker compose up -d --build"
echo "  로그인 · 연결한 기기 · 토큰도 백업할 때 그대로예요"
