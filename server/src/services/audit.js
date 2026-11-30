// 감사 이벤트를 DB(audit_events)와 감사 로그 파일에 함께 남긴다.
// metadata에는 ID·상태 같은 값만 넣고 개인정보·요청 본문·증빙 내용은 넣지 않는다.

export async function recordAudit(conn, auditLogger, { actorId = null, type, targetType = null, targetId = null, metadata = null }) {
  await conn.query(
    'INSERT INTO audit_events (actor_id, event_type, target_type, target_id, metadata) VALUES (?, ?, ?, ?, ?)',
    [actorId, type, targetType, targetId, metadata ? JSON.stringify(metadata) : null],
  );
  auditLogger?.info({ actorId, type, targetType, targetId, metadata }, type);
}
