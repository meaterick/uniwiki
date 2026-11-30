// 대학·문서·이력·검색 API
import { Router } from 'express';
import { DOC_TYPES } from '@uniwiki/shared';
import { notFound } from '../errors.js';
import { idParam, oneOf, pageResponse, parsePage } from '../http.js';
import { limiter, requireLogin } from '../middleware.js';
import {
  createDocument,
  editDocument,
  findDocumentIdByTitle,
  findUniversity,
  getDocumentView,
  getRevision,
  listRevisions,
  listUniversityDocuments,
  restoreRevision,
  toUniversity,
} from '../services/documents.js';
import { searchDocuments } from '../services/search.js';

export function wikiRoutes(ctx) {
  const router = Router();
  const { pool } = ctx;
  const writeLimiter = limiter(ctx, { name: 'write', windowMs: 60 * 1000, limit: 20 });
  const searchLimiter = limiter(ctx, { name: 'search', windowMs: 60 * 1000, limit: 60 });

  const noStoreForViewer = (req, res) => {
    // 로그인 사용자 응답(작성자 전용 버전 포함 가능)은 공유 캐시에 남기지 않는다.
    res.set('Cache-Control', req.viewer ? 'private, no-store' : 'no-cache');
  };

  router.get('/universities', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT u.*,
              (SELECT COUNT(*) FROM documents d
                WHERE d.university_id = u.id AND d.status = 'ACTIVE' AND d.public_revision_id IS NOT NULL) AS documentCount
         FROM universities u WHERE u.is_active = 1
        ORDER BY u.sort_order ASC, u.name ASC, u.id ASC`,
    );
    res.json({ items: rows.map((row) => ({ ...toUniversity(row), documentCount: Number(row.documentCount) })) });
  });

  async function universityOr404(ref) {
    const university = await findUniversity(pool, ref);
    if (!university) throw notFound('대학을 찾을 수 없습니다.');
    return university;
  }

  router.get('/universities/:university', async (req, res) => {
    const university = await universityOr404(req.params.university);
    const [[counts]] = await pool.query(
      `SELECT SUM(doc_type = 'GENERAL') AS general, SUM(doc_type = 'PROFESSOR') AS professor
         FROM documents WHERE university_id = ? AND status = 'ACTIVE' AND public_revision_id IS NOT NULL`,
      [university.id],
    );
    noStoreForViewer(req, res);
    res.json({
      ...toUniversity(university),
      counts: { general: Number(counts.general ?? 0), professor: Number(counts.professor ?? 0) },
      viewer: {
        isMember: Boolean(req.viewer?.memberships.has(university.id)),
        memberType: req.viewer?.memberships.get(university.id)?.memberType ?? null,
      },
    });
  });

  router.get('/universities/:university/documents', async (req, res) => {
    const university = await universityOr404(req.params.university);
    const paging = parsePage(req.query);
    const type = oneOf(req.query.type, DOC_TYPES);
    const sort = oneOf(req.query.sort, ['recent', 'title'], 'recent');
    const result = await listUniversityDocuments(pool, university.id, { type, sort, ...paging });
    res.json(pageResponse(paging, result));
  });

  router.post('/universities/:university/documents', requireLogin, writeLimiter, async (req, res) => {
    const university = await universityOr404(req.params.university);
    const result = await createDocument(ctx, req.viewer, university, req.body);
    res.status(201).json(result);
  });

  router.get('/universities/:university/documents/by-title/:title', async (req, res) => {
    const university = await universityOr404(req.params.university);
    const documentId = await findDocumentIdByTitle(pool, university.id, req.params.title);
    if (!documentId) throw notFound('문서가 없습니다.');
    noStoreForViewer(req, res);
    res.json(await getDocumentView(pool, req.viewer, documentId));
  });

  router.get('/documents/:id', async (req, res) => {
    noStoreForViewer(req, res);
    res.json(await getDocumentView(pool, req.viewer, idParam(req.params.id)));
  });

  router.patch('/documents/:id', requireLogin, writeLimiter, async (req, res) => {
    res.json(await editDocument(ctx, req.viewer, idParam(req.params.id), req.body));
  });

  router.get('/documents/:id/revisions', async (req, res) => {
    const paging = parsePage(req.query);
    noStoreForViewer(req, res);
    res.json(pageResponse(paging, await listRevisions(pool, req.viewer, idParam(req.params.id), paging)));
  });

  router.get('/documents/:id/revisions/:revisionId', async (req, res) => {
    noStoreForViewer(req, res);
    res.json(await getRevision(pool, req.viewer, idParam(req.params.id), idParam(req.params.revisionId)));
  });

  router.post('/documents/:id/restore', requireLogin, writeLimiter, async (req, res) => {
    res.json(await restoreRevision(ctx, req.viewer, idParam(req.params.id), req.body));
  });

  router.get('/search', searchLimiter, async (req, res) => {
    const paging = parsePage(req.query);
    let universityId = null;
    if (req.query.university) universityId = (await universityOr404(String(req.query.university))).id;
    const docType = oneOf(req.query.type, DOC_TYPES);
    const result = await searchDocuments(pool, { q: req.query.q, universityId, docType, ...paging });
    res.set('Cache-Control', 'no-cache');
    res.json(pageResponse(paging, { items: result.items, hasNext: result.hasNext, query: String(req.query.q ?? '') }));
  });

  return router;
}
