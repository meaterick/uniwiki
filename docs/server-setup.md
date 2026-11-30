# 서버에서 할 일 (OCI 배포·운영 가이드)

UniWiki를 OCI(Oracle Cloud) 서버 한 대에 올리고 운영하는 순서입니다. 위에서부터 차례대로 따라 하면 됩니다.
명령의 `YOUR_DOMAIN`은 실제 도메인(예: `uniwiki.kr`)으로 바꿉니다.

> 비밀값(DB 비밀번호, Google 클라이언트 비밀, 증빙 암호화 키)과 실제 회원 데이터·증빙은 AI 도구나 채팅에 붙여 넣지 않습니다(명세 2절).
> 팀 비밀번호 관리자 같은 곳에만 보관하세요.

## 0. 전체 구성

```
브라우저 ──HTTPS──▶ Nginx(443) ──▶ Node/Express(127.0.0.1:3000) ──소켓──▶ MySQL 8 (127.0.0.1)
                     │  /assets/* 직접 전송                │
                     │                                     ├─ 증빙 원본: /var/lib/uniwiki/evidence (AES-256-GCM 암호화, 심사 직후 삭제)
                     │                                     └─ 로그: /var/log/uniwiki/{app,access,audit}.log
systemd 타이머 ─ 매일 03:30 DB 백업 ─▶ OCI Object Storage(uniwiki-backups)
               ─ 매시간 로그 이관   ─▶ OCI Object Storage(uniwiki-logs)
               ─ 15분마다 디스크·백업 경보 ─▶ 시스템 로그(+ 디스코드 웹훅: 현재 보류)
```

| 경로 | 용도 |
| --- | --- |
| `/srv/uniwiki/app` | 저장소 코드(git clone) |
| `/etc/uniwiki/uniwiki.env` | 앱 설정·비밀값(0640 root:uniwiki) |
| `/etc/uniwiki/ops.env` | 백업·로그 이관·경보 설정(0600 root) |
| `/var/lib/uniwiki/evidence` | 학생 인증 증빙 원본(0700, **백업 대상에서 제외**) |
| `/var/log/uniwiki` | 앱 로그 |
| `/var/backups/uniwiki` | 서버에 남기는 최근 DB 백업 3개 |

## 1. 미리 준비할 것

- [ ] **도메인**: Google 로그인은 IP 주소로는 동작하지 않습니다. 도메인과 HTTPS가 꼭 있어야 합니다.
- [ ] **OCI 계정**(Always Free 사용 가능)
- [ ] **Google 계정**(Google Cloud Console에서 OAuth 클라이언트를 만들 계정. 팀 공용 계정 권장)
- [ ] 저장소 접근: 저장소가 비공개면 서버용 **배포 키**(읽기 전용 SSH 키)를 GitHub 저장소 Settings → Deploy keys에 등록
- [ ] (보류) 디스코드 경보 채널 웹훅 주소

## 2. OCI 인스턴스 만들기

1. **Compute → Instances → Create instance**
   - Image: **Canonical Ubuntu 24.04**
   - Shape: 명세 기준 **VM.Standard.E2.1.Micro(1 OCPU, 1GB)**. 여유가 필요하면 **Ampere A1.Flex**(ARM, Always Free 범위에서 OCPU·메모리 조절)도 같은 절차로 됩니다.
   - Boot volume: 50GB 이상
   - SSH 공개 키 등록
2. **공인 IP를 예약 IP(Reserved Public IP)로** 바꿔 둡니다(재생성해도 주소 유지). 도메인 DNS의 A 레코드를 이 IP로 지정합니다.
3. **VCN 보안 목록(Security List)** 수신 규칙: TCP 22(내 IP만), 80, 443.
4. **부트 볼륨 자동 백업(Backup policy)은 켜지 않는 것을 권장**합니다. 볼륨 스냅샷에는 증빙 디렉터리까지 통째로 들어가기 때문입니다(명세: 증빙 원본은 백업에 포함하지 않음). 데이터는 아래 13절의 DB 논리 백업으로 지킵니다.
5. 검증 환경: Always Free로 E2.1.Micro를 한 대 더 만들 수 있습니다. 같은 절차로 **검증 서버(staging)**를 만들어 마이그레이션·복원 시험에 씁니다(명세 12절).

## 3. 서버 기본 설정

```bash
ssh ubuntu@서버IP
```

