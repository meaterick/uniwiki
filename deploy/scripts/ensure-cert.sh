#!/usr/bin/env bash
# Nginx 설정과 HTTPS 인증서를 알아서 맞춘다(5분마다, 그리고 웹 설정이 바뀔 때 실행).
# - 도메인 DNS가 이 서버를 가리키면 Let's Encrypt 인증서를 받고 HTTPS로 전환한다.
# - 웹 설정에서 도메인을 바꾸면, 새 도메인 인증서를 받은 뒤에 주소를 바꾼다(그 전까지는 기존 주소 유지).
# - 인증서 갱신은 certbot.timer가 하고, 갱신 후 nginx를 다시 읽는다.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

TEMPLATE_DIR="$CURRENT_LINK/deploy/nginx"
[ -d "$TEMPLATE_DIR" ] || TEMPLATE_DIR="$REPO_DIR/deploy/nginx"
NGINX_SITE=/etc/nginx/sites-available/uniwiki.conf
LE_LIVE=/etc/letsencrypt/live
BACKOFF_SECONDS=1800

cert_exists() {
  [ -n "$1" ] && [ -s "$LE_LIVE/$1/fullchain.pem" ] && [ -s "$LE_LIVE/$1/privkey.pem" ]
}

dns_points_here() {
  local ip
  ip=$(public_ip) || return 1
  getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u | grep -qx "$ip"
}

render() {
  local mode=$1 domain=$2 temp
  temp=$(mktemp)
  sed -e "s|__DOMAIN__|$domain|g" -e "s|__APP_ROOT__|$CURRENT_LINK|g" "$TEMPLATE_DIR/uniwiki-$mode.conf.template" > "$temp"
  # IPv6가 꺼진 서버에서는 [::] 줄을 뺀다
  [ -f /proc/net/if_inet6 ] || sed -i '/listen \[::\]/d' "$temp"
  if [ -f "$NGINX_SITE" ] && cmp -s "$temp" "$NGINX_SITE"; then
    rm -f "$temp"
    return 0
  fi
  install -m 644 "$temp" "$NGINX_SITE"
  rm -f "$temp"
  ln -sfn "$NGINX_SITE" /etc/nginx/sites-enabled/uniwiki.conf
  rm -f /etc/nginx/sites-enabled/default
  nginx -t -q
  svc reload nginx
  log "Nginx 설정 적용: $mode ${domain:-(도메인 없음)}"
}

obtain() {
  local domain=$1 marker="$STATE_DIR/cert-failed-$1"
  if [ -f "$marker" ] && [ $(($(date +%s) - $(stat -c %Y "$marker"))) -lt $BACKOFF_SECONDS ]; then
    return 1
  fi
  if [ "$TEST_MODE" = 1 ]; then
    log "(시험 모드) 인증서 발급 건너뜀: $domain"
    return 1
  fi
  local account=(--register-unsafely-without-email)
  [ -n "${LETSENCRYPT_EMAIL:-}" ] && account=(-m "$LETSENCRYPT_EMAIL")
  mkdir -p /var/www/certbot
  if certbot certonly --webroot -w /var/www/certbot -d "$domain" --non-interactive --agree-tos \
    --keep-until-expiring "${account[@]}"; then
    rm -f "$marker"
    return 0
  fi
  touch "$marker"
  notify "HTTPS 인증서 발급 실패($domain). 80번 포트가 열려 있는지, DNS가 이 서버를 가리키는지 확인해 주세요. 30분 뒤 다시 시도합니다."
  return 1
}

active=${DOMAIN:-}
desired=$(settings_get domain)
desired=${desired:-$active}

# 원하는 도메인의 인증서가 아직 없으면, 지금 설정으로 ACME 응답이 가능하게 한 뒤 발급을 시도한다.
if [ -n "$desired" ] && ! cert_exists "$desired"; then
  if cert_exists "$active"; then render https "$active"; else render http "$desired"; fi
  if dns_points_here "$desired"; then
    obtain "$desired" || true
  else
    log "DNS 대기 중: $desired 가 이 서버($(public_ip || echo '?'))를 가리키면 인증서를 받습니다."
  fi
fi

if cert_exists "$desired"; then
  serve=$desired
  mode=https
elif cert_exists "$active"; then
  serve=$active
  mode=https
else
  serve=${desired:-$active}
  mode=http
fi
render "$mode" "$serve"

if [ "$mode" = https ]; then
  origin="https://$serve"
elif [ -n "$serve" ]; then
  origin="http://$serve"
else
  origin="http://$(public_ip || echo localhost)"
fi

if [ "$(env_get "$APP_ENV" SITE_ORIGIN)" != "$origin" ]; then
  env_set "$APP_ENV" SITE_ORIGIN "$origin"
  if [ -L "$CURRENT_LINK" ]; then svc restart uniwiki; fi
  log "사이트 주소 변경: $origin"
  [ "$mode" = https ] && notify "HTTPS 준비 완료: $origin"
fi
if [ "$mode" = https ] && [ "$serve" != "$active" ]; then
  env_set "$BOOT_ENV" DOMAIN "$serve"
fi
