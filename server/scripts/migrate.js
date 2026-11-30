#!/usr/bin/env node
// 사용법: npm run migrate            (대기 중인 마이그레이션 적용)
//        npm run migrate -- --dry-run (적용할 목록만 출력)
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/migrate.js';

const dryRun = process.argv.includes('--dry-run');
const config = loadConfig();
try {
  const applied = await migrate(config.db, { dryRun });
  if (applied.length && !dryRun) console.log(`완료: ${applied.length}개 적용`);
} catch (error) {
  console.error('마이그레이션 실패:', error.message);
  console.error('후속 배포를 중단하고, 적용 전 백업으로 복원할지 판단하세요 (docs/server-setup.md 참고).');
  process.exitCode = 1;
}
