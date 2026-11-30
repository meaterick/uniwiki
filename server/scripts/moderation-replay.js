#!/usr/bin/env node
// 장애 복구용: 복구 지점(백업 시각) 이후에 있었던 운영 조치(숨김·해제·검토 종료)를 감사 로그에서 찾아
// 복원한 DB에 다시 적용한다. 공개를 재개하기 전에 실행한다(명세 12절 '복구').
//
// 사용법(목록만):  node scripts/moderation-replay.js --since 2026-11-30T03:30:00+09:00 --log /var/log/uniwiki/audit.log --log audit.log-20261130.gz
// 실제 적용:      ... --apply --actor <운영자 회원 ID>
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.js';
import { createContext } from '../src/app.js';
import { applyModerationAction } from '../src/services/moderation.js';
import { loadViewer } from '../src/services/viewer.js';

const { values } = parseArgs({
  options: {
    since: { type: 'string' },
    log: { type: 'string', multiple: true },
    apply: { type: 'boolean', default: false },
    actor: { type: 'string' },
  },
});
if (!values.since || !values.log?.length) {
  console.error('사용법: --since <ISO 시각> --log <감사 로그 파일>... [--apply --actor <운영자 ID>]');
  process.exit(1);
}
const since = new Date(values.since);
if (Number.isNaN(since.getTime())) {
  console.error('--since 시각 형식이 올바르지 않습니다.');
  process.exit(1);
}

const actions = [];
for (const file of values.log) {
  const raw = fs.readFileSync(file);
  const text = file.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type !== 'MODERATION_ACTION' || new Date(entry.time) < since) continue;
    actions.push({ time: entry.time, originalId: entry.targetId, actorId: entry.actorId, ...entry.metadata });
  }
}
actions.sort((a, b) => new Date(a.time) - new Date(b.time) || a.originalId - b.originalId);

console.log(`${since.toISOString()} 이후 운영 조치 ${actions.length}건`);
for (const a of actions) {
  console.log(`- ${a.time} #${a.originalId} ${a.actionType} 문서=${a.documentId ?? '-'} 버전=${a.revisionId ?? '-'} 이미지=${a.mediaId ?? '-'} 검토=${a.reviewCaseId ?? '-'}`);
}
if (!values.apply) {
  console.log('\n목록만 출력했습니다. 적용하려면 --apply --actor <운영자 ID>를 붙이세요.');
  process.exit(0);
}

const config = loadConfig();
const ctx = createContext(config);
try {
  const admin = await loadViewer(ctx.pool, Number(values.actor));
  if (!admin?.isAdmin) throw new Error('--actor는 운영자 회원 ID여야 합니다.');
  let failed = 0;
  for (const a of actions) {
    try {
      await applyModerationAction(ctx, admin, {
        actionType: a.actionType,
        documentId: a.documentId ?? undefined,
        revisionId: a.revisionId ?? undefined,
        mediaId: a.mediaId ?? undefined,
        reviewCaseId: a.reviewCaseId ?? undefined,
        reason: `장애 복구 후 재적용(원 조치 #${a.originalId}, ${a.time})`,
      });
      console.log(`적용: #${a.originalId} ${a.actionType}`);
    } catch (error) {
      failed++;
      console.log(`건너뜀: #${a.originalId} ${a.actionType} — ${error.code ?? ''} ${error.message}`);
    }
  }
  console.log(`\n완료: 적용 ${actions.length - failed}건, 건너뜀 ${failed}건(복구 지점 뒤에 생긴 대상이거나 이미 종료된 검토 건).`);
} finally {
  await ctx.pool.end();
}
