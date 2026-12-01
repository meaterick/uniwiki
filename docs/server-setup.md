# 서버 준비와 운영

서버 설치·배포·백업·HTTPS는 모두 자동입니다. **사람이 할 일은 아래 세 가지뿐**이고, 서버에 접속(SSH)할 필요가 없습니다.

| 순서 | 할 일 | 걸리는 시간 |
| --- | --- | --- |
| 1 | 도메인 준비 | 10분 |
| 2 | OCI에서 스택 만들기 → 출력된 IP로 DNS A 레코드 넣기 | 10분(+ 서버가 스스로 설치하는 15~20분) |
| 3 | 설정 링크 열기 → Google 로그인 연결·운영자 이메일 저장 | 10분 |

> 비밀값(설정 링크의 토큰, Google 클라이언트 보안 비밀)과 실제 회원 데이터·증빙은 AI 도구나 채팅에 붙여 넣지 않습니다(명세 2절).

## 1. 도메인 준비

Google 로그인은 IP 주소로는 동작하지 않아서 도메인이 꼭 필요합니다.

- **구매(권장)**: 가비아, Cloudflare, Namecheap 등에서 구입합니다(예: `uniwiki.kr`). 지금은 DNS를 건드리지 않아도 됩니다.
- **무료**: [DuckDNS](https://www.duckdns.org)에서 `원하는이름.duckdns.org`를 만들 수 있습니다. IP는 2단계에서 나온 값을 넣습니다.

## 2. OCI에서 스택 만들기

1. OCI 콘솔에 로그인한 상태로 아래 버튼을 누릅니다(README의 버튼과 같음).

   [![Deploy to Oracle Cloud](https://oci-resourcemanager-plugin.plugins.oci.oraclecloud.com/latest/deploy-to-oracle-cloud.svg)](https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=https://github.com/meaterick/uniwiki/releases/download/oci-stack/uniwiki-oci-stack.zip)

   버튼이 안 되면 [릴리스 `oci-stack`](https://github.com/meaterick/uniwiki/releases/tag/oci-stack)에서 `uniwiki-oci-stack.zip`을 받아 **Resource Manager → 스택 → 스택 만들기 → .zip 파일**로 올립니다.
2. 입력 칸 세 개를 채웁니다.
   - **구획**: 그대로 두면 됩니다.
   - **도메인**: 1단계의 도메인(소문자)
   - **운영자 Google 이메일**: 운영자가 될 사람들(쉼표로 여러 명. 서로의 학생 인증을 심사해야 하므로 두 명 이상 권장)
3. **적용(Apply)** 을 누릅니다. 2~3분 뒤 작업이 끝나면 **출력(Outputs)** 탭에 다음이 나옵니다.
   - `dns_record`: 도메인 관리 화면에 넣을 A 레코드(예: `uniwiki.kr → 140.238.x.x`). 지금 넣으세요. Cloudflare라면 프록시(주황 구름)를 끄고 'DNS only'로 둡니다.
   - `setup_url`: 3단계에서 열 설정 링크. **비밀번호처럼** 다룹니다.

스택이 만드는 것: 네트워크·방화벽(80·443만 열림), Always Free 서버(기본 E2.1.Micro 1GB), 백업·로그 버킷(보관 기간 규칙 포함), 서버가 키 없이 백업을 올릴 권한.
서버는 첫 부팅 때 저장소의 `deploy/bootstrap.sh`를 실행해 스스로 설치를 마칩니다(15~20분). DNS가 반영되면 5분 안에 HTTPS 인증서를 받습니다.

> - 'Out of host capacity'가 나오면(특히 A1.Flex) 잠시 뒤 다시 적용하거나 서버 종류를 E2.1.Micro로 둡니다.
> - 테넌시 관리자가 아니라서 권한(IAM) 만들기가 실패하면 '고급 → 백업·로그 업로드 권한 만들기'를 끄고 적용합니다. 이 경우 백업은 서버 안에만 남습니다.

## 3. 설정 링크 열기

`setup_url`을 엽니다. 'HTTPS 인증서를 준비하는 중'이라고 나오면 DNS 반영과 설치가 끝날 때까지 기다렸다가 다시 엽니다.

1. 화면 안내대로 [Google Cloud 콘솔](https://console.cloud.google.com/auth/clients)에서 OAuth 클라이언트(웹 애플리케이션)를 만듭니다. 화면에 나온 **승인된 JavaScript 원본**과 **승인된 리디렉션 URI**를 복사해 붙여 넣으면 됩니다.
2. 받은 **클라이언트 ID·보안 비밀**을 설정 화면에 넣고, 운영자 이메일을 확인한 뒤 **설정 저장**을 누릅니다.
3. 운영자 이메일의 Google 계정으로 로그인해 가입을 마치면 바로 운영자가 됩니다.
4. 모두 확인했으면 Google 콘솔의 **대상(Audience)** 에서 앱을 게시(프로덕션)합니다. 게시 전에는 테스트 사용자로 등록한 계정만 로그인할 수 있습니다.

이후 설정(운영자 추가·회수, 도메인 변경, 디스코드 경보)은 로그인해서 **운영 → 설정**에서 바꿉니다.

## 자동으로 되는 것

| 항목 | 동작 |
| --- | --- |
| 새 버전 배포 | `main`에 병합 → GitHub Actions 테스트 통과 → 서버가 5분 안에 가져가 배포합니다. 배포 전 DB를 백업하고, 새 버전이 시작되지 않으면 이전 버전으로 자동으로 되돌립니다. 테스트가 실패한 커밋은 배포하지 않습니다. |
| HTTPS | 인증서 발급·갱신(Let's Encrypt), HTTP → HTTPS 전환 |
| 도메인 변경 | 운영 → 설정에 새 도메인을 넣고 DNS를 바꾸면, 새 인증서를 받은 뒤 주소를 바꿉니다. 그 전까지는 기존 주소가 유지됩니다(Google 클라이언트에 새 주소도 추가). |
| DB 백업 | 매일 03:30 전체 백업 → Object Storage(일간 7개·주간 4개, 배포 전 백업 30일). RPO 24시간, RTO 4시간 |
| 복원 시험 | 첫 백업 직후 한 번, 그리고 매월 1일: 최신 백업을 별도 DB에 복원해 문서·버전·이미지 참조와 공개 상태를 검증하고 결과를 알립니다. |
| 로그 | 매일 회전·압축 → 매시간 Object Storage로 이관(크기 확인 후 서버 사본 정리) |
| 경보 | 디스크 80% 이상, 백업 30시간 넘게 없음, 배포 실패·완료, 인증서 실패 → 시스템 로그 + (설정했다면) 디스코드 |
| 학생 인증 증빙 | 심사 직후 삭제(실패하면 재시도), 14일 지난 미심사 증빙 만료·삭제 |
| 보안 업데이트 | Ubuntu 자동 보안 업데이트 |

배포된 버전과 시각은 **운영 → 요약** 아래에 보입니다.

## 출시 전 확인

자동 테스트(`npm test`, GitHub Actions)가 명세 7·12절 시나리오를 확인합니다. 화면에서 직접 확인할 것은 다음과 같습니다.

- [ ] 실제 Google 계정 두 개로 가입 → 서로의 학생 인증을 운영자가 승인 → 운영 → 증빙 삭제 현황이 '완료'인지
- [ ] 휴대폰 사진(5~10MB)을 문서에 올리고 검색이 느려지지 않는지(1GB 서버). 느리면 OCI에서 서버 종류를 A1.Flex로 바꾼 스택을 새로 만드는 것을 검토합니다.
- [ ] 이용약관·개인정보처리방침·운영정책의 `[팀 결정 필요]` 채우기(`web/src/pages/static/StaticPages.jsx` → main 병합 시 자동 배포)
- [ ] Google 앱 게시(프로덕션)

복원 시험(문서·버전·이미지)은 첫 백업 직후 자동으로 한 번 하고 결과를 알립니다(디스코드를 연결했다면 채널로).

## 문제가 생기면

- **설치 진행 상황·오류**: OCI 콘솔 → 컴퓨트 → 인스턴스 → **콘솔 기록(Console history)** 에서 설치 로그를 볼 수 있습니다.
- **경보 받기**: 운영 → 설정에 디스코드 웹훅을 넣으면 배포 결과와 장애 경보가 채널로 옵니다.
- **비상 접속**: 서버에 직접 들어가야 할 때를 대비해 스택을 만들 때 '서버 → SSH 공개 키'를 넣어 두기를 권장합니다(넣으면 22번 포트가 열림). 서버를 만든 뒤에는 키를 추가할 수 없습니다.

## 직접 설치(OCI 스택 없이)

Ubuntu 24.04 서버라면 어디서든 한 줄로 설치됩니다(80·443 포트를 열어 두고 실행).

```bash
curl -fsSL https://raw.githubusercontent.com/meaterick/uniwiki/main/deploy/bootstrap.sh | sudo DOMAIN=uniwiki.kr ADMIN_EMAILS=me@gmail.com bash
```

끝나면 화면과 `/root/uniwiki-setup.txt`에 설정 링크가 나옵니다. 같은 명령을 다시 실행해도 안전합니다(빠진 단계만 다시 함).

## 부록: 비상용 명령(서버 접속 시)

| 하려는 일 | 명령 |
| --- | --- |
| 서비스 상태·로그 | `systemctl status uniwiki` · `journalctl -u uniwiki -n 100` · `journalctl -t uniwiki-ops --since -1d` |
| 지금 바로 배포 / 특정 커밋 배포 | `sudo /srv/uniwiki/current/deploy/scripts/deploy.sh main` · `… deploy.sh <커밋> --force` |
| 점검 모드 켜기·끄기 | `sudo touch /etc/uniwiki/maintenance` · `sudo rm /etc/uniwiki/maintenance` |
| 복원 시험(별도 DB에 복원·검증) | `sudo /srv/uniwiki/current/deploy/scripts/restore-db.sh "$(ls -1t /var/backups/uniwiki/*.sql.gz \| head -1)" uniwiki_restore` |
| 운영 DB로 복원(장애 복구) | 점검 모드 → `sudo systemctl stop uniwiki` → `sudo I_KNOW_THIS_OVERWRITES_PRODUCTION=yes …/restore-db.sh <백업 또는 daily/객체이름> uniwiki` |
| 복구 지점 이후 운영 조치 재적용 | `cd /srv/uniwiki/current/server && sudo -u uniwiki bash -c 'set -a; . /etc/uniwiki/uniwiki.env; set +a; node scripts/moderation-replay.js --since <백업 시각> --log /var/log/uniwiki/audit.log'` (확인 후 `--apply --actor <운영자 ID>`) |
| 설치 다시 실행(설정 복구) | `sudo bash /srv/uniwiki/repo/deploy/bootstrap.sh` |

장애 복구 순서(RTO 4시간): 점검 모드 → (서버를 잃었다면 스택을 다시 적용해 새 서버) → 최신 백업 복원 → 복구 지점 이후 운영 조치 재적용 → 서비스 시작·확인 → 점검 모드 해제. 서버를 잃은 경우 심사 대기 중이던 증빙 원본은 없어지므로(백업에 넣지 않음) 해당 신청을 '반려(다시 제출 요청)'로 처리합니다.