```bash
sudo apt-get update && sudo apt-get -y upgrade
```

```bash
sudo timedatectl set-timezone Asia/Seoul
```

스왑 2GB(1GB 서버에서 빌드·이미지 처리 중 메모리 부족 방지):

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
```

```bash
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab && echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swappiness.conf && sudo sysctl --system
```

**OCI Ubuntu 이미지는 서버 안의 iptables가 22번 외 포트를 막습니다.** 보안 목록만 열면 접속이 안 되니 80·443도 엽니다:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT && sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
```

```bash
sudo netfilter-persistent save && sudo iptables -L INPUT --line-numbers
```

자동 보안 업데이트:

```bash
sudo apt-get install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
```

## 4. 패키지 설치

Node.js 22 LTS(NodeSource), MySQL, Nginx, certbot, git:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh && sudo bash /tmp/nodesource_setup.sh
```

```bash
sudo apt-get install -y nodejs mysql-server nginx certbot git
```

```bash
node -v && mysql --version && nginx -v
```

> 테스트는 Node 22에서 했습니다. 이미지 처리 라이브러리(sharp)는 x64·arm64 모두 미리 빌드된 바이너리를 받습니다.

## 5. 앱 사용자·디렉터리·코드

```bash
sudo useradd --system --create-home --home-dir /srv/uniwiki --shell /bin/bash uniwiki
```

```bash
sudo mkdir -p /var/lib/uniwiki/evidence /var/log/uniwiki /etc/uniwiki /var/backups/uniwiki /var/www/certbot
```

```bash
sudo chown -R uniwiki:uniwiki /var/lib/uniwiki && sudo chmod 700 /var/lib/uniwiki/evidence && sudo chown uniwiki:adm /var/log/uniwiki && sudo chmod 750 /var/log/uniwiki && sudo chmod 700 /var/backups/uniwiki
```

코드 받기(공개 저장소 기준. 비공개면 배포 키로 `git@github.com:meaterick/uniwiki.git`):

```bash
sudo -u uniwiki git clone https://github.com/meaterick/uniwiki.git /srv/uniwiki/app
```

```bash
cd /srv/uniwiki/app && sudo -u uniwiki npm ci --no-audit --no-fund && sudo -u uniwiki npm run build
```

## 6. MySQL

1GB 서버용 설정(메모리 절약, 한국어 ngram 검색, 불용어 끔)을 넣고 재시작:

```bash
sudo cp /srv/uniwiki/app/deploy/mysql/zz-uniwiki.cnf /etc/mysql/mysql.conf.d/ && sudo systemctl restart mysql
```

```bash
sudo mysql -e "SHOW VARIABLES WHERE Variable_name IN ('ngram_token_size','innodb_ft_enable_stopword','innodb_buffer_pool_size','performance_schema')"
```

`ngram_token_size=2`, `innodb_ft_enable_stopword=OFF`, `performance_schema=OFF`이면 됩니다.

DB와 앱 계정 만들기(비밀번호는 새로 만들어 6절·7절에서 씁니다):

```bash
DB_PASSWORD=$(openssl rand -base64 30 | tr -dc 'A-Za-z0-9' | cut -c1-28); echo "DB_PASSWORD=$DB_PASSWORD"
```

```bash
sudo mysql -e "CREATE DATABASE uniwiki CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci; CREATE USER 'uniwiki'@'localhost' IDENTIFIED BY '$DB_PASSWORD'; GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES ON uniwiki.* TO 'uniwiki'@'localhost';"
```

## 7. Google 로그인(OAuth 클라이언트) 만들기

1. https://console.cloud.google.com 에서 프로젝트를 만듭니다(예: `uniwiki`).
2. **Google 인증 플랫폼(Google Auth Platform)**
   - **브랜딩**: 앱 이름 `UniWiki`, 지원 이메일, 승인된 도메인에 `YOUR_DOMAIN`, 개인정보처리방침 `https://YOUR_DOMAIN/privacy`, 서비스 약관 `https://YOUR_DOMAIN/terms`
   - **대상(Audience)**: 외부(External). 테스트가 끝나면 **앱 게시(In production)** 로 바꿉니다(바꾸기 전에는 등록한 테스트 사용자만 로그인 가능).
   - **클라이언트 → 클라이언트 만들기**: 유형 **웹 애플리케이션**, 승인된 리디렉션 URI `https://YOUR_DOMAIN/api/auth/google/callback`
