// W-01 대학별 조회, W-02 작성·편집 권한, W-03 이력·동시 편집·복원, M-01 욕설 필터
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from './helpers.js';

let t;
let alphaMember;
let alphaMember2;
let betaMember;
let admin;

before(async () => {
  t = await setupTestApp();
  alphaMember = await t.createUser({ nickname: 'alpha_one', memberOf: [1] });
  alphaMember2 = await t.createUser({ nickname: 'alpha_two', memberOf: [{ universityId: 1, memberType: 'ADMITTED' }] });
  betaMember = await t.createUser({ nickname: 'beta_one', memberOf: [2] });
  admin = await t.createUser({ nickname: 'admin_one', role: 'ADMIN' });
});
after(() => t.close());

describe('W-01 대학별 홈·목록·문서 조회', () => {
  test('대학이 다르면 같은 제목의 문서도 각각 올바르게 조회된다(비회원)', async () => {
    const a = await t.createDoc(alphaMember, { university: 'alpha', title: '학생식당', markdown: '알파 학식은 3,500원' });
    const b = await t.createDoc(betaMember, { university: 'beta', title: '학생식당', markdown: '베타 학식은 4,000원' });
    assert.notEqual(a.documentId, b.documentId);

    const resA = await t.api.get(`/api/universities/alpha/documents/by-title/${encodeURIComponent('학생식당')}`);
    const resB = await t.api.get(`/api/universities/beta/documents/by-title/${encodeURIComponent('학생식당')}`);
    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    assert.match(resA.body.revision.markdown, /알파/);
    assert.match(resB.body.revision.markdown, /베타/);
    assert.equal(resA.body.university.slug, 'alpha');
    assert.equal(resA.body.revision.author.nickname, 'alpha_one');
    assert.equal(resA.body.revision.author.badge, 'ENROLLED');
    assert.equal(resA.body.viewer.canEdit, false);

    const list = await t.api.get('/api/universities/beta/documents');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.items.map((d) => d.title), ['학생식당']);
    assert.equal(list.body.hasNext, false);
  });

  test('목록은 페이지네이션 규약(page, pageSize, hasNext)과 동점 시 ID 정렬을 따른다', async () => {
    for (const title of ['가', '나', '다']) await t.createDoc(alphaMember, { title: `목록${title}`, markdown: `${title} 문서` });
    const page1 = await t.api.get('/api/universities/alpha/documents?sort=title&pageSize=2');
    assert.equal(page1.body.items.length, 2);
    assert.equal(page1.body.hasNext, true);
    const page2 = await t.api.get('/api/universities/alpha/documents?sort=title&pageSize=2&page=2');
    assert.equal(page2.body.page, 2);
    const titles = [...page1.body.items, ...page2.body.items].map((d) => d.title);
    assert.deepEqual(titles, [...titles].sort((x, y) => x.localeCompare(y)));
    const bad = await t.api.get('/api/universities/alpha/documents?pageSize=999');
    assert.equal(bad.status, 422);
  });

  test('제목은 공백·유니코드 정규화 후 대학 안에서 고유하다', async () => {
    const res = await t.api.post('/api/universities/alpha/documents', { title: '  학생식당  ', markdown: '중복' }, alphaMember);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'DOCUMENT_EXISTS');
    assert.ok(res.body.error.details.documentId);
  });
});

