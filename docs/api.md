# UniWiki API

모든 API는 `/api` 아래에 있고 JSON을 주고받습니다(업로드는 `multipart/form-data`).
로그인은 쿠키 세션입니다. 상태를 바꾸는 요청(POST·PATCH·DELETE)은 같은 사이트에서 보낸 것만 받습니다(`Origin` 검사).

## 공통 규약

**오류 응답**

```json
{ "error": { "code": "REVISION_CONFLICT", "message": "…", "details": { "currentPublicRevisionId": 42 } } }
```

| HTTP | code | 뜻 |
| --- | --- | --- |
| 401 | `AUTH_REQUIRED` | 로그인 필요 |
| 403 | `WRITE_FORBIDDEN` | 이 대학 승인 회원이 아님(타 대학 회원 쓰기 거절) |
| 403 | `VERIFIED_MEMBER_REQUIRED` | 어느 대학이든 학생 인증 필요(신고·이미지 업로드) |
| 403 | `ADMIN_REQUIRED` · `DOCUMENT_LOCKED` · `BAD_ORIGIN` · `FORBIDDEN` | 운영자 전용 · 운영 숨김 문서 · 다른 사이트에서 보낸 요청 · 기타 |
| 404 | `NOT_FOUND` | 없거나, **읽을 권한이 없는 비공개 리소스**(존재 여부를 숨김) |
| 409 | `REVISION_CONFLICT` | 편집 시작 후 공개 버전이 바뀜. `details.currentPublicRevisionId` |
| 409 | `DOCUMENT_EXISTS` · `ALREADY_DECIDED` · `VERIFICATION_PENDING` · `NICKNAME_TAKEN` · `EMAIL_TAKEN` | 중복·이미 처리됨 |
| 413 | `PAYLOAD_TOO_LARGE` | 파일·요청이 너무 큼 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 지원하지 않는 파일 형식 |
| 422 | `VALIDATION_ERROR` | 입력 오류. `details.fields = { 필드: 메시지 }` |
| 429 | `RATE_LIMITED` | 요청이 너무 많음 |
| 503 | `SERVER_BUSY` | 이미지 처리 대기열이 가득 참 |

**목록·검색 페이지**: 요청 `?page=1&pageSize=20`(최대 50), 응답 `{ items, page, pageSize, hasNext }`. 정렬 기준이 같으면 ID로 정렬합니다.

## 가입·로그인

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/auth/me` | `{ user, loginMethods: { google, dev } }`. `user`는 소속(`memberships`)·운영자 여부 포함, 비로그인은 `null` |
| GET | `/auth/google/start?returnTo=/u/snu` | Google 동의 화면으로 이동(state·PKCE·nonce) |
| GET | `/auth/google/callback` | Google이 돌려보내는 주소. 기존 회원은 로그인 후 `returnTo`로, 처음이면 `/signup`으로 |
| GET | `/auth/signup-ticket` | 가입 중인 Google 계정 정보 `{ email, nameHint }` |
| POST | `/auth/register` | `{ name, nickname, universityId, agreeTerms, agreePrivacy, confirmAge }` → 201, 세션 생성 |
| POST | `/auth/logout` · `/auth/logout-all` | 로그아웃(이 기기 · 모든 기기) |
| POST | `/auth/dev-login` | **개발 전용**(`DEV_LOGIN=true`): `{ email }` |
| PATCH | `/me` | `{ nickname?, name? }` (이름은 인증 신청 전까지만) |
| DELETE | `/me` | 탈퇴 `{ confirmNickname }` → 204 |

> 명세 초안의 `POST /api/auth/login`은 Google 로그인으로 바뀌어 `/auth/google/start`가 대신합니다.

## 학생 인증

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/verifications` | multipart: `universityId`, `memberType`(ADMITTED·ENROLLED·ON_LEAVE·GRADUATED), `evidenceType`, 파일 `evidence`(JPG·PNG·WebP·PDF, 10MB) → 201 `{ id, status: 'PENDING' }` |
| GET | `/verifications/me` | 내 신청 목록(상태·반려 사유·증빙 원본 상태) |
| GET | `/verifications/{id}/evidence` | 본인 증빙 보기(심사 대기 중에만) |
| POST | `/verifications/{id}/cancel` | 대기 중 신청 취소(원본 즉시 삭제) |
| GET | `/admin/verifications?status=PENDING` | 운영자: 신청 목록(대기는 오래된 순) |
| GET | `/admin/verifications/{id}` | 운영자: 상세(회원·기존 소속·다른 신청·삭제 작업) |
| GET | `/admin/verifications/{id}/evidence` | 운영자: 증빙 보기(대기 중에만, 감사 기록) |
| POST | `/admin/verifications/{id}/decisions` | 승인 `{ decision:'APPROVE', nameMatch:true, universityMatch:true, memberType? }` / 반려 `{ decision:'REJECT', nameMatch, universityMatch, rejectReasonCode, rejectReasonText? }` → `{ status, evidenceDeletion: { id, status } }`. 같은 신청에 두 번째 결정은 409 |
| GET | `/admin/evidence-deletions?status=FAILED` | 증빙 삭제 작업(PENDING·FAILED·DELETED) |
| POST | `/admin/evidence-deletions/{id}/retry` | 지금 다시 삭제 시도 |

