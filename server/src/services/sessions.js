// 서버 저장 세션. 쿠키에는 임의 토큰, DB에는 SHA-256 해시만 둔다.
// 마지막 사용 후 SESSION_TTL_DAYS(기본 30일)가 지나면 만료된다. 로그아웃하면 즉시 삭제한다.
import crypto from 'node:crypto';

export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

const TOUCH_INTERVAL_MS = 10 * 60 * 1000;

export function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name || name in cookies) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }
  return cookies;
}

export function cookieOptions(config, { maxAgeMs, httpOnly = true } = {}) {
  return {
    httpOnly,
    secure: config.session.secureCookie,
    sameSite: 'lax',
    path: '/',
    ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
  };
}

export async function createSession(pool, config, res, userId, userAgent) {
  const token = randomToken();
  const ttlMs = config.session.ttlDays * 24 * 60 * 60 * 1000;
  await pool.query(
    'INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)',
    [sha256(token), userId, new Date(Date.now() + ttlMs), userAgent?.slice(0, 255) ?? null],
  );
  res.cookie(config.session.cookieName, token, cookieOptions(config, { maxAgeMs: ttlMs }));
}

/** 쿠키의 세션을 확인하고 사용자 ID를 돌려준다. 오래 쓰지 않은 세션은 만료한다. */
export async function resolveSession(pool, config, req, res) {
  const token = parseCookies(req.headers.cookie)[config.session.cookieName];
  if (!token || token.length > 100) return null;
  const id = sha256(token);
  const [rows] = await pool.query(
    'SELECT id, user_id AS userId, last_seen_at AS lastSeenAt, expires_at AS expiresAt FROM sessions WHERE id = ?',
    [id],
  );
  const session = rows[0];
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await pool.query('DELETE FROM sessions WHERE id = ?', [id]);
    return null;
  }
  if (Date.now() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    const ttlMs = config.session.ttlDays * 24 * 60 * 60 * 1000;
    await pool.query('UPDATE sessions SET last_seen_at = CURRENT_TIMESTAMP(3), expires_at = ? WHERE id = ?', [
      new Date(Date.now() + ttlMs),
      id,
    ]);
    res.cookie(config.session.cookieName, token, cookieOptions(config, { maxAgeMs: ttlMs }));
  }
  return { sessionId: id, userId: session.userId };
}

export async function destroySession(pool, config, req, res) {
  const token = parseCookies(req.headers.cookie)[config.session.cookieName];
  if (token) await pool.query('DELETE FROM sessions WHERE id = ?', [sha256(token)]);
  res.clearCookie(config.session.cookieName, cookieOptions(config));
}

export async function destroyAllSessions(pool, userId) {
  await pool.query('DELETE FROM sessions WHERE user_id = ?', [userId]);
}
