// 요청한 사용자(뷰어)와 권한 판단

export async function loadViewer(pool, userId) {
  const [users] = await pool.query(
    `SELECT id, email, name, nickname, role, status, primary_university_id AS primaryUniversityId
       FROM users WHERE id = ?`,
    [userId],
  );
  const user = users[0];
  if (!user || user.status !== 'ACTIVE') return null;
  const [memberships] = await pool.query(
    `SELECT m.university_id AS universityId, m.member_type AS memberType, u.slug, u.name
       FROM memberships m JOIN universities u ON u.id = m.university_id
      WHERE m.user_id = ? AND m.status = 'ACTIVE'`,
    [userId],
  );
  return {
    ...user,
    isAdmin: user.role === 'ADMIN',
    memberships: new Map(memberships.map((m) => [m.universityId, m])),
  };
}

export const isMemberOf = (viewer, universityId) => Boolean(viewer?.memberships.has(Number(universityId)));
export const isVerified = (viewer) => Boolean(viewer && viewer.memberships.size > 0);

/**
 * 버전 공개 규칙(M-01, 9절):
 * - 운영자: 모두 볼 수 있다.
 * - 문서 전체가 숨김이면 아무도(운영자 외) 볼 수 없다.
 * - 운영자가 숨긴 버전은 볼 수 없다.
 * - PUBLIC 버전은 누구나, AUTHOR_ONLY 버전은 작성자만 볼 수 있다.
 */
export function canSeeRevision(viewer, document, revision) {
  if (viewer?.isAdmin) return true;
  if (document.status !== 'ACTIVE') return false;
  if (revision.isHidden) return false;
  if (revision.visibility === 'PUBLIC') return true;
  return Boolean(viewer && viewer.id === revision.authorId);
}

/** SQL 조건: 뷰어가 볼 수 있는 버전(r)과 문서(d). 매개변수 배열을 함께 돌려준다. */
export function visibleRevisionSql(viewer, revisionAlias = 'r', documentAlias = 'd') {
  if (viewer?.isAdmin) return { sql: '1 = 1', params: [] };
  const r = revisionAlias;
  const d = documentAlias;
  if (!viewer) {
    return { sql: `${d}.status = 'ACTIVE' AND ${r}.is_hidden = 0 AND ${r}.visibility = 'PUBLIC'`, params: [] };
  }
  return {
    sql: `${d}.status = 'ACTIVE' AND ${r}.is_hidden = 0 AND (${r}.visibility = 'PUBLIC' OR ${r}.author_id = ?)`,
    params: [viewer.id],
  };
}
