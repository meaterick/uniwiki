// 통합 테스트 도우미: 실제 MySQL(uniwiki_test)에 스키마를 새로 만들고 앱을 띄운다.
// 필요한 환경 변수(기본값): TEST_DB_NAME=uniwiki_test, TEST_DB_USER=uniwiki, TEST_DB_PASSWORD=devpass,
//   TEST_DB_SOCKET=/var/run/mysqld/mysqld.sock (TCP를 쓰려면 TEST_DB_SOCKET= 비우고 TEST_DB_HOST/PORT 지정)
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import sharp from 'sharp';
import { loadConfig } from '../src/config.js';
import { createApp, createContext } from '../src/app.js';
import { resetDatabase } from '../src/migrate.js';
import { createEvidenceStore } from '../src/services/evidenceStore.js';
import { createProfanityFilter } from '../src/services/profanity.js';
import { sha256 } from '../src/services/sessions.js';

export const ORIGIN = 'http://localhost:5173';

function testEnv(extra = {}) {
  const env = process.env;
  return {
    NODE_ENV: 'test',
    DB_NAME: env.TEST_DB_NAME || 'uniwiki_test',
    DB_USER: env.TEST_DB_USER || 'uniwiki',
    DB_PASSWORD: env.TEST_DB_PASSWORD ?? 'devpass',
    DB_HOST: env.TEST_DB_HOST || '127.0.0.1',
    DB_PORT: env.TEST_DB_PORT || '3306',
    DB_SOCKET: env.TEST_DB_SOCKET ?? '/var/run/mysqld/mysqld.sock',
    DB_SSL: env.TEST_DB_SSL || '',
    DEV_LOGIN: 'true',
    SITE_ORIGIN: ORIGIN,
    EVIDENCE_KEY: crypto.randomBytes(32).toString('base64'),
    LOG_LEVEL: 'silent',
    ...extra,
  };
}

/** 증빙 삭제 실패를 흉내 낼 수 있는 저장소 */
export function faultyEvidenceStore(store) {
  let failures = 0;
  return {
    ...store,
    failNextRemovals(count) {
      failures = count;
    },
    async remove(key) {
      if (failures > 0) {
        failures--;
        const error = new Error('simulated I/O error');
        error.code = 'EIO';
        throw error;
      }
      return store.remove(key);
    },
  };
}

