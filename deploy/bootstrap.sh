#!/usr/bin/env bash
# UniWiki 서버 한 번에 설치 (Ubuntu 24.04, root). 여러 번 실행해도 안전하다(이미 된 단계는 건너뜀).
#
#   curl -fsSL https://raw.githubusercontent.com/meaterick/uniwiki/main/deploy/bootstrap.sh | sudo DOMAIN=uniwiki.kr ADMIN_EMAILS=me@gmail.com bash
#
# OCI 스택(deploy/oci)으로 서버를 만들면 첫 부팅 때 cloud-init이 이 스크립트를 자동으로 실행한다.
# 입력값(환경 변수 또는 /etc/uniwiki/bootstrap.env):
#   DOMAIN             사이트 도메인. DNS A 레코드가 이 서버를 가리키면 HTTPS 인증서를 자동으로 받는다.
#   ADMIN_EMAILS       운영자가 될 Google 이메일(쉼표로 여러 개). 웹 설정 화면에서도 바꿀 수 있다.
#   LETSENCRYPT_EMAIL  인증서 만료 안내를 받을 이메일(선택)
#   SETUP_TOKEN        웹 설정 화면 토큰(없으면 만든다)
#   REPO_URL, BRANCH   코드 저장소(기본: GitHub meaterick/uniwiki main)
#   AUTO_DEPLOY        1이면 main에 테스트를 통과한 커밋이 올라올 때 자동 배포(기본 1)
#   OCI_NAMESPACE, BACKUP_BUCKET, LOG_BUCKET  OCI Object Storage(백업·로그 보관). OCI 스택이 넣어 준다.
#   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET    (선택) 웹 설정 화면 대신 미리 넣을 때
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive

CONF_DIR=/etc/uniwiki
UNIWIKI_HOME=/srv/uniwiki
STATE_DIR=/var/lib/uniwiki-ops
TEST_MODE=${UNIWIKI_TEST_MODE:-0}

log() { echo "[$(date '+%F %T')] $*"; }
step() { echo; log "== $*"; }
die() {
  log "오류: $*"
  exit 1
}
trap 'log "실패: 줄 ${LINENO}: ${BASH_COMMAND}"; echo "FAILED" > "$STATE_DIR/bootstrap-status"' ERR

[ "$(id -u)" = 0 ] || die "root로 실행해 주세요(sudo)."
mkdir -p "$CONF_DIR" "$STATE_DIR"
chmod 755 "$CONF_DIR"
chmod 700 "$STATE_DIR"
echo "RUNNING" > "$STATE_DIR/bootstrap-status"

# ---------------------------------------------------------------- 입력값
declare -A INPUT=()
for key in REPO_URL BRANCH DOMAIN ADMIN_EMAILS LETSENCRYPT_EMAIL SETUP_TOKEN AUTO_DEPLOY OCI_NAMESPACE \
  BACKUP_BUCKET LOG_BUCKET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET DB_NAME DB_USER GITHUB_TOKEN; do
  [ -n "${!key:-}" ] && INPUT[$key]=${!key}
