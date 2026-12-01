// 3·8절 가입(Google)·학생 인증·증빙 삭제, 12절 "증빙 삭제 실패"
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { ORIGIN, fakeGoogle, pngBuffer, setupTestApp } from './helpers.js';
import { loadConfig } from '../src/config.js';
import { expirePendingVerifications, processDueEvidenceDeletions, sweepOrphanEvidence } from '../src/services/verifications.js';
import { verifyIdTokenClaims } from '../src/services/google.js';

let t;
let admin;

before(async () => {
  t = await setupTestApp();
  admin = await t.createUser({ nickname: 'verify_admin', role: 'ADMIN' });
});
after(() => t.close());

const cookieValue = (res, name) =>
  (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith(`${name}=`));

async function evidenceFiles() {
  return (await fs.readdir(t.evidenceDir)).filter((f) => f.endsWith('.bin'));
}

describe('Google 로그인과 가입', () => {
  test('처음 로그인하면 가입 정보를 받고, 다음부터는 바로 로그인된다', async () => {
    const agent = request.agent(t.app);
    const start = await agent.get('/api/auth/google/start?returnTo=/u/alpha');
    assert.equal(start.status, 302);
    const state = new URL(start.headers.location).searchParams.get('state');
    assert.ok(cookieValue(start, 'uw_oauth'));

    const wrongState = await request(t.app)
      .get(`/api/auth/google/callback?code=good-code&state=forged`)
      .set('Cookie', cookieValue(start, 'uw_oauth'));
    assert.equal(wrongState.headers.location, '/login?error=state');

    const start2 = await agent.get('/api/auth/google/start?returnTo=/u/alpha');
    const state2 = new URL(start2.headers.location).searchParams.get('state');
    const callback = await agent.get(`/api/auth/google/callback?code=good-code&state=${state2}`);
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.location, '/signup');
    assert.ok(state !== state2);

    const ticket = await agent.get('/api/auth/signup-ticket');
    assert.equal(ticket.status, 200);
    assert.equal(ticket.body.email, 'New.Student@Gmail.com');
    assert.equal(ticket.body.nameHint, '새 학생');

    const invalid = await agent.post('/api/auth/register').set('Origin', ORIGIN).send({ name: '', nickname: 'a', universityId: 1 });
    assert.equal(invalid.status, 422);
    for (const field of ['name', 'nickname', 'agreeTerms', 'agreePrivacy', 'confirmAge']) {
      assert.ok(invalid.body.error.details.fields[field], field);
    }
    const profane = await agent
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: '김학생', nickname: '병신닉', universityId: 1, agreeTerms: true, agreePrivacy: true, confirmAge: true });
    assert.equal(profane.status, 422);

    const register = await agent
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: '김학생', nickname: '새내기', universityId: 1, agreeTerms: true, agreePrivacy: true, confirmAge: true });
    assert.equal(register.status, 201);
    assert.equal(register.body.returnTo, '/u/alpha');
    const me = await agent.get('/api/auth/me');
    assert.equal(me.body.user.nickname, '새내기');
    assert.equal(me.body.user.email, 'New.Student@Gmail.com');
    assert.deepEqual(me.body.user.memberships, []);
    assert.equal(me.body.user.canEditName, true);
    const [[user]] = await t.ctx.pool.query('SELECT normalized_email FROM users WHERE nickname = ?', ['새내기']);
    assert.equal(user.normalized_email, 'new.student@gmail.com');

    // 같은 Google 계정으로 다시 로그인 → 가입 없이 로그인, 이메일 변경도 따라간다
    await agent.post('/api/auth/logout').set('Origin', ORIGIN);
    assert.equal((await agent.get('/api/auth/me')).body.user, null);
    fakeGoogle.identity = { ...fakeGoogle.identity, email: 'changed@gmail.com' };
    const start3 = await agent.get('/api/auth/google/start');
    const state3 = new URL(start3.headers.location).searchParams.get('state');
    const login = await agent.get(`/api/auth/google/callback?code=good-code&state=${state3}`);
    assert.equal(login.headers.location, '/');
    const me2 = await agent.get('/api/auth/me');
    assert.equal(me2.body.user.nickname, '새내기');
    assert.equal(me2.body.user.email, 'changed@gmail.com');
  });

  test('닉네임 중복은 409, 만료된 가입 정보는 SIGNUP_TICKET_INVALID', async () => {
    const res = await request(t.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: '김학생', nickname: 'someone', universityId: 1, agreeTerms: true, agreePrivacy: true, confirmAge: true });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'SIGNUP_TICKET_INVALID');

    fakeGoogle.identity = { subject: 'google-sub-2', email: 'second@gmail.com', name: null };
    const agent = request.agent(t.app);
    const start = await agent.get('/api/auth/google/start');
    const state = new URL(start.headers.location).searchParams.get('state');
    await agent.get(`/api/auth/google/callback?code=good-code&state=${state}`);
    const dup = await agent
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: '이학생', nickname: '새내기', universityId: 1, agreeTerms: true, agreePrivacy: true, confirmAge: true });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'NICKNAME_TAKEN');
  });

  test('ID 토큰 검증: 발급자·대상·만료·nonce·이메일 확인 여부', () => {
    const base = { iss: 'https://accounts.google.com', aud: 'cid', exp: Date.now() / 1000 + 60, nonce: 'n', sub: '1', email: 'a@b.c', email_verified: true };
    assert.equal(verifyIdTokenClaims(base, { clientId: 'cid', nonce: 'n' }).subject, '1');
    assert.throws(() => verifyIdTokenClaims({ ...base, iss: 'https://evil' }, { clientId: 'cid', nonce: 'n' }));
    assert.throws(() => verifyIdTokenClaims({ ...base, aud: 'other' }, { clientId: 'cid', nonce: 'n' }));
    assert.throws(() => verifyIdTokenClaims({ ...base, exp: 1 }, { clientId: 'cid', nonce: 'n' }));
    assert.throws(() => verifyIdTokenClaims({ ...base, nonce: 'x' }, { clientId: 'cid', nonce: 'n' }));
    assert.throws(() => verifyIdTokenClaims({ ...base, email_verified: false }, { clientId: 'cid', nonce: 'n' }));
  });

  test('운영 환경에서는 개발용 로그인을 켤 수 없고 필수 비밀값을 요구한다', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production', DEV_LOGIN: 'true' }), /DEV_LOGIN/);
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /EVIDENCE_KEY/);
    assert.throws(() => loadConfig({ NODE_ENV: 'test', SETUP_TOKEN: 'short' }), /SETUP_TOKEN/);
  });

  test('로그아웃하면 세션이 서버에서도 삭제된다', async () => {
    const user = await t.createUser({ nickname: 'logout_user' });
    assert.ok((await t.api.get('/api/auth/me', user)).body.user);
    const out = await t.api.post('/api/auth/logout', {}, user);
    assert.equal(out.status, 204);
    assert.equal((await t.api.get('/api/auth/me', user)).body.user, null);
  });
});

