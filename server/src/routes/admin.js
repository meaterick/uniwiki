// 운영자 API (가입 심사·증빙 삭제 현황·신고 검토·운영 조치)
import fs from 'node:fs';
import { Router } from 'express';
import { idParam, oneOf, pageResponse, parsePage } from '../http.js';
import { requireAdmin } from '../middleware.js';
import {
  decideVerification,
  getVerificationForAdmin,
  listEvidenceDeletions,
  listVerificationsForAdmin,
  readEvidence,
  retryEvidenceDeletion,
} from '../services/verifications.js';
import { applyModerationAction, getReviewCase, listReviewCases } from '../services/moderation.js';

export function adminRoutes(ctx) {
  const router = Router();
  const { pool } = ctx;
  router.use('/admin', requireAdmin, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/admin/summary', async (req, res) => {
    const [[row]] = await pool.query(
      `SELECT
         (SELECT COUNT(*) FROM verification_requests WHERE status = 'PENDING') AS pendingVerifications,
         (SELECT COUNT(*) FROM review_cases WHERE status = 'OPEN') AS openReviews,
         (SELECT COUNT(*) FROM review_cases WHERE status = 'OPEN' AND is_urgent = 1) AS urgentReviews,
         (SELECT COUNT(*) FROM evidence_deletions WHERE status = 'FAILED') AS failedEvidenceDeletions,
         (SELECT COUNT(*) FROM evidence_deletions WHERE status = 'PENDING') AS pendingEvidenceDeletions`,
    );
    let release = null;
    try {
      release = JSON.parse(fs.readFileSync(ctx.config.releaseFile, 'utf8'));
    } catch {
      release = null;
    }
    res.json({ ...Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value)])), release });
  });

  router.get('/admin/verifications', async (req, res) => {
    const paging = parsePage(req.query);
    const status = oneOf(req.query.status, ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'], 'PENDING');
    res.json(pageResponse(paging, await listVerificationsForAdmin(pool, { status, ...paging })));
  });

  router.get('/admin/verifications/:id', async (req, res) => {
    res.json(await getVerificationForAdmin(pool, idParam(req.params.id)));
  });

  router.get('/admin/verifications/:id/evidence', async (req, res) => {
    const evidence = await readEvidence(ctx, req.viewer, idParam(req.params.id));
    res.set({
      'Content-Type': evidence.mime,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    res.end(evidence.data);
  });

  router.post('/admin/verifications/:id/decisions', async (req, res) => {
    res.json(await decideVerification(ctx, req.viewer, idParam(req.params.id), req.body));
  });

  router.get('/admin/evidence-deletions', async (req, res) => {
    const paging = parsePage(req.query);
    const status = oneOf(req.query.status, ['PENDING', 'FAILED', 'DELETED'], 'FAILED');
    res.json(pageResponse(paging, await listEvidenceDeletions(pool, { status, ...paging })));
  });

  router.post('/admin/evidence-deletions/:id/retry', async (req, res) => {
    res.json(await retryEvidenceDeletion(ctx, req.viewer, idParam(req.params.id)));
  });

  router.get('/admin/reviews', async (req, res) => {
    const paging = parsePage(req.query);
    const status = oneOf(req.query.status, ['OPEN', 'RESOLVED', 'DISMISSED'], 'OPEN');
    res.json(pageResponse(paging, await listReviewCases(pool, { status, ...paging })));
  });

  router.get('/admin/reviews/:id', async (req, res) => {
    res.json(await getReviewCase(pool, idParam(req.params.id)));
  });

  router.post('/admin/moderation-actions', async (req, res) => {
    res.status(201).json(await applyModerationAction(ctx, req.viewer, req.body));
  });

  return router;
}