done
if [ -f "$CONF_DIR/bootstrap.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$CONF_DIR/bootstrap.env"
  set +a
fi
for key in "${!INPUT[@]}"; do printf -v "$key" '%s' "${INPUT[$key]}"; done # 명령줄 값이 파일보다 우선

REPO_URL=${REPO_URL:-https://github.com/meaterick/uniwiki.git}
BRANCH=${BRANCH:-main}
DOMAIN=$(echo "${DOMAIN:-}" | tr 'A-Z' 'a-z' | sed 's/\.$//')
ADMIN_EMAILS=${ADMIN_EMAILS:-}
LETSENCRYPT_EMAIL=${LETSENCRYPT_EMAIL:-}
AUTO_DEPLOY=${AUTO_DEPLOY:-1}
BACKUP_BUCKET=${BACKUP_BUCKET:-uniwiki-backups}
LOG_BUCKET=${LOG_BUCKET:-uniwiki-logs}
OCI_NAMESPACE=${OCI_NAMESPACE:-}
DB_NAME=${DB_NAME:-uniwiki}
DB_USER=${DB_USER:-uniwiki}
if [ -n "$DOMAIN" ] && ! [[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]; then
  die "DOMAIN 형식이 아닙니다: $DOMAIN"
fi

write_kv() { # 파일 키 값 — 줄 단위로 바꾸거나 추가
  local file=$1 key=$2 value=$3
  touch "$file"
  if grep -q "^$key=" "$file"; then
    python3 - "$file" "$key" "$value" <<'PY'
import sys
path, key, value = sys.argv[1:4]
lines = open(path, encoding='utf-8').read().splitlines()
lines = [f'{key}={value}' if line.startswith(key + '=') else line for line in lines]
open(path, 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
PY
  else
    echo "$key=$value" >> "$file"
  fi
}
read_kv() { [ -f "$1" ] && sed -n "s/^$2=//p" "$1" | tail -n 1 || true; }

# ---------------------------------------------------------------- 1. 패키지
step "1. 네트워크·패키지"
for i in $(seq 1 90); do
  # 응답이 오기만 하면(상태 코드와 관계없이) 인터넷에 연결된 것이다.
  if curl -sS --max-time 5 -o /dev/null https://github.com; then break; fi
  [ "$i" = 90 ] && die "인터넷에 연결되지 않습니다."
  log "네트워크 대기 중…"
  sleep 10
done
apt-get update -qq
apt-get install -y -qq ca-certificates curl git gnupg nginx mysql-server certbot python3 logrotate \
  unattended-upgrades netfilter-persistent iptables-persistent >/dev/null 2>&1 \
  || apt-get install -y -qq ca-certificates curl git gnupg nginx mysql-server certbot python3 logrotate unattended-upgrades >/dev/null
node_major=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0)
if [ "${node_major:-0}" -lt 22 ]; then
  log "Node.js 22 설치"
  curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
  bash /tmp/nodesource_setup.sh >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
log "Node $(node -v), $(mysql --version | awk '{print $1, $2, $3}'), $(nginx -v 2>&1)"

# ---------------------------------------------------------------- 2. 시스템
step "2. 시스템 설정(시간대·스왑·방화벽·자동 보안 업데이트)"
if [ "$TEST_MODE" != 1 ]; then
  timedatectl set-timezone Asia/Seoul 2>/dev/null || ln -sf /usr/share/zoneinfo/Asia/Seoul /etc/localtime
  mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  if [ "$mem_mb" -lt 3000 ] && ! swapon --show | grep -q .; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo 'vm.swappiness=10' > /etc/sysctl.d/99-uniwiki-swappiness.conf
    sysctl -q --system || true
    log "스왑 2GB 만듦"
  fi
  # OCI Ubuntu 이미지는 서버 안 iptables가 22번 외에는 막는다. 80·443을 연다.
  if iptables -S INPUT 2>/dev/null | grep -q -- '-j REJECT'; then
    for port in 80 443; do
      if ! iptables -C INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
        line=$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" {print $1; exit}')
        iptables -I INPUT "${line:-1}" -p tcp -m state --state NEW --dport "$port" -j ACCEPT
      fi
    done
    netfilter-persistent save >/dev/null 2>&1 || true
    log "방화벽 80·443 열림"
  fi
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
fi

# ---------------------------------------------------------------- 3. 사용자·폴더·코드
step "3. 앱 사용자와 코드"
id uniwiki >/dev/null 2>&1 || useradd --system --create-home --home-dir "$UNIWIKI_HOME" --shell /bin/bash uniwiki
mkdir -p "$UNIWIKI_HOME/releases" /var/lib/uniwiki/evidence /var/log/uniwiki /var/backups/uniwiki /var/www/certbot
chown uniwiki:uniwiki "$UNIWIKI_HOME" "$UNIWIKI_HOME/releases" /var/lib/uniwiki /var/lib/uniwiki/evidence
chmod 755 "$UNIWIKI_HOME" "$UNIWIKI_HOME/releases" # Nginx가 화면 파일을 읽는다(비밀값은 /etc/uniwiki에만 있음)
chmod 700 /var/lib/uniwiki/evidence /var/backups/uniwiki
chown uniwiki:adm /var/log/uniwiki
chmod 750 /var/log/uniwiki
if [ ! -d "$UNIWIKI_HOME/repo/.git" ]; then
  runuser -u uniwiki -- git clone --quiet --branch "$BRANCH" "$REPO_URL" "$UNIWIKI_HOME/repo"
else
  runuser -u uniwiki -- git -C "$UNIWIKI_HOME/repo" remote set-url origin "$REPO_URL"
  runuser -u uniwiki -- git -C "$UNIWIKI_HOME/repo" fetch --quiet --prune origin
fi
runuser -u uniwiki -- git -C "$UNIWIKI_HOME/repo" checkout --quiet --detach "origin/$BRANCH"
SCRIPTS="$UNIWIKI_HOME/repo/deploy/scripts"
chmod +x "$SCRIPTS"/*.sh

# ---------------------------------------------------------------- 4. 설치 입력값 저장
BOOT_ENV=$CONF_DIR/bootstrap.env
touch "$BOOT_ENV"
chmod 600 "$BOOT_ENV"
for key in REPO_URL BRANCH DOMAIN LETSENCRYPT_EMAIL AUTO_DEPLOY DB_NAME; do write_kv "$BOOT_ENV" "$key" "${!key}"; done
[ -n "${GITHUB_TOKEN:-}" ] && write_kv "$BOOT_ENV" GITHUB_TOKEN "$GITHUB_TOKEN"
sed -i '/^ADMIN_EMAILS=/d;/^GOOGLE_CLIENT_SECRET=/d;/^SETUP_TOKEN=/d' "$BOOT_ENV" # 비밀값은 앱 설정 파일에만 둔다

# ---------------------------------------------------------------- 5. MySQL
step "4. MySQL"
cnf=/etc/mysql/mysql.conf.d/zz-uniwiki.cnf
install -m 644 "$UNIWIKI_HOME/repo/deploy/mysql/zz-uniwiki.cnf" "$cnf.new"
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$mem_mb" -ge 6000 ]; then pool=1G; elif [ "$mem_mb" -ge 3000 ]; then pool=512M; else pool=192M; fi
sed -i "s/^innodb_buffer_pool_size = .*/innodb_buffer_pool_size = $pool/" "$cnf.new"
if ! cmp -s "$cnf.new" "$cnf"; then
  mv "$cnf.new" "$cnf"
  if [ "$TEST_MODE" = 1 ]; then service mysql restart >/dev/null; else systemctl restart mysql; fi
  log "MySQL 설정 적용(버퍼 $pool)"
else
  rm -f "$cnf.new"
  [ "$TEST_MODE" = 1 ] && { service mysql status >/dev/null 2>&1 || service mysql start >/dev/null; }
fi
# 앱 사용자가 소켓으로 접속할 수 있어야 한다(Ubuntu 기본값 755. 다르게 만들어진 경우 대비).
[ -d /var/run/mysqld ] && chmod 755 /var/run/mysqld
APP_ENV=$CONF_DIR/uniwiki.env
db_password=$(read_kv "$APP_ENV" DB_PASSWORD)
[ -n "$db_password" ] || db_password=$(openssl rand -base64 30 | tr -dc 'A-Za-z0-9' | cut -c1-28)
mysql <<SQL
CREATE DATABASE IF NOT EXISTS \`$DB_NAME\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS '$DB_USER'@'localhost' IDENTIFIED BY '$db_password';
ALTER USER '$DB_USER'@'localhost' IDENTIFIED BY '$db_password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES ON \`$DB_NAME\`.* TO '$DB_USER'@'localhost';
SQL

# ---------------------------------------------------------------- 6. 앱 설정·비밀값
step "5. 앱 설정 파일과 비밀값"
touch "$APP_ENV"
chown root:uniwiki "$APP_ENV"
chmod 640 "$APP_ENV"
set_default() { [ -n "$(read_kv "$APP_ENV" "$1")" ] || write_kv "$APP_ENV" "$1" "$2"; }
write_kv "$APP_ENV" NODE_ENV production
write_kv "$APP_ENV" HOST 127.0.0.1
write_kv "$APP_ENV" PORT 3000
write_kv "$APP_ENV" TRUST_PROXY 1
write_kv "$APP_ENV" DB_SOCKET /var/run/mysqld/mysqld.sock
write_kv "$APP_ENV" DB_NAME "$DB_NAME"
write_kv "$APP_ENV" DB_USER "$DB_USER"
write_kv "$APP_ENV" DB_PASSWORD "$db_password"
write_kv "$APP_ENV" EVIDENCE_DIR /var/lib/uniwiki/evidence
write_kv "$APP_ENV" SETTINGS_FILE /var/lib/uniwiki/settings.json
write_kv "$APP_ENV" LOG_DIR /var/log/uniwiki
set_default EVIDENCE_KEY "$(openssl rand -base64 32)"
set_default SETUP_TOKEN "${SETUP_TOKEN:-$(openssl rand -hex 24)}"
[ -n "${SETUP_TOKEN:-}" ] && write_kv "$APP_ENV" SETUP_TOKEN "$SETUP_TOKEN"
set_default SITE_ORIGIN "http://${DOMAIN:-localhost}"
set_default MEDIA_CONCURRENCY 1
[ -n "${GOOGLE_CLIENT_ID:-}" ] && write_kv "$APP_ENV" GOOGLE_CLIENT_ID "$GOOGLE_CLIENT_ID"
[ -n "${GOOGLE_CLIENT_SECRET:-}" ] && write_kv "$APP_ENV" GOOGLE_CLIENT_SECRET "$GOOGLE_CLIENT_SECRET"
if [ "$TEST_MODE" = 1 ]; then
  write_kv "$APP_ENV" JOBS_ENABLED false
  write_kv "$APP_ENV" SETUP_REQUIRES_HTTPS false
fi
SETUP_TOKEN=$(read_kv "$APP_ENV" SETUP_TOKEN)

# 운영자 이메일은 웹 설정 파일에 넣는다(웹 화면에서 바꿀 수 있게).
if [ -n "$ADMIN_EMAILS" ]; then
  runuser -u uniwiki -- python3 - /var/lib/uniwiki/settings.json "$ADMIN_EMAILS" <<'PY'
import json, os, sys
path, raw = sys.argv[1], sys.argv[2]
data = {}
if os.path.exists(path):
    data = json.load(open(path))
emails = [e.strip().lower() for e in raw.replace(';', ',').split(',') if e.strip()]
merged = list(dict.fromkeys((data.get('adminEmails') or []) + emails))
data['adminEmails'] = merged
tmp = path + '.tmp'
with open(tmp, 'w') as handle:
    json.dump(data, handle, ensure_ascii=False, indent=2)
os.chmod(tmp, 0o600)
os.replace(tmp, path)
PY
fi

# ---------------------------------------------------------------- 7. Object Storage(OCI)
step "6. 백업·로그 보관 장소"
OPS_ENV=$CONF_DIR/ops.env
touch "$OPS_ENV"
chmod 600 "$OPS_ENV"
on_oci=0
curl -fsS --max-time 3 -H 'Authorization: Bearer Oracle' http://169.254.169.254/opc/v2/instance/ -o /dev/null 2>/dev/null && on_oci=1
oci_cli=$(read_kv "$OPS_ENV" OCI_CLI)
if [ "$on_oci" = 1 ] && [ "$TEST_MODE" != 1 ]; then
  if [ ! -x /root/bin/oci ]; then
    log "OCI CLI 설치(1~2분)"
    curl -fsSL https://raw.githubusercontent.com/oracle/oci-cli/master/scripts/install/install.sh -o /tmp/oci-install.sh
    bash /tmp/oci-install.sh --accept-all-defaults >/dev/null 2>&1 || log "경고: OCI CLI 설치 실패(백업은 서버 안에만 저장)"
  fi
  [ -x /root/bin/oci ] && oci_cli=/root/bin/oci
  if [ -z "$OCI_NAMESPACE" ] && [ -n "$oci_cli" ]; then
    OCI_NAMESPACE=$("$oci_cli" os ns get --auth instance_principal 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"])' 2>/dev/null || true)
  fi
fi
write_kv "$OPS_ENV" OCI_CLI "${oci_cli:-oci}"
write_kv "$OPS_ENV" OCI_NAMESPACE "$OCI_NAMESPACE"
write_kv "$OPS_ENV" BACKUP_BUCKET "$BACKUP_BUCKET"
write_kv "$OPS_ENV" LOG_BUCKET "$LOG_BUCKET"
write_kv "$OPS_ENV" BACKUP_DIR /var/backups/uniwiki
[ -n "$(read_kv "$OPS_ENV" DISK_ALERT_PERCENT)" ] || write_kv "$OPS_ENV" DISK_ALERT_PERCENT 80
[ -n "$(read_kv "$OPS_ENV" LOCAL_LOG_DAYS)" ] || write_kv "$OPS_ENV" LOCAL_LOG_DAYS 7
[ -n "$(read_kv "$OPS_ENV" AUTO_DEPLOY_CHECKS)" ] || write_kv "$OPS_ENV" AUTO_DEPLOY_CHECKS test
if [ -n "$OCI_NAMESPACE" ]; then
  write_kv "$OPS_ENV" ALLOW_LOCAL_ONLY_BACKUP 0
  log "Object Storage: $OCI_NAMESPACE / $BACKUP_BUCKET, $LOG_BUCKET"
else
  write_kv "$OPS_ENV" ALLOW_LOCAL_ONLY_BACKUP 1
  log "Object Storage 없음: 백업은 서버 안(/var/backups/uniwiki)에만, 로그는 서버에 30일 보관"
fi

# ---------------------------------------------------------------- 8. 배포·Nginx·HTTPS
step "7. 첫 배포(의존성 설치·빌드·마이그레이션, 5~15분)"
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/uniwiki-reload-nginx
chmod +x /etc/letsencrypt/renewal-hooks/deploy/uniwiki-reload-nginx
if ! "$SCRIPTS/deploy.sh" "$BRANCH"; then
  [ -L "$UNIWIKI_HOME/current" ] || die "첫 배포에 실패했습니다. $STATE_DIR/last-build.log 를 확인하세요."
  log "경고: 새 버전 배포는 실패했지만 기존 버전으로 계속 동작합니다."
fi

step "8. Nginx·HTTPS"
"$UNIWIKI_HOME/current/deploy/scripts/ensure-cert.sh" || log "경고: HTTPS 준비는 5분마다 자동으로 다시 시도합니다."

# ---------------------------------------------------------------- 요약
origin=$(read_kv "$APP_ENV" SITE_ORIGIN)
public=$(curl -fsS --max-time 5 https://checkip.amazonaws.com 2>/dev/null | tr -d '[:space:]' || true)
summary=/root/uniwiki-setup.txt
{
  echo "UniWiki 설치 완료 ($(date '+%F %T'))"
  echo
  echo "사이트 주소: $origin"
  [ -n "$DOMAIN" ] && echo "설정 링크:   https://$DOMAIN/setup?token=$SETUP_TOKEN"
  [ -z "$DOMAIN" ] && echo "설정 링크:   (도메인을 정한 뒤) https://도메인/setup?token=$SETUP_TOKEN"
  echo
  if [ -n "$DOMAIN" ] && [[ "$origin" != https://* ]]; then
    echo "할 일: 도메인 DNS에 A 레코드 '$DOMAIN → ${public:-서버 공인 IP}'를 넣으세요."
    echo "       DNS가 반영되면 5분 안에 HTTPS 인증서를 자동으로 받습니다."
  fi
  [ -z "$DOMAIN" ] && echo "할 일: DOMAIN=도메인 을 지정해 이 스크립트를 다시 실행하세요(Google 로그인에 도메인이 필요합니다)."
  echo "그다음: 설정 링크를 열어 Google 로그인과 운영자 이메일을 넣으면 끝입니다."
  echo "이후 main 브랜치에 병합하면 테스트 통과 후 자동으로 배포됩니다."
} > "$summary"
chmod 600 "$summary"
echo
cat "$summary"
echo "DONE" > "$STATE_DIR/bootstrap-status"