export const fakeGoogle = {
  configured: true,
  identity: { subject: 'google-sub-1', email: 'New.Student@Gmail.com', name: '새 학생' },
  authorizationUrl({ state, nonce }) {
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${state}&nonce=${nonce}`;
  },
  async exchangeCode({ code }) {
    if (code !== 'good-code') throw new Error('bad code');
    return { ...this.identity };
  },
};

export async function setupTestApp({ env = {}, profanityList, realGoogle = false, configOverrides = {} } = {}) {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'uniwiki-test-'));
  const evidenceDir = path.join(workDir, 'evidence');
  const config = {
    ...loadConfig(testEnv({ EVIDENCE_DIR: evidenceDir, SETTINGS_FILE: path.join(workDir, 'settings.json'), ...env })),
    ...configOverrides,
  };
  await resetDatabase(config.db);
  const evidenceStore = faultyEvidenceStore(createEvidenceStore({ dir: evidenceDir, key: config.evidence.key }));
  const ctx = createContext(config, {
    ...(realGoogle ? {} : { google: fakeGoogle }),
    evidenceStore,
    ...(profanityList ? { profanity: createProfanityFilter(profanityList) } : {}),
  });
  const app = createApp(ctx);
  await ctx.pool.query(
    `INSERT INTO universities (id, slug, name, short_name, theme_primary, sort_order) VALUES
       (1, 'alpha', '알파대학교', '알파대', '#1d3f73', 1),
       (2, 'beta', '베타대학교', '베타대', '#8b1d2c', 2)`,
  );
  let userSeq = 0;

  /** DB에 바로 회원을 만들고 로그인 쿠키를 돌려준다. memberOf: [대학 ID 또는 { universityId, memberType }] */
  async function createUser({ nickname, name = '홍길동', role = 'USER', memberOf = [], primaryUniversityId = 1 } = {}) {
    userSeq += 1;
    const nick = nickname ?? `user${userSeq}`;
    const email = `${nick.toLowerCase()}@example.com`;
    const [result] = await ctx.pool.query(
      `INSERT INTO users (email, normalized_email, name, nickname, primary_university_id, role, terms_agreed_at, privacy_agreed_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW(3), NOW(3))`,
      [email, email, name, nick, primaryUniversityId, role],
    );
    const userId = result.insertId;
    for (const entry of memberOf) {
      const universityId = typeof entry === 'number' ? entry : entry.universityId;
      const memberType = typeof entry === 'number' ? 'ENROLLED' : entry.memberType;
      const [request] = await ctx.pool.query(
        `INSERT INTO verification_requests (user_id, university_id, applicant_name, member_type, evidence_type, status,
           approved_member_type, name_match, university_match, decided_at, expires_at, evidence_storage_key, evidence_mime, evidence_size)
         VALUES (?, ?, ?, ?, 'ENROLLMENT_CERT', 'APPROVED', ?, 1, 1, NOW(3), NOW(3), ?, 'image/png', 1)`,
        [userId, universityId, name, memberType, memberType, crypto.randomBytes(16).toString('hex')],
      );
      await ctx.pool.query(
        `INSERT INTO memberships (user_id, university_id, member_type, verification_request_id, verified_at)
         VALUES (?, ?, ?, ?, NOW(3))`,
        [userId, universityId, memberType, request.insertId],
      );
    }
    const token = crypto.randomBytes(32).toString('base64url');
    await ctx.pool.query('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(3), INTERVAL 1 DAY))', [
      sha256(token),
      userId,
    ]);
    return { id: userId, nickname: nick, email, cookie: `${config.session.cookieName}=${token}` };
  }

  const api = {
    get: (url, user) => withUser(request(app).get(url), user),
    post: (url, body, user) => withUser(request(app).post(url).set('Origin', ORIGIN), user).send(body),
    patch: (url, body, user) => withUser(request(app).patch(url).set('Origin', ORIGIN), user).send(body),
    put: (url, body, user) => withUser(request(app).put(url).set('Origin', ORIGIN), user).send(body),
    delete: (url, body, user) => withUser(request(app).delete(url).set('Origin', ORIGIN), user).send(body),
    upload: (url, field, buffer, filename, fields, user) => {
      let req = withUser(request(app).post(url).set('Origin', ORIGIN), user);
      for (const [key, value] of Object.entries(fields ?? {})) req = req.field(key, String(value));
      return req.attach(field, buffer, filename);
    },
  };

  async function createDoc(user, { university = 'alpha', title = '중앙도서관', markdown = '# 중앙도서관\n이용 시간 안내', type = 'GENERAL', attachmentIds = [] } = {}) {
    const res = await api.post(`/api/universities/${university}/documents`, { title, markdown, type, attachmentIds }, user);
    if (res.status !== 201) throw new Error(`문서 생성 실패 ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
  }

  async function close() {
    await ctx.pool.end();
    await fs.rm(workDir, { recursive: true, force: true });
  }

  return { app, ctx, config, api, createUser, createDoc, close, evidenceDir, evidenceStore, workDir };
}

function withUser(req, user) {
  return user ? req.set('Cookie', user.cookie) : req;
}

/** EXIF(GPS 등)가 든 테스트용 JPEG */
export async function jpegWithExif({ width = 2400, height = 1600 } = {}) {
  return sharp({ create: { width, height, channels: 3, background: { r: 30, g: 120, b: 200 } } })
    .jpeg({ quality: 90 })
    .withExif({ IFD0: { Make: 'TestCam', Model: 'GPS-Leak-9000', Copyright: 'secret-owner' } })
    .toBuffer();
}

export async function pngBuffer({ width = 40, height = 30 } = {}) {
  return sharp({ create: { width, height, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
}
