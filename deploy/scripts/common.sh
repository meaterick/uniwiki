#!/usr/bin/env bash
# 운영 스크립트 공통 함수. /etc/uniwiki/ops.env 값을 쓴다(systemd EnvironmentFile 또는 직접 source).
set -euo pipefail

if [ -z "${OPS_ENV_LOADED:-}" ] && [ -r /etc/uniwiki/ops.env ]; then
  set -a
  # shellcheck disable=SC1091
  . /etc/uniwiki/ops.env
  set +a
  OPS_ENV_LOADED=1
fi

OCI_CLI=${OCI_CLI:-oci}
STATE_DIR=${STATE_DIR:-/var/lib/uniwiki-ops}
mkdir -p "$STATE_DIR"

log() {
  echo "[$(date '+%F %T')] $*"
}

# 경보: 항상 시스템 로그(journalctl -t uniwiki-ops)에 남기고, DISCORD_WEBHOOK_URL이 있으면 디스코드로도 보낸다.
notify() {
  local message="[UniWiki $(hostname -s)] $1"
  logger -t uniwiki-ops -p user.warning -- "$message" || true
  echo "$message" >&2
  if [ -n "${DISCORD_WEBHOOK_URL:-}" ]; then
    local payload
    payload=$(python3 -c 'import json,sys; print(json.dumps({"content": sys.argv[1][:1900]}))' "$message")
    curl -fsS -m 15 -H 'Content-Type: application/json' -d "$payload" "$DISCORD_WEBHOOK_URL" >/dev/null \
      || logger -t uniwiki-ops -p user.err "디스코드 알림 전송 실패"
  fi
}

object_storage_ready() {
  [ -n "${OCI_NAMESPACE:-}" ] && command -v "$OCI_CLI" >/dev/null 2>&1
}

# upload <파일> <버킷> <객체 이름> : 인스턴스 주체(instance principal) 인증으로 올린다(서버에 키를 두지 않음).
upload() {
  "$OCI_CLI" os object put --auth instance_principal --namespace "$OCI_NAMESPACE" \
    --bucket-name "$2" --file "$1" --name "$3" --force --no-retry >/dev/null
}

# 올린 객체의 크기가 로컬 파일과 같은지 확인한다.
verify_upload() {
  local remote_size local_size
  remote_size=$("$OCI_CLI" os object head --auth instance_principal --namespace "$OCI_NAMESPACE" \
    --bucket-name "$2" --name "$3" 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("content-length",""))')
  local_size=$(stat -c %s "$1")
  [ "$remote_size" = "$local_size" ]
}
