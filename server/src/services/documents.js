// 문서·버전(W-01~W-03, M-01, 9절).
// - 문서의 운영 상태(status)와 버전의 공개 범위(visibility)를 따로 관리한다.
// - 공개 버전 참조(public_revision_id)는 항상 "숨기지 않은 PUBLIC 버전 중 가장 최근 것"이다.
// - 편집 기준 확인 → 버전 삽입 → 공개 참조·검색 색인 갱신을 한 트랜잭션에서 처리한다.
import {
  DOC_TYPES,
  LIMITS,
  FILTER_REASON_CODE,
  extractMediaIds,
  normalizeTitle,
  validateTitle,
  TITLE_ERROR_MESSAGES,
} from '@uniwiki/shared';
import { withTransaction } from '../db.js';
import { AppError, FieldErrors, authRequired, conflict, notFound, writeForbidden, isDuplicateKey } from '../errors.js';
import { canSeeRevision, isMemberOf, isVerified, visibleRevisionSql } from './viewer.js';
import { syncSearchIndex } from './search.js';

export function toUniversity(row, prefix = '') {
  const get = (name) => row[`${prefix}${name}`];
  return {
    id: get('id'),
    slug: get('slug'),
    name: get('name'),
    shortName: get('short_name') ?? get('shortName') ?? null,
    theme: {
      primary: get('theme_primary') ?? get('themePrimary'),
      secondary: get('theme_secondary') ?? get('themeSecondary') ?? null,
      pattern: get('theme_pattern') ?? get('themePattern') ?? 'none',
    },
    tagline: get('tagline') ?? null,
    monogram: get('monogram') ?? null,
  };
}

const UNIVERSITY_COLUMNS = `u.id AS u_id, u.slug AS u_slug, u.name AS u_name, u.short_name AS u_short_name,
  u.theme_primary AS u_theme_primary, u.theme_secondary AS u_theme_secondary,
  u.theme_pattern AS u_theme_pattern, u.tagline AS u_tagline, u.monogram AS u_monogram`;

const DOCUMENT_COLUMNS = `d.id, d.university_id AS universityId, d.doc_type AS docType, d.title, d.slug,
  d.status, d.public_revision_id AS publicRevisionId, d.latest_revision_number AS latestRevisionNumber,
  d.public_updated_at AS publicUpdatedAt, d.created_at AS createdAt`;

const REVISION_COLUMNS = `r.id, r.document_id AS documentId, r.revision_number AS number, r.author_id AS authorId,
  r.author_badge AS authorBadge, r.markdown, r.summary, r.visibility, r.filter_reason_code AS filterReasonCode,
  r.is_hidden AS isHidden, r.char_count AS charCount, r.created_at AS createdAt,
  r.base_revision_id AS baseRevisionId, r.restored_from_revision_id AS restoredFromRevisionId,
  a.nickname AS authorNickname, a.status AS authorStatus`;

function authorOf(row) {
  return {
    nickname: row.authorStatus === 'WITHDRAWN' ? '탈퇴한 회원' : row.authorNickname,
    badge: row.authorBadge ?? null,
  };
}

function toRevision(row, { includeMarkdown = true, viewer = null } = {}) {
  const revision = {
    id: row.id,
    number: row.number,
    createdAt: row.createdAt,
    author: authorOf(row),
    summary: row.summary,
    charCount: row.charCount,
  };
  if (includeMarkdown) revision.markdown = row.markdown;
  if (viewer && (viewer.isAdmin || viewer.id === row.authorId)) {
    revision.visibility = row.visibility;
    revision.reasonCode = row.filterReasonCode;
    revision.isOwn = viewer.id === row.authorId;
  }
  if (viewer?.isAdmin) revision.isHidden = Boolean(row.isHidden);
  return revision;
}

// ---------------------------------------------------------------------------
// 입력 검사

