#!/usr/bin/env bash
# 운영 스크립트 공통 함수. 설정은 /etc/uniwiki 아래 파일에서 읽는다.
#   bootstrap.env : 설치 입력값(저장소, 브랜치, 도메인, 자동 배포 등) — bootstrap.sh가 만든다
#   ops.env       : 백업·로그 이관·경보(OCI Object Storage 등)
#   uniwiki.env   : 앱 설정·비밀값(앱 사용자 uniwiki가 읽음)
set -euo pipefail

CONF_DIR=${CONF_DIR:-/etc/uniwiki}
BOOT_ENV=$CONF_DIR/bootstrap.env
OPS_ENV=$CONF_DIR/ops.env
APP_ENV=$CONF_DIR/uniwiki.env

if [ -z "${UNIWIKI_ENV_LOADED:-}" ]; then
  for file in "$BOOT_ENV" "$OPS_ENV"; do
    if [ -r "$file" ]; then
      set -a
      # shellcheck disable=SC1090
      . "$file"
      set +a
    fi
  done
  UNIWIKI_ENV_LOADED=1
fi

UNIWIKI_HOME=${UNIWIKI_HOME:-/srv/uniwiki}
REPO_DIR=$UNIWIKI_HOME/repo
RELEASES_DIR=$UNIWIKI_HOME/releases
CURRENT_LINK=$UNIWIKI_HOME/current
BRANCH=${BRANCH:-main}
SETTINGS_FILE=${SETTINGS_FILE:-/var/lib/uniwiki/settings.json}
STATE_DIR=${STATE_DIR:-/var/lib/uniwiki-ops}
OCI_CLI=${OCI_CLI:-oci}
TEST_MODE=${UNIWIKI_TEST_MODE:-0}
mkdir -p "$STATE_DIR"

log() {
  echo "[$(date '+%F %T')] $*"
}

# KEY=VALUE 파일에서 값 읽기·쓰기(값에 공백·따옴표를 쓰지 않는다)
env_get() {
  [ -f "$1" ] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1
}

env_set() {
  python3 - "$1" "$2" "$3" <<'PY'
import os, sys
path, key, value = sys.argv[1:4]
lines = open(path, encoding='utf-8').read().splitlines() if os.path.exists(path) else []
out, done = [], False
for line in lines:
    if line.startswith(key + '='):
        if not done:
            out.append(f'{key}={value}')
            done = True
        continue
    out.append(line)
if not done:
    out.append(f'{key}={value}')
with open(path, 'w', encoding='utf-8') as handle:
    handle.write('\n'.join(out) + '\n')
PY
}

# 웹 설정 파일(settings.json) 값 읽기
settings_get() {
  [ -r "$SETTINGS_FILE" ] || return 0
  python3 -c 'import json,sys
try:
    value = json.load(open(sys.argv[1])).get(sys.argv[2], "")
except Exception:
    value = ""
print(value if isinstance(value, str) else "")' "$SETTINGS_FILE" "$1"
}

# 앱 사용자(uniwiki)로 실행
as_app() {
  runuser -u uniwiki -- env HOME="$UNIWIKI_HOME" bash -c "$*"
}

# 앱 설정(uniwiki.env)을 읽은 상태로 앱 사용자로 실행
with_app_env() {
  runuser -u uniwiki -- env HOME="$UNIWIKI_HOME" bash -c "set -a; . '$APP_ENV'; set +a; $*"
}

# 서비스 제어. 시험 모드(systemd 없는 컨테이너)에서는 직접 띄운다.
svc() {
  local action=$1 name=$2
  if [ "$TEST_MODE" != 1 ]; then
    systemctl "$action" "$name"
    return
  fi
  case "$name" in
    uniwiki | uniwiki.service)
      if [ -f "$STATE_DIR/test-app.pid" ]; then
        kill "$(cat "$STATE_DIR/test-app.pid")" 2>/dev/null || true
        sleep 1
      fi
      if [ "$action" != stop ]; then
        runuser -u uniwiki -- env HOME="$UNIWIKI_HOME" bash -c \
          "set -a; . '$APP_ENV'; set +a; cd '$CURRENT_LINK/server' && exec node src/index.js" \
          >> "$STATE_DIR/test-app.log" 2>&1 9>&- &
        echo $! > "$STATE_DIR/test-app.pid"
      fi
      ;;
    nginx | nginx.service)
      if pgrep -x nginx >/dev/null; then nginx -s reload; else nginx 9>&-; fi
      ;;
    mysql | mysql.service)
      service mysql "$action" >/dev/null
      ;;
    *) log "(시험 모드) $action $name 건너뜀" ;;
  esac
}

health_check() {
  local i
  for i in $(seq 1 45); do
    if curl -fsS --max-time 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

release_sha() {
  python3 -c 'import json,sys
try:
    print(json.load(open(sys.argv[1])).get("sha", ""))
except Exception:
    print("")' "${1:-$CURRENT_LINK}/release.json"
}

public_ip() {
  local cache="$STATE_DIR/public-ip" url ip
  if [ -f "$cache" ] && [ $(($(date +%s) - $(stat -c %Y "$cache"))) -lt 600 ]; then
    cat "$cache"
    return 0
  fi
  for url in https://checkip.amazonaws.com https://api.ipify.org https://ifconfig.me/ip; do
    ip=$(curl -fsS --max-time 5 "$url" 2>/dev/null | tr -d '[:space:]' || true)
    if [[ "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
      echo "$ip" | tee "$cache"
      return 0
    fi
  done
  return 1
}

# 경보: 시스템 로그(journalctl -t uniwiki-ops)에 남기고, 디스코드 웹훅이 있으면(웹 설정 또는 ops.env) 보낸다.
notify() {
  local message="[UniWiki $(hostname -s)] $1" webhook payload
  logger -t uniwiki-ops -p user.warning -- "$message" 2>/dev/null || true
  echo "$message" >&2
  webhook=${DISCORD_WEBHOOK_URL:-}
  [ -n "$webhook" ] || webhook=$(settings_get discordWebhookUrl)
  if [ -n "$webhook" ]; then
    payload=$(python3 -c 'import json,sys; print(json.dumps({"content": sys.argv[1][:1900]}))' "$message")
    curl -fsS -m 15 -H 'Content-Type: application/json' -d "$payload" "$webhook" >/dev/null \
      || logger -t uniwiki-ops -p user.err "디스코드 알림 전송 실패" 2>/dev/null || true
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