## 대학·문서

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/universities` | 대학 목록(테마·공개 문서 수) |
| GET | `/universities/{코드 또는 ID}` | 대학 정보, 문서 수, `viewer.isMember`. 코드는 한글일 수 있으니 주소에 넣을 때 인코딩한다(`/universities/%EC%84%9C%EC%9A%B8%EB%8C%80`). |
| GET | `/universities/{대학}/documents?type=GENERAL\|PROFESSOR&sort=recent\|title` | 공개 문서 목록 |
| POST | `/universities/{대학}/documents` | 문서 만들기 `{ title, type, markdown, summary?, attachmentIds }` → 201 |
| GET | `/universities/{대학}/documents/by-title/{제목}` | 제목으로 문서 상세(아래와 같은 응답) |
| GET | `/documents/{id}` | 문서 상세 |
| PATCH | `/documents/{id}` | 편집 |
| GET | `/documents/{id}/revisions` | 볼 수 있는 이력(공개 버전 + 본인 작성자 전용 버전) |
| GET | `/documents/{id}/revisions/{revisionId}` | 특정 버전 본문 |
| POST | `/documents/{id}/restore` | `{ revisionId, expectedPublicRevisionId }` → 그 버전 내용을 새 버전으로 저장 |

**문서 상세 응답**

```json
{
  "id": 7, "title": "중앙도서관", "type": "GENERAL", "publicRevisionId": 42,
  "university": { "id": 1, "slug": "snu", "name": "서울대학교", "theme": { "primary": "#1d3f73", "secondary": "#7fa6d6", "pattern": "grid" }, "monogram": "SNU" },
  "revision": { "id": 42, "number": 5, "markdown": "…", "summary": "…", "createdAt": "…", "author": { "nickname": "관악다람쥐", "badge": "ENROLLED" }, "attachmentIds": [3] },
  "ownPendingRevision": null,
  "viewer": { "canEdit": true, "canRestore": true, "canReport": true, "isMember": true, "isAdmin": false }
}
```

`ownPendingRevision`은 로그인한 본인이 저장했지만 욕설 필터로 작성자 전용이 된 최신 버전입니다(`{ id, number, createdAt, reasonCode }`).

**편집 요청 `PATCH /documents/{id}`** (명세 11절)

```json
{ "baseRevisionId": 42, "expectedPublicRevisionId": 42, "markdown": "# 학교 도서관", "summary": "운영 시간 수정", "attachmentIds": [] }
```

- `baseRevisionId`: 편집을 시작한 버전(공개본 또는 본인 작성자 전용 버전). 볼 수 없는 버전이면 422.
- `expectedPublicRevisionId`: 편집을 시작할 때 본 공개 버전. 공개본이 없으면 `null`. 현재 공개 버전과 다르면 **409 `REVISION_CONFLICT`**.
- `attachmentIds`: 본문에 `![설명](/api/media/{id})`로 실제 들어 있는 이미지 ID와 **정확히 같아야** 합니다(다르면 422, `details.missing`·`details.extra`). 직접 올린 이미지, 또는 이 문서의 볼 수 있는 버전에 이미 있던 이미지만 쓸 수 있습니다.

| 결과 | 응답 |
| --- | --- |
| 공개 저장 | `200 { revisionId, revisionNumber, visibility: 'PUBLIC', publicRevisionId }` |
| 욕설 필터 탐지 | `200 { revisionId, revisionNumber, visibility: 'AUTHOR_ONLY', publicRevisionId(기존 값 또는 null), reasonCode: 'CONTENT_FILTERED', filterMatches: [{ line, term, field? }] }` |

## 검색

`GET /search?q=도서관 열람실&university=snu&type=GENERAL&page=1`
→ `{ items: [{ id, title, type, university: { slug, name }, snippet, updatedAt }], page, pageSize, hasNext, query }`

- 제목·본문에서 찾고(제목 일치를 앞에), 단어를 여러 개 넣으면 모두 들어간 문서만 찾습니다.
- 공개 상태 문서의 현재 공개 버전만 검색합니다(작성자 전용·숨김 버전은 결과·미리보기에 나오지 않음).

## 이미지

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/media` | multipart 파일 `file`(JPEG·PNG·WebP·GIF·AVIF, 10MB) → 201 `{ id, url, mime: 'image/webp', width, height, byteSize }`. 학생 인증 회원만 |
| GET | `/media/{id}` | 처리본. 볼 수 있는 버전이 참조할 때만 200(아니면 404). `Cache-Control: public, no-cache` 또는 `private, no-cache` + `ETag` |

