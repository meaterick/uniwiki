// 주기 작업(서버 프로세스 안에서 실행)
// - 증빙 삭제 재시도(1분), 미심사 증빙 만료(10분), 고아 증빙 파일 정리(1시간)
// - 연결되지 않은 임시 이미지 정리, 만료 세션·로그인 흐름 정리(1시간)
import { cleanupUnlinkedMedia } from './services/media.js';
import {
  expirePendingVerifications,
  processDueEvidenceDeletions,
  sweepOrphanEvidence,
} from './services/verifications.js';

export function jobDefinitions(ctx) {
  const { pool, config } = ctx;
  return [
    { name: 'evidence-deletions', everyMs: 60_000, run: () => processDueEvidenceDeletions(ctx) },
    { name: 'verification-expiry', everyMs: 10 * 60_000, run: () => expirePendingVerifications(ctx) },
    { name: 'evidence-orphans', everyMs: 60 * 60_000, run: () => sweepOrphanEvidence(ctx) },
    { name: 'media-cleanup', everyMs: 60 * 60_000, run: () => cleanupUnlinkedMedia(pool, config.media.unlinkedRetentionHours) },
    {
      name: 'session-cleanup',
      everyMs: 60 * 60_000,
      run: async () => {
        await pool.query('DELETE FROM sessions WHERE expires_at < CURRENT_TIMESTAMP(3) LIMIT 5000');
        await pool.query('DELETE FROM oauth_flows WHERE expires_at < CURRENT_TIMESTAMP(3) LIMIT 5000');
        await pool.query('DELETE FROM signup_tickets WHERE expires_at < CURRENT_TIMESTAMP(3) LIMIT 5000');
      },
    },
  ];
}

export function startJobs(ctx) {
  const timers = [];
  for (const job of jobDefinitions(ctx)) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        await job.run();
      } catch (error) {
        ctx.loggers.app.error({ err: error, job: job.name }, '주기 작업 실패');
      } finally {
        running = false;
      }
    };
    timers.push(setTimeout(tick, 5_000 + Math.random() * 5_000).unref());
    timers.push(setInterval(tick, job.everyMs).unref());
  }
  return () => timers.forEach((timer) => clearInterval(timer));
}
