# UniWiki

대학별 학교생활 정보를 학생들이 함께 쓰고 고치는 위키입니다. 누구나 여러 대학의 공개 문서를 볼 수 있고,
학생 인증을 마친 회원은 자기 대학의 일반·교수 문서를 만들고 고칠 수 있습니다.

- 명세서: [docs/development-spec.md](docs/development-spec.md)
- 결정 기록(인터뷰 확정 사항·기본값·미정 항목): [docs/decisions.md](docs/decisions.md)
- **서버 준비(OCI, 사람이 할 일 3가지)**: [docs/server-setup.md](docs/server-setup.md)
- API: [docs/api.md](docs/api.md)

## 서버 만들기

[![Deploy to Oracle Cloud](https://oci-resourcemanager-plugin.plugins.oci.oraclecloud.com/latest/deploy-to-oracle-cloud.svg)](https://cloud.oracle.com/resourcemanager/stacks/create?zipUrl=https://github.com/meaterick/uniwiki/releases/download/oci-stack/uniwiki-oci-stack.zip)

버튼으로 OCI 스택을 만들고(도메인·운영자 이메일만 입력), 출력된 IP로 DNS를 지정한 뒤 설정 링크에서 Google 로그인을 연결하면 끝입니다.
설치·HTTPS·백업·로그 이관·경보는 자동이고, `main`에 병합된 커밋은 테스트를 통과하면 서버가 몇 분 안에 자동으로 배포합니다(실패하면 이전 버전으로 되돌림).
자세한 내용은 [docs/server-setup.md](docs/server-setup.md)를 보세요.

## 구성

| 폴더 | 내용 |
| --- | --- |
| `shared/` | 서버·화면 공통: Markdown 렌더링·정화 규칙(문서와 미리보기가 같은 규칙), 문서 편집기↔Markdown 변환, 제목·주소·영상 규칙, 상수 |
| `server/` | Node.js(Express 5) API, MySQL 마이그레이션, 서비스 로직, 통합 테스트 |
| `web/` | React 19 + Vite 화면 |
| `deploy/` | 서버 자동 설치(`bootstrap.sh`), OCI 스택(`oci/`), 자동 배포·HTTPS·백업·복원 시험·로그 이관·경보 스크립트와 systemd 유닛 |
| `scripts/` | 개발 실행, 브라우저 종단 점검, 오픈소스 라이선스 목록 생성 |

주요 기능(첫 공개 범위):

- **대학별 문서**: 홈·목록·문서 조회, 같은 제목도 대학마다 따로 있습니다.
- **편집**: 맨 위 제목, 한 줄 서식 도구, 서식이 바로 보이는 본문으로 된 편집기(굵게를 누르고 입력하면 글자 자체가 굵게, `**굵게**`·`## 제목`·`[ ] 할 일`처럼 쳐도 바로 서식). Markdown 원문 편집, 같은 규칙의 미리보기, 바뀐 내용 비교. 표·할 일 목록·이미지(붙여넣기·끌어놓기)·YouTube·문서 링크를 넣을 수 있고, 링크 주소를 비우면 같은 대학 문서 링크가 자동으로 만들어집니다. 저장은 Markdown이라 손대지 않은 부분은 원문 그대로 남습니다.
- **이력**: 최초 버전부터 보관합니다. 동시 편집은 409로 막고 입력을 보존합니다. 비교와 복원을 할 수 있습니다.
- **욕설 필터**: 걸리면 작성자만 보는 버전으로 저장하고, 마지막 공개본을 계속 보여 줍니다.
- **신고**: 버전별 3건(개인정보·명예훼손은 1건)이 모이면 운영자 검토로 넘어갑니다. 숨김 조치에는 근거를 기록합니다.
- **가입·인증**: Google 로그인으로 가입하고 학생 인증(증빙 암호화 보관, 심사 직후 삭제)을 거칩니다. 여러 대학 소속과 신분 배지를 지원합니다.
- **검색**: MySQL ngram 기반 한국어 검색. 대학 범위를 고를 수 있고 공개본만 찾습니다.

## 로컬 개발

필요: Node.js 22.12 이상, MySQL 8(로컬 설치 또는 Docker)

```bash
npm install
```

MySQL을 Docker로 띄우는 경우(개발 DB `uniwiki_dev`와 테스트 DB `uniwiki_test`가 만들어집니다):

```bash
docker compose up -d mysql
```

설정 파일을 만들고, Docker를 쓰면 `.env`에서 소켓 줄을 지우고 TCP 줄(`DB_HOST`·`DB_SSL=true`)을 켭니다:

```bash
cp .env.example .env
```

스키마·대학 목록·예시 데이터:

```bash
npm run migrate && npm run seed && npm run seed:dev
```

API(:3000)와 화면(:5173)을 함께 실행:

```bash
npm run dev
```

http://localhost:5173 을 엽니다. `.env`의 `DEV_LOGIN=true`면 로그인 화면에 **개발용 로그인**이 보입니다.
예시 계정은 다음과 같습니다(운영 환경에서는 켤 수 없습니다).

- `student@example.com`: 서울대 재학생
- `freshman@example.com`: 서울대·고려대 합격생
- `admin@example.com`: 운영자

## 테스트

```bash
npm test
```

- `shared` 단위 테스트(렌더링·XSS 정화·제목·영상 규칙, 편집기 변환: 원문 보존·같은 렌더링·한국어 강조·무작위 문단)
- `server` 통합 테스트: 실제 MySQL에 스키마를 새로 만들고 명세의 인수 기준(W-01~W-05, M-01, M-02)과 12절 출시 검증 시나리오를 확인합니다.
- 테스트 DB 접속값은 `TEST_DB_*` 환경 변수로 바꿉니다(`server/test/helpers.js`). 기본값은 로컬 소켓의 `uniwiki_test`입니다.
- Docker MySQL이면 다음처럼 실행합니다:

```bash
TEST_DB_SOCKET= TEST_DB_HOST=127.0.0.1 TEST_DB_SSL=true npm test
```

브라우저 종단 점검(Playwright)은 개발 서버를 띄운 상태에서 실행합니다:

```bash
E2E_BASE_URL=http://localhost:5173 npm run test:e2e
```

GitHub Actions(`.github/workflows/ci.yml`)가 PR마다 테스트와 빌드를 돌립니다.

## 협업 규칙(명세 2절)

- 기능은 GitHub Issues로 관리하고 PR로 병합합니다. PR에는 변경 목적과 확인 방법을 적습니다.
- 마이그레이션은 `server/migrations/NNNN_이름.sql`로 추가하고, PR에 되돌리는 방법(백업 복원 필요 여부)을 적습니다.
- 의존성을 바꾸면 `npm run licenses`로 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)와 사이트의 오픈소스 고지를 갱신합니다.
- 실제 가입 증빙, 회원 데이터, 서비스 비밀값은 AI 도구에 넣지 않습니다.
