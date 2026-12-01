// 웹 설정(서버 접속 없이 Google 로그인·운영자·경보·도메인 설정)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import request from 'supertest';
import { ORIGIN, setupTestApp } from './helpers.js';

const TOKEN = 'setup-token-for-tests-0123456789abcdef';
let t;

before(async () => {
  t = await setupTestApp({ realGoogle: true, env: { SETUP_TOKEN: TOKEN } });
});
after(() => t.close());

const withToken = (req, token = TOKEN) => req.set('X-Setup-Token', token);

async function devSignup(email, nickname) {
  const agent = request.agent(t.app);
  const login = await agent.post('/api/auth/dev-login').set('Origin', ORIGIN).send({ email });
  if (login.body.status === 'SIGNUP_REQUIRED') {
    const res = await agent
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: '김설정', nickname, universityId: 1, agreeTerms: true, agreePrivacy: true, confirmAge: true });
    assert.equal(res.status, 201);
  }
  return agent;
}

describe('설치 직후 설정', () => {
  test('상태는 누구나 볼 수 있고 비밀값은 없다', async () => {
    const res = await t.api.get('/api/setup/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.setupRequired, true);
    assert.equal(res.body.googleConfigured, false);
    assert.equal(res.body.hasAdmin, false);
    assert.equal(res.body.redirectUri, `${ORIGIN}/api/auth/google/callback`);
    assert.ok(!JSON.stringify(res.body).includes(TOKEN));
    const me = await t.api.get('/api/auth/me');
    assert.equal(me.body.loginMethods.google, false);
  });

  test('설정 토큰이 없으면 401, 틀리면 403', async () => {
    assert.equal((await t.api.get('/api/setup/settings')).status, 401);
    const wrong = await withToken(t.api.get('/api/setup/settings'), 'x'.repeat(TOKEN.length));
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body.error.code, 'SETUP_FORBIDDEN');
    const user = await t.createUser({ nickname: 'not_admin' });
    assert.equal((await t.api.get('/api/setup/settings', user)).status, 403);
  });

  test('형식이 틀린 값은 422로 거절한다', async () => {
    const res = await withToken(
      t.api.put('/api/setup/settings', { googleClientId: 'nope', adminEmails: 'not-an-email', discordWebhookUrl: 'http://x', domain: 'bad domain' }),
    );
    assert.equal(res.status, 422);
    for (const field of ['googleClientId', 'adminEmails', 'discordWebhookUrl', 'domain']) {
      assert.ok(res.body.error.details.fields[field], field);
    }
  });

  test('Google 값을 저장하면 재시작 없이 로그인이 켜지고, 보안 비밀은 다시 보여 주지 않는다', async () => {
    const res = await withToken(
      t.api.put('/api/setup/settings', {
        googleClientId: '1234-abc.apps.googleusercontent.com',
        googleClientSecret: 'GOCSPX-secret-value-123',
        discordWebhookUrl: 'https://discord.com/api/webhooks/123/abc-DEF',
        domain: 'UniWiki.Example.KR.',
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.googleConfigured, true);
    assert.equal(res.body.googleClientSecretSet, true);
    assert.equal(res.body.discordWebhookSet, true);
    assert.deepEqual(res.body.domain, { current: 'localhost', requested: 'uniwiki.example.kr', pending: true });
    assert.ok(!JSON.stringify(res.body).includes('GOCSPX-secret-value-123'));
    assert.ok(!JSON.stringify(res.body).includes('webhooks/123'));

    const stat = await fs.stat(t.config.settingsFile);
    assert.equal(stat.mode & 0o777, 0o600);

    const me = await t.api.get('/api/auth/me');
    assert.equal(me.body.loginMethods.google, true);
    const start = await t.api.get('/api/auth/google/start');
    assert.equal(start.status, 302);
    const url = new URL(start.headers.location);
    assert.equal(url.searchParams.get('client_id'), '1234-abc.apps.googleusercontent.com');
    assert.equal(url.searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/google/callback`);

    // 보안 비밀을 비워 보내면 기존 값을 유지한다
    const keep = await withToken(t.api.put('/api/setup/settings', { googleClientSecret: '' }));
    assert.equal(keep.body.googleClientSecretSet, true);
  });
});

describe('운영자 지정', () => {
  test('운영자 이메일로 가입하면 운영자가 되고, 이미 가입한 회원은 저장 즉시 운영자가 된다', async () => {
    const existing = await devSignup('early@gmail.com', 'early_bird');
    assert.equal((await existing.get('/api/auth/me')).body.user.isAdmin, false);

    const res = await withToken(t.api.put('/api/setup/settings', { adminEmails: 'Early@Gmail.com, boss@gmail.com' }));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.adminEmails, ['early@gmail.com', 'boss@gmail.com']);
    assert.equal((await existing.get('/api/auth/me')).body.user.isAdmin, true);

    const boss = await devSignup('boss@gmail.com', 'big_boss');
    assert.equal((await boss.get('/api/auth/me')).body.user.isAdmin, true);
    const status = await t.api.get('/api/setup/status');
    assert.equal(status.body.hasAdmin, true);
    assert.equal(status.body.setupRequired, false);
    const [events] = await t.ctx.pool.query("SELECT COUNT(*) AS count FROM audit_events WHERE event_type = 'ADMIN_GRANTED'");
    assert.equal(events[0].count, 2);
  });

  test('목록에 넣어 둔 이메일은 다음 로그인 때 운영자가 된다', async () => {
    const later = await devSignup('later@gmail.com', 'later_one');
    await later.post('/api/auth/logout').set('Origin', ORIGIN);
    t.ctx.settings.update({ adminEmails: ['early@gmail.com', 'boss@gmail.com', 'later@gmail.com'] });
    const again = await devSignup('later@gmail.com', 'later_one');
    assert.equal((await again.get('/api/auth/me')).body.user.isAdmin, true);
  });

  test('운영자는 토큰 없이 설정을 바꾸고 다른 운영자를 회수할 수 있지만 마지막 운영자는 회수할 수 없다', async () => {
    const boss = await devSignup('boss@gmail.com', 'big_boss');
    const view = await boss.get('/api/setup/settings');
    assert.equal(view.status, 200);
    assert.equal(view.body.admins.length, 3);
    const later = view.body.admins.find((a) => a.nickname === 'later_one');
    const early = view.body.admins.find((a) => a.nickname === 'early_bird');

    const revoke = await boss.delete(`/api/setup/admins/${later.id}`).set('Origin', ORIGIN);
    assert.equal(revoke.status, 200);
    assert.ok(!revoke.body.adminEmails.includes('later@gmail.com'));
    assert.equal(revoke.body.admins.length, 2);
    await boss.delete(`/api/setup/admins/${early.id}`).set('Origin', ORIGIN);

    const me = (await boss.get('/api/auth/me')).body.user;
    const last = await boss.delete(`/api/setup/admins/${me.id}`).set('Origin', ORIGIN);
    assert.equal(last.status, 409);
    assert.equal(last.body.error.code, 'LAST_ADMIN');

    // 회수한 운영자는 다시 로그인해도 운영자가 되지 않는다
    const laterAgain = await devSignup('later@gmail.com', 'later_one');
    assert.equal((await laterAgain.get('/api/auth/me')).body.user.isAdmin, false);
  });
});

describe('운영 환경의 HTTPS 요구', () => {
  test('HTTPS가 아니면 설정을 받지 않는다(프록시가 https로 전달하면 허용)', async () => {
    const secure = await setupTestApp({
      realGoogle: true,
      env: { SETUP_TOKEN: TOKEN },
      configOverrides: { setupRequiresHttps: true, trustProxy: 1 },
    });
    try {
      const plain = await withToken(secure.api.get('/api/setup/settings'));
      assert.equal(plain.status, 403);
      assert.equal(plain.body.error.code, 'HTTPS_REQUIRED');
      const proxied = await withToken(secure.api.get('/api/setup/settings').set('X-Forwarded-Proto', 'https'));
      assert.equal(proxied.status, 200);
    } finally {
      await secure.close();
    }
  });
});
