#!/usr/bin/env node
// 대학 목록을 seeds/universities.json(또는 인자로 준 파일)에서 읽어 넣거나 고친다(주소 코드 기준).
// 주소 코드(slug)는 한글도 되고(예: "서울대" → /u/서울대), 비워 두면 shortName(없으면 name)으로 만든다.
// 사용법: npm run seed            /  npm run seed -- ./my-universities.json
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, SERVER_ROOT } from '../src/config.js';
import { createPool } from '../src/db.js';
import { upsertUniversities } from '../src/services/universities.js';

const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(SERVER_ROOT, 'seeds', 'universities.json');
const items = JSON.parse(await fs.readFile(file, 'utf8'));
const config = loadConfig();
const pool = createPool(config.db);
try {
  for (const { slug, name, generated } of await upsertUniversities(pool, items)) {
    console.log(`대학 반영: ${name} → /u/${slug}${generated ? ' (주소 코드 자동 생성)' : ''}`);
  }
} finally {
  await pool.end();
}
