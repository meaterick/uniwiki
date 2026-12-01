import express from 'express';
import { createPool } from './db.js';
import { notFound } from './errors.js';
import { createLoggers } from './logger.js';
import { accessLog, errorHandler, originCheck, securityHeaders, viewerLoader } from './middleware.js';
import { authRoutes } from './routes/auth.js';
import { wikiRoutes } from './routes/wiki.js';
import { contentRoutes } from './routes/content.js';
import { adminRoutes } from './routes/admin.js';
import { spaRoutes } from './spa.js';
import { loadProfanityFilter } from './services/profanity.js';
import { createEvidenceStore } from './services/evidenceStore.js';
import { createImageProcessor } from './services/imageProcessor.js';
import { createGoogleClient } from './services/google.js';
import { createSettingsStore, effectiveGoogleConfig } from './settings.js';
import { setupRoutes } from './routes/setup.js';

/** 서비스 의존성 묶음. 테스트에서는 일부를 바꿔 끼운다(예: Google, 증빙 저장소). */
export function createContext(config, overrides = {}) {
  const settings = overrides.settings ?? createSettingsStore(config.settingsFile);
  return {
    config,
    settings,
    loggers: overrides.loggers ?? createLoggers(config.logs),
    pool: overrides.pool ?? createPool(config.db),
    profanity: overrides.profanity ?? loadProfanityFilter(config.profanityListPath),
    evidenceStore:
      overrides.evidenceStore ??
      createEvidenceStore({ dir: config.evidence.dir, key: config.evidence.key, allowDevKey: !config.isProduction }),
    imageProcessor: overrides.imageProcessor ?? createImageProcessor(config.media),
    google: overrides.google ?? createGoogleClient(() => effectiveGoogleConfig(config, settings)),
  };
}

export function createApp(ctx) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', ctx.config.trustProxy);
  app.use(securityHeaders(ctx.config));
  app.use(accessLog(ctx.loggers.access));

  const api = express.Router();
  api.get('/health', async (req, res) => {
    await ctx.pool.query('SELECT 1');
    res.set('Cache-Control', 'no-store').json({ status: 'ok' });
  });
  api.use(express.json({ limit: '1mb' }));
  api.use(originCheck(ctx.config));
  api.use(viewerLoader(ctx));
  api.use(authRoutes(ctx));
  api.use(wikiRoutes(ctx));
  api.use(contentRoutes(ctx));
  api.use(adminRoutes(ctx));
  api.use(setupRoutes(ctx));
  api.use((req, res, next) => next(notFound('API를 찾을 수 없습니다.')));
  app.use('/api', api);

  app.use(spaRoutes(ctx));
  app.use(errorHandler(ctx));
  return app;
}