3. 발급된 **클라이언트 ID·클라이언트 보안 비밀**을 다음 절 설정 파일에 넣습니다.

> 요청 범위는 `openid email profile`뿐이라 Google의 민감 범위 심사는 필요 없습니다. 검증 서버도 쓰면 그 도메인의 리디렉션 URI를 같은 클라이언트에 추가합니다.

## 8. 설정 파일과 비밀값

증빙 암호화 키 만들기(**잃어버리면 심사 대기 중인 증빙을 열 수 없습니다.** 비밀번호 관리자에 보관):

```bash
openssl rand -base64 32
```

설정 파일 복사 후 `CHANGE_ME`와 `YOUR_DOMAIN`을 채웁니다:

```bash
sudo cp /srv/uniwiki/app/deploy/uniwiki.env.example /etc/uniwiki/uniwiki.env && sudo chown root:uniwiki /etc/uniwiki/uniwiki.env && sudo chmod 640 /etc/uniwiki/uniwiki.env && sudo nano /etc/uniwiki/uniwiki.env
```

채울 값: `SITE_ORIGIN`(https://도메인), `DB_PASSWORD`(6절), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `EVIDENCE_KEY`.
운영 모드에서 하나라도 비어 있으면 서버가 시작하지 않고 빠진 항목 이름을 알려 줍니다.

## 9. DB 마이그레이션·대학 목록·서비스 시작

```bash
cd /srv/uniwiki/app && sudo -u uniwiki bash -c 'set -a; . /etc/uniwiki/uniwiki.env; set +a; npm run migrate'
```

첫 공개 대학 목록은 `server/seeds/universities.json`(지금은 예시 8개 대학)을 팀이 확정해 고친 뒤 넣습니다. 대표색은 흰 글자와 대비가 충분한 진한 색으로 정합니다. 학교 로고·교표는 쓰지 않습니다.

```bash
sudo -u uniwiki bash -c 'set -a; . /etc/uniwiki/uniwiki.env; set +a; cd /srv/uniwiki/app && npm run seed'
```

systemd 서비스:

```bash
sudo cp /srv/uniwiki/app/deploy/systemd/uniwiki.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now uniwiki
```

```bash
systemctl status uniwiki --no-pager && curl -s http://127.0.0.1:3000/api/health
```

`{"status":"ok"}`가 나오면 됩니다. 오류는 `journalctl -u uniwiki -n 100` 또는 `/var/log/uniwiki/app.log`에서 봅니다.

## 10. Nginx와 HTTPS

1) 인증서 발급용으로 80번만 먼저 엽니다:

```bash
printf 'server { listen 80; server_name YOUR_DOMAIN; location /.well-known/acme-challenge/ { root /var/www/certbot; } }\n' | sudo tee /etc/nginx/sites-available/uniwiki-bootstrap.conf && sudo ln -sf /etc/nginx/sites-available/uniwiki-bootstrap.conf /etc/nginx/sites-enabled/ && sudo rm -f /etc/nginx/sites-enabled/default && sudo nginx -t && sudo systemctl reload nginx
```

```bash
sudo certbot certonly --webroot -w /var/www/certbot -d YOUR_DOMAIN --agree-tos -m 운영이메일 --no-eff-email
```

2) 실제 설정으로 바꿉니다:

```bash
sudo sed 's/YOUR_DOMAIN/실제도메인/g' /srv/uniwiki/app/deploy/nginx/uniwiki.conf | sudo tee /etc/nginx/sites-available/uniwiki.conf >/dev/null && sudo rm -f /etc/nginx/sites-enabled/uniwiki-bootstrap.conf && sudo ln -sf /etc/nginx/sites-available/uniwiki.conf /etc/nginx/sites-enabled/ && sudo nginx -t && sudo systemctl reload nginx
```

> `nginx -t`가 `[::]:80 ... Address family not supported`로 실패하면 IPv6가 꺼진 서버이니 설정에서 `listen [::]` 두 줄을 지웁니다.

3) 인증서 자동 갱신 확인(갱신 후 nginx 다시 읽기):

```bash
echo 'deploy-hook = systemctl reload nginx' | sudo tee -a /etc/letsencrypt/cli.ini && sudo certbot renew --dry-run
```

이제 `https://YOUR_DOMAIN`에 접속해 Google 로그인으로 가입해 봅니다.

