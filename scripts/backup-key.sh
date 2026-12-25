# backup.sh · restore.sh가 함께 쓰는 것 (혼자 돌리지 않는다)

# 지금 서버 키의 표시. 키로 되돌아갈 수 없는 값이라 백업에 적어 두고, 되돌릴 때 같은 키인지 견준다
key_mark() {
  docker compose run --rm --no-deps -T --entrypoint node server -e '
    const key = (process.env.MOIDA_SECRET_KEY ?? "").trim();
    const hash = require("node:crypto").createHash("sha256");
    console.log(key ? hash.update("moida-backup:" + key).digest("hex").slice(0, 16) : "none");
  ' < /dev/null | tr -d '\r'
}

sums() {
  if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi
}
