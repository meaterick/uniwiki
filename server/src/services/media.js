// 이미지 처리본 저장·조회(W-04, 9절).
// 접근 규칙
// - 운영자가 숨긴 이미지는 모든 버전에서 접근할 수 없다(운영자 제외).
// - 볼 수 있는 버전 중 하나라도 이 이미지를 참조하면 볼 수 있다.
// - 아직 어떤 버전에도 연결되지 않은 업로드는 올린 사람만 볼 수 있다.
// 캐시: 응답마다 재검증(no-cache + ETag)하게 해서 공개 연결이 사라지면 캐시도 더 이상 쓰이지 않게 한다.

export async function storeMedia(pool, uploaderId, processed) {
  const [result] = await pool.query(
    `INSERT INTO media (uploader_id, mime, byte_size, width, height, original_format, original_byte_size, sha256, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uploaderId,
      processed.mime,
      processed.byteSize,
      processed.width,
      processed.height,
      processed.originalFormat,
      processed.originalByteSize,
      processed.sha256,
      processed.data,
    ],
  );
  return result.insertId;
}

/** @returns {Promise<{ media: object, scope: 'public' | 'private' } | null>} */
export async function resolveMediaAccess(pool, viewer, mediaId) {
  const [rows] = await pool.query(
    `SELECT id, uploader_id AS uploaderId, mime, byte_size AS byteSize, sha256, is_hidden AS isHidden,
            first_linked_at AS firstLinkedAt
       FROM media WHERE id = ?`,
    [mediaId],
  );
  const media = rows[0];
  if (!media) return null;
  if (viewer?.isAdmin) return { media, scope: 'private' };
  if (media.isHidden) return null;

  const [publicLinks] = await pool.query(
    `SELECT 1 FROM revision_media rm
       JOIN document_revisions r ON r.id = rm.revision_id
       JOIN documents d ON d.id = r.document_id
      WHERE rm.media_id = ? AND d.status = 'ACTIVE' AND r.is_hidden = 0 AND r.visibility = 'PUBLIC'
      LIMIT 1`,
    [mediaId],
  );
  if (publicLinks.length) return { media, scope: 'public' };
  if (!viewer) return null;

  if (!media.firstLinkedAt && media.uploaderId === viewer.id) return { media, scope: 'private' };
  const [ownLinks] = await pool.query(
    `SELECT 1 FROM revision_media rm
       JOIN document_revisions r ON r.id = rm.revision_id
       JOIN documents d ON d.id = r.document_id
      WHERE rm.media_id = ? AND d.status = 'ACTIVE' AND r.is_hidden = 0 AND r.author_id = ?
      LIMIT 1`,
    [mediaId, viewer.id],
  );
  return ownLinks.length ? { media, scope: 'private' } : null;
}

export async function readMediaData(pool, mediaId) {
  const [rows] = await pool.query('SELECT data FROM media WHERE id = ?', [mediaId]);
  return rows[0]?.data ?? null;
}

/** 어떤 버전에도 연결되지 않은 오래된 임시 업로드를 지운다. */
export async function cleanupUnlinkedMedia(pool, retentionHours) {
  const [result] = await pool.query(
    `DELETE FROM media
      WHERE first_linked_at IS NULL
        AND created_at < (CURRENT_TIMESTAMP(3) - INTERVAL ? HOUR)
        AND NOT EXISTS (SELECT 1 FROM revision_media rm WHERE rm.media_id = media.id)
      LIMIT 200`,
    [retentionHours],
  );
  return result.affectedRows;
}
