#!/usr/bin/env bash
# 복원 시험(매월 1일, 그리고 첫 백업 직후 한 번): 가장 최근 백업을 별도 DB에 복원해
# 문서·버전·이미지 참조와 공개 상태를 검증하고, 결과를 알린 뒤 시험용 DB를 지운다(명세 7·12절).
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

BACKUP_DIR=${BACKUP_DIR:-/var/backups/uniwiki}
latest=$(ls -1t "$BACKUP_DIR"/uniwiki-*.sql.gz 2>/dev/null | head -n 1 || true)
if [ -z "$latest" ]; then
  log "복원 시험: 아직 백업이 없습니다."
  exit 0
fi
target=uniwiki_restore_test
cleanup() { mysql -e "DROP DATABASE IF EXISTS \`$target\`" >/dev/null 2>&1 || true; }
trap cleanup EXIT
if "$(dirname "$(readlink -f "$0")")/restore-db.sh" "$latest" "$target" > "$STATE_DIR/last-restore-test.log" 2>&1; then
  date +%s > "$STATE_DIR/restore-test-passed"
  summary=$(mysql -N -e "SELECT CONCAT('문서 ', (SELECT COUNT(*) FROM \`$target\`.documents), ', 버전 ', (SELECT COUNT(*) FROM \`$target\`.document_revisions), ', 이미지 ', (SELECT COUNT(*) FROM \`$target\`.media))")
  notify "복원 시험 통과: $(basename "$latest") (${summary}, 참조·공개 상태 검증 통과)"
else
  notify "복원 시험 실패: $(basename "$latest"). $STATE_DIR/last-restore-test.log 확인 필요"
  exit 1
fi