function isPositiveInt(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function validateRevisionInput(body, config, { requireExpected = true } = {}) {
  const errors = new FieldErrors();
  const markdown = typeof body?.markdown === 'string' ? body.markdown.replace(/\r\n?/g, '\n') : null;
  if (markdown === null) errors.add('markdown', '본문은 문자열이어야 합니다.');
  else if (!markdown.trim()) errors.add('markdown', '본문을 입력해 주세요.');
  else if ([...markdown].length > LIMITS.MARKDOWN_MAX) {
    errors.add('markdown', `본문은 ${LIMITS.MARKDOWN_MAX.toLocaleString('ko-KR')}자 이하로 입력해 주세요.`);
  }

  let summary = null;
  if (body?.summary !== undefined && body?.summary !== null) {
    if (typeof body.summary !== 'string') errors.add('summary', '편집 요약은 문자열이어야 합니다.');
    else {
      summary = body.summary.normalize('NFC').replace(/\s+/g, ' ').trim() || null;
      if (summary && [...summary].length > LIMITS.SUMMARY_MAX) {
        errors.add('summary', `편집 요약은 ${LIMITS.SUMMARY_MAX}자 이하로 입력해 주세요.`);
      }
    }
  }

  const rawAttachments = body?.attachmentIds ?? [];
  let attachmentIds = [];
  if (!Array.isArray(rawAttachments) || !rawAttachments.every(isPositiveInt)) {
    errors.add('attachmentIds', '첨부 목록은 이미지 ID 배열이어야 합니다.');
  } else {
    attachmentIds = [...new Set(rawAttachments)].sort((a, b) => a - b);
    if (attachmentIds.length > config.media.perRevisionMax) {
      errors.add('attachmentIds', `이미지는 한 버전에 ${config.media.perRevisionMax}개까지 넣을 수 있습니다.`);
    }
  }

  const nullableId = (name) => {
    const value = body?.[name];
    if (value === null) return null;
    if (value === undefined) {
      if (requireExpected) errors.add(name, `${name} 값이 필요합니다(공개본이 없으면 null).`);
      return null;
    }
    if (!isPositiveInt(value)) errors.add(name, `${name}는 양의 정수이거나 null이어야 합니다.`);
    return value;
  };
  const baseRevisionId = nullableId('baseRevisionId');
  const expectedPublicRevisionId = nullableId('expectedPublicRevisionId');

  errors.throwIfAny();
  return { markdown, summary, attachmentIds, baseRevisionId, expectedPublicRevisionId };
}

// ---------------------------------------------------------------------------
// 조회

export async function findUniversity(pool, ref) {
  const byId = /^\d+$/.test(String(ref));
  const [rows] = await pool.query(
    `SELECT * FROM universities WHERE ${byId ? 'id' : 'slug'} = ? AND is_active = 1`,
    [byId ? Number(ref) : String(ref)],
  );
  return rows[0] ?? null;
}

async function loadDocument(conn, documentId, { forUpdate = false } = {}) {
  const [rows] = await conn.query(
    `SELECT ${DOCUMENT_COLUMNS}, ${UNIVERSITY_COLUMNS}
       FROM documents d JOIN universities u ON u.id = d.university_id
      WHERE d.id = ?${forUpdate ? ' FOR UPDATE' : ''}`,
    [documentId],
  );
  return rows[0] ?? null;
}

async function loadRevision(conn, documentId, revisionId) {
  const [rows] = await conn.query(
    `SELECT ${REVISION_COLUMNS} FROM document_revisions r JOIN users a ON a.id = r.author_id
      WHERE r.id = ? AND r.document_id = ?`,
    [revisionId, documentId],
  );
  return rows[0] ?? null;
}

async function attachmentIdsOf(conn, revisionId) {
  const [rows] = await conn.query('SELECT media_id AS id FROM revision_media WHERE revision_id = ? ORDER BY media_id', [
    revisionId,
  ]);
  return rows.map((row) => row.id);
}

async function ownPendingRevision(conn, viewer, doc) {
  if (!viewer) return null;
  const [rows] = await conn.query(
    `SELECT id, revision_number AS number, created_at AS createdAt, filter_reason_code AS reasonCode
       FROM document_revisions
      WHERE document_id = ? AND author_id = ? AND visibility = 'AUTHOR_ONLY' AND is_hidden = 0 AND id > ?
      ORDER BY id DESC LIMIT 1`,
    [doc.id, viewer.id, doc.publicRevisionId ?? 0],
  );
  return rows[0] ?? null;
}

function viewerCapabilities(viewer, doc, hasPublicRevision) {
  const canEdit = doc.status === 'ACTIVE' && isMemberOf(viewer, doc.universityId);
  return {
    canEdit,
    canRestore: canEdit,
    canReport: hasPublicRevision && doc.status === 'ACTIVE' && isVerified(viewer),
    isAdmin: Boolean(viewer?.isAdmin),
    isMember: isMemberOf(viewer, doc.universityId),
  };
}

/** 문서 상세. 볼 수 있는 공개본·본인 작성 대기본이 하나도 없으면 404(비공개 리소스). */
export async function getDocumentView(pool, viewer, documentId) {
  const doc = await loadDocument(pool, documentId);
  if (!doc) throw notFound();
  if (doc.status !== 'ACTIVE' && !viewer?.isAdmin) throw notFound();

  let revision = null;
  if (doc.publicRevisionId) {
    const row = await loadRevision(pool, doc.id, doc.publicRevisionId);
    if (row && canSeeRevision(viewer, doc, row)) {
      revision = toRevision(row, { viewer });
      revision.attachmentIds = await attachmentIdsOf(pool, row.id);
    }
  }
  const pending = await ownPendingRevision(pool, viewer, doc);
  if (!revision && !pending && !viewer?.isAdmin) throw notFound();

  return {
    id: doc.id,
    title: doc.title,
    type: doc.docType,
    status: viewer?.isAdmin ? doc.status : undefined,
    createdAt: doc.createdAt,
    publicRevisionId: revision ? doc.publicRevisionId : null,
    university: toUniversity(doc, 'u_'),
    revision,
    ownPendingRevision: pending,
    viewer: viewerCapabilities(viewer, doc, Boolean(revision)),
  };
}

export async function findDocumentIdByTitle(pool, universityId, rawTitle) {
  const title = normalizeTitle(rawTitle);
  if (validateTitle(title)) return null;
  const [rows] = await pool.query('SELECT id FROM documents WHERE university_id = ? AND slug = ?', [
    universityId,
    title,
  ]);
  return rows[0]?.id ?? null;
}

export async function listUniversityDocuments(pool, universityId, { type, sort, page, pageSize }) {
  const filters = [
    'd.university_id = ?',
    "d.status = 'ACTIVE'",
    'd.public_revision_id IS NOT NULL',
    "r.visibility = 'PUBLIC'",
    'r.is_hidden = 0',
  ];
  const params = [universityId];
  if (type) {
    filters.push('d.doc_type = ?');
    params.push(type);
  }
  const order = sort === 'title' ? 'd.title ASC, d.id ASC' : 'd.public_updated_at DESC, d.id DESC';
  const [rows] = await pool.query(
    `SELECT d.id, d.title, d.doc_type AS docType, d.public_updated_at AS updatedAt,
            r.revision_number AS revisionNumber, r.char_count AS charCount,
            r.author_badge AS authorBadge, a.nickname AS authorNickname, a.status AS authorStatus
       FROM documents d
       JOIN document_revisions r ON r.id = d.public_revision_id
       JOIN users a ON a.id = r.author_id
      WHERE ${filters.join(' AND ')}
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [...params, pageSize + 1, (page - 1) * pageSize],
  );
  return {
    items: rows.slice(0, pageSize).map((row) => ({
      id: row.id,
      title: row.title,
      type: row.docType,
      updatedAt: row.updatedAt,
      revisionNumber: row.revisionNumber,
      charCount: row.charCount,
      lastEditor: authorOf(row),
    })),
    hasNext: rows.length > pageSize,
  };
}

export async function listRevisions(pool, viewer, documentId, { page, pageSize }) {
  const doc = await loadDocument(pool, documentId);
  if (!doc || (doc.status !== 'ACTIVE' && !viewer?.isAdmin)) throw notFound();
  const visible = visibleRevisionSql(viewer);
  const [rows] = await pool.query(
    `SELECT ${REVISION_COLUMNS}, src.revision_number AS restoredFromNumber
       FROM document_revisions r
       JOIN documents d ON d.id = r.document_id
       JOIN users a ON a.id = r.author_id
       LEFT JOIN document_revisions src ON src.id = r.restored_from_revision_id
      WHERE r.document_id = ? AND ${visible.sql}
      ORDER BY r.revision_number DESC, r.id DESC
      LIMIT ? OFFSET ?`,
    [doc.id, ...visible.params, pageSize + 1, (page - 1) * pageSize],
  );
  if (page === 1 && rows.length === 0) throw notFound();
  return {
    document: {
      id: doc.id,
      title: doc.title,
      type: doc.docType,
      publicRevisionId: doc.publicRevisionId,
      university: toUniversity(doc, 'u_'),
      viewer: viewerCapabilities(viewer, doc, Boolean(doc.publicRevisionId)),
    },
    items: rows.slice(0, pageSize).map((row) => ({
      ...toRevision(row, { includeMarkdown: false, viewer }),
      isCurrent: row.id === doc.publicRevisionId,
      restoredFromNumber: row.restoredFromNumber ?? null,
    })),
    hasNext: rows.length > pageSize,
  };
}

export async function getRevision(pool, viewer, documentId, revisionId) {
  const doc = await loadDocument(pool, documentId);
  if (!doc || (doc.status !== 'ACTIVE' && !viewer?.isAdmin)) throw notFound();
  const row = await loadRevision(pool, doc.id, revisionId);
  if (!row || !canSeeRevision(viewer, doc, row)) throw notFound();
  const revision = toRevision(row, { viewer });
  revision.attachmentIds = await attachmentIdsOf(pool, row.id);
  revision.isCurrent = row.id === doc.publicRevisionId;
  return {
    document: {
      id: doc.id,
      title: doc.title,
      type: doc.docType,
      publicRevisionId: doc.publicRevisionId,
      university: toUniversity(doc, 'u_'),
      viewer: viewerCapabilities(viewer, doc, Boolean(doc.publicRevisionId)),
    },
    revision,
  };
}

// ---------------------------------------------------------------------------
// 저장

/** 공개 참조를 "숨기지 않은 PUBLIC 버전 중 최신"으로 다시 계산한다(숨김·복구 조치 후). */
export async function recomputePublicRevision(conn, documentId) {
  const [[doc]] = await conn.query('SELECT public_revision_id AS publicRevisionId FROM documents WHERE id = ?', [
    documentId,
  ]);
  const [rows] = await conn.query(
    `SELECT id FROM document_revisions
      WHERE document_id = ? AND visibility = 'PUBLIC' AND is_hidden = 0
      ORDER BY id DESC LIMIT 1`,
    [documentId],
  );
  const next = rows[0]?.id ?? null;
  if (next !== doc.publicRevisionId) {
    await conn.query(
      'UPDATE documents SET public_revision_id = ?, public_updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
      [next, documentId],
    );
  }
  await syncSearchIndex(conn, documentId);
  return { before: doc.publicRevisionId, after: next };
}

async function assertAttachable(conn, viewer, doc, markdown, attachmentIds) {
  const referenced = extractMediaIds(markdown);
  const missing = referenced.filter((id) => !attachmentIds.includes(id));
  const extra = attachmentIds.filter((id) => !referenced.includes(id));
  if (missing.length || extra.length) {
    throw new AppError(422, 'VALIDATION_ERROR', '본문에서 쓰는 이미지와 첨부 목록이 일치하지 않습니다.', {
      fields: { attachmentIds: '본문에서 쓰는 이미지와 첨부 목록이 일치하지 않습니다.' },
      missing,
      extra,
    });
  }
  if (!referenced.length) return;

  const linkedCondition = viewer.isAdmin ? '1 = 1' : "r.is_hidden = 0 AND (r.visibility = 'PUBLIC' OR r.author_id = ?)";
  const [rows] = await conn.query(
    `SELECT m.id, m.uploader_id AS uploaderId, m.is_hidden AS isHidden,
            EXISTS (
              SELECT 1 FROM revision_media rm JOIN document_revisions r ON r.id = rm.revision_id
               WHERE rm.media_id = m.id AND r.document_id = ? AND ${linkedCondition}
            ) AS linkedHere
       FROM media m WHERE m.id IN (?)`,
    [doc.id, ...(viewer.isAdmin ? [] : [viewer.id]), referenced],
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const invalid = referenced.filter((id) => {
    const media = byId.get(id);
    if (!media) return true;
    if (media.linkedHere) return false; // 이 문서의 볼 수 있는 버전에 이미 있던 이미지는 그대로 유지할 수 있다
    return media.uploaderId !== viewer.id || media.isHidden;
  });
  if (invalid.length) {
    throw new AppError(422, 'VALIDATION_ERROR', '사용할 수 없는 이미지가 있습니다. 이미지를 다시 올려 주세요.', {
      fields: { attachmentIds: '사용할 수 없는 이미지가 있습니다. 이미지를 다시 올려 주세요.' },
      invalid,
    });
  }
}

/**
 * 잠근 문서(doc)에 새 버전을 저장한다. 호출 전에 문서를 FOR UPDATE로 잠그고 쓰기 권한을 확인해야 한다.
 */
async function saveRevision(conn, ctx, viewer, doc, input) {
  const { markdown, summary, attachmentIds, baseRevisionId, expectedPublicRevisionId, restoredFromRevisionId = null } =
    input;

  if ((doc.publicRevisionId ?? null) !== (expectedPublicRevisionId ?? null)) {
    throw conflict('REVISION_CONFLICT', { currentPublicRevisionId: doc.publicRevisionId ?? null });
  }

  if (baseRevisionId) {
    const base = await loadRevision(conn, doc.id, baseRevisionId);
    if (!base || !canSeeRevision(viewer, doc, base)) {
      throw new AppError(422, 'VALIDATION_ERROR', '편집 기준 버전을 찾을 수 없습니다.', {
        fields: { baseRevisionId: '편집 기준 버전을 찾을 수 없습니다.' },
      });
    }
  }

  await assertAttachable(conn, viewer, doc, markdown, attachmentIds);

  const filterMatches = [...ctx.profanity.check(markdown), ...ctx.profanity.check(summary ?? '').map((m) => ({ ...m, field: 'summary' }))];
  const visibility = filterMatches.length ? 'AUTHOR_ONLY' : 'PUBLIC';
  const number = doc.latestRevisionNumber + 1;
  const badge = viewer.memberships.get(doc.universityId)?.memberType ?? null;

  const [inserted] = await conn.query(
    `INSERT INTO document_revisions
       (document_id, revision_number, author_id, author_badge, base_revision_id, restored_from_revision_id,
        markdown, summary, visibility, filter_reason_code, char_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      doc.id,
      number,
      viewer.id,
      badge,
      baseRevisionId,
      restoredFromRevisionId,
      markdown,
      summary,
      visibility,
      visibility === 'AUTHOR_ONLY' ? FILTER_REASON_CODE : null,
      [...markdown].length,
    ],
  );
  const revisionId = inserted.insertId;

  if (attachmentIds.length) {
    await conn.query('INSERT INTO revision_media (revision_id, media_id) VALUES ?', [
      attachmentIds.map((mediaId) => [revisionId, mediaId]),
    ]);
    await conn.query(
      'UPDATE media SET first_linked_at = COALESCE(first_linked_at, CURRENT_TIMESTAMP(3)) WHERE id IN (?)',
      [attachmentIds],
    );
  }

  let publicRevisionId = doc.publicRevisionId ?? null;
  if (visibility === 'PUBLIC') {
    publicRevisionId = revisionId;
    await conn.query(
      `UPDATE documents SET public_revision_id = ?, latest_revision_number = ?, public_updated_at = CURRENT_TIMESTAMP(3)
        WHERE id = ?`,
      [revisionId, number, doc.id],
    );
    await syncSearchIndex(conn, doc.id);
  } else {
    await conn.query('UPDATE documents SET latest_revision_number = ? WHERE id = ?', [number, doc.id]);
  }

  return {
    revisionId,
    revisionNumber: number,
    visibility,
    publicRevisionId,
    ...(visibility === 'AUTHOR_ONLY'
      ? { reasonCode: FILTER_REASON_CODE, filterMatches: filterMatches.map(({ line, term, field }) => ({ line, term, field })) }
      : {}),
  };
}

function assertCanWrite(viewer, doc) {
  if (!viewer) throw authRequired();
  if (!isMemberOf(viewer, doc.universityId)) throw writeForbidden();
  if (doc.status !== 'ACTIVE') throw new AppError(403, 'DOCUMENT_LOCKED');
}

async function assertReadable(conn, viewer, doc) {
  if (!doc) throw notFound();
  if (doc.status !== 'ACTIVE' && !viewer?.isAdmin) throw notFound();
  if (doc.publicRevisionId || viewer?.isAdmin) return;
  const pending = await ownPendingRevision(conn, viewer, doc);
  if (!pending) throw notFound();
}

export async function createDocument(ctx, viewer, university, body) {
  if (!viewer) throw authRequired();
  if (!isMemberOf(viewer, university.id)) throw writeForbidden();

  const errors = new FieldErrors();
  const title = normalizeTitle(body?.title);
  const titleError = validateTitle(title);
  if (titleError) errors.add('title', TITLE_ERROR_MESSAGES[titleError]);
  else if (!ctx.profanity.isClean(title)) errors.add('title', '제목에 쓸 수 없는 표현이 있습니다.');
  const type = body?.type ?? 'GENERAL';
  if (!DOC_TYPES.includes(type)) errors.add('type', '문서 종류가 올바르지 않습니다.');
  let input;
  try {
    input = validateRevisionInput({ ...body, baseRevisionId: null, expectedPublicRevisionId: null }, ctx.config);
  } catch (error) {
    if (error.code !== 'VALIDATION_ERROR') throw error;
    for (const [field, message] of Object.entries(error.details.fields)) errors.add(field, message);
  }
  errors.throwIfAny();

  const attempt = () =>
    withTransaction(ctx.pool, async (conn) => {
      const [existingRows] = await conn.query(
        'SELECT id FROM documents WHERE university_id = ? AND slug = ? FOR UPDATE',
        [university.id, title],
      );
      let doc;
      if (existingRows[0]) {
        doc = await loadDocument(conn, existingRows[0].id, { forUpdate: true });
        if (doc.status !== 'ACTIVE') throw new AppError(403, 'DOCUMENT_LOCKED');
        if (doc.publicRevisionId) {
          throw conflict('DOCUMENT_EXISTS', { documentId: doc.id, title: doc.title });
        }
        // 공개본이 없는(필터에 걸린 최초 작성본만 있는) 문서는 새 공개 후보를 받을 수 있다.
      } else {
        const [result] = await conn.query(
          'INSERT INTO documents (university_id, doc_type, slug, title, created_by) VALUES (?, ?, ?, ?, ?)',
          [university.id, type, title, title, viewer.id],
        );
        doc = await loadDocument(conn, result.insertId, { forUpdate: true });
      }
      const saved = await saveRevision(conn, ctx, viewer, doc, input);
      return { documentId: doc.id, title: doc.title, type: doc.docType, ...saved };
    });

  try {
    return await attempt();
  } catch (error) {
    // 같은 제목을 동시에 만들면 한쪽이 고유 키 충돌을 받는다. 다시 시도해 기존 문서 규칙을 따른다.
    if (isDuplicateKey(error, 'uq_documents_university_slug')) return attempt();
    throw error;
  }
}

export async function editDocument(ctx, viewer, documentId, body) {
  if (!viewer) throw authRequired();
  const input = validateRevisionInput(body, ctx.config);
  return withTransaction(ctx.pool, async (conn) => {
    const doc = await loadDocument(conn, documentId, { forUpdate: true });
    await assertReadable(conn, viewer, doc);
    assertCanWrite(viewer, doc);
    return saveRevision(conn, ctx, viewer, doc, input);
  });
}

export async function restoreRevision(ctx, viewer, documentId, body) {
  if (!viewer) throw authRequired();
  const errors = new FieldErrors();
  if (!isPositiveInt(body?.revisionId)) errors.add('revisionId', '복원할 버전을 지정해 주세요.');
  const expected = body?.expectedPublicRevisionId;
  if (expected === undefined || (expected !== null && !isPositiveInt(expected))) {
    errors.add('expectedPublicRevisionId', 'expectedPublicRevisionId 값이 필요합니다(공개본이 없으면 null).');
  }
  errors.throwIfAny();

  return withTransaction(ctx.pool, async (conn) => {
    const doc = await loadDocument(conn, documentId, { forUpdate: true });
    await assertReadable(conn, viewer, doc);
    assertCanWrite(viewer, doc);
    const target = await loadRevision(conn, doc.id, body.revisionId);
    if (!target || !canSeeRevision(viewer, doc, target)) throw notFound('복원할 버전을 찾을 수 없습니다.');
    const summary =
      typeof body.summary === 'string' && body.summary.trim()
        ? body.summary.trim().slice(0, LIMITS.SUMMARY_MAX)
        : `r${target.number} 버전으로 되돌림`;
    return saveRevision(conn, ctx, viewer, doc, {
      markdown: target.markdown,
      summary,
      attachmentIds: extractMediaIds(target.markdown),
      baseRevisionId: doc.publicRevisionId ?? null,
      expectedPublicRevisionId: expected,
      restoredFromRevisionId: target.id,
    });
  });
}
