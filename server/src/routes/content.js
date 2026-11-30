// 이미지·신고·학생 인증 API
import { Router } from 'express';
import { forbidden, notFound } from '../errors.js';
import { idParam } from '../http.js';
import { limiter, requireLogin, singleUpload } from '../middleware.js';
import { isVerified } from '../services/viewer.js';
import { readMediaData, resolveMediaAccess, storeMedia } from '../services/media.js';
import { submitReport } from '../services/reports.js';
import {
  cancelVerification,
  listMyVerifications,
  readEvidence,
  submitVerification,
} from '../services/verifications.js';

export function contentRoutes(ctx) {
  const router = Router();
  const { pool, config } = ctx;
  const uploadLimiter = limiter(ctx, { name: 'upload', windowMs: 10 * 60 * 1000, limit: 40 });
  const reportLimiter = limiter(ctx, { name: 'report', windowMs: 60 * 60 * 1000, limit: 30 });
  const verifyLimiter = limiter(ctx, { name: 'verify', windowMs: 60 * 60 * 1000, limit: 10 });

  router.post('/media', requireLogin, uploadLimiter, singleUpload('file', config.media.maxUploadBytes), async (req, res) => {
    if (!isVerified(req.viewer)) throw forbidden('VERIFIED_MEMBER_REQUIRED');
    if (!req.file?.buffer?.length) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: '이미지 파일을 올려 주세요.', details: { fields: { file: '이미지 파일을 올려 주세요.' } } } });
    }
    const processed = await ctx.imageProcessor.process(req.file.buffer);
    const id = await storeMedia(pool, req.viewer.id, processed);
    return res.status(201).json({
      id,
      url: `/api/media/${id}`,
      mime: processed.mime,
      width: processed.width,
      height: processed.height,
      byteSize: processed.byteSize,
    });
  });

  router.get('/media/:id', async (req, res) => {
    const access = await resolveMediaAccess(pool, req.viewer, idParam(req.params.id));
    if (!access) throw notFound();
    const etag = `"${access.media.sha256}"`;
    res.set({
      'Cache-Control': `${access.scope === 'public' ? 'public' : 'private'}, no-cache`,
      ETag: etag,
      'Content-Type': access.media.mime,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (req.get('if-none-match') === etag) return res.status(304).end();
    const data = await readMediaData(pool, access.media.id);
    if (!data) throw notFound();
    return res.end(data);
  });

  router.post('/reports', requireLogin, reportLimiter, async (req, res) => {
    const result = await submitReport(ctx, req.viewer, req.body);
    res.status(result.duplicate ? 200 : 201).json(result);
  });

  router.post(
    '/verifications',
    requireLogin,
    verifyLimiter,
    singleUpload('evidence', config.evidence.maxBytes),
    async (req, res) => {
      const result = await submitVerification(ctx, req.viewer, req.body, req.file);
      res.status(201).json(result);
    },
  );

  router.get('/verifications/me', requireLogin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ items: await listMyVerifications(pool, req.viewer) });
  });

  router.get('/verifications/:id/evidence', requireLogin, async (req, res) => {
    const evidence = await readEvidence(ctx, req.viewer, idParam(req.params.id));
    res.set({
      'Content-Type': evidence.mime,
      'Cache-Control': 'no-store',
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    res.end(evidence.data);
  });

  router.post('/verifications/:id/cancel', requireLogin, async (req, res) => {
    res.json(await cancelVerification(ctx, req.viewer, idParam(req.params.id)));
  });

  return router;
}
