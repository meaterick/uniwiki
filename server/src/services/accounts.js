// 가입·로그인·계정(3절, 8절)
// - 로그인 수단은 Google 하나다. 비밀번호를 저장하지 않으며 이메일 소유 확인·재설정은 Google이 맡는다.
// - Google 계정의 고유 ID(sub)로 사용자를 찾고, 이메일은 로그인할 때마다 Google 값으로 갱신한다.
// - 가입할 때 이름(증빙 대조용, 비공개)·닉네임(공개)·대학을 받는다. 나이·성별은 받지 않는다.
import {
  LIMITS,
  normalizeNickname,
  validateNickname,
  NICKNAME_ERROR_MESSAGES,
} from '@uniwiki/shared';
import { withTransaction } from '../db.js';
import { AppError, FieldErrors, conflict, forbidden, isDuplicateKey } from '../errors.js';
import { randomToken, sha256 } from './sessions.js';
import { recordAudit } from './audit.js';
import { closePendingForUser, processEvidenceDeletion } from './verifications.js';
import { adminEmailsFrom } from '../settings.js';

export const normalizeEmail = (email) => String(email).trim().toLowerCase();
const SIGNUP_TICKET_MS = 30 * 60 * 1000;

/** 웹 설정의 운영자 이메일 목록에 있으면 운영자로 만든다(Google이 확인한 이메일 기준). */
export async function grantAdminIfListed(conn, ctx, userId, normalizedEmail) {
  if (!ctx.settings || !adminEmailsFrom(ctx.settings).includes(normalizedEmail)) return false;
  const [result] = await conn.query("UPDATE users SET role = 'ADMIN' WHERE id = ? AND role <> 'ADMIN' AND status = 'ACTIVE'", [userId]);
  if (!result.affectedRows) return false;
  await recordAudit(conn, ctx.loggers?.audit, {
    type: 'ADMIN_GRANTED',
    targetType: 'user',
    targetId: userId,
    metadata: { via: 'adminEmails' },
  });
  return true;
}

export function safeReturnTo(value) {
  if (typeof value !== 'string' || value.length > 500) return '/';
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  if (value.startsWith('/api/')) return '/';
  return value;
}

/**
 * 외부 로그인으로 확인된 신원을 처리한다.
 * @returns {Promise<{ kind: 'login', userId: number } | { kind: 'signup', ticket: string } | { kind: 'email_in_use' }>}
 */