describe('W-02 Markdown 생성·편집 권한', () => {
  test('비로그인 쓰기는 401, 타 대학 회원은 403 WRITE_FORBIDDEN, 미인증 회원도 403', async () => {
    const anon = await t.api.post('/api/universities/alpha/documents', { title: '테스트', markdown: 'x' });
    assert.equal(anon.status, 401);
    assert.equal(anon.body.error.code, 'AUTH_REQUIRED');

    const other = await t.api.post('/api/universities/alpha/documents', { title: '테스트', markdown: 'x' }, betaMember);
    assert.equal(other.status, 403);
    assert.equal(other.body.error.code, 'WRITE_FORBIDDEN');

    const unverified = await t.createUser({ nickname: 'pending_user' });
    const res = await t.api.post('/api/universities/alpha/documents', { title: '테스트', markdown: 'x' }, unverified);
    assert.equal(res.status, 403);

    const doc = await t.createDoc(alphaMember, { title: '편집권한' });
    const patch = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '베타 회원 편집', attachmentIds: [] },
      betaMember,
    );
    assert.equal(patch.status, 403);
    assert.equal(patch.body.error.code, 'WRITE_FORBIDDEN');
  });

  test('합격생도 자기 대학 문서를 편집하고 교수 문서를 만들 수 있다', async () => {
    const doc = await t.createDoc(alphaMember2, { title: '김교수', type: 'PROFESSOR', markdown: '## 담당 과목\n- 자료구조' });
    assert.equal(doc.type, 'PROFESSOR');
    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.equal(view.body.type, 'PROFESSOR');
    assert.equal(view.body.revision.author.badge, 'ADMITTED');
  });

  test('입력 오류는 422 VALIDATION_ERROR와 필드별 오류를 준다', async () => {
    const res = await t.api.post('/api/universities/alpha/documents', { title: 'a/b', markdown: '', type: 'X' }, alphaMember);
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
    assert.ok(res.body.error.details.fields.title);
    assert.ok(res.body.error.details.fields.markdown);
    assert.ok(res.body.error.details.fields.type);

    const doc = await t.createDoc(alphaMember, { title: '필수값' });
    const missing = await t.api.patch(`/api/documents/${doc.documentId}`, { markdown: '수정' }, alphaMember);
    assert.equal(missing.status, 422);
    assert.ok(missing.body.error.details.fields.expectedPublicRevisionId);
  });

  test('다른 사이트에서 보낸 쓰기 요청은 거절한다(Origin 검사)', async () => {
    const res = await t.api
      .post('/api/universities/alpha/documents', { title: 'CSRF', markdown: 'x' }, alphaMember)
      .set('Origin', 'https://evil.example');
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'BAD_ORIGIN');
  });
});

