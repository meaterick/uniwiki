#!/usr/bin/env bash
# 자동 배포(5분마다): main 브랜치에 새 커밋이 있고 GitHub Actions 테스트가 통과했으면 배포한다.
# 테스트가 실패한 커밋은 배포하지 않고 한 번 알린다.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/common.sh"

[ "${AUTO_DEPLOY:-1}" = 1 ] || exit 0
as_app "git -C '$REPO_DIR' fetch --quiet --prune origin '$BRANCH'"
sha=$(as_app "git -C '$REPO_DIR' rev-parse 'origin/$BRANCH'")
[ "$sha" = "$(release_sha)" ] && exit 0
grep -qx "$sha" "$STATE_DIR/failed-releases" 2>/dev/null && exit 0

# GitHub Actions 결과 확인(공개 저장소는 토큰 없이 조회 가능)
ci_state() {
  local repo url
  repo=$(echo "${REPO_URL:-}" | sed -nE 's#.*github\.com[:/]([^/]+/[^/.]+)(\.git)?/?$#\1#p')
  [ -n "$repo" ] || { echo none; return; }
  url="https://api.github.com/repos/$repo/commits/$1/check-runs?per_page=100"
  local auth=()
  [ -n "${GITHUB_TOKEN:-}" ] && auth=(-H "Authorization: Bearer $GITHUB_TOKEN")
  curl -fsS --max-time 15 -H 'Accept: application/vnd.github+json' "${auth[@]}" "$url" 2>/dev/null \
    | python3 -c '
import json, sys
names = [n for n in sys.argv[1].split(",") if n]
try:
    runs = json.load(sys.stdin).get("check_runs", [])
except Exception:
    print("unknown"); sys.exit()
if names:
    runs = [r for r in runs if r.get("name") in names]
if not runs:
    print("none"); sys.exit()
if any(r.get("status") != "completed" for r in runs):
    print("pending"); sys.exit()
ok = {"success", "skipped", "neutral"}
print("success" if all(r.get("conclusion") in ok for r in runs) else "failure")
' "${AUTO_DEPLOY_CHECKS:-test}" || echo unknown
}

if [ "${AUTO_DEPLOY_REQUIRE_CI:-1}" = 1 ]; then
  state=$(ci_state "$sha")
  seen="$STATE_DIR/first-seen-$sha"
  [ -f "$seen" ] || touch "$seen"
  case "$state" in
    success) ;;
    failure)
      # 알림은 한 번만. GitHub에서 테스트를 다시 돌려 통과하면 그때 배포한다.
      if [ ! -f "$STATE_DIR/ci-failed-$sha" ]; then
        touch "$STATE_DIR/ci-failed-$sha"
        notify "테스트가 실패해 배포하지 않았습니다: ${sha:0:7}"
      fi
      exit 0
      ;;
    none)
      # Actions가 꺼져 있어 테스트 결과가 계속 없으면 20분 뒤 배포한다.
      if [ $(($(date +%s) - $(stat -c %Y "$seen"))) -lt 1200 ]; then exit 0; fi
      notify "테스트 결과가 없어 확인 없이 배포합니다: ${sha:0:7}"
      ;;
    *) exit 0 ;;
  esac
  find "$STATE_DIR" -maxdepth 1 \( -name 'first-seen-*' -o -name 'ci-failed-*' \) -mtime +7 -delete
fi

exec "$(dirname "$(readlink -f "$0")")/deploy.sh" "$sha"
