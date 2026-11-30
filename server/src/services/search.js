// 검색(W-05). MySQL InnoDB 전문 검색 + ngram 파서(2글자 단위)로 한국어 제목·본문을 찾는다.
// 색인(document_search)에는 공개 상태 문서의 현재 공개 버전만 넣으므로 비공개 내용이 결과·미리보기에 나오지 않는다.
import { extractText, LIMITS } from '@uniwiki/shared';

/** 문서의 현재 상태에 맞게 검색 색인을 고친다. 공개 참조를 바꾼 트랜잭션 안에서 호출한다. */
export async function syncSearchIndex(conn, documentId) {
  const [rows] = await conn.query(
    `SELECT d.id, d.university_id AS universityId, d.doc_type AS docType, d.title, d.status,
            r.id AS revisionId, r.markdown, r.visibility, r.is_hidden AS isHidden
       FROM documents d LEFT JOIN document_revisions r ON r.id = d.public_revision_id
      WHERE d.id = ?`,
    [documentId],
  );
  const doc = rows[0];
  const searchable =
    doc && doc.status === 'ACTIVE' && doc.revisionId && doc.visibility === 'PUBLIC' && !doc.isHidden;
  if (!searchable) {
    await conn.query('DELETE FROM document_search WHERE document_id = ?', [documentId]);
    return;
  }
  await conn.query(
    `INSERT INTO document_search (document_id, university_id, doc_type, revision_id, title, body_text, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))
     ON DUPLICATE KEY UPDATE university_id = VALUES(university_id), doc_type = VALUES(doc_type),
       revision_id = VALUES(revision_id), title = VALUES(title), body_text = VALUES(body_text),
       updated_at = VALUES(updated_at)`,
    [doc.id, doc.universityId, doc.docType, doc.revisionId, doc.title, extractText(doc.markdown)],
  );
}

const BOOLEAN_OPERATORS = /[+\-<>()~*"@]/g;

export function parseSearchQuery(raw) {
  const query = String(raw ?? '').normalize('NFKC').trim().slice(0, LIMITS.SEARCH_QUERY_MAX);
  const words = query
    .replace(BOOLEAN_OPERATORS, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8);
  const longWords = words.filter((word) => [...word].length >= 2);
  return { query, words, longWords };
}

function snippetFor(text, words, radius = 70) {
  const lower = text.toLowerCase();
  let position = -1;
  for (const word of words) {
    position = lower.indexOf(word.toLowerCase());
    if (position >= 0) break;
  }
  const flat = (value) => value.replace(/\s+/g, ' ').trim();
  if (position < 0) return flat(text.slice(0, radius * 2));
  const start = Math.max(0, position - radius);
  const end = Math.min(text.length, position + radius);
  return `${start > 0 ? '…' : ''}${flat(text.slice(start, end))}${end < text.length ? '…' : ''}`;
}

/**
 * @returns {Promise<{ items: object[], hasNext: boolean }>}
 */
export async function searchDocuments(pool, { q, universityId = null, docType = null, page, pageSize }) {
  const { words, longWords } = parseSearchQuery(q);
  if (!words.length) return { items: [], hasNext: false, words };

  const filters = ['d.status = \'ACTIVE\'', 'd.public_revision_id = s.revision_id', 'u.is_active = 1'];
  const filterParams = [];
  if (universityId) {
    filters.push('s.university_id = ?');
    filterParams.push(universityId);
  }
  if (docType) {
    filters.push('s.doc_type = ?');
    filterParams.push(docType);
  }

  let sql;
  let params;
  const offset = (page - 1) * pageSize;
  if (longWords.length) {
    // 모든 단어를 포함(AND). ngram 파서는 "구문"을 2글자 토큰의 연속으로 찾는다.
    const booleanQuery = longWords.map((word) => `+"${word}"`).join(' ');
    sql = `SELECT s.document_id AS id, s.title, s.doc_type AS docType, s.body_text AS bodyText,
                  s.updated_at AS updatedAt, u.slug AS universitySlug, u.name AS universityName,
                  (MATCH(s.title) AGAINST (? IN BOOLEAN MODE) * 3 + MATCH(s.title, s.body_text) AGAINST (? IN BOOLEAN MODE)) AS score
             FROM document_search s
             JOIN documents d ON d.id = s.document_id
             JOIN universities u ON u.id = s.university_id
            WHERE MATCH(s.title, s.body_text) AGAINST (? IN BOOLEAN MODE) AND ${filters.join(' AND ')}
            ORDER BY score DESC, s.document_id DESC
            LIMIT ? OFFSET ?`;
    params = [booleanQuery, booleanQuery, booleanQuery, ...filterParams, pageSize + 1, offset];
  } else {
    // 한 글자 검색어는 ngram 색인으로 찾을 수 없어 제목 부분 일치로 대신한다.
    const likeClauses = words.map(() => 's.title LIKE ?');
    sql = `SELECT s.document_id AS id, s.title, s.doc_type AS docType, s.body_text AS bodyText,
                  s.updated_at AS updatedAt, u.slug AS universitySlug, u.name AS universityName, 0 AS score
             FROM document_search s
             JOIN documents d ON d.id = s.document_id
             JOIN universities u ON u.id = s.university_id
            WHERE ${likeClauses.join(' AND ')} AND ${filters.join(' AND ')}
            ORDER BY s.updated_at DESC, s.document_id DESC
            LIMIT ? OFFSET ?`;
    params = [...words.map((word) => `%${word.replace(/[\\%_]/g, '\\$&')}%`), ...filterParams, pageSize + 1, offset];
  }

  const [rows] = await pool.query(sql, params);
  const hasNext = rows.length > pageSize;
  const items = rows.slice(0, pageSize).map((row) => ({
    id: row.id,
    title: row.title,
    type: row.docType,
    university: { slug: row.universitySlug, name: row.universityName },
    snippet: snippetFor(row.bodyText, words),
    updatedAt: row.updatedAt,
  }));
  return { items, hasNext, words };
}