## 11. 운영자 지정

운영자가 될 사람이 먼저 사이트에서 Google로 가입을 마친 뒤:

```bash
cd /srv/uniwiki/app && sudo -u uniwiki bash -c 'set -a; . /etc/uniwiki/uniwiki.env; set +a; npm run admin:grant -- 운영자이메일@gmail.com'
```

운영자는 상단의 **운영** 메뉴에서 가입 심사·신고 검토·증빙 삭제 현황을 봅니다. 운영자는 본인 신청을 심사할 수 없으니 최소 두 명을 지정합니다.

## 12. Object Storage(백업·로그 보관 장소)

1. **Storage → Buckets**: `uniwiki-backups`, `uniwiki-logs` 두 개를 만듭니다(Standard, **비공개**). 버킷 화면에서 **Namespace** 값을 적어 둡니다.
2. **수명 주기 규칙(Lifecycle Policy Rules)**
   - `uniwiki-backups`: 접두사 `daily/` 7일 후 삭제, `weekly/` 28일 후 삭제, `predeploy/`·`manual/` 30일 후 삭제 (명세 확정: 일간 7개·주간 4개)
   - `uniwiki-logs`: 30일 후 Archive로 이동, **[팀 결정 필요] 보관 기간** 후 삭제(예: 365일 — 개인정보처리방침의 접속 기록 보관 기간과 맞춤)
   - 수명 주기 규칙이 동작하려면 정책이 필요합니다: `Allow service objectstorage-<리전 ID> to manage object-family in compartment <구획 이름>` (예: 리전 `ap-chuncheon-1`)
3. **동적 그룹**(서버가 키 파일 없이 자기 권한으로 올리게 함): Identity & Security → Domains → Default → Dynamic groups → 만들기
   - 이름 `uniwiki-server`, 규칙 `instance.id = '<인스턴스 OCID>'`
4. **정책**(구획에 만들기):

```text
Allow dynamic-group uniwiki-server to manage objects in compartment <구획 이름> where any {target.bucket.name='uniwiki-backups', target.bucket.name='uniwiki-logs'}
Allow dynamic-group uniwiki-server to read buckets in compartment <구획 이름>
```

5. 서버에 OCI CLI 설치(root용)와 연결 확인:

```bash
sudo bash -c "$(curl -fsSL https://raw.githubusercontent.com/oracle/oci-cli/master/scripts/install/install.sh)" -s --accept-all-defaults
```

```bash
sudo /root/bin/oci os object list --auth instance_principal --namespace <Namespace> --bucket-name uniwiki-backups
```

빈 목록(`"data": []`)이 나오면 성공입니다. 권한 오류면 동적 그룹 규칙과 정책을 다시 확인합니다(반영까지 몇 분 걸릴 수 있음).

6. 운영 설정 파일:

```bash
sudo cp /srv/uniwiki/app/deploy/ops.env.example /etc/uniwiki/ops.env && sudo chmod 600 /etc/uniwiki/ops.env && sudo nano /etc/uniwiki/ops.env
```

`OCI_NAMESPACE`를 채웁니다. `DISCORD_WEBHOOK_URL`은 **보류**이므로 비워 둡니다(경보는 `journalctl -t uniwiki-ops`에 남습니다). 나중에 웹훅 주소만 넣으면 디스코드로도 갑니다.

## 13. 백업·로그 이관·디스크 경보 켜기

```bash
sudo cp /srv/uniwiki/app/deploy/logrotate/uniwiki /etc/logrotate.d/uniwiki && sudo logrotate -d /etc/logrotate.d/uniwiki
```

```bash
sudo cp /srv/uniwiki/app/deploy/systemd/uniwiki-{backup,logship,diskcheck}.{service,timer} /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now uniwiki-backup.timer uniwiki-logship.timer uniwiki-diskcheck.timer
```

바로 한 번 실행해 확인:

```bash
sudo systemctl start uniwiki-backup && journalctl -u uniwiki-backup -n 20 --no-pager
```

```bash
systemctl list-timers 'uniwiki-*'
```

| 작업 | 주기 | 확인 |
| --- | --- | --- |
| DB 전체 백업 → `daily/`(일요일엔 `weekly/`에도) | 매일 03:30 | `journalctl -u uniwiki-backup` |
| 회전·압축 로그 이관(크기 확인 후 이관 완료 처리, 7일 지난 이관분만 서버에서 삭제) | 매시간 | `journalctl -u uniwiki-logship` |
| 디스크 80% 이상, 백업 30시간 넘게 없음 경보 | 15분 | `journalctl -t uniwiki-ops` |