describe('W-03 이력 보관·동시 편집·복원', () => {
  test('편집 저장마다 버전이 추가되고 최초 버전부터 이력이 남는다', async () => {
    const doc = await t.createDoc(alphaMember, { title: '이력문서', markdown: 'v1' });
    let current = doc.revisionId;
    for (const text of ['v2', 'v3']) {
      const res = await t.api.patch(
        `/api/documents/${doc.documentId}`,
        { baseRevisionId: current, expectedPublicRevisionId: current, markdown: text, summary: `${text} 편집`, attachmentIds: [] },
        alphaMember2,
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.visibility, 'PUBLIC');
      assert.equal(res.body.publicRevisionId, res.body.revisionId);
      current = res.body.revisionId;
    }
    const history = await t.api.get(`/api/documents/${doc.documentId}/revisions`);
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.items.map((r) => r.number), [3, 2, 1]);
    assert.equal(history.body.items[0].isCurrent, true);
    assert.equal(history.body.items[0].summary, 'v3 편집');

    const first = await t.api.get(`/api/documents/${doc.documentId}/revisions/${doc.revisionId}`);
    assert.equal(first.body.revision.markdown, 'v1');
  });

  test('같은 공개 버전을 기준으로 동시에 저장하면 한 건만 반영되고 나머지는 409', async () => {
    const doc = await t.createDoc(alphaMember, { title: '동시편집', markdown: '원본' });
    const body = (text) => ({ baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: text, attachmentIds: [] });
    const results = await Promise.all([
      t.api.patch(`/api/documents/${doc.documentId}`, body('첫 번째 편집'), alphaMember),
      t.api.patch(`/api/documents/${doc.documentId}`, body('두 번째 편집'), alphaMember2),
      t.api.patch(`/api/documents/${doc.documentId}`, body('세 번째 편집'), alphaMember),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409]);
    const winner = results.find((r) => r.status === 200);
    for (const loser of results.filter((r) => r.status === 409)) {
      assert.equal(loser.body.error.code, 'REVISION_CONFLICT');
      assert.equal(loser.body.error.details.currentPublicRevisionId, winner.body.revisionId);
    }
    const history = await t.api.get(`/api/documents/${doc.documentId}/revisions`);
    assert.equal(history.body.items.length, 2);
  });

  test('이전 버전 복원은 새 버전으로 저장되고 필터를 다시 거친다', async () => {
    const doc = await t.createDoc(alphaMember, { title: '복원문서', markdown: '좋은 내용' });
    const vandal = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '훼손', attachmentIds: [] },
      alphaMember2,
    );
    const restore = await t.api.post(
      `/api/documents/${doc.documentId}/restore`,
      { revisionId: doc.revisionId, expectedPublicRevisionId: vandal.body.revisionId },
      alphaMember,
    );
    assert.equal(restore.status, 200);
    assert.equal(restore.body.revisionNumber, 3);
    assert.equal(restore.body.visibility, 'PUBLIC');
    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.equal(view.body.revision.markdown, '좋은 내용');
    assert.equal(view.body.revision.summary, 'r1 버전으로 되돌림');
    const history = await t.api.get(`/api/documents/${doc.documentId}/revisions`);
    assert.equal(history.body.items[0].restoredFromNumber, 1);

    const stale = await t.api.post(
      `/api/documents/${doc.documentId}/restore`,
      { revisionId: doc.revisionId, expectedPublicRevisionId: vandal.body.revisionId },
      alphaMember,
    );
    assert.equal(stale.status, 409);
    const forbidden = await t.api.post(
      `/api/documents/${doc.documentId}/restore`,
      { revisionId: doc.revisionId, expectedPublicRevisionId: restore.body.revisionId },
      betaMember,
    );
    assert.equal(forbidden.status, 403);
  });
});

