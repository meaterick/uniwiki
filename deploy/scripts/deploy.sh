#!/usr/bin/env bash
# 새 버전 배포. 순서: 코드 받기 → 의존성·빌드 → 배포 전 백업(복구 지점) → 마이그레이션 → 재시작 → 상태 확인
# 마이그레이션이 실패하면 여기서 멈춘다(재시작하지 않음). 되돌리기는 docs/server-setup.md '배포 실패 시'.
# 사용법: sudo /srv/uniwiki/app/deploy/scripts/deploy.sh [브랜치·태그(기본 main)]
set -euo pipefail
APP_DIR=${APP_DIR:-/srv/uniwiki/app}
ENV_FILE=${ENV_FILE:-/etc/uniwiki/uniwiki.env}
ref=${1:-main}
as_app() { sudo -u uniwiki -H bash -c "cd '$APP_DIR' && $*"; }
with_env() { sudo -u uniwiki -H bash -c "set -a; . '$ENV_FILE'; set +a; cd '$APP_DIR' && $*"; }

echo "== 1. 코드 받기: $ref"
as_app "git fetch --tags --prune origin"
if as_app "git rev-parse --verify --quiet origin/$ref" >/dev/null; then
  as_app "git checkout --detach origin/$ref"
else
  as_app "git checkout --detach $ref"
fi
as_app "git log -1 --oneline"

echo "== 2. 의존성 설치와 화면 빌드"
as_app "npm ci --no-audit --no-fund"
as_app "npm run build"

echo "== 3. 배포 전 백업(복구 지점)"
"$APP_DIR/deploy/scripts/backup-db.sh" predeploy

echo "== 4. 마이그레이션"
with_env "npm run migrate -- --dry-run"
with_env "npm run migrate"

echo "== 5. 재시작과 상태 확인"
systemctl restart uniwiki
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null; then
    echo "배포 완료: $(as_app 'git log -1 --oneline')"
    exit 0
  fi
  sleep 2
done
echo "상태 확인 실패: journalctl -u uniwiki -n 100 으로 원인을 보세요." >&2
exit 1
