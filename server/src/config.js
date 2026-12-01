// 환경 변수에서 설정을 읽는다. 비밀값(DB 비밀번호, Google 클라이언트 비밀, 증빙 암호화 키)은
// 저장소에 두지 않고 서버의 /etc/uniwiki/uniwiki.env 같은 파일에만 둔다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');

function int(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) throw new Error(`정수가 아닌 설정값: ${value}`);
  return parsed;
}

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

export function loadConfig(env = process.env, overrides = {}) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const siteOrigin = (env.SITE_ORIGIN || `http://localhost:${env.WEB_DEV_PORT || 5173}`).replace(/\/$/, '');

  const config = {
    nodeEnv,
    isProduction,
    isTest: nodeEnv === 'test',
    host: env.HOST || '127.0.0.1',
    port: int(env.PORT, 3000),
    siteOrigin,
    siteName: env.SITE_NAME || 'UniWiki',
    trustProxy: int(env.TRUST_PROXY, isProduction ? 1 : 0),
    db: {
      host: env.DB_HOST || '127.0.0.1',
      port: int(env.DB_PORT, 3306),
      user: env.DB_USER || 'uniwiki',
      password: env.DB_PASSWORD || '',
      database: env.DB_NAME || 'uniwiki',
      socketPath: env.DB_SOCKET || undefined,
      ssl: bool(env.DB_SSL, false),
      sslCa: env.DB_SSL_CA ? fs.readFileSync(env.DB_SSL_CA, 'utf8') : undefined,
      connectionLimit: int(env.DB_POOL_SIZE, 8),
    },
    google: {
      clientId: env.GOOGLE_CLIENT_ID || '',
      clientSecret: env.GOOGLE_CLIENT_SECRET || '',
      redirectUri: env.GOOGLE_REDIRECT_URI || `${siteOrigin}/api/auth/google/callback`,
    },
    // 로컬 개발·테스트용 로그인. 운영에서는 켤 수 없다.
    devLogin: bool(env.DEV_LOGIN, false),
    session: {
      cookieName: isProduction ? '__Host-uw_sid' : 'uw_sid',
      ttlDays: int(env.SESSION_TTL_DAYS, 30),
      secureCookie: bool(env.COOKIE_SECURE, isProduction),
    },
    evidence: {
      dir: env.EVIDENCE_DIR || path.join(SERVER_ROOT, 'var', 'evidence'),
      // base64로 인코딩한 32바이트 키. `openssl rand -base64 32`로 만든다.
      key: env.EVIDENCE_KEY || '',
      maxBytes: int(env.EVIDENCE_MAX_BYTES, 10 * 1024 * 1024),
      expiryDays: int(env.EVIDENCE_EXPIRY_DAYS, 14),
    },
    media: {
      maxUploadBytes: int(env.MEDIA_MAX_UPLOAD_BYTES, 10 * 1024 * 1024),
      maxInputPixels: int(env.MEDIA_MAX_INPUT_PIXELS, 40_000_000),
      maxDimension: int(env.MEDIA_MAX_DIMENSION, 1920),
      maxOutputBytes: int(env.MEDIA_MAX_OUTPUT_BYTES, 3 * 1024 * 1024),
      quality: int(env.MEDIA_WEBP_QUALITY, 80),
      concurrency: int(env.MEDIA_CONCURRENCY, 1),
      queueLimit: int(env.MEDIA_QUEUE_LIMIT, 8),
      unlinkedRetentionHours: int(env.MEDIA_UNLINKED_RETENTION_HOURS, 24 * 7),
      perRevisionMax: int(env.MEDIA_PER_REVISION_MAX, 30),
    },
    logs: {
      dir: env.LOG_DIR || '',
      level: env.LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info'),
    },
    profanityListPath: env.PROFANITY_LIST_PATH || path.join(SERVER_ROOT, 'config', 'profanity-ko.txt'),
    webDistDir: env.WEB_DIST_DIR || path.join(REPO_ROOT, 'web', 'dist'),
    jobs: {
      enabled: bool(env.JOBS_ENABLED, nodeEnv !== 'test'),
    },
    rateLimitEnabled: bool(env.RATE_LIMIT_ENABLED, nodeEnv !== 'test'),
    // 웹 설정 화면 값(Google 로그인·운영자 이메일·경보·도메인). 서버 설치 스크립트가 경로와 토큰을 정한다.
    settingsFile: env.SETTINGS_FILE || path.join(SERVER_ROOT, 'var', 'settings.json'),
    setupToken: env.SETUP_TOKEN || '',
    setupRequiresHttps: bool(env.SETUP_REQUIRES_HTTPS, isProduction),
    releaseFile: env.RELEASE_FILE || path.join(REPO_ROOT, 'release.json'),
    ...overrides,
  };

  validateConfig(config);
  return config;
}

function validateConfig(config) {
  if (config.isProduction && config.devLogin) {
    throw new Error('DEV_LOGIN은 운영 환경(NODE_ENV=production)에서 켤 수 없습니다.');
  }
  if (config.isProduction) {
    // Google 로그인 값은 웹 설정 화면에서 넣을 수 있으므로 필수가 아니다.
    const missing = [];
    if (!config.evidence.key) missing.push('EVIDENCE_KEY');
    if (!config.db.password && !config.db.socketPath) missing.push('DB_PASSWORD');
    if (missing.length) throw new Error(`운영 필수 설정이 없습니다: ${missing.join(', ')}`);
  }
  if (config.setupToken && config.setupToken.length < 24) {
    throw new Error('SETUP_TOKEN은 24자 이상이어야 합니다.');
  }
  if (config.evidence.key) {
    const key = Buffer.from(config.evidence.key, 'base64');
    if (key.length !== 32) throw new Error('EVIDENCE_KEY는 base64로 인코딩한 32바이트여야 합니다.');
  }
}
