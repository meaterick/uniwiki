#!/usr/bin/env bash
# 새 버전 배포(자동 배포 타이머가 호출하고, 사람이 직접 실행할 수도 있다).
# 순서: 코드 받기 → 새 릴리스 폴더에 설치·빌드 → 배포 전 DB 백업 → 마이그레이션 → 전환·재시작 → 상태 확인
#   - 빌드·마이그레이션이 실패하면 지금 버전을 그대로 둔다(같은 커밋은 다시 시도하지 않음).
#   - 새 버전이 상태 확인에 실패하면 바로 이전 버전으로 되돌린다.
# 사용: deploy.sh [커밋|브랜치] [--force]
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

ref=${1:-$BRANCH}
force=${2:-}
FAILED_LIST="$STATE_DIR/failed-releases"
touch "$FAILED_LIST"

exec 9>"$STATE_DIR/deploy.lock"
if ! flock -n 9; then
  log "다른 배포가 진행 중입니다."
  exit 0
fi

as_app "git -C '$REPO_DIR' fetch --quiet --prune origin"
sha=$(as_app "git -C '$REPO_DIR' rev-parse --verify --quiet 'origin/$ref^{commit}' || git -C '$REPO_DIR' rev-parse --verify '$ref^{commit}'")
short=${sha:0:7}
current_sha=$(release_sha)
if [ "$sha" = "$current_sha" ] && [ "$force" != --force ]; then
  log "이미 배포된 버전입니다: $short"
  exit 0
fi
if grep -qx "$sha" "$FAILED_LIST" && [ "$force" != --force ]; then
  log "배포에 실패했던 커밋이라 건너뜁니다: $short (다시 하려면 --force)"
  exit 0
fi

fail() {
  echo "$sha" >> "$FAILED_LIST"
  notify "배포 실패($short): $1"
  exit 1
}

target="$RELEASES_DIR/$sha"
log "배포 시작: $short"
mkdir -p "$RELEASES_DIR"
chown uniwiki:uniwiki "$RELEASES_DIR"
rm -rf "$target" "$target.tmp"
as_app "mkdir -p '$target.tmp' && git -C '$REPO_DIR' archive '$sha' | tar -x -C '$target.tmp'"
mv "$target.tmp" "$target"

log "의존성 설치·화면 빌드(몇 분 걸립니다)"
as_app "cd '$target' && npm ci --no-audit --no-fund --loglevel=error && npm run build --silent" > "$STATE_DIR/last-build.log" 2>&1 \
  || fail "의존성 설치·빌드 실패. $STATE_DIR/last-build.log 확인"

# 배포 직후에도 열려 있던 화면이 옛 파일을 요청할 수 있어 이전 버전의 화면 파일을 함께 둔다.
if [ -d "$CURRENT_LINK/web/dist/assets" ]; then
  as_app "cp -rln '$CURRENT_LINK/web/dist/assets/.' '$target/web/dist/assets/' 2>/dev/null || true"
fi
as_app "printf '{\"sha\":\"%s\",\"ref\":\"%s\",\"deployedAt\":\"%s\"}\n' '$sha' '$ref' '$(date -u +%Y-%m-%dT%H:%M:%SZ)' > '$target/release.json'"

tables=$(mysql -N -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_NAME:-uniwiki}'" 2>/dev/null || echo 0)
if [ "${tables:-0}" -gt 0 ]; then
  log "배포 전 DB 백업(복구 지점)"
  ALLOW_LOCAL_ONLY_BACKUP=1 "$target/deploy/scripts/backup-db.sh" predeploy || fail "배포 전 백업 실패"
fi

log "마이그레이션"
with_app_env "cd '$target/server' && node scripts/migrate.js" \
  || fail "마이그레이션 실패. 지금 버전은 그대로 동작 중입니다. 필요하면 /var/backups/uniwiki의 predeploy 백업으로 복원하세요."

count=$(mysql -N -e "SELECT COUNT(*) FROM \`${DB_NAME:-uniwiki}\`.universities" 2>/dev/null || echo 1)
if [ "${count:-1}" = 0 ]; then
  log "대학 목록 넣기(첫 배포)"
  with_app_env "cd '$target/server' && node scripts/seed-universities.js" || fail "대학 목록 넣기 실패"
fi

previous=$(readlink -f "$CURRENT_LINK" 2>/dev/null || true)
switch_to() {
  ln -sfn "$1" "$CURRENT_LINK.new"
  mv -T "$CURRENT_LINK.new" "$CURRENT_LINK"
}
switch_to "$target"
"$target/deploy/scripts/install-system-files.sh"
svc restart uniwiki
if ! health_check; then
  if [ -n "$previous" ] && [ -d "$previous" ]; then
    switch_to "$previous"
    svc restart uniwiki
    if ! health_check; then
      notify "긴급: 새 버전($short)도, 되돌린 이전 버전도 시작되지 않습니다. 서버 확인이 필요합니다(journalctl -u uniwiki)."
    fi
  fi
  fail "새 버전이 시작되지 않아 이전 버전으로 되돌렸습니다. journalctl -u uniwiki 확인"
fi

# 지금 버전과 최근 2개 릴리스만 남긴다.
current_real=$(readlink -f "$CURRENT_LINK")
find "$RELEASES_DIR" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | awk '{print $2}' \
  | grep -vx "$current_real" | tail -n +3 | while read -r old; do rm -rf "$old"; done

log "배포 완료: $short"
notify "배포 완료: $short ($(as_app "git -C '$REPO_DIR' log -1 --format=%s '$sha'" | cut -c1-80))"
