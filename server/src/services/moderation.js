// 운영 조치와 검토 건(10절). 모든 조치는 처리자·근거·시각·대상을 moderation_actions에 남긴다.
// - 버전 숨김: 현재 공개 버전을 숨기면 숨기지 않은 직전 공개 버전으로 자동 전환한다.
// - 문서 전체 숨김: 공개 상세·검색·공개 이력에서 빠진다. 일반 편집·복원으로는 해제할 수 없다.
// - 이미지 숨김: 그 이미지를 참조하는 모든 버전에서 접근을 막는다.
import { LIMITS, MODERATION_ACTIONS } from '@uniwiki/shared';
import { withTransaction } from '../db.js';
import { AppError, FieldErrors, conflict, notFound } from '../errors.js';
import { recomputePublicRevision } from './documents.js';
import { syncSearchIndex } from './search.js';
import { recordAudit } from './audit.js';

function positiveInt(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export async function applyModerationAction(ctx, admin, body) {
  const errors = new FieldErrors();
  const actionType = body?.actionType;
  if (!MODERATION_ACTIONS.includes(actionType)) errors.add('actionType', '조치 종류가 올바르지 않습니다.');
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason) errors.add('reason', '조치 근거를 입력해 주세요.');
  else if ([...reason].length > LIMITS.MODERATION_REASON_MAX) errors.add('reason', '조치 근거가 너무 깁니다.');
  const policyRef = typeof body?.policyRef === 'string' && body.policyRef.trim() ? body.policyRef.trim().slice(0, 100) : null;
  const reviewCaseId = positiveInt(body?.reviewCaseId);
  const revisionId = positiveInt(body?.revisionId);
  const documentId = positiveInt(body?.documentId);
  const mediaId = positiveInt(body?.mediaId);
  if (['HIDE_REVISION', 'UNHIDE_REVISION'].includes(actionType) && !revisionId) errors.add('revisionId', '버전을 지정해 주세요.');
  if (['HIDE_DOCUMENT', 'UNHIDE_DOCUMENT'].includes(actionType) && !documentId) errors.add('documentId', '문서를 지정해 주세요.');
  if (['HIDE_MEDIA', 'UNHIDE_MEDIA'].includes(actionType) && !mediaId) errors.add('mediaId', '이미지를 지정해 주세요.');
  if (['RESOLVE_CASE', 'DISMISS_CASE'].includes(actionType) && !reviewCaseId) errors.add('reviewCaseId', '검토 건을 지정해 주세요.');
  errors.throwIfAny();

  return withTransaction(ctx.pool, async (conn) => {
    if (reviewCaseId) {
      const [cases] = await conn.query('SELECT id FROM review_cases WHERE id = ?', [reviewCaseId]);
      if (!cases[0]) throw notFound('검토 건을 찾을 수 없습니다.');
    }
    const record = { documentId: documentId ?? null, revisionId: revisionId ?? null, mediaId: mediaId ?? null, before: null, after: null };

    switch (actionType) {
      case 'HIDE_REVISION':
      case 'UNHIDE_REVISION': {
        const [rows] = await conn.query('SELECT document_id AS documentId FROM document_revisions WHERE id = ?', [revisionId]);
        if (!rows[0]) throw notFound('버전을 찾을 수 없습니다.');
        record.documentId = rows[0].documentId;
        await conn.query('SELECT id FROM documents WHERE id = ? FOR UPDATE', [record.documentId]);
        await conn.query('UPDATE document_revisions SET is_hidden = ? WHERE id = ?', [actionType === 'HIDE_REVISION' ? 1 : 0, revisionId]);
        const change = await recomputePublicRevision(conn, record.documentId);
        record.before = change.before;
        record.after = change.after;
        break;
      }
      case 'HIDE_DOCUMENT':
      case 'UNHIDE_DOCUMENT': {
        const [rows] = await conn.query(
          'SELECT id, public_revision_id AS publicRevisionId FROM documents WHERE id = ? FOR UPDATE',
          [documentId],
        );
        if (!rows[0]) throw notFound('문서를 찾을 수 없습니다.');
        await conn.query('UPDATE documents SET status = ? WHERE id = ?', [
          actionType === 'HIDE_DOCUMENT' ? 'HIDDEN' : 'ACTIVE',
          documentId,
        ]);
        await syncSearchIndex(conn, documentId);
        record.before = rows[0].publicRevisionId;
        record.after = rows[0].publicRevisionId;
        break;
      }
      case 'HIDE_MEDIA':
      case 'UNHIDE_MEDIA': {
        const [result] = await conn.query('UPDATE media SET is_hidden = ? WHERE id = ?', [
          actionType === 'HIDE_MEDIA' ? 1 : 0,
          mediaId,
        ]);
        if (!result.affectedRows) throw notFound('이미지를 찾을 수 없습니다.');
        break;
      }
      case 'RESOLVE_CASE':
      case 'DISMISS_CASE': {
        const [result] = await conn.query(
          `UPDATE review_cases SET status = ?, closed_at = CURRENT_TIMESTAMP(3), closed_by = ?, resolution_note = ?
            WHERE id = ? AND status = 'OPEN'`,
          [actionType === 'RESOLVE_CASE' ? 'RESOLVED' : 'DISMISSED', admin.id, reason, reviewCaseId],
        );
        if (!result.affectedRows) throw conflict('ALREADY_DECIDED', null, '이미 종료된 검토 건입니다.');
        const [rows] = await conn.query('SELECT document_id AS documentId, revision_id AS revisionId FROM review_cases WHERE id = ?', [
          reviewCaseId,
        ]);
        record.documentId = rows[0].documentId;
        record.revisionId = rows[0].revisionId;
        break;
      }
      default:
        throw new AppError(422, 'VALIDATION_ERROR');
    }

    const [inserted] = await conn.query(
      `INSERT INTO moderation_actions
         (actor_id, action_type, review_case_id, document_id, revision_id, media_id, reason, policy_ref,
          public_revision_before, public_revision_after)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [admin.id, actionType, reviewCaseId, record.documentId, record.revisionId, record.mediaId, reason, policyRef, record.before, record.after],
    );
    await recordAudit(conn, ctx.loggers?.audit, {
      actorId: admin.id,
      type: 'MODERATION_ACTION',
      targetType: 'moderation_action',
      targetId: inserted.insertId,
      metadata: { actionType, reviewCaseId, documentId: record.documentId, revisionId: record.revisionId, mediaId: record.mediaId },
    });
    return {
      actionId: inserted.insertId,
      actionType,
      documentId: record.documentId,
      publicRevisionBefore: record.before,
      publicRevisionAfter: record.after,
    };
  });
}

export async function listReviewCases(pool, { status, page, pageSize }) {
  const [rows] = await pool.query(
    `SELECT c.id, c.status, c.trigger_type AS triggerType, c.is_urgent AS isUrgent, c.report_count AS reportCount,
            c.opened_at AS openedAt, c.closed_at AS closedAt,
            d.id AS documentId, d.title, d.status AS documentStatus, d.public_revision_id AS publicRevisionId,
            r.id AS revisionId, r.revision_number AS revisionNumber, r.is_hidden AS revisionHidden,
            u.slug AS universitySlug, u.name AS universityName,
            (SELECT GROUP_CONCAT(DISTINCT rp.reason_code ORDER BY rp.reason_code) FROM reports rp WHERE rp.revision_id = c.revision_id) AS reasons,
            (SELECT COUNT(*) FROM reports rp WHERE rp.revision_id = c.revision_id AND c.closed_at IS NOT NULL AND rp.created_at > c.closed_at) AS reportsAfterClose
       FROM review_cases c
       JOIN documents d ON d.id = c.document_id
       JOIN document_revisions r ON r.id = c.revision_id
       JOIN universities u ON u.id = d.university_id
      WHERE c.status = ?
      ORDER BY c.is_urgent DESC, c.opened_at ASC, c.id ASC
      LIMIT ? OFFSET ?`,
    [status, pageSize + 1, (page - 1) * pageSize],
  );
  return {
    items: rows.slice(0, pageSize).map((row) => ({
      id: row.id,
      status: row.status,
      triggerType: row.triggerType,
      isUrgent: Boolean(row.isUrgent),
      reportCount: row.reportCount,
      reportsAfterClose: Number(row.reportsAfterClose),
      reasons: row.reasons ? row.reasons.split(',') : [],
      openedAt: row.openedAt,
      closedAt: row.closedAt,
      document: { id: row.documentId, title: row.title, status: row.documentStatus, publicRevisionId: row.publicRevisionId },
      revision: { id: row.revisionId, number: row.revisionNumber, isHidden: Boolean(row.revisionHidden) },
      university: { slug: row.universitySlug, name: row.universityName },
    })),
    hasNext: rows.length > pageSize,
  };
}

async function revisionDetail(pool, revisionId) {
  if (!revisionId) return null;
  const [rows] = await pool.query(
    `SELECT r.id, r.revision_number AS number, r.markdown, r.summary, r.visibility, r.is_hidden AS isHidden,
            r.created_at AS createdAt, r.author_badge AS authorBadge, a.id AS authorId, a.nickname AS authorNickname
       FROM document_revisions r JOIN users a ON a.id = r.author_id WHERE r.id = ?`,
    [revisionId],
  );
  const row = rows[0];
  if (!row) return null;
  const [media] = await pool.query(
    `SELECT m.id, m.is_hidden AS isHidden, m.width, m.height
       FROM revision_media rm JOIN media m ON m.id = rm.media_id WHERE rm.revision_id = ? ORDER BY m.id`,
    [revisionId],
  );
  return {
    id: row.id,
    number: row.number,
    markdown: row.markdown,
    summary: row.summary,
    visibility: row.visibility,
    isHidden: Boolean(row.isHidden),
    createdAt: row.createdAt,
    author: { id: row.authorId, nickname: row.authorNickname, badge: row.authorBadge },
    media: media.map((m) => ({ ...m, isHidden: Boolean(m.isHidden) })),
  };
}

export async function getReviewCase(pool, caseId) {
  const [cases] = await pool.query(
    `SELECT c.*, d.title, d.status AS documentStatus, d.public_revision_id AS publicRevisionId,
            u.slug AS universitySlug, u.name AS universityName, closer.nickname AS closedByNickname
       FROM review_cases c
       JOIN documents d ON d.id = c.document_id
       JOIN universities u ON u.id = d.university_id
       LEFT JOIN users closer ON closer.id = c.closed_by
      WHERE c.id = ?`,
    [caseId],
  );
  const row = cases[0];
  if (!row) throw notFound();
  const [reports] = await pool.query(
    `SELECT rp.id, rp.reason_code AS reasonCode, rp.description, rp.is_urgent AS isUrgent, rp.created_at AS createdAt,
            u.nickname AS reporterNickname
       FROM reports rp JOIN users u ON u.id = rp.reporter_id
      WHERE rp.revision_id = ? ORDER BY rp.id`,
    [row.revision_id],
  );
  const [actions] = await pool.query(
    `SELECT ma.id, ma.action_type AS actionType, ma.reason, ma.policy_ref AS policyRef,
            ma.revision_id AS revisionId, ma.media_id AS mediaId,
            ma.public_revision_before AS publicRevisionBefore, ma.public_revision_after AS publicRevisionAfter,
            ma.created_at AS createdAt, u.nickname AS actorNickname
       FROM moderation_actions ma JOIN users u ON u.id = ma.actor_id
      WHERE ma.review_case_id = ? OR (ma.document_id = ? AND ma.review_case_id IS NULL)
      ORDER BY ma.id`,
    [caseId, row.document_id],
  );
  // 신고된 버전을 숨기면 대신 공개될 버전(자동 전환 미리 보기)
  const [fallback] = await pool.query(
    `SELECT id, revision_number AS number FROM document_revisions
      WHERE document_id = ? AND visibility = 'PUBLIC' AND is_hidden = 0 AND id <> ?
      ORDER BY id DESC LIMIT 1`,
    [row.document_id, row.revision_id],
  );
  const reported = await revisionDetail(pool, row.revision_id);
  const current = row.publicRevisionId === row.revision_id ? null : await revisionDetail(pool, row.publicRevisionId);

  return {
    id: row.id,
    status: row.status,
    triggerType: row.trigger_type,
    isUrgent: Boolean(row.is_urgent),
    reportCount: row.report_count,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    closedBy: row.closedByNickname ?? null,
    resolutionNote: row.resolution_note,
    document: {
      id: row.document_id,
      title: row.title,
      status: row.documentStatus,
      publicRevisionId: row.publicRevisionId,
      university: { slug: row.universitySlug, name: row.universityName },
    },
    reportedRevision: reported,
    currentPublicRevision: current,
    reportedIsCurrent: row.publicRevisionId === row.revision_id,
    fallbackIfHidden: fallback[0] ?? null,
    reports: reports.map((r) => ({ ...r, isUrgent: Boolean(r.isUrgent) })),
    actions,
  };
}
