import helmet from 'helmet';
import multer from 'multer';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { AppError, authRequired } from './errors.js';
import { resolveSession } from './services/sessions.js';
import { loadViewer } from './services/viewer.js';

export function securityHeaders(config) {
  // 인증서를 받기 전(HTTP로만 열리는 동안)에는 https 강제 규칙을 보내지 않는다. 보내면 화면 파일이 https로 바뀌어 깨진다.
  const https = config.siteOrigin.startsWith('https://');
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameSrc: ['https://www.youtube-nocookie.com', 'blob:'],
        mediaSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(config.isProduction && https ? { upgradeInsecureRequests: [] } : { upgradeInsecureRequests: null }),
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: config.isProduction && https ? { maxAge: 31536000, includeSubDomains: false } : false,
  });
}

/** 접근 로그: 경로(쿼리 문자열 제외)·상태·소요 시간·사용자 ID. 요청 본문은 남기지 않는다. */
export function accessLog(logger) {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      logger.info({
        method: req.method,
        path: req.originalUrl.split('?')[0].slice(0, 300),
        status: res.statusCode,
        ms: Number((process.hrtime.bigint() - started) / 1_000_000n),
        userId: req.viewer?.id ?? null,
        ip: req.ip,
        ua: req.get('user-agent')?.slice(0, 200) ?? null,
      });
    });
    next();
  };
}

/** 상태를 바꾸는 요청은 같은 사이트에서 온 것만 받는다(SameSite=Lax 쿠키와 함께 CSRF 방지). */
export function originCheck(config) {
  const allowed = new Set([config.siteOrigin]);
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
      if (!allowed.has(origin)) return next(new AppError(403, 'BAD_ORIGIN'));
      return next();
    }
    if (req.get('sec-fetch-site') === 'cross-site') return next(new AppError(403, 'BAD_ORIGIN'));
    return next();
  };
}

export function viewerLoader(ctx) {
  return async (req, res, next) => {
    const session = await resolveSession(ctx.pool, ctx.config, req, res);
    req.session = session;
    req.viewer = session ? await loadViewer(ctx.pool, session.userId) : null;
    next();
  };
}

export function requireLogin(req, res, next) {
  if (!req.viewer) return next(authRequired());
  return next();
}

export function requireAdmin(req, res, next) {
  if (!req.viewer) return next(authRequired());
  if (!req.viewer.isAdmin) return next(new AppError(403, 'ADMIN_REQUIRED'));
  return next();
}

export function limiter(ctx, { windowMs, limit, name }) {
  if (!ctx.config.rateLimitEnabled) return (req, res, next) => next();
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => `${name}:${req.viewer ? `u${req.viewer.id}` : ipKeyGenerator(req.ip ?? '')}`,
    handler: (req, res, next) => next(new AppError(429, 'RATE_LIMITED')),
  });
}

/** multipart 업로드(파일 하나, 메모리). 크기 초과는 413으로 바꾼다. */
export function singleUpload(field, maxBytes) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 10, fieldSize: 10_000 },
  }).single(field);
  return (req, res, next) => {
    upload(req, res, (error) => {
      if (!error) return next();
      if (error.code === 'LIMIT_FILE_SIZE') return next(new AppError(413, 'PAYLOAD_TOO_LARGE'));
      if (error instanceof multer.MulterError) {
        return next(new AppError(422, 'VALIDATION_ERROR', null, { fields: { [field]: '파일 업로드 형식이 올바르지 않습니다.' } }));
      }
      return next(error);
    });
  };
}

export function errorHandler(ctx) {
  // eslint-disable-next-line no-unused-vars
  return (error, req, res, next) => {
    if (error instanceof AppError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      });
    }
    if (error?.type === 'entity.parse.failed') {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'JSON 형식이 올바르지 않습니다.' } });
    }
    if (error?.type === 'entity.too.large') {
      return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: '요청이 너무 큽니다.' } });
    }
    ctx.loggers.app.error({ err: error, path: req.originalUrl.split('?')[0], method: req.method }, '처리하지 못한 오류');
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: '일시적인 오류가 발생했습니다.' } });
  };
}
