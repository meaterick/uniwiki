#!/usr/bin/env bash
# 회전·압축된 로그(*.gz)를 Object Storage로 옮긴다. 업로드 크기를 확인한 뒤에만 '이관 완료'로 표시하고,
# 이관을 마친 파일은 LOCAL_LOG_DAYS(기본 7일)가 지나면 서버에서 지운다. 실패하면 다음 실행 때 다시 시도하고 경보를 보낸다.
set -euo pipefail
. "$(dirname "$0")/common.sh"

LOG_DIRS=${LOG_DIRS:-"/var/log/uniwiki /var/log/nginx"}
LOCAL_LOG_DAYS=${LOCAL_LOG_DAYS:-7}
shipped_list="$STATE_DIR/shipped-logs.txt"
touch "$shipped_list"

if ! object_storage_ready || [ -z "${LOG_BUCKET:-}" ]; then
  notify "로그 이관 설정이 없습니다(OCI_NAMESPACE·LOG_BUCKET). 로그가 서버 디스크에만 쌓입니다."
  exit 1
fi

failures=0
host=$(hostname -s)
for dir in $LOG_DIRS; do
  for file in "$dir"/uniwiki*.log-*.gz "$dir"/app.log-*.gz "$dir"/access.log-*.gz "$dir"/audit.log-*.gz; do
    [ -f "$file" ] || continue
    key="$file:$(stat -c %s "$file")"
    if ! grep -qxF "$key" "$shipped_list"; then
      name="logs/${host}/$(basename "$dir")/$(date -r "$file" +%Y/%m)/$(basename "$file")"
      if upload "$file" "$LOG_BUCKET" "$name" && verify_upload "$file" "$LOG_BUCKET" "$name"; then
        echo "$key" >> "$shipped_list"
        log "이관: $file → $name"
      else
        failures=$((failures + 1))
        log "이관 실패: $file"
        continue
      fi
    fi
    # 이관을 확인한 파일만, 일정 기간이 지나면 서버에서 지운다.
    if [ -n "$(find "$file" -mtime +"$LOCAL_LOG_DAYS" -print)" ]; then
      rm -f "$file"
      grep -vxF "$key" "$shipped_list" > "$shipped_list.tmp" || true
      mv "$shipped_list.tmp" "$shipped_list"
      log "로컬 정리: $file"
    fi
  done
done

if [ "$failures" -gt 0 ]; then
  notify "로그 이관 실패 ${failures}건. 다음 실행 때 다시 시도합니다. 디스크 사용량: $(df --output=pcent / | tail -1 | tr -d ' ')"
  exit 1
fi