목표치(명세 확정): **RPO 24시간**(최대 하루치 변경 손실), **RTO 4시간**(4시간 안에 복구).

## 14. 첫 공개 전 검증 (명세 7·12절)

### 14-1. 자동 테스트(검증 서버나 개발 PC에서)

`npm test`가 명세의 인수 기준을 실제 MySQL로 확인합니다(현재 66개 통과).

| 명세 시나리오 | 테스트 |
| --- | --- |
| 승인·반려·증빙 삭제, 삭제 실패 후 재시도 | `server/test/accounts.test.js` |
| 대학 간 공개 조회와 편집 차단(W-01·W-02) | `server/test/documents.test.js` |
| 동시 편집 409(W-03) | `documents.test.js` '동시에 저장하면…' |
| 신고 2건→3건 전환·동시 신고 검토 건 1건(M-02) | `server/test/reports.test.js` |
| 숨김 콘텐츠·비공개 버전·이미지 접근 제한(M-01·W-04) | `documents.test.js`, `media-search.test.js` |
| 한국어 검색·대학 범위·비공개 미노출(W-05) | `media-search.test.js` |

화면까지 확인하려면 개발 서버에서 `npm run test:e2e`(Playwright, 11개 흐름).

### 14-2. 서버에서 직접 확인할 것

- [ ] **복원 시험**: 최신 백업을 별도 DB에 복원하고 자동 검증(문서·버전·이미지 참조, 공개 상태, 이미지 해시)

  ```bash
  sudo /srv/uniwiki/app/deploy/scripts/restore-db.sh "$(ls -1t /var/backups/uniwiki/*.sql.gz | head -1)" uniwiki_restore
  ```

  '검증 통과'가 나오면 됩니다. 끝나면 `sudo mysql -e 'DROP DATABASE uniwiki_restore'`.
- [ ] **실제 Google 계정으로** 가입 → 학생 인증 신청 → 다른 운영자가 승인 → `sudo ls /var/lib/uniwiki/evidence`가 비어 있는지
- [ ] **증빙 삭제 실패 훈련**: 신청 하나를 만든 뒤 파일을 잠그고(`sudo chattr +i /var/lib/uniwiki/evidence/*.bin`) 승인 → 운영 화면 '증빙 삭제 현황'에 실패로 보이는지 → 잠금 해제(`sudo chattr -i …`) → '지금 다시 시도' → 완료로 바뀌는지
- [ ] **1GB 서버 부하**: 휴대폰 사진(5~10MB)을 올리면서 검색을 반복해 응답 시간과 메모리를 봅니다

  ```bash
  for i in $(seq 20); do curl -s -o /dev/null -w '%{time_total}\n' "https://YOUR_DOMAIN/api/search?q=%EB%8F%84%EC%84%9C%EA%B4%80"; done | sort -n | tail -3
  ```

  ```bash
  free -m && systemctl show uniwiki -p MemoryCurrent && sudo du -sh /var/lib/mysql /var/log/uniwiki /var/backups/uniwiki
  ```

  결과를 보고 이미지 한도(`MEDIA_*`)·MySQL 버퍼를 조정합니다. 메모리가 계속 모자라면 A1.Flex로 옮기는 것을 검토합니다.
- [ ] **로그 이관**: `sudo logrotate -f /etc/logrotate.d/uniwiki && sudo systemctl start uniwiki-logship` 후 `uniwiki-logs` 버킷에 파일이 생겼는지
- [ ] **경보**: `sudo DISK_ALERT_PERCENT=1 /srv/uniwiki/app/deploy/scripts/disk-check.sh` 후 `journalctl -t uniwiki-ops -n 5`
- [ ] **법률 문서**: 이용약관·개인정보처리방침·운영정책 초안의 `[팀 결정 필요]`를 채움(`web/src/pages/static/StaticPages.jsx`)
- [ ] **Google 앱 게시**: OAuth 동의 화면을 '프로덕션'으로

## 15. 새 버전 배포

```bash
sudo /srv/uniwiki/app/deploy/scripts/deploy.sh main
```

