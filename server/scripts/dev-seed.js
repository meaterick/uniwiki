#!/usr/bin/env node
// 로컬 개발용 예시 데이터(운영 DB에서는 실행 거부).
// 개발용 로그인(DEV_LOGIN=true)으로 아래 이메일을 쓰면 해당 회원으로 들어간다.
//   student@example.com  — 서울대학교 재학생
//   freshman@example.com — 서울대학교 합격생
//   admin@example.com    — 운영자(소속 없음)
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createContext } from '../src/app.js';
import { createDocument, editDocument, findUniversity } from '../src/services/documents.js';
import { loadViewer } from '../src/services/viewer.js';

const config = loadConfig();
if (config.isProduction) {
  console.error('운영 환경에서는 실행할 수 없습니다.');
  process.exit(1);
}
const ctx = createContext(config);
const { pool } = ctx;

async function ensureUser({ email, name, nickname, role = 'USER', memberships = [] }) {
  const [existing] = await pool.query('SELECT id FROM users WHERE normalized_email = ?', [email]);
  let userId = existing[0]?.id;
  if (!userId) {
    const [snu] = await pool.query("SELECT id FROM universities WHERE slug = 'snu'");
    const [result] = await pool.query(
      `INSERT INTO users (email, normalized_email, name, nickname, primary_university_id, role, terms_agreed_at, privacy_agreed_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW(3), NOW(3))`,
      [email, email, name, nickname, snu[0].id, role],
    );
    userId = result.insertId;
    await pool.query('INSERT INTO user_identities (user_id, provider, provider_subject, email_at_provider) VALUES (?, ?, ?, ?)', [userId, 'DEV', email, email]);
  }
  for (const { slug, memberType } of memberships) {
    const university = await findUniversity(pool, slug);
    const [has] = await pool.query('SELECT id FROM memberships WHERE user_id = ? AND university_id = ?', [userId, university.id]);
    if (has[0]) continue;
    const [request] = await pool.query(
      `INSERT INTO verification_requests (user_id, university_id, applicant_name, member_type, evidence_type, status,
         approved_member_type, name_match, university_match, decided_at, expires_at, evidence_storage_key, evidence_mime, evidence_size)
       VALUES (?, ?, ?, ?, 'ENROLLMENT_CERT', 'APPROVED', ?, 1, 1, NOW(3), NOW(3), ?, 'image/png', 0)`,
      [userId, university.id, name, memberType, memberType, crypto.randomBytes(16).toString('hex')],
    );
    await pool.query(
      'INSERT INTO memberships (user_id, university_id, member_type, verification_request_id, verified_at) VALUES (?, ?, ?, ?, NOW(3))',
      [userId, university.id, memberType, request.insertId],
    );
  }
  return loadViewer(pool, userId);
}

async function ensureDoc(viewer, slug, title, type, markdown, edits = []) {
  const university = await findUniversity(pool, slug);
  const [existing] = await pool.query('SELECT id FROM documents WHERE university_id = ? AND slug = ?', [university.id, title]);
  if (existing[0]) return;
  const created = await createDocument(ctx, viewer, university, { title, type, markdown, attachmentIds: [] });
  let current = created.revisionId;
  for (const [editor, text, summary] of edits) {
    const saved = await editDocument(ctx, editor, created.documentId, {
      baseRevisionId: current,
      expectedPublicRevisionId: current,
      markdown: text,
      summary,
      attachmentIds: [],
    });
    current = saved.publicRevisionId;
  }
}

try {
  const student = await ensureUser({
    email: 'student@example.com',
    name: '김재학',
    nickname: '관악다람쥐',
    memberships: [{ slug: 'snu', memberType: 'ENROLLED' }],
  });
  const freshman = await ensureUser({
    email: 'freshman@example.com',
    name: '이합격',
    nickname: '새내기26',
    memberships: [{ slug: 'snu', memberType: 'ADMITTED' }, { slug: 'korea', memberType: 'ADMITTED' }],
  });
  await ensureUser({ email: 'admin@example.com', name: '박운영', nickname: '운영자', role: 'ADMIN' });

  const library = `중앙도서관은 관악캠퍼스 한가운데 있는 도서관입니다. 열람실과 그룹스터디룸, 대출·반납 창구가 모여 있어요.

## 이용 시간
| 시설 | 학기 중 | 방학 |
| --- | --- | --- |
| 자료실 | 09:00~22:00 | 09:00~18:00 |
| 열람실 | 24시간 | 06:00~23:00 |

- 시험기간 2주 전부터는 열람실 좌석이 금방 찹니다.
- 좌석은 도서관 앱에서 **최대 4시간** 예약하고, 연장은 1시간 전부터 됩니다.

## 그룹스터디룸
3~8명이 쓸 수 있고, 하루 전 오후 6시에 다음 날 예약이 열립니다. 노트북을 연결할 모니터가 있는 방은 [[관정관]] 쪽에 몰려 있어요.

## 알아 두면 좋은 것
> 2층 정기간행물실은 조용하고 콘센트가 많아 숨은 명당입니다.

1. 학생증이 없으면 모바일 학생증으로 출입합니다.
2. 분실물은 1층 안내데스크에서 일주일 보관합니다.
`;
  await ensureDoc(student, 'snu', '중앙도서관', 'GENERAL', library.replace('그룹스터디룸, ', ''), [
    [freshman, library, '그룹스터디룸 내용 추가'],
  ]);
  await ensureDoc(
    student,
    'snu',
    '학생식당',
    'GENERAL',
    `학생회관 식당과 기숙사 식당이 있습니다.

## 가격
- 학생회관 1층: 백반 **5,000원**
- 기숙사 식당: 아침 3,500원

## 붐비는 시간
12시~12시 40분에는 줄이 깁니다. 11시 40분 전에 가면 바로 먹을 수 있어요.
`,
  );
  await ensureDoc(
    freshman,
    'snu',
    '신입생 체크리스트',
    'GENERAL',
    `입학 전후로 챙길 것들을 모았습니다.

- 학생증 신청(포털 → 학적)
- 수강신청 연습 기간 확인
- [[중앙도서관]] 출입 등록
- [[학생식당]] 위치 알아 두기

새내기 배움터 안내 영상:

https://www.youtube.com/watch?v=dQw4w9WgXcQ
`,
  );
  await ensureDoc(
    student,
    'snu',
    '가상의 김교수',
    'PROFESSOR',
    `## 기본 정보
- 소속 학과: 컴퓨터공학부 (예시 문서)
- 연구 분야: 분산 시스템

## 담당 과목
| 과목명 | 개설 학기 | 비고 |
| --- | --- | --- |
| 운영체제 | 1학기 | 과제 5회 |
| 분산시스템 | 2학기 | 팀 프로젝트 |

## 수업 스타일
- 진행 방식: 슬라이드와 판서를 함께 씁니다. (2025년 1학기 기준)
- 과제·시험: 과제 비중이 큽니다.
`,
  );
  await ensureDoc(
    freshman,
    'korea',
    '중앙광장',
    'GENERAL',
    `중앙광장 지하에는 열람실과 편의점이 있습니다. 축제 기간에는 광장 위에 무대가 섭니다.`,
  );
  console.log('예시 데이터를 넣었습니다. 개발용 로그인: student@example.com / freshman@example.com / admin@example.com');
} finally {
  await pool.end();
}