export async function resolveIdentity(ctx, { provider, subject, email, name, returnTo }) {
  const normalizedEmail = normalizeEmail(email);
  return withTransaction(ctx.pool, async (conn) => {
    const [identities] = await conn.query(
      `SELECT i.user_id AS userId, u.normalized_email AS normalizedEmail
         FROM user_identities i JOIN users u ON u.id = i.user_id
        WHERE i.provider = ? AND i.provider_subject = ? AND u.status = 'ACTIVE'`,
      [provider, subject],
    );
    const identity = identities[0];
    if (identity) {
      await conn.query('UPDATE user_identities SET last_used_at = CURRENT_TIMESTAMP(3), email_at_provider = ? WHERE provider = ? AND provider_subject = ?', [
        email,
        provider,
        subject,
      ]);
      if (identity.normalizedEmail !== normalizedEmail) {
        // Google 계정의 이메일이 바뀌었으면 따라간다(다른 회원이 쓰는 이메일이면 기존 값 유지).
        try {
          await conn.query('UPDATE users SET email = ?, normalized_email = ? WHERE id = ?', [email, normalizedEmail, identity.userId]);
          await recordAudit(conn, ctx.loggers?.audit, { actorId: identity.userId, type: 'EMAIL_CHANGED', targetType: 'user', targetId: identity.userId });
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
        }
      }
      await conn.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [identity.userId]);
      await grantAdminIfListed(conn, ctx, identity.userId, normalizedEmail);
      await recordAudit(conn, ctx.loggers?.audit, { actorId: identity.userId, type: 'LOGIN', targetType: 'user', targetId: identity.userId, metadata: { provider } });
      return { kind: 'login', userId: identity.userId };
    }

    const [existing] = await conn.query("SELECT id FROM users WHERE normalized_email = ? AND status = 'ACTIVE'", [normalizedEmail]);
    if (existing[0]) return { kind: 'email_in_use' };

    const ticket = randomToken();
    await conn.query(
      `INSERT INTO signup_tickets (id, provider, provider_subject, email, name_hint, return_to, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [sha256(ticket), provider, subject, email, name?.slice(0, 100) ?? null, safeReturnTo(returnTo), new Date(Date.now() + SIGNUP_TICKET_MS)],
    );
    return { kind: 'signup', ticket };
  });
}

export async function getSignupTicket(pool, ticket) {
  if (!ticket) return null;
  const [rows] = await pool.query(
    'SELECT email, name_hint AS nameHint, return_to AS returnTo FROM signup_tickets WHERE id = ? AND expires_at > CURRENT_TIMESTAMP(3)',
    [sha256(ticket)],
  );
  return rows[0] ?? null;
}

function validateName(raw, errors) {
  const name = typeof raw === 'string' ? raw.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
  if (!name) errors.add('name', '이름을 입력해 주세요. 학생 인증 서류의 이름과 같아야 합니다.');
  else if ([...name].length > LIMITS.NAME_MAX) errors.add('name', `이름은 ${LIMITS.NAME_MAX}자 이하로 입력해 주세요.`);
  else if (/[\p{Cc}<>]/u.test(name)) errors.add('name', '이름에 쓸 수 없는 문자가 있습니다.');
  return name;
}

function validateNicknameField(ctx, raw, errors) {
  const nickname = normalizeNickname(raw);
  const error = validateNickname(nickname);
  if (error) errors.add('nickname', NICKNAME_ERROR_MESSAGES[error]);
  else if (!ctx.profanity.isClean(nickname)) errors.add('nickname', '닉네임에 쓸 수 없는 표현이 있습니다.');
  return nickname;
}

export async function registerWithTicket(ctx, ticket, body) {
  const errors = new FieldErrors();
  const name = validateName(body?.name, errors);
  const nickname = validateNicknameField(ctx, body?.nickname, errors);
  const universityId = Number(body?.universityId);
  if (!Number.isSafeInteger(universityId) || universityId <= 0) errors.add('universityId', '대학을 선택해 주세요.');
  if (body?.agreeTerms !== true) errors.add('agreeTerms', '이용약관에 동의해 주세요.');
  if (body?.agreePrivacy !== true) errors.add('agreePrivacy', '개인정보 수집·이용에 동의해 주세요.');
  if (body?.confirmAge !== true) errors.add('confirmAge', '만 14세 이상만 가입할 수 있습니다.');
  errors.throwIfAny();

  try {
    return await withTransaction(ctx.pool, async (conn) => {
      const [tickets] = await conn.query(
        `SELECT provider, provider_subject AS subject, email, return_to AS returnTo
           FROM signup_tickets WHERE id = ? AND expires_at > CURRENT_TIMESTAMP(3) FOR UPDATE`,
        [sha256(ticket ?? '')],
      );
      const found = tickets[0];
      if (!found) throw new AppError(404, 'SIGNUP_TICKET_INVALID');
      const [universities] = await conn.query('SELECT id FROM universities WHERE id = ? AND is_active = 1', [universityId]);
      if (!universities[0]) throw new AppError(422, 'VALIDATION_ERROR', null, { fields: { universityId: '대학을 찾을 수 없습니다.' } });

      const [result] = await conn.query(
        `INSERT INTO users (email, normalized_email, name, nickname, primary_university_id, terms_agreed_at, privacy_agreed_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3))`,
        [found.email, normalizeEmail(found.email), name, nickname, universityId],
      );
      const userId = result.insertId;
      await conn.query(
        'INSERT INTO user_identities (user_id, provider, provider_subject, email_at_provider, last_used_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP(3))',
        [userId, found.provider, found.subject, found.email],
      );
      await conn.query('DELETE FROM signup_tickets WHERE id = ?', [sha256(ticket)]);
      await grantAdminIfListed(conn, ctx, userId, normalizeEmail(found.email));
      await recordAudit(conn, ctx.loggers?.audit, {
        actorId: userId,
        type: 'USER_REGISTERED',
        targetType: 'user',
        targetId: userId,
        metadata: { provider: found.provider, universityId },
      });
      return { userId, returnTo: found.returnTo || '/' };
    });
  } catch (error) {
    if (isDuplicateKey(error, 'uq_users_nickname')) throw conflict('NICKNAME_TAKEN', { field: 'nickname' });
    if (isDuplicateKey(error, 'uq_users_normalized_email')) throw conflict('EMAIL_TAKEN');
    if (isDuplicateKey(error, 'uq_identities_provider_subject')) throw conflict('EMAIL_TAKEN', null, '이미 가입한 Google 계정입니다. 로그인해 주세요.');
    throw error;
  }
}

export async function getMe(pool, viewer) {
  const [universities] = await pool.query('SELECT id, slug, name FROM universities WHERE id = ?', [viewer.primaryUniversityId]);
  const [pending] = await pool.query(
    "SELECT COUNT(*) AS count FROM verification_requests WHERE user_id = ? AND status = 'PENDING'",
    [viewer.id],
  );
  const pendingCount = Number(pending[0].count);
  return {
    id: viewer.id,
    email: viewer.email,
    name: viewer.name,
    nickname: viewer.nickname,
    role: viewer.role,
    isAdmin: viewer.isAdmin,
    primaryUniversity: universities[0] ?? null,
    memberships: [...viewer.memberships.values()].map((m) => ({
      universityId: m.universityId,
      slug: m.slug,
      name: m.name,
      memberType: m.memberType,
    })),
    pendingVerificationCount: pendingCount,
    canEditName: viewer.memberships.size === 0 && pendingCount === 0,
  };
}

export async function updateProfile(ctx, viewer, body) {
  const errors = new FieldErrors();
  const updates = {};
  if (body?.nickname !== undefined) updates.nickname = validateNicknameField(ctx, body.nickname, errors);
  if (body?.name !== undefined) {
    updates.name = validateName(body.name, errors);
  }
  errors.throwIfAny();
  if (!Object.keys(updates).length) return;

  if (updates.name !== undefined && updates.name !== viewer.name) {
    const me = await getMe(ctx.pool, viewer);
    if (!me.canEditName) {
      throw forbidden('FORBIDDEN', '학생 인증을 신청했거나 승인된 뒤에는 이름을 바꿀 수 없습니다. 운영자에게 문의해 주세요.');
    }
  }
  try {
    await withTransaction(ctx.pool, async (conn) => {
      if (updates.nickname !== undefined) await conn.query('UPDATE users SET nickname = ? WHERE id = ?', [updates.nickname, viewer.id]);
      if (updates.name !== undefined) await conn.query('UPDATE users SET name = ? WHERE id = ?', [updates.name, viewer.id]);
      await recordAudit(conn, ctx.loggers?.audit, {
        actorId: viewer.id,
        type: 'PROFILE_UPDATED',
        targetType: 'user',
        targetId: viewer.id,
        metadata: { fields: Object.keys(updates) },
      });
    });
  } catch (error) {
    if (isDuplicateKey(error, 'uq_users_nickname')) throw conflict('NICKNAME_TAKEN', { field: 'nickname' });
    throw error;
  }
}

/** 회원 탈퇴: 개인정보를 지우고(익명화), 소속을 끝내고, 대기 중인 증빙을 삭제한다. 작성한 문서 이력은 남는다. */
export async function withdraw(ctx, viewer, body) {
  if (body?.confirmNickname !== viewer.nickname) {
    throw new AppError(422, 'VALIDATION_ERROR', null, { fields: { confirmNickname: '확인을 위해 현재 닉네임을 정확히 입력해 주세요.' } });
  }
  const deletionIds = await withTransaction(ctx.pool, async (conn) => {
    const ids = await closePendingForUser(conn, ctx, viewer.id, 'WITHDRAWN');
    await conn.query(
      `UPDATE memberships SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP(3), revoke_reason = 'WITHDRAWN'
        WHERE user_id = ? AND status = 'ACTIVE'`,
      [viewer.id],
    );
    await conn.query(
      `UPDATE users SET email = ?, normalized_email = ?, name = '', nickname = ?, status = 'WITHDRAWN',
              role = 'USER', withdrawn_at = CURRENT_TIMESTAMP(3)
        WHERE id = ?`,
      [`withdrawn-${viewer.id}@invalid`, `withdrawn-${viewer.id}@invalid`, `탈퇴회원_${viewer.id}`, viewer.id],
    );
    await conn.query('DELETE FROM user_identities WHERE user_id = ?', [viewer.id]);
    await conn.query('DELETE FROM sessions WHERE user_id = ?', [viewer.id]);
    await recordAudit(conn, ctx.loggers?.audit, { actorId: viewer.id, type: 'USER_WITHDRAWN', targetType: 'user', targetId: viewer.id });
    return ids;
  });
  for (const id of deletionIds) await processEvidenceDeletion(ctx, id);
}

export async function findUserByEmail(pool, email) {
  const [rows] = await pool.query("SELECT id FROM users WHERE normalized_email = ? AND status = 'ACTIVE'", [normalizeEmail(email)]);
  return rows[0]?.id ?? null;
}

export function assertAdmin(viewer) {
  if (!viewer) throw new AppError(401, 'AUTH_REQUIRED');
  if (!viewer.isAdmin) throw new AppError(403, 'ADMIN_REQUIRED');
}