describe('M-01 욕설 필터', () => {
  test('최초 작성본이 탐지되면 작성자 전용으로 저장되고 다른 사람에게는 404', async () => {
    const res = await t.api.post(
      '/api/universities/alpha/documents',
      { title: '필터최초', markdown: '이 수업 존나 어렵다' },
      alphaMember,
    );
    assert.equal(res.status, 201);
    assert.equal(res.body.visibility, 'AUTHOR_ONLY');
    assert.equal(res.body.reasonCode, 'CONTENT_FILTERED');
    assert.equal(res.body.publicRevisionId, null);
    assert.deepEqual(res.body.filterMatches.map((m) => m.line), [1]);

    const url = `/api/documents/${res.body.documentId}`;
    assert.equal((await t.api.get(url)).status, 404);
    assert.equal((await t.api.get(url, alphaMember2)).status, 404);
    assert.equal((await t.api.get(`${url}/revisions`)).status, 404);
    assert.equal((await t.api.get(`${url}/revisions/${res.body.revisionId}`)).status, 404);
    assert.equal((await t.api.get(`/api/universities/alpha/documents/by-title/${encodeURIComponent('필터최초')}`)).status, 404);
    const list = await t.api.get('/api/universities/alpha/documents?pageSize=50');
    assert.ok(!list.body.items.some((d) => d.title === '필터최초'));

    const own = await t.api.get(url, alphaMember);
    assert.equal(own.status, 200);
    assert.equal(own.body.revision, null);
    assert.equal(own.body.ownPendingRevision.id, res.body.revisionId);
    assert.equal(own.body.ownPendingRevision.reasonCode, 'CONTENT_FILTERED');

    // 작성자가 탐지된 저장본을 고쳐 다시 저장하면 공개된다
    const fixed = await t.api.patch(
      url,
      { baseRevisionId: res.body.revisionId, expectedPublicRevisionId: null, markdown: '이 수업 정말 어렵다', attachmentIds: [] },
      alphaMember,
    );
    assert.equal(fixed.status, 200);
    assert.equal(fixed.body.visibility, 'PUBLIC');
    const now = await t.api.get(url);
    assert.equal(now.status, 200);
    assert.equal(now.body.revision.number, 2);
    const history = await t.api.get(`${url}/revisions`);
    assert.deepEqual(history.body.items.map((r) => r.number), [2]);
  });

  test('공개 문서의 수정안이 탐지되면 마지막 공개본이 그대로 제공된다', async () => {
    const doc = await t.createDoc(alphaMember, { title: '필터수정', markdown: '깨끗한 본문' });
    const res = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '시1발 너무 비싸', attachmentIds: [] },
      alphaMember2,
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.visibility, 'AUTHOR_ONLY');
    assert.equal(res.body.publicRevisionId, doc.revisionId);

    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.equal(view.body.revision.markdown, '깨끗한 본문');
    const history = await t.api.get(`/api/documents/${doc.documentId}/revisions`);
    assert.deepEqual(history.body.items.map((r) => r.number), [1]);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}/revisions/${res.body.revisionId}`)).status, 404);

    // 작성자 본인은 자기 수정안을 볼 수 있고, 다른 회원은 볼 수 없다
    const own = await t.api.get(`/api/documents/${doc.documentId}`, alphaMember2);
    assert.equal(own.body.ownPendingRevision.id, res.body.revisionId);
    const ownRevision = await t.api.get(`/api/documents/${doc.documentId}/revisions/${res.body.revisionId}`, alphaMember2);
    assert.equal(ownRevision.status, 200);
    assert.equal(ownRevision.body.revision.visibility, 'AUTHOR_ONLY');
    const other = await t.api.get(`/api/documents/${doc.documentId}`, alphaMember);
    assert.equal(other.body.ownPendingRevision, null);

    // 작성자 전용 버전 재편집: 그 사이 공개 버전이 바뀌면 409로 입력을 지킨다
    const moved = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '다른 사람의 정상 편집', attachmentIds: [] },
      alphaMember,
    );
    assert.equal(moved.status, 200);
    const reedit = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: res.body.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '고친 수정안', attachmentIds: [] },
      alphaMember2,
    );
    assert.equal(reedit.status, 409);
    assert.equal(reedit.body.error.details.currentPublicRevisionId, moved.body.revisionId);

    // 남의 작성자 전용 버전을 기준으로 편집할 수는 없다
    const sneaky = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: res.body.revisionId, expectedPublicRevisionId: moved.body.revisionId, markdown: '엿보기', attachmentIds: [] },
      alphaMember,
    );
    assert.equal(sneaky.status, 422);
    assert.ok(sneaky.body.error.details.fields.baseRevisionId);
  });

  test('제목·닉네임의 금지 표현은 저장 전에 거절한다', async () => {
    const res = await t.api.post('/api/universities/alpha/documents', { title: '병신 모음', markdown: '본문' }, alphaMember);
    assert.equal(res.status, 422);
    assert.ok(res.body.error.details.fields.title);
  });

  test('공개본 없는(필터에 걸린) 제목에는 다른 회원이 새 공개 후보를 쓸 수 있다', async () => {
    const filtered = await t.api.post('/api/universities/alpha/documents', { title: '빈자리', markdown: '좆같은 시험' }, alphaMember);
    assert.equal(filtered.body.visibility, 'AUTHOR_ONLY');
    const second = await t.api.post('/api/universities/alpha/documents', { title: '빈자리', markdown: '시험 정보 정리' }, alphaMember2);
    assert.equal(second.status, 201);
    assert.equal(second.body.documentId, filtered.body.documentId);
    assert.equal(second.body.visibility, 'PUBLIC');
    // 이제 공개본이 있으므로 원래 작성자의 대기본은 공개 버전이 바뀐 상태 → 재편집 시 409
    const reedit = await t.api.patch(
      `/api/documents/${filtered.body.documentId}`,
      { baseRevisionId: filtered.body.revisionId, expectedPublicRevisionId: null, markdown: '시험 어려움', attachmentIds: [] },
      alphaMember,
    );
    assert.equal(reedit.status, 409);
  });
});

describe('운영자 숨김과 공개 상태', () => {
  test('문서 전체 숨김은 상세·이력·목록에서 빠지고 일반 편집·복원으로 해제할 수 없다', async () => {
    const doc = await t.createDoc(alphaMember, { title: '숨김문서', markdown: '공개 내용' });
    const hide = await t.api.post(
      '/api/admin/moderation-actions',
      { actionType: 'HIDE_DOCUMENT', documentId: doc.documentId, reason: '운영정책 3조 위반', policyRef: '운영정책 3조' },
      admin,
    );
    assert.equal(hide.status, 201);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}`)).status, 404);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}`, alphaMember)).status, 404);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}/revisions`)).status, 404);
    const edit = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '숨김 해제 시도', attachmentIds: [] },
      alphaMember,
    );
    assert.equal(edit.status, 404);
    const restore = await t.api.post(`/api/documents/${doc.documentId}/restore`, { revisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId }, alphaMember);
    assert.equal(restore.status, 404);
    const recreate = await t.api.post('/api/universities/alpha/documents', { title: '숨김문서', markdown: '다시 만들기' }, alphaMember);
    assert.equal(recreate.status, 403);
    assert.equal(recreate.body.error.code, 'DOCUMENT_LOCKED');

    const adminView = await t.api.get(`/api/documents/${doc.documentId}`, admin);
    assert.equal(adminView.status, 200);
    assert.equal(adminView.body.status, 'HIDDEN');

    const unhide = await t.api.post(
      '/api/admin/moderation-actions',
      { actionType: 'UNHIDE_DOCUMENT', documentId: doc.documentId, reason: '이의 제기 검토 후 복구' },
      admin,
    );
    assert.equal(unhide.status, 201);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}`)).status, 200);
    const [actions] = await t.ctx.pool.query('SELECT action_type, actor_id, reason FROM moderation_actions WHERE document_id = ? ORDER BY id', [doc.documentId]);
    assert.deepEqual(actions.map((a) => a.action_type), ['HIDE_DOCUMENT', 'UNHIDE_DOCUMENT']);
    assert.ok(actions.every((a) => a.actor_id === admin.id && a.reason));
  });

  test('현재 공개 버전을 숨기면 직전 공개 버전으로 자동 전환된다', async () => {
    const doc = await t.createDoc(alphaMember, { title: '전환문서', markdown: 'r1 내용' });
    const r2 = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: 'r2 개인정보 010-1234-5678', attachmentIds: [] },
      alphaMember2,
    );
    const hide = await t.api.post(
      '/api/admin/moderation-actions',
      { actionType: 'HIDE_REVISION', revisionId: r2.body.revisionId, reason: '개인정보 노출' },
      admin,
    );
    assert.equal(hide.status, 201);
    assert.equal(hide.body.publicRevisionBefore, r2.body.revisionId);
    assert.equal(hide.body.publicRevisionAfter, doc.revisionId);
    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.equal(view.body.revision.markdown, 'r1 내용');
    const history = await t.api.get(`/api/documents/${doc.documentId}/revisions`);
    assert.deepEqual(history.body.items.map((r) => r.number), [1]);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}/revisions/${r2.body.revisionId}`, alphaMember2)).status, 404);

    // 숨긴 버전으로 복원할 수 없다
    const restore = await t.api.post(
      `/api/documents/${doc.documentId}/restore`,
      { revisionId: r2.body.revisionId, expectedPublicRevisionId: doc.revisionId },
      alphaMember,
    );
    assert.equal(restore.status, 404);
  });
});