describe('학생 인증 신청·심사·증빙 삭제', () => {
  test('증빙은 암호화해 저장하고 신청자·운영자만 심사 중에 볼 수 있다', async () => {
    const applicant = await t.createUser({ nickname: 'applicant1', name: '박신청' });
    const other = await t.createUser({ nickname: 'snooper' });
    const image = await pngBuffer();
    const bad = await t.api.upload('/api/verifications', 'evidence', Buffer.from('not an image'), 'x.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    assert.equal(bad.status, 415);
    const res = await t.api.upload('/api/verifications', 'evidence', image, 'cert.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    assert.equal(res.status, 201);
    const files = await evidenceFiles();
    assert.equal(files.length, 1);
    const raw = await fs.readFile(path.join(t.evidenceDir, files[0]));
    assert.ok(!raw.includes(image.subarray(0, 16)), '디스크에는 암호화된 내용만 있어야 한다');

    const dup = await t.api.upload('/api/verifications', 'evidence', image, 'cert.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'VERIFICATION_PENDING');

    const own = await t.api.get(`/api/verifications/${res.body.id}/evidence`, applicant);
    assert.equal(own.status, 200);
    assert.equal(own.headers['cache-control'], 'no-store');
    assert.ok(Buffer.compare(own.body, image) === 0);
    assert.equal((await t.api.get(`/api/verifications/${res.body.id}/evidence`, other)).status, 404);
    assert.equal((await t.api.get(`/api/admin/verifications/${res.body.id}/evidence`, admin)).status, 200);
    const [[viewed]] = await t.ctx.pool.query("SELECT COUNT(*) AS count FROM audit_events WHERE event_type = 'EVIDENCE_VIEWED' AND target_id = ?", [res.body.id]);
    assert.equal(viewed.count, 2);

    // 승인: 이름·대학 일치가 확인돼야 한다. 결정은 한 번만, 결정 직후 원본은 삭제·접근 종료
    const mismatch = await t.api.post(`/api/admin/verifications/${res.body.id}/decisions`, { decision: 'APPROVE', nameMatch: false, universityMatch: true }, admin);
    assert.equal(mismatch.status, 422);
    const [approve, second] = await Promise.all([
      t.api.post(`/api/admin/verifications/${res.body.id}/decisions`, { decision: 'APPROVE', nameMatch: true, universityMatch: true, memberType: 'ENROLLED' }, admin),
      t.api.post(`/api/admin/verifications/${res.body.id}/decisions`, { decision: 'REJECT', nameMatch: true, universityMatch: true, rejectReasonCode: 'OTHER' }, admin),
    ]);
    const statuses = [approve.status, second.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const winner = approve.status === 200 ? approve : second;
    assert.equal(winner.body.evidenceDeletion.status, 'DELETED');
    assert.deepEqual(await evidenceFiles(), []);
    assert.equal((await t.api.get(`/api/verifications/${res.body.id}/evidence`, applicant)).status, 404);
    assert.equal((await t.api.get(`/api/admin/verifications/${res.body.id}/evidence`, admin)).status, 404);

    const detail = await t.api.get(`/api/admin/verifications/${res.body.id}`, admin);
    assert.equal(detail.body.decidedBy, 'verify_admin');
    assert.ok(detail.body.decidedAt);
    assert.equal(detail.body.evidenceDeletion.status, 'DELETED');
    if (approve.status === 200) {
      assert.equal(detail.body.nameMatch, true);
      const me = await t.api.get('/api/auth/me', applicant);
      assert.deepEqual(me.body.user.memberships.map((m) => [m.slug, m.memberType]), [['alpha', 'ENROLLED']]);
      assert.equal(me.body.user.canEditName, false);
    }
  });

  test('반려하면 사유를 안내하고, 재제출은 이전 결정을 덮어쓰지 않는 새 신청이 된다', async () => {
    const applicant = await t.createUser({ nickname: 'applicant2', name: '최반려' });
    const first = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'a.png', { universityId: 2, memberType: 'ADMITTED', evidenceType: 'ACCEPTANCE_LETTER' }, applicant);
    const reject = await t.api.post(
      `/api/admin/verifications/${first.body.id}/decisions`,
      { decision: 'REJECT', nameMatch: false, universityMatch: true, rejectReasonCode: 'NAME_MISMATCH', rejectReasonText: '증빙 이름이 다릅니다' },
      admin,
    );
    assert.equal(reject.status, 200);
    assert.equal(reject.body.status, 'REJECTED');
    const mine = await t.api.get('/api/verifications/me', applicant);
    assert.equal(mine.body.items[0].rejectReasonCode, 'NAME_MISMATCH');
    assert.equal(mine.body.items[0].rejectReasonText, '증빙 이름이 다릅니다');
    assert.equal(mine.body.items[0].evidenceStatus, 'DELETED');

    const second = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'b.png', { universityId: 2, memberType: 'ADMITTED', evidenceType: 'ACCEPTANCE_LETTER' }, applicant);
    assert.equal(second.status, 201);
    assert.notEqual(second.body.id, first.body.id);
    const [rows] = await t.ctx.pool.query('SELECT id, status FROM verification_requests WHERE user_id = ? ORDER BY id', [applicant.id]);
    assert.deepEqual(rows.map((r) => r.status), ['REJECTED', 'PENDING']);

    // 신청자가 대기 중 신청을 취소하면 증빙도 바로 지워진다
    const cancel = await t.api.post(`/api/verifications/${second.body.id}/cancel`, {}, applicant);
    assert.equal(cancel.status, 200);
    assert.deepEqual(await evidenceFiles(), []);
  });

  test('여러 대학 소속을 허용하고, 같은 대학 재인증은 신분을 바꾼다', async () => {
    const student = await t.createUser({ nickname: 'multi_member', memberOf: [{ universityId: 1, memberType: 'ADMITTED' }] });
    const beta = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'c.png', { universityId: 2, memberType: 'GRADUATED', evidenceType: 'GRADUATION_CERT' }, student);
    await t.api.post(`/api/admin/verifications/${beta.body.id}/decisions`, { decision: 'APPROVE', nameMatch: true, universityMatch: true }, admin);
    const alpha = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'd.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, student);
    await t.api.post(`/api/admin/verifications/${alpha.body.id}/decisions`, { decision: 'APPROVE', nameMatch: true, universityMatch: true }, admin);
    const me = await t.api.get('/api/auth/me', student);
    const types = Object.fromEntries(me.body.user.memberships.map((m) => [m.slug, m.memberType]));
    assert.deepEqual(types, { alpha: 'ENROLLED', beta: 'GRADUATED' });
    // 두 대학 모두 편집 가능
    await t.createDoc(student, { university: 'alpha', title: '복수소속A' });
    await t.createDoc(student, { university: 'beta', title: '복수소속B' });
  });

  test('운영자는 본인 신청을 심사할 수 없다', async () => {
    const res = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'e.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'STUDENT_ID' }, admin);
    const self = await t.api.post(`/api/admin/verifications/${res.body.id}/decisions`, { decision: 'APPROVE', nameMatch: true, universityMatch: true }, admin);
    assert.equal(self.status, 403);
    await t.api.post(`/api/verifications/${res.body.id}/cancel`, {}, admin);
  });

  test('증빙 삭제가 실패해도 심사 결과는 유지되고 접근은 끊기며, 재시도로 완료된다', async () => {
    const applicant = await t.createUser({ nickname: 'applicant3' });
    const res = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'f.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    t.evidenceStore.failNextRemovals(2);
    const decision = await t.api.post(`/api/admin/verifications/${res.body.id}/decisions`, { decision: 'APPROVE', nameMatch: true, universityMatch: true }, admin);
    assert.equal(decision.status, 200);
    assert.equal(decision.body.status, 'APPROVED');
    assert.equal(decision.body.evidenceDeletion.status, 'FAILED');
    assert.equal((await evidenceFiles()).length, 1, '파일은 아직 남아 있다');
    assert.equal((await t.api.get(`/api/verifications/${res.body.id}/evidence`, applicant)).status, 404, '접근은 이미 끊겼다');
    assert.equal((await t.api.get(`/api/admin/verifications/${res.body.id}/evidence`, admin)).status, 404);

    const summary = await t.api.get('/api/admin/summary', admin);
    assert.equal(summary.body.failedEvidenceDeletions, 1);
    const failed = await t.api.get('/api/admin/evidence-deletions?status=FAILED', admin);
    assert.equal(failed.body.items.length, 1);
    assert.match(failed.body.items[0].lastError, /simulated/);

    // 수동 재시도(한 번 더 실패) → 주기 작업 재시도(성공)
    const retry = await t.api.post(`/api/admin/evidence-deletions/${failed.body.items[0].id}/retry`, {}, admin);
    assert.equal(retry.body.status, 'FAILED');
    await t.ctx.pool.query('UPDATE evidence_deletions SET next_attempt_at = NOW(3) WHERE id = ?', [failed.body.items[0].id]);
    const results = await processDueEvidenceDeletions(t.ctx);
    assert.deepEqual(results, ['DELETED']);
    assert.deepEqual(await evidenceFiles(), []);
    const done = await t.api.get(`/api/admin/verifications/${res.body.id}`, admin);
    assert.equal(done.body.status, 'APPROVED');
    assert.equal(done.body.evidenceDeletion.status, 'DELETED');
    assert.equal(done.body.evidenceDeletion.attempts, 3);
  });

  test('이미 없는 파일의 삭제는 완료로 처리한다', async () => {
    const applicant = await t.createUser({ nickname: 'applicant4' });
    const res = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'g.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    for (const file of await evidenceFiles()) await fs.unlink(path.join(t.evidenceDir, file));
    const decision = await t.api.post(`/api/admin/verifications/${res.body.id}/decisions`, { decision: 'REJECT', nameMatch: true, universityMatch: false, rejectReasonCode: 'UNIVERSITY_MISMATCH' }, admin);
    assert.equal(decision.body.evidenceDeletion.status, 'DELETED');
  });

  test('14일이 지난 미심사 증빙은 만료되고 원본이 삭제된다', async () => {
    const applicant = await t.createUser({ nickname: 'applicant5' });
    const res = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'h.png', { universityId: 2, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    const [[row]] = await t.ctx.pool.query('SELECT expires_at FROM verification_requests WHERE id = ?', [res.body.id]);
    const days = (row.expires_at.getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 13.9 && days <= 14, `만료까지 ${days}일`);
    assert.deepEqual(await expirePendingVerifications(t.ctx), []);
    const ids = await expirePendingVerifications(t.ctx, { now: new Date(Date.now() + 15 * 86_400_000) });
    assert.equal(ids.length, 1);
    assert.deepEqual(await evidenceFiles(), []);
    const mine = await t.api.get('/api/verifications/me', applicant);
    assert.equal(mine.body.items[0].status, 'EXPIRED');
    // 만료 후 다시 제출할 수 있다
    const again = await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'i.png', { universityId: 2, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, applicant);
    assert.equal(again.status, 201);
    await t.api.post(`/api/verifications/${again.body.id}/cancel`, {}, applicant);
    assert.deepEqual(await evidenceFiles(), []);
  });

  test('DB에 대기 신청이 없는 고아 증빙 파일은 정리한다', async () => {
    const orphanKey = await t.evidenceStore.put(Buffer.from('orphan'));
    const keep = await t.createUser({ nickname: 'applicant6' });
    await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'j.png', { universityId: 1, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, keep);
    assert.equal((await evidenceFiles()).length, 2);
    const removed = await sweepOrphanEvidence(t.ctx, { minAgeMs: 0 });
    assert.equal(removed, 1);
    const left = await evidenceFiles();
    assert.equal(left.length, 1);
    assert.ok(!left.includes(`${orphanKey}.bin`));
  });

  test('탈퇴하면 개인정보를 지우고 대기 증빙을 삭제하며, 작성 이력은 "탈퇴한 회원"으로 남는다', async () => {
    const leaver = await t.createUser({ nickname: 'leaver', memberOf: [1] });
    const doc = await t.createDoc(leaver, { title: '탈퇴자문서' });
    await t.api.upload('/api/verifications', 'evidence', await pngBuffer(), 'k.png', { universityId: 2, memberType: 'ENROLLED', evidenceType: 'ENROLLMENT_CERT' }, leaver);
    const before = (await evidenceFiles()).length;
    const wrong = await t.api.delete('/api/me', { confirmNickname: 'nope' }, leaver);
    assert.equal(wrong.status, 422);
    const res = await t.api.delete('/api/me', { confirmNickname: 'leaver' }, leaver);
    assert.equal(res.status, 204);
    assert.equal((await evidenceFiles()).length, before - 1);
    assert.equal((await t.api.get('/api/auth/me', leaver)).body.user, null);
    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.equal(view.body.revision.author.nickname, '탈퇴한 회원');
    const [[row]] = await t.ctx.pool.query('SELECT email, name, status FROM users WHERE id = ?', [leaver.id]);
    assert.equal(row.status, 'WITHDRAWN');
    assert.equal(row.name, '');
    assert.ok(!row.email.includes('leaver'));
  });
});
