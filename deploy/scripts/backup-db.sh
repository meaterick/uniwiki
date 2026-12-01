#!/usr/bin/env bash
# DB 전체 백업(매일). 문서·버전·이미지(BLOB)·운영 조치가 모두 들어간다. 증빙 원본은 DB 밖이라 들어가지 않는다.
# 사용법: backup-db.sh [daily|predeploy|manual]
# 보관: Object Storage daily/ 7일, weekly/(일요일) 4주 — 버킷 수명 주기 규칙으로 지운다. 서버에는 최근 3개만 둔다.
set -euo pipefail
. "$(dirname "$0")/common.sh"

label=${1:-daily}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/uniwiki}
DB_NAME=${DB_NAME:-uniwiki}
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
trap 'notify "DB 백업 실패(${label}). journalctl -u uniwiki-backup 확인 필요"' ERR

stamp=$(date +%Y%m%d-%H%M%S)
file="$BACKUP_DIR/uniwiki-${label}-${stamp}.sql.gz"
log "백업 시작: $file"
# root는 소켓 인증(auth_socket)으로 접속한다. --single-transaction으로 잠금 없이 일관된 스냅샷을 뜬다.
mysqldump --single-transaction --quick --routines --triggers --events --hex-blob \
  --set-gtid-purged=OFF --default-character-set=utf8mb4 --databases "$DB_NAME" | gzip -6 > "$file.part"
mv "$file.part" "$file"
gzip -t "$file"
sha256sum "$file" > "$file.sha256"
log "백업 크기: $(du -h "$file" | cut -f1)"

if object_storage_ready && [ -n "${BACKUP_BUCKET:-}" ]; then
  prefixes=("$label")
  [ "$label" = daily ] && [ "$(date +%u)" = 7 ] && prefixes+=("weekly")
  for prefix in "${prefixes[@]}"; do
    name="${prefix}/$(basename "$file")"
    upload "$file" "$BACKUP_BUCKET" "$name"
    upload "$file.sha256" "$BACKUP_BUCKET" "$name.sha256"
    verify_upload "$file" "$BACKUP_BUCKET" "$name"
    log "업로드 확인: $BACKUP_BUCKET/$name"
  done
else
  if [ "${ALLOW_LOCAL_ONLY_BACKUP:-0}" != 1 ]; then
    notify "Object Storage가 설정되지 않아 백업을 서버 안에만 저장했습니다($file). ops.env의 OCI_NAMESPACE·BACKUP_BUCKET을 설정하세요."
    exit 1
  fi
  log "경고: 서버 안에만 저장(ALLOW_LOCAL_ONLY_BACKUP=1)"
fi

# 서버에는 최근 3개만 남긴다(디스크 절약)
ls -1t "$BACKUP_DIR"/uniwiki-*.sql.gz 2>/dev/null | tail -n +4 | while read -r old; do rm -f "$old" "$old.sha256"; done
date +%s > "$STATE_DIR/last-backup-success"
log "백업 완료"
# 복원 시험을 아직 한 번도 통과하지 않았으면 첫 백업 직후에 바로 해 본다.
if [ ! -f "$STATE_DIR/restore-test-passed" ] && [ "$label" = daily ] && [ "$TEST_MODE" != 1 ]; then
  systemctl start --no-block uniwiki-restore-test.service || true
fi
