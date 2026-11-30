#!/usr/bin/env bash
# 백업을 별도 데이터베이스(기본: uniwiki_restore)에 복원하고 참조·공개 상태를 검증한다.
# 운영 DB를 덮어쓰지 않는다. 실제 장애 복구 절차는 docs/server-setup.md '장애 복구'를 따른다.
# 사용법: restore-db.sh <백업.sql.gz | Object Storage 객체 이름(daily/...)> [복원할 DB 이름]
set -euo pipefail
. "$(dirname "$0")/common.sh"

source_file=${1:?백업 파일 또는 객체 이름을 주세요}
target=${2:-uniwiki_restore}
if [ "$target" = "${DB_NAME:-uniwiki}" ] && [ "${I_KNOW_THIS_OVERWRITES_PRODUCTION:-}" != yes ]; then
  echo "운영 DB 이름($target)으로는 복원하지 않습니다. 정말 필요하면 I_KNOW_THIS_OVERWRITES_PRODUCTION=yes 를 붙이세요." >&2
  exit 1
fi

if [ ! -f "$source_file" ]; then
  object_storage_ready || { echo "로컬 파일이 없고 Object Storage 설정도 없습니다." >&2; exit 1; }
  tmp_dir=$(mktemp -d)
  trap 'rm -rf "$tmp_dir"' EXIT
  "$OCI_CLI" os object get --auth instance_principal --namespace "$OCI_NAMESPACE" \
    --bucket-name "$BACKUP_BUCKET" --name "$source_file" --file "$tmp_dir/backup.sql.gz" >/dev/null
  source_file="$tmp_dir/backup.sql.gz"
fi
gzip -t "$source_file"

log "복원 대상 DB: $target"
mysql -e "DROP DATABASE IF EXISTS \`$target\`; CREATE DATABASE \`$target\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"
gunzip -c "$source_file" \
  | sed -e '/^CREATE DATABASE /d' -e "s/^USE \`[^\`]*\`;/USE \`$target\`;/" \
  | mysql "$target"
log "가져오기 완료. 검증을 시작합니다."

mysql --table "$target" < "$(dirname "$0")/../sql/restore-summary.sql"
problems=$(mysql -N "$target" < "$(dirname "$0")/../sql/verify-restore.sql" | awk -F'\t' '$2 != 0 {print}')
if [ -n "$problems" ]; then
  echo "검증 실패 항목:" >&2
  echo "$problems" >&2
  exit 2
fi
log "검증 통과: 문서·버전·이미지 참조와 공개 상태가 일관됩니다."
