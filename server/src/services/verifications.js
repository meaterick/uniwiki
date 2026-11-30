// 학생 인증(3절, 8절)
// - 증빙은 암호화해 DB 밖에 저장하고, 신청자·운영자만 심사 대기 중에만 볼 수 있다.
// - 대기 신청 하나에 최종 결정은 한 번만 적용한다. 재제출은 새 신청으로 저장한다.
// - 결정(또는 만료·취소)과 증빙 삭제 작업 등록을 한 트랜잭션에 기록하고, 커밋 직후 삭제를 시작한다.
// - 삭제 상태는 심사 상태와 따로 PENDING → DELETED / FAILED 로 관리하고 실패하면 다시 시도한다.
import {
  EVIDENCE_TYPES,
  MEMBER_TYPES,
  REJECT_REASONS,
} from '@uniwiki/shared';
import { withTransaction } from '../db.js';
import { AppError, FieldErrors, authRequired, conflict, forbidden, isDuplicateKey, notFound } from '../errors.js';
import { detectEvidenceType } from './evidenceStore.js';
import { recordAudit } from './audit.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000, 6 * 60 * 60_000];

export function retryDelay(attempts) {
  return RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
}

function positiveInt(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export async function submitVerification(ctx, viewer, fields, file) {
  if (!viewer) throw authRequired();
  const errors = new FieldErrors();
  const universityId = positiveInt(fields?.universityId);
  if (!universityId) errors.add('universityId', '대학을 선택해 주세요.');
  if (!MEMBER_TYPES.includes(fields?.memberType)) errors.add('memberType', '신분을 선택해 주세요.');
  if (!EVIDENCE_TYPES.includes(fields?.evidenceType)) errors.add('evidenceType', '증빙 종류를 선택해 주세요.');
  if (!file?.buffer?.length) errors.add('evidence', '증빙 파일을 올려 주세요.');
  errors.throwIfAny();

  const mime = detectEvidenceType(file.buffer);
  if (!mime) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', '증빙은 JPG, PNG, WebP 이미지나 PDF만 올릴 수 있습니다.');

  const [universities] = await ctx.pool.query('SELECT id FROM universities WHERE id = ? AND is_active = 1', [universityId]);
  if (!universities[0]) throw new AppError(422, 'VALIDATION_ERROR', null, { fields: { universityId: '대학을 찾을 수 없습니다.' } });

  const [pending] = await ctx.pool.query(
    "SELECT id FROM verification_requests WHERE user_id = ? AND university_id = ? AND status = 'PENDING'",
    [viewer.id, universityId],
  );
  if (pending[0]) throw conflict('VERIFICATION_PENDING', { requestId: pending[0].id });

  const storageKey = await ctx.evidenceStore.put(file.buffer);
  try {
    return await withTransaction(ctx.pool, async (conn) => {
      const [result] = await conn.query(
        `INSERT INTO verification_requests
           (user_id, university_id, applicant_name, member_type, evidence_type, expires_at,
            evidence_storage_key, evidence_mime, evidence_size)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          viewer.id,
          universityId,
          viewer.name,
          fields.memberType,
          fields.evidenceType,
          new Date(Date.now() + ctx.config.evidence.expiryDays * DAY_MS),
          storageKey,
          mime,
          file.buffer.length,
        ],
      );
      await recordAudit(conn, ctx.loggers?.audit, {
        actorId: viewer.id,
        type: 'VERIFICATION_SUBMITTED',
        targetType: 'verification_request',
        targetId: result.insertId,
        metadata: { universityId, memberType: fields.memberType, evidenceType: fields.evidenceType },
      });
      return { id: result.insertId, status: 'PENDING' };
    });
  } catch (error) {
    await ctx.evidenceStore.remove(storageKey).catch(() => {});
    if (isDuplicateKey(error, 'uq_verification_one_pending')) throw conflict('VERIFICATION_PENDING');
    throw error;
  }
}

export async function listMyVerifications(pool, viewer) {
  const [rows] = await pool.query(
    `SELECT vr.id, vr.status, vr.member_type AS memberType, vr.evidence_type AS evidenceType,
            vr.approved_member_type AS approvedMemberType, vr.reject_reason_code AS rejectReasonCode,
            vr.reject_reason_text AS rejectReasonText, vr.created_at AS createdAt, vr.decided_at AS decidedAt,
            vr.expires_at AS expiresAt, u.id AS universityId, u.slug AS universitySlug, u.name AS universityName,
            ed.status AS evidenceDeletionStatus
       FROM verification_requests vr
       JOIN universities u ON u.id = vr.university_id
       LEFT JOIN evidence_deletions ed ON ed.verification_request_id = vr.id
      WHERE vr.user_id = ?
      ORDER BY vr.id DESC LIMIT 50`,
    [viewer.id],
  );
  return rows.map(({ universityId, universitySlug, universityName, ...row }) => ({
    ...row,
    university: { id: universityId, slug: universitySlug, name: universityName },
    evidenceStatus: row.status === 'PENDING' ? 'STORED' : row.evidenceDeletionStatus,
  }));
}

/** 증빙 열람. 신청자 본인과 운영자만, 심사 대기 중에만 볼 수 있다. 열람은 감사 이벤트로 남긴다. */
export async function readEvidence(ctx, viewer, requestId) {
  if (!viewer) throw authRequired();
  const [rows] = await ctx.pool.query(
    `SELECT id, user_id AS userId, status, evidence_storage_key AS storageKey, evidence_mime AS mime
       FROM verification_requests WHERE id = ?`,
    [requestId],
  );
  const request = rows[0];
  if (!request || (request.userId !== viewer.id && !viewer.isAdmin)) throw notFound();
  if (request.status !== 'PENDING') throw notFound('심사가 끝나 증빙 원본이 삭제되었습니다.');
  let data;
  try {
    data = await ctx.evidenceStore.get(request.storageKey);
  } catch (error) {
    if (error.code === 'ENOENT') throw notFound('증빙 파일을 찾을 수 없습니다.');
    throw error;
  }
  await recordAudit(ctx.pool, ctx.loggers?.audit, {
    actorId: viewer.id,
    type: 'EVIDENCE_VIEWED',
    targetType: 'verification_request',
    targetId: request.id,
    metadata: { byAdmin: viewer.id !== request.userId },
  });
  return { mime: request.mime, data };
}

async function closeWithDeletion(conn, ctx, request, { status, trigger, actorId, extra = {} }) {
  const [result] = await conn.query(
    `UPDATE verification_requests
        SET status = ?, decided_by = ?, decided_at = CURRENT_TIMESTAMP(3),
            approved_member_type = ?, name_match = ?, university_match = ?,
            reject_reason_code = ?, reject_reason_text = ?
      WHERE id = ? AND status = 'PENDING'`,
    [
      status,
      actorId,
      extra.approvedMemberType ?? null,
      extra.nameMatch ?? null,
      extra.universityMatch ?? null,
      extra.rejectReasonCode ?? null,
      extra.rejectReasonText ?? null,
      request.id,
    ],
  );
  if (!result.affectedRows) throw conflict('ALREADY_DECIDED');
  const [job] = await conn.query(
    'INSERT INTO evidence_deletions (verification_request_id, storage_key, trigger_reason) VALUES (?, ?, ?)',
    [request.id, request.storageKey, trigger],
  );
  return job.insertId;
}

async function lockRequest(conn, requestId) {
  const [rows] = await conn.query(
    `SELECT id, user_id AS userId, university_id AS universityId, member_type AS memberType, status,
            evidence_storage_key AS storageKey, expires_at AS expiresAt
       FROM verification_requests WHERE id = ? FOR UPDATE`,
    [requestId],
  );
  return rows[0] ?? null;
}

export async function decideVerification(ctx, admin, requestId, body) {
  const errors = new FieldErrors();
  const decision = body?.decision;
  if (!['APPROVE', 'REJECT'].includes(decision)) errors.add('decision', '승인 또는 반려를 선택해 주세요.');
  if (typeof body?.nameMatch !== 'boolean') errors.add('nameMatch', '이름 일치 여부를 확인해 주세요.');
  if (typeof body?.universityMatch !== 'boolean') errors.add('universityMatch', '대학 일치 여부를 확인해 주세요.');
  if (decision === 'APPROVE') {
    if (body.nameMatch === false || body.universityMatch === false) {
      errors.add('decision', '이름과 대학이 모두 일치해야 승인할 수 있습니다.');
    }
    if (body.memberType !== undefined && !MEMBER_TYPES.includes(body.memberType)) {
      errors.add('memberType', '신분이 올바르지 않습니다.');
    }
  }
  let rejectReasonText = null;
  if (decision === 'REJECT') {
    if (!REJECT_REASONS.includes(body?.rejectReasonCode)) errors.add('rejectReasonCode', '반려 사유를 선택해 주세요.');
    if (typeof body?.rejectReasonText === 'string' && body.rejectReasonText.trim()) {
      rejectReasonText = body.rejectReasonText.trim().slice(0, 500);
    }
  }
  errors.throwIfAny();

  const outcome = await withTransaction(ctx.pool, async (conn) => {
    const request = await lockRequest(conn, requestId);
    if (!request) throw notFound();
    if (request.status !== 'PENDING') throw conflict('ALREADY_DECIDED');
    if (request.userId === admin.id) throw forbidden('FORBIDDEN', '본인 신청은 심사할 수 없습니다.');

    const approvedMemberType = decision === 'APPROVE' ? body.memberType ?? request.memberType : null;
    const deletionId = await closeWithDeletion(conn, ctx, request, {
      status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      trigger: 'DECIDED',
      actorId: admin.id,
      extra: {
        approvedMemberType,
        nameMatch: body.nameMatch ? 1 : 0,
        universityMatch: body.universityMatch ? 1 : 0,
        rejectReasonCode: decision === 'REJECT' ? body.rejectReasonCode : null,
        rejectReasonText,
      },
    });
    if (decision === 'APPROVE') {
      await conn.query(
        `INSERT INTO memberships (user_id, university_id, member_type, status, verification_request_id, verified_at)
         VALUES (?, ?, ?, 'ACTIVE', ?, CURRENT_TIMESTAMP(3))
         ON DUPLICATE KEY UPDATE member_type = VALUES(member_type), status = 'ACTIVE',
           verification_request_id = VALUES(verification_request_id), verified_at = VALUES(verified_at),
           revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL`,
        [request.userId, request.universityId, approvedMemberType, request.id],
      );
    }
    await recordAudit(conn, ctx.loggers?.audit, {
      actorId: admin.id,
      type: 'VERIFICATION_DECIDED',
      targetType: 'verification_request',
      targetId: request.id,
      metadata: { decision, userId: request.userId, universityId: request.universityId, memberType: approvedMemberType },
    });
    return { requestId: request.id, status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', deletionId };
  });

  // 커밋 직후 원본 삭제를 시작한다. 실패해도 심사 결과는 유지되고 작업이 재시도된다.
  const deletionStatus = await processEvidenceDeletion(ctx, outcome.deletionId);
  return { ...outcome, evidenceDeletion: { id: outcome.deletionId, status: deletionStatus } };
}

export async function cancelVerification(ctx, viewer, requestId) {
  if (!viewer) throw authRequired();
  const deletionId = await withTransaction(ctx.pool, async (conn) => {
    const request = await lockRequest(conn, requestId);
    if (!request || request.userId !== viewer.id) throw notFound();
    if (request.status !== 'PENDING') throw conflict('ALREADY_DECIDED');
    const id = await closeWithDeletion(conn, ctx, request, { status: 'CANCELLED', trigger: 'CANCELLED', actorId: viewer.id });
    await recordAudit(conn, ctx.loggers?.audit, {
      actorId: viewer.id,
      type: 'VERIFICATION_CANCELLED',
      targetType: 'verification_request',
      targetId: request.id,
    });
    return id;
  });
  await processEvidenceDeletion(ctx, deletionId);
  return { requestId, status: 'CANCELLED' };
}

/** 탈퇴 등으로 사용자의 대기 신청을 모두 닫는다(트랜잭션 안에서 호출). 삭제 작업 ID 목록을 돌려준다. */
export async function closePendingForUser(conn, ctx, userId, trigger) {
  const [rows] = await conn.query(
    "SELECT id FROM verification_requests WHERE user_id = ? AND status = 'PENDING' FOR UPDATE",
    [userId],
  );
  const ids = [];
  for (const { id } of rows) {
    const request = await lockRequest(conn, id);
    ids.push(await closeWithDeletion(conn, ctx, request, { status: 'CANCELLED', trigger, actorId: userId }));
  }
  return ids;
}

export async function processEvidenceDeletion(ctx, deletionId) {
  const [rows] = await ctx.pool.query(
    `SELECT id, verification_request_id AS requestId, storage_key AS storageKey, status, attempts
       FROM evidence_deletions WHERE id = ?`,
    [deletionId],
  );
  const job = rows[0];
  if (!job) return null;
  if (job.status === 'DELETED') return 'DELETED';
  try {
    const result = await ctx.evidenceStore.remove(job.storageKey);
    await ctx.pool.query(
      `UPDATE evidence_deletions
          SET status = 'DELETED', attempts = attempts + 1, last_error = NULL, completed_at = CURRENT_TIMESTAMP(3)
        WHERE id = ? AND status <> 'DELETED'`,
      [job.id],
    );
    await recordAudit(ctx.pool, ctx.loggers?.audit, {
      type: 'EVIDENCE_DELETED',
      targetType: 'verification_request',
      targetId: job.requestId,
      metadata: { deletionId: job.id, alreadyGone: result === 'ALREADY_GONE', attempt: job.attempts + 1 },
    });
    return 'DELETED';
  } catch (error) {
    const attempts = job.attempts + 1;
    await ctx.pool.query(
      `UPDATE evidence_deletions
          SET status = 'FAILED', attempts = ?, last_error = ?, next_attempt_at = ?
        WHERE id = ? AND status <> 'DELETED'`,
      [attempts, String(error.message).slice(0, 500), new Date(Date.now() + retryDelay(attempts)), job.id],
    );
    ctx.loggers?.app.error({ err: { message: error.message, code: error.code }, deletionId: job.id }, '증빙 삭제 실패');
    await recordAudit(ctx.pool, ctx.loggers?.audit, {
      type: 'EVIDENCE_DELETE_FAILED',
      targetType: 'verification_request',
      targetId: job.requestId,
      metadata: { deletionId: job.id, attempt: attempts, code: error.code ?? null },
    });
    return 'FAILED';
  }
}

export async function processDueEvidenceDeletions(ctx, { limit = 50 } = {}) {
  const [rows] = await ctx.pool.query(
    `SELECT id FROM evidence_deletions
      WHERE status IN ('PENDING', 'FAILED') AND next_attempt_at <= CURRENT_TIMESTAMP(3)
      ORDER BY next_attempt_at LIMIT ?`,
    [limit],
  );
  const results = [];
  for (const { id } of rows) results.push(await processEvidenceDeletion(ctx, id));
  return results;
}

export async function retryEvidenceDeletion(ctx, admin, deletionId) {
  const [rows] = await ctx.pool.query('SELECT id, status FROM evidence_deletions WHERE id = ?', [deletionId]);
  if (!rows[0]) throw notFound();
  const status = await processEvidenceDeletion(ctx, deletionId);
  await recordAudit(ctx.pool, ctx.loggers?.audit, {
    actorId: admin.id,
    type: 'EVIDENCE_DELETE_RETRIED',
    targetType: 'evidence_deletion',
    targetId: deletionId,
    metadata: { result: status },
  });
  return { id: deletionId, status };
}

/** 심사 기한(기본 14일)이 지난 대기 신청을 만료하고 증빙을 지운다. */
export async function expirePendingVerifications(ctx, { now = new Date(), limit = 100 } = {}) {
  const [rows] = await ctx.pool.query(
    "SELECT id FROM verification_requests WHERE status = 'PENDING' AND expires_at <= ? ORDER BY expires_at LIMIT ?",
    [now, limit],
  );
  const deletionIds = [];
  for (const { id } of rows) {
    const deletionId = await withTransaction(ctx.pool, async (conn) => {
      const request = await lockRequest(conn, id);
      if (!request || request.status !== 'PENDING' || request.expiresAt > now) return null;
      const jobId = await closeWithDeletion(conn, ctx, request, { status: 'EXPIRED', trigger: 'EXPIRED', actorId: null });
      await recordAudit(conn, ctx.loggers?.audit, {
        type: 'VERIFICATION_EXPIRED',
        targetType: 'verification_request',
        targetId: id,
      });
      return jobId;
    });
    if (deletionId) {
      deletionIds.push(deletionId);
      await processEvidenceDeletion(ctx, deletionId);
    }
  }
  return deletionIds;
}

/** DB에 대기 신청이 없는데 디렉터리에 남은 증빙 파일(비정상 종료 등)을 지운다. */
export async function sweepOrphanEvidence(ctx, { minAgeMs = 60 * 60 * 1000 } = {}) {
  const files = await ctx.evidenceStore.list();
  let removed = 0;
  for (const file of files) {
    if (Date.now() - file.mtime.getTime() < minAgeMs) continue;
    if (file.temp) {
      await ctx.evidenceStore.removeFile(file.file);
      removed++;
      continue;
    }
    const [rows] = await ctx.pool.query(
      `SELECT vr.status, ed.status AS deletionStatus
         FROM verification_requests vr LEFT JOIN evidence_deletions ed ON ed.verification_request_id = vr.id
        WHERE vr.evidence_storage_key = ?`,
      [file.storageKey],
    );
    const row = rows[0];
    if (!row || (row.status !== 'PENDING' && row.deletionStatus !== 'PENDING' && row.deletionStatus !== 'FAILED')) {
      await ctx.evidenceStore.removeFile(file.file);
      removed++;
    }
  }
  return removed;
}

// ---------------------------------------------------------------------------
// 운영자 화면

export async function listVerificationsForAdmin(pool, { status, page, pageSize }) {
  const order = status === 'PENDING' ? 'vr.created_at ASC, vr.id ASC' : 'vr.decided_at DESC, vr.id DESC';
  const [rows] = await pool.query(
    `SELECT vr.id, vr.status, vr.member_type AS memberType, vr.evidence_type AS evidenceType,
            vr.applicant_name AS applicantName, vr.created_at AS createdAt, vr.expires_at AS expiresAt,
            vr.decided_at AS decidedAt, u.id AS userId, u.nickname, uni.slug AS universitySlug, uni.name AS universityName,
            ed.status AS evidenceDeletionStatus
       FROM verification_requests vr
       JOIN users u ON u.id = vr.user_id
       JOIN universities uni ON uni.id = vr.university_id
       LEFT JOIN evidence_deletions ed ON ed.verification_request_id = vr.id
      WHERE vr.status = ?
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [status, pageSize + 1, (page - 1) * pageSize],
  );
  return {
    items: rows.slice(0, pageSize).map(({ universitySlug, universityName, ...row }) => ({
      ...row,
      university: { slug: universitySlug, name: universityName },
    })),
    hasNext: rows.length > pageSize,
  };
}

export async function getVerificationForAdmin(pool, requestId) {
  const [rows] = await pool.query(
    `SELECT vr.*, u.email, u.name AS userName, u.nickname, u.created_at AS userCreatedAt,
            uni.slug AS universitySlug, uni.name AS universityName, decider.nickname AS decidedByNickname
       FROM verification_requests vr
       JOIN users u ON u.id = vr.user_id
       JOIN universities uni ON uni.id = vr.university_id
       LEFT JOIN users decider ON decider.id = vr.decided_by
      WHERE vr.id = ?`,
    [requestId],
  );
  const row = rows[0];
  if (!row) throw notFound();
  const [memberships] = await pool.query(
    `SELECT m.member_type AS memberType, m.status, m.verified_at AS verifiedAt, u.slug, u.name
       FROM memberships m JOIN universities u ON u.id = m.university_id WHERE m.user_id = ?`,
    [row.user_id],
  );
  const [history] = await pool.query(
    `SELECT vr.id, vr.status, vr.reject_reason_code AS rejectReasonCode, vr.created_at AS createdAt, u.name AS universityName
       FROM verification_requests vr JOIN universities u ON u.id = vr.university_id
      WHERE vr.user_id = ? AND vr.id <> ? ORDER BY vr.id DESC LIMIT 20`,
    [row.user_id, requestId],
  );
  const [deletions] = await pool.query(
    `SELECT id, status, attempts, last_error AS lastError, next_attempt_at AS nextAttemptAt, completed_at AS completedAt
       FROM evidence_deletions WHERE verification_request_id = ?`,
    [requestId],
  );
  return {
    id: row.id,
    status: row.status,
    memberType: row.member_type,
    evidenceType: row.evidence_type,
    evidenceMime: row.evidence_mime,
    evidenceSize: row.evidence_size,
    applicantName: row.applicant_name,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    decidedBy: row.decidedByNickname,
    approvedMemberType: row.approved_member_type,
    nameMatch: row.name_match === null ? null : Boolean(row.name_match),
    universityMatch: row.university_match === null ? null : Boolean(row.university_match),
    rejectReasonCode: row.reject_reason_code,
    rejectReasonText: row.reject_reason_text,
    university: { id: row.university_id, slug: row.universitySlug, name: row.universityName },
    user: {
      id: row.user_id,
      email: row.email,
      name: row.userName,
      nickname: row.nickname,
      createdAt: row.userCreatedAt,
      memberships,
      otherRequests: history,
    },
    evidenceDeletion: deletions[0] ?? null,
  };
}

export async function listEvidenceDeletions(pool, { status, page, pageSize }) {
  const [rows] = await pool.query(
    `SELECT ed.id, ed.status, ed.attempts, ed.last_error AS lastError, ed.trigger_reason AS triggerReason,
            ed.next_attempt_at AS nextAttemptAt, ed.completed_at AS completedAt, ed.created_at AS createdAt,
            ed.verification_request_id AS requestId, vr.status AS requestStatus
       FROM evidence_deletions ed JOIN verification_requests vr ON vr.id = ed.verification_request_id
      WHERE ed.status = ?
      ORDER BY ed.created_at DESC, ed.id DESC
      LIMIT ? OFFSET ?`,
    [status, pageSize + 1, (page - 1) * pageSize],
  );
  return { items: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}
