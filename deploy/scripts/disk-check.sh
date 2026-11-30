#!/usr/bin/env bash
# 디스크 사용량이 DISK_ALERT_PERCENT(기본 80%)를 넘으면 경보한다(같은 경보는 6시간에 한 번).
# 마지막 백업 성공이 30시간 넘게 없어도 경보한다.
set -euo pipefail
. "$(dirname "$0")/common.sh"

threshold=${DISK_ALERT_PERCENT:-80}
for mount in / ${EXTRA_MOUNTS:-}; do
  usage=$(df --output=pcent "$mount" | tail -1 | tr -dc '0-9')
  marker="$STATE_DIR/disk-alert-$(echo "$mount" | tr '/' '_')"
  if [ "$usage" -ge "$threshold" ]; then
    if [ ! -f "$marker" ] || [ $(( $(date +%s) - $(stat -c %Y "$marker") )) -gt 21600 ]; then
      biggest=$(du -xsh /var/log /var/lib/mysql /var/backups /var/lib/uniwiki 2>/dev/null | sort -rh | head -3 | tr '\n' ' ')
      notify "디스크 ${mount} 사용량 ${usage}% (기준 ${threshold}%). 큰 디렉터리: ${biggest}"
      touch "$marker"
    fi
  else
    rm -f "$marker"
  fi
done

last="$STATE_DIR/last-backup-success"
if [ -f "$last" ] && [ $(( $(date +%s) - $(cat "$last") )) -gt 108000 ]; then
  marker="$STATE_DIR/backup-stale-alert"
  if [ ! -f "$marker" ] || [ $(( $(date +%s) - $(stat -c %Y "$marker") )) -gt 21600 ]; then
    notify "마지막 DB 백업 성공이 30시간 넘게 없습니다. systemctl status uniwiki-backup 확인 필요"
    touch "$marker"
  fi
fi
