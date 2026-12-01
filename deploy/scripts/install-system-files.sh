#!/usr/bin/env bash
# 지금 릴리스(/srv/uniwiki/current)의 systemd 유닛·logrotate 설정을 시스템에 반영한다.
# 배포할 때마다 실행되므로 유닛을 고치면 다음 배포 때 자동으로 적용된다.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

source_dir="$CURRENT_LINK/deploy"
install -m 644 "$source_dir/logrotate/uniwiki" /etc/logrotate.d/uniwiki

if [ "$TEST_MODE" = 1 ]; then
  log "(시험 모드) systemd 유닛 설치 건너뜀"
  exit 0
fi

changed=0
for unit in "$source_dir"/systemd/*.service "$source_dir"/systemd/*.timer "$source_dir"/systemd/*.path; do
  [ -f "$unit" ] || continue
  name=$(basename "$unit")
  if ! cmp -s "$unit" "/etc/systemd/system/$name"; then
    install -m 644 "$unit" "/etc/systemd/system/$name"
    changed=1
  fi
done
[ "$changed" = 1 ] && systemctl daemon-reload

systemctl enable --quiet uniwiki.service
timers=(uniwiki-backup.timer uniwiki-diskcheck.timer uniwiki-cert.timer uniwiki-settings.path uniwiki-restore-test.timer)
[ "${AUTO_DEPLOY:-1}" = 1 ] && timers+=(uniwiki-autodeploy.timer)
# 로그 이관은 Object Storage가 설정된 경우에만(없으면 서버에 30일 보관)
[ -n "${OCI_NAMESPACE:-}" ] && timers+=(uniwiki-logship.timer)
systemctl enable --now --quiet "${timers[@]}"
[ "${AUTO_DEPLOY:-1}" = 1 ] || systemctl disable --now --quiet uniwiki-autodeploy.timer 2>/dev/null || true
[ -n "${OCI_NAMESPACE:-}" ] || systemctl disable --now --quiet uniwiki-logship.timer 2>/dev/null || true
