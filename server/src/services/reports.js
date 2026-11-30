// 신고(M-02, 10절)
// - 인증 회원(어느 대학이든 승인 소속이 있는 회원)이 공개 버전을 신고한다.
// - 버전 단위로 집계한다. 같은 회원·같은 버전은 한 번만 센다(고유 키).
// - 서로 다른 회원의 신고가 3건이 되면 검토 건을 한 번 만든다(버전당 고유 키).
// - 개인정보 노출·명예훼손 사유는 1건부터 '긴급' 검토 건으로 만든다.
// - 신고 수만으로 콘텐츠를 숨기지 않는다. 처리는 운영자가 한다.
import { LIMITS, REPORT_REASONS, REPORT_THRESHOLD, URGENT_REPORT_REASONS } from '@uniwiki/shared';
import { withTransaction } from '../db.js';
import { FieldErrors, authRequired, forbidden, notFound } from '../errors.js';
import { isVerified } from './viewer.js';

export async function submitReport(ctx, viewer, body) {
  if (!viewer) throw authRequired();
  if (!isVerified(viewer)) throw forbidden('VERIFIED_MEMBER_REQUIRED');

  const errors = new FieldErrors();
  const documentId = body?.documentId;
  const revisionId = body?.revisionId;
  if (!Number.isSafeInteger(documentId) || documentId <= 0) errors.add('documentId', '신고할 문서를 지정해 주세요.');
  if (!Number.isSafeInteger(revisionId) || revisionId <= 0) errors.add('revisionId', '신고할 버전을 지정해 주세요.');
  if (!REPORT_REASONS.includes(body?.reasonCode)) errors.add('reasonCode', '신고 사유를 선택해 주세요.');
  let description = null;
  if (body?.description !== undefined && body?.description !== null) {
    if (typeof body.description !== 'string') errors.add('description', '설명은 문자열이어야 합니다.');
    else {
      description = body.description.trim() || null;
      if (description && [...description].length > LIMITS.REPORT_DESCRIPTION_MAX) {
        errors.add('description', `설명은 ${LIMITS.REPORT_DESCRIPTION_MAX}자 이하로 입력해 주세요.`);
      }
    }
  }
  errors.throwIfAny();
  const isUrgent = URGENT_REPORT_REASONS.includes(body.reasonCode);

  return withTransaction(ctx.pool, async (conn) => {
    // 같은 버전에 대한 신고끼리 이 행 잠금으로 줄을 세운다(동시 신고에도 검토 건 하나).
    const [revisions] = await conn.query(
      `SELECT r.id, r.visibility, r.is_hidden AS isHidden, d.status
         FROM document_revisions r JOIN documents d ON d.id = r.document_id
        WHERE r.id = ? AND r.document_id = ?
        FOR UPDATE OF r`,
      [revisionId, documentId],
    );
    const revision = revisions[0];
    if (!revision || revision.status !== 'ACTIVE' || revision.isHidden || revision.visibility !== 'PUBLIC') {
      throw notFound('신고할 공개 버전을 찾을 수 없습니다.');
    }

    const [existing] = await conn.query('SELECT id FROM reports WHERE reporter_id = ? AND revision_id = ?', [
      viewer.id,
      revisionId,
    ]);
    if (existing[0]) return { reportId: existing[0].id, duplicate: true };

    const [inserted] = await conn.query(
      `INSERT INTO reports (reporter_id, document_id, revision_id, reason_code, description, is_urgent)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [viewer.id, documentId, revisionId, body.reasonCode, description, isUrgent ? 1 : 0],
    );
    const [[{ count }]] = await conn.query('SELECT COUNT(*) AS count FROM reports WHERE revision_id = ?', [revisionId]);

    const [cases] = await conn.query('SELECT id, is_urgent AS isUrgent FROM review_cases WHERE revision_id = ?', [
      revisionId,
    ]);
    let caseId = cases[0]?.id ?? null;
    if (!caseId && (count >= REPORT_THRESHOLD || isUrgent)) {
      const [created] = await conn.query(
        `INSERT INTO review_cases (document_id, revision_id, trigger_type, is_urgent, report_count)
         VALUES (?, ?, ?, ?, ?)`,
        [documentId, revisionId, isUrgent && count < REPORT_THRESHOLD ? 'URGENT' : 'THRESHOLD', isUrgent ? 1 : 0, count],
      );
      caseId = created.insertId;
      await conn.query('UPDATE reports SET review_case_id = ? WHERE revision_id = ? AND review_case_id IS NULL', [
        caseId,
        revisionId,
      ]);
    } else if (caseId) {
      await conn.query(
        'UPDATE review_cases SET report_count = ?, is_urgent = GREATEST(is_urgent, ?) WHERE id = ?',
        [count, isUrgent ? 1 : 0, caseId],
      );
      await conn.query('UPDATE reports SET review_case_id = ? WHERE id = ?', [caseId, inserted.insertId]);
    }
    return { reportId: inserted.insertId, duplicate: false };
  });
}