순서: 코드 받기 → `npm ci`·빌드 → **배포 전 백업**(`predeploy/`) → 마이그레이션 목록 출력·적용 → 재시작 → 상태 확인. 마이그레이션이 실패하면 거기서 멈춥니다.
새 마이그레이션이 있는 배포는 **검증 서버에 먼저** 같은 명령으로 적용해 봅니다.

점검 화면이 필요한 작업(큰 마이그레이션·복구)이면 먼저 켭니다:

```bash
sudo touch /etc/uniwiki/maintenance
```

끝나면 `sudo rm /etc/uniwiki/maintenance`.

### 배포 실패 시

- **앱만 문제**(마이그레이션 없음): 이전 커밋으로 다시 배포 `sudo /srv/uniwiki/app/deploy/scripts/deploy.sh <이전 커밋>`
- **마이그레이션이 반쯤 적용됨**: MySQL DDL은 되돌릴 수 없으므로 배포 전 백업으로 복원합니다.

  ```bash
  sudo touch /etc/uniwiki/maintenance && sudo systemctl stop uniwiki
  ```

  ```bash
  sudo I_KNOW_THIS_OVERWRITES_PRODUCTION=yes /srv/uniwiki/app/deploy/scripts/restore-db.sh "$(ls -1t /var/backups/uniwiki/uniwiki-predeploy-*.sql.gz | head -1)" uniwiki
  ```

  이전 커밋으로 코드를 돌리고 서비스를 켠 뒤 점검 모드를 끕니다. 마이그레이션 파일마다 되돌리는 방법(복원 필요 여부)을 PR 설명에 적어 둡니다.

## 16. 장애 복구 (RTO 4시간)

1. 점검 모드를 켜고(`/etc/uniwiki/maintenance`) 팀에 알립니다.
2. 서버를 잃었다면 새 인스턴스에 2~10절을 다시 합니다(설정 파일·비밀값은 비밀번호 관리자에서).
3. 최신 백업을 복원합니다. 서버 안 백업이 없으면 Object Storage 객체 이름으로 받습니다(예: `daily/uniwiki-daily-20261130-033000.sql.gz`).

   ```bash
   sudo I_KNOW_THIS_OVERWRITES_PRODUCTION=yes /srv/uniwiki/app/deploy/scripts/restore-db.sh daily/<파일 이름> uniwiki
   ```

4. **복구 지점 이후의 숨김·삭제 조치를 다시 적용합니다**(공개 재개 전에 꼭). 백업 시각 이후의 감사 로그(`/var/log/uniwiki/audit.log*`, 또는 `uniwiki-logs` 버킷에서 받은 파일)로 목록을 보고 적용합니다.

   ```bash
   cd /srv/uniwiki/app && sudo -u uniwiki bash -c 'set -a; . /etc/uniwiki/uniwiki.env; set +a; npm run moderation:replay -- --since 2026-11-30T03:30:00+09:00 --log /var/log/uniwiki/audit.log'
   ```

   목록이 맞으면 같은 명령 끝에 `--apply --actor <운영자 회원 ID>`를 붙여 적용합니다.
5. 서비스를 켜고 확인한 뒤 점검 모드를 끕니다.
6. 서버를 잃은 경우 심사 대기 중이던 증빙 원본은 없어집니다(백업에 넣지 않으므로). 운영 화면에서 그 신청들을 '반려(기타: 다시 제출해 주세요)'로 처리합니다.

## 17. 정기 점검

| 주기 | 할 일 |
| --- | --- |
| 매일 | 운영 화면 요약: 심사 대기(14일 지나면 자동 만료), 긴급 신고, 증빙 삭제 실패 |
| 매주 | `journalctl -t uniwiki-ops --since -7d`, `systemctl list-timers 'uniwiki-*'`, 디스크 사용량 |
| 매월 | 14-2의 **복원 시험**, `sudo certbot renew --dry-run`, 욕설 목록(`server/config/profanity-ko.txt`) 오탐·미탐 보완 |
| 의존성 변경 시 | `npm run licenses`로 오픈소스 고지 갱신 후 커밋 |

## 18. 아직 정할 것 (서버 관련)

- [ ] 도메인
- [ ] 로그 보관 기간(개인정보처리방침과 동일하게)
- [ ] 디스코드 웹훅 연결 시점(현재 보류)
- [ ] 첫 공개 대학 목록·대표색
- [ ] 검증 서버를 따로 둘지(권장: Always Free 두 번째 인스턴스)
