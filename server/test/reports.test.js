// M-02 신고, 10절 신고와 운영 조치, 12절 "신고 임계치"
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setupTestApp } from './helpers.js';

let t;
let writer;
let admin;
const reporters = [];

before(async () => {
  t = await setupTestApp();
  writer = await t.createUser({ nickname: 'report_writer', memberOf: [1] });
  admin = await t.createUser({ nickname: 'report_admin', role: 'ADMIN' });
  // 신고는 어느 대학이든 승인 회원이면 할 수 있다(베타 회원도 알파 문서 신고 가능)
  for (let i = 0; i < 8; i++) reporters.push(await t.createUser({ nickname: `reporter${i}`, memberOf: [i % 2 ? 2 : 1] }));
});
after(() => t.close());

const report = (user, doc, reasonCode = 'FALSE_INFO', extra = {}) =>
  t.api.post('/api/reports', { documentId: doc.documentId, revisionId: doc.revisionId, reasonCode, ...extra }, user);

async function casesFor(revisionId) {
  const [rows] = await t.ctx.pool.query('SELECT * FROM review_cases WHERE revision_id = ?', [revisionId]);
  return rows;
}

describe('M-02 신고 접수와 집계', () => {
  test('비회원 401, 미인증 회원 403, 사유 누락 422', async () => {
    const doc = await t.createDoc(writer, { title: '신고권한' });
    assert.equal((await report(null, doc)).status, 401);
    const unverified = await t.createUser({ nickname: 'unverified_reporter' });
    const res = await report(unverified, doc);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'VERIFIED_MEMBER_REQUIRED');
    const bad = await report(reporters[0], doc, 'NOPE');
    assert.equal(bad.status, 422);
    const wrongDoc = await t.api.post('/api/reports', { documentId: doc.documentId + 999, revisionId: doc.revisionId, reasonCode: 'SPAM' }, reporters[0]);
    assert.equal(wrongDoc.status, 404);
  });

  test('같은 회원의 재시도는 기존 신고 ID를 돌려주고 집계를 늘리지 않는다', async () => {
    const doc = await t.createDoc(writer, { title: '중복신고' });
    const first = await report(reporters[0], doc, 'SPAM', { description: '광고' });
    assert.equal(first.status, 201);
    const retries = await Promise.all([report(reporters[0], doc, 'SPAM'), report(reporters[0], doc, 'ABUSE')]);
    for (const retry of retries) {
      assert.equal(retry.status, 200);
      assert.equal(retry.body.reportId, first.body.reportId);
      assert.equal(retry.body.duplicate, true);
    }
    const [[{ count }]] = await t.ctx.pool.query('SELECT COUNT(*) AS count FROM reports WHERE revision_id = ?', [doc.revisionId]);
    assert.equal(count, 1);
    assert.equal((await casesFor(doc.revisionId)).length, 0);
  });

  test('신고 2건 상태에서 여러 회원이 동시에 신고해도 검토 건은 한 건만 생긴다', async () => {
    const doc = await t.createDoc(writer, { title: '임계치' });
    await report(reporters[0], doc);
    await report(reporters[1], doc);
    assert.equal((await casesFor(doc.revisionId)).length, 0, '2건까지는 검토 건이 없다');

    const results = await Promise.all(reporters.slice(2, 8).map((user) => report(user, doc)));
    assert.ok(results.every((r) => r.status === 201));
    const cases = await casesFor(doc.revisionId);
    assert.equal(cases.length, 1);
    assert.equal(cases[0].status, 'OPEN');
    assert.equal(cases[0].trigger_type, 'THRESHOLD');
    assert.equal(cases[0].report_count, 8);
    const [[{ linked }]] = await t.ctx.pool.query('SELECT COUNT(*) AS linked FROM reports WHERE revision_id = ? AND review_case_id = ?', [
      doc.revisionId,
      cases[0].id,
    ]);
    assert.equal(linked, 8);
    // 신고 수만으로 숨기지 않는다
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}`)).status, 200);
  });

  test('개인정보 노출·명예훼손 신고는 1건부터 긴급 검토 건이 된다', async () => {
    const doc = await t.createDoc(writer, { title: '긴급신고' });
    const res = await report(reporters[3], doc, 'PRIVACY', { description: '전화번호가 있어요' });
    assert.equal(res.status, 201);
    const cases = await casesFor(doc.revisionId);
    assert.equal(cases.length, 1);
    assert.equal(cases[0].is_urgent, 1);
    assert.equal(cases[0].trigger_type, 'URGENT');

    // 일반 사유로 시작한 검토 건에 긴급 사유가 더해지면 긴급으로 올라간다
    const doc2 = await t.createDoc(writer, { title: '긴급승격' });
    for (const user of reporters.slice(0, 3)) await report(user, doc2, 'FALSE_INFO');
    assert.equal((await casesFor(doc2.revisionId))[0].is_urgent, 0);
    await report(reporters[4], doc2, 'DEFAMATION');
    assert.equal((await casesFor(doc2.revisionId))[0].is_urgent, 1);

    const list = await t.api.get('/api/admin/reviews', admin);
    assert.equal(list.status, 200);
    assert.ok(list.body.items[0].isUrgent, '긴급 건이 목록 맨 위에 온다');
  });

  test('신고 집계는 버전 단위다: 새 버전이 올라오면 새로 센다', async () => {
    const doc = await t.createDoc(writer, { title: '버전집계' });
    await report(reporters[0], doc);
    await report(reporters[1], doc);
    const edited = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '고친 내용', attachmentIds: [] },
      writer,
    );
    const v2 = { documentId: doc.documentId, revisionId: edited.body.revisionId };
    await report(reporters[2], v2);
    assert.equal((await casesFor(doc.revisionId)).length, 0);
    assert.equal((await casesFor(v2.revisionId)).length, 0);
    // 지난 공개 버전(이력)도 공개 콘텐츠이므로 신고할 수 있다
    const old = await report(reporters[2], doc);
    assert.equal(old.status, 201);
    assert.equal((await casesFor(doc.revisionId)).length, 1);
  });

  test('비공개(작성자 전용) 버전은 신고 대상이 아니다', async () => {
    const res = await t.api.post('/api/universities/alpha/documents', { title: '신고불가', markdown: '씨발' }, writer);
    const r = await t.api.post('/api/reports', { documentId: res.body.documentId, revisionId: res.body.revisionId, reasonCode: 'ABUSE' }, reporters[0]);
    assert.equal(r.status, 404);
  });
});

describe('10절 운영자 검토와 조치', () => {
  test('검토 화면은 신고된 버전·현재 공개 버전·숨기면 대신 공개될 버전을 보여 준다', async () => {
    const doc = await t.createDoc(writer, { title: '검토화면', markdown: '정상 r1' });
    const r2 = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: 'r2 홍길동 010-0000-0000', attachmentIds: [] },
      writer,
    );
    const target = { documentId: doc.documentId, revisionId: r2.body.revisionId };
    await report(reporters[0], target, 'PRIVACY', { description: '연락처 노출' });
    const [created] = await casesFor(r2.body.revisionId);

    const detail = await t.api.get(`/api/admin/reviews/${created.id}`, admin);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.reportedRevision.number, 2);
    assert.equal(detail.body.reportedIsCurrent, true);
    assert.equal(detail.body.fallbackIfHidden.number, 1);
    assert.equal(detail.body.reports[0].description, '연락처 노출');

    const forbidden = await t.api.get(`/api/admin/reviews/${created.id}`, reporters[0]);
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.error.code, 'ADMIN_REQUIRED');

    const noReason = await t.api.post('/api/admin/moderation-actions', { actionType: 'HIDE_REVISION', revisionId: r2.body.revisionId }, admin);
    assert.equal(noReason.status, 422);

    const hide = await t.api.post(
      '/api/admin/moderation-actions',
      { actionType: 'HIDE_REVISION', revisionId: r2.body.revisionId, reviewCaseId: created.id, reason: '개인정보 노출 확인', policyRef: '운영정책 2조' },
      admin,
    );
    assert.equal(hide.status, 201);
    const resolve = await t.api.post(
      '/api/admin/moderation-actions',
      { actionType: 'RESOLVE_CASE', reviewCaseId: created.id, reason: '버전 숨김으로 처리' },
      admin,
    );
    assert.equal(resolve.status, 201);
    const again = await t.api.post('/api/admin/moderation-actions', { actionType: 'DISMISS_CASE', reviewCaseId: created.id, reason: '중복' }, admin);
    assert.equal(again.status, 409);

    const closed = await t.api.get(`/api/admin/reviews/${created.id}`, admin);
    assert.equal(closed.body.status, 'RESOLVED');
    assert.equal(closed.body.closedBy, 'report_admin');
    assert.deepEqual(closed.body.actions.map((a) => a.actionType), ['HIDE_REVISION', 'RESOLVE_CASE']);
    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.equal(view.body.revision.markdown, '정상 r1');

    const [audit] = await t.ctx.pool.query("SELECT COUNT(*) AS count FROM audit_events WHERE event_type = 'MODERATION_ACTION' AND actor_id = ?", [admin.id]);
    assert.ok(audit[0].count >= 2);
  });

  test('모든 공개 버전을 숨기면 문서는 공개본이 없어 404가 되고, 숨김을 풀면 돌아온다', async () => {
    const doc = await t.createDoc(writer, { title: '전부숨김', markdown: '단일 버전' });
    await t.api.post('/api/admin/moderation-actions', { actionType: 'HIDE_REVISION', revisionId: doc.revisionId, reason: '불법 정보' }, admin);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}`)).status, 404);
    const list = await t.api.get('/api/universities/alpha/documents?pageSize=50');
    assert.ok(!list.body.items.some((d) => d.id === doc.documentId));
    await t.api.post('/api/admin/moderation-actions', { actionType: 'UNHIDE_REVISION', revisionId: doc.revisionId, reason: '오인' }, admin);
    assert.equal((await t.api.get(`/api/documents/${doc.documentId}`)).status, 200);
  });
});
