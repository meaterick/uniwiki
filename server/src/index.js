import { loadConfig } from './config.js';
import { createApp, createContext } from './app.js';
import { startJobs } from './jobs.js';

const config = loadConfig();
const ctx = createContext(config);
const app = createApp(ctx);

const server = app.listen(config.port, config.host, () => {
  ctx.loggers.app.info(
    { port: config.port, host: config.host, env: config.nodeEnv, devLogin: config.devLogin, google: ctx.google.configured },
    'UniWiki 서버 시작',
  );
});
// Nginx upstream keepalive보다 길게 둬서 재사용 연결이 먼저 끊겨 502가 나는 일을 막는다.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const stopJobs = config.jobs.enabled ? startJobs(ctx) : () => {};

// logrotate가 로그 파일을 옮긴 뒤 SIGHUP을 보내면 새 파일로 다시 연다.
process.on('SIGHUP', () => ctx.loggers.reopen());

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  ctx.loggers.app.info({ signal }, '종료 중');
  stopJobs();
  server.close();
  setTimeout(() => process.exit(0), 10_000).unref();
  try {
    await ctx.pool.end();
  } finally {
    ctx.loggers.flush();
    process.exit(0);
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
