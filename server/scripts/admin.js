#!/usr/bin/env node
// 운영자 권한 부여·회수. 먼저 해당 계정으로 Google 가입을 마쳐야 한다.
// 사용법: npm run admin:grant -- someone@gmail.com
//        npm run admin:revoke -- someone@gmail.com
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db.js';

const [command, email] = process.argv.slice(2);
if (!['grant', 'revoke'].includes(command) || !email) {
  console.error('사용법: node scripts/admin.js grant|revoke <이메일>');
  process.exit(1);
}
const config = loadConfig();
const pool = createPool(config.db);
try {
  const role = command === 'grant' ? 'ADMIN' : 'USER';
  const [rows] = await pool.query("SELECT id, nickname FROM users WHERE normalized_email = ? AND status = 'ACTIVE'", [
    email.trim().toLowerCase(),
  ]);
  if (!rows[0]) {
    console.error('해당 이메일로 가입한 회원이 없습니다. 먼저 사이트에서 Google로 가입하세요.');
    process.exitCode = 1;
  } else {
    await pool.query('UPDATE users SET role = ? WHERE id = ?', [role, rows[0].id]);
    await pool.query(
      'INSERT INTO audit_events (actor_id, event_type, target_type, target_id, metadata) VALUES (NULL, ?, ?, ?, ?)',
      [command === 'grant' ? 'ADMIN_GRANTED' : 'ADMIN_REVOKED', 'user', rows[0].id, JSON.stringify({ via: 'cli' })],
    );
    console.log(`${rows[0].nickname}(#${rows[0].id}) → ${role}`);
  }
} finally {
  await pool.end();
}
