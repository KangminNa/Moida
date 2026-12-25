#!/bin/sh
# 전체 백업 (docs/설치.md 7장): DB 전부와 올린 파일 전부를 <폴더>/moida-<때>/에. 서버를 켜 둔 채로 돌린다.
#
#   sh scripts/backup.sh /백업/폴더
#
# 서버 키(.env의 MOIDA_SECRET_KEY)는 넣지 않는다: 백업만 새면 저장된 토큰은 풀리지 않게. .env는 다른 곳에 따로 둔다.
# 끝까지 된 백업만 moida-<때> 이름을 갖는다 (도는 동안과 실패한 것은 .partial). 되돌리기는 scripts/restore.sh
set -eu
umask 077
[ $# -eq 1 ] || { echo "쓰는 법: sh scripts/backup.sh <백업을 둘 폴더>" >&2; exit 2; }
mkdir -p "$1"
root=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
. scripts/backup-key.sh

name="moida-$(date -u +%Y%m%dT%H%M%SZ)"
work="$root/$name.partial"
mkdir "$work"
trap '[ ! -d "$work" ] || echo "✖ 끝내지 못한 백업이에요: $work" >&2' EXIT

key=$(key_mark)
[ -n "$key" ] || { echo "✖ 서버 키를 읽지 못했어요. server 컨테이너를 만들 수 있는지 확인해 주세요" >&2; exit 1; }

# DB를 먼저, 파일을 나중에: DB가 가리키는 파일은 모두 들어간다 (파일 이름은 내용의 sha256이라 바뀌지 않는다)
echo "DB를 담고 있어요"
docker compose exec -T db sh -c 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$work/db.dump"
docker compose exec -T db pg_restore --list < "$work/db.dump" > /dev/null
echo "파일을 담고 있어요"
# 담는 동안 새 파일이 올라오면 tar가 1로 끝난다 (폴더가 바뀜). 그것만 넘기고 나머지는 실패다
docker compose exec -T server sh -c 'tar -C /data/blobs -cf - . || [ $? -eq 1 ]' > "$work/files.tar"
tar -tf "$work/files.tar" > /dev/null

latest=$(docker compose exec -T db sh -c 'exec psql -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT max(version) FROM public.schema_migrations"')
printf 'format=1\nmigration=%s\nkey=%s\n' "$latest" "$key" > "$work/moida-backup.txt"
(cd "$work" && sums db.dump files.tar moida-backup.txt > SHA256SUMS)
mv "$work" "$root/$name"

size=$(cat "$root/$name/db.dump" "$root/$name/files.tar" | wc -c | tr -d ' ')
docker compose exec -T server moida-admin backup done "$size" ||
  echo "! 백업은 됐지만 콘솔에 마지막 백업을 적지 못했어요" >&2
echo "✔ $root/$name ($((size / 1024 / 1024))MB)"
echo "  서버 키는 들어 있지 않아요. .env를 다른 곳에 따로 보관해 주세요. 키가 없으면 저장된 토큰과 로그인을 되살릴 수 없어요"
