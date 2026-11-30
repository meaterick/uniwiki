// 로그는 세 종류로 나눠 파일(LOG_DIR)에 JSON 한 줄씩 쓴다. logrotate가 회전·압축하고,
// deploy/scripts/ship-logs.sh가 외부 저장소(OCI Object Storage)로 옮긴다.
//   app.log    : 애플리케이션 정보·오류
//   access.log : 요청 기록(경로·상태·시간·사용자 ID). 쿼리 문자열과 요청 본문은 남기지 않는다.
//   audit.log  : 감사 이벤트(DB audit_events와 같은 내용)
// 비밀번호·토큰·쿠키·증빙 원본·요청 본문은 기록하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';

const REDACT = {
  paths: [
    'req.headers.cookie',
    'req.headers.authorization',
    'headers.cookie',
    'headers.authorization',
    '*.password',
    '*.token',
    '*.markdown',
    '*.body',
  ],
  censor: '[redacted]',
};

function destination(dir, file) {
  if (!dir) return pino.destination({ fd: 1, sync: false });
  fs.mkdirSync(dir, { recursive: true });
  // logrotate의 copytruncate 없이도 회전되도록 append 모드로 열고, SIGHUP 때 다시 연다.
  return pino.destination({ dest: path.join(dir, file), mkdir: true, sync: false });
}

export function createLoggers(logConfig) {
  const level = logConfig.level;
  const streams = {
    app: destination(logConfig.dir, 'app.log'),
    access: destination(logConfig.dir, 'access.log'),
    audit: destination(logConfig.dir, 'audit.log'),
  };
  const base = { redact: REDACT, timestamp: pino.stdTimeFunctions.isoTime, base: undefined };
  const loggers = {
    app: pino({ ...base, level }, streams.app),
    access: pino({ ...base, level: level === 'silent' ? 'silent' : 'info' }, streams.access).child({ log: 'access' }),
    audit: pino({ ...base, level: level === 'silent' ? 'silent' : 'info' }, streams.audit).child({ log: 'audit' }),
    reopen() {
      for (const stream of Object.values(streams)) stream.reopen?.();
    },
    flush() {
      for (const stream of Object.values(streams)) stream.flushSync?.();
    },
  };
  return loggers;
}