## 신고·운영

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| POST | `/reports` | `{ documentId, revisionId, reasonCode, description? }` → 새 신고 201 `{ reportId }`, 같은 회원·같은 버전 재시도 200 `{ reportId(기존), duplicate: true }` |
| GET | `/admin/summary` | 심사 대기·열린 검토(긴급)·증빙 삭제 실패 수 |
| GET | `/admin/reviews?status=OPEN` | 검토 건 목록(긴급 먼저, 오래된 순) |
| GET | `/admin/reviews/{id}` | 신고된 버전·현재 공개 버전·숨기면 대신 공개될 버전·신고 목록·조치 기록 |
| POST | `/admin/moderation-actions` | `{ actionType, reason, policyRef?, reviewCaseId?, revisionId?, documentId?, mediaId? }` → 201 `{ actionId, publicRevisionBefore, publicRevisionAfter }` |

`actionType`: `HIDE_REVISION`, `UNHIDE_REVISION`, `HIDE_DOCUMENT`, `UNHIDE_DOCUMENT`, `HIDE_MEDIA`, `UNHIDE_MEDIA`, `RESOLVE_CASE`, `DISMISS_CASE`

## 사이트 설정(웹 설정 화면)

권한: 설치 때 만든 설정 토큰(`X-Setup-Token` 헤더) 또는 운영자 로그인. 운영 환경에서는 HTTPS 요청만 받습니다(`403 HTTPS_REQUIRED`).

| 메서드 | 경로 | 설명 |
| --- | --- | --- |
| GET | `/setup/status` | 누구나: `{ setupRequired, googleConfigured, hasAdmin, origin, redirectUri, domain: { current, requested, pending } }` |
| GET | `/setup/settings` | 현재 설정(보안 비밀·웹훅 값은 돌려주지 않고 `…Set: true`만), 운영자 목록 |
| PUT | `/setup/settings` | `{ googleClientId?, googleClientSecret?(빈 값이면 유지), adminEmails?(배열 또는 쉼표 문자열), discordWebhookUrl?('' = 지움), domain?('' = 지움) }`. 이미 가입한 운영자 이메일 회원은 즉시 운영자가 됨 |
| DELETE | `/setup/admins/{userId}` | 운영자 회수(운영자 이메일 목록에서도 뺌). 마지막 운영자는 `409 LAST_ADMIN` |

## 기타

`GET /health` → `{ "status": "ok" }` (DB 연결 포함 상태 확인)

`GET /admin/summary`의 `release`: 배포된 커밋과 시각 `{ sha, ref, deployedAt }`
