// 아주 단순한 마이그레이션 실행기: migrations/NNNN_이름.sql 을 번호 순서로 한 번씩 적용한다.
// MySQL의 DDL은 트랜잭션으로 되돌릴 수 없으므로, 운영 적용 전에는 반드시 검증 환경에 먼저 적용하고
// 백업(복구 지점)을 확인한다. 자세한 절차는 docs/server-setup.md 참고.
import fs from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { SERVER_ROOT } from './config.js';
import { sslOptions } from './db.js';

export const MIGRATIONS_DIR = path.join(SERVER_ROOT, 'migrations');

export async function listMigrations(dir = MIGRATIONS_DIR) {
  const files = (await fs.readdir(dir)).filter((file) => /^\d{4}_.+\.sql$/.test(file)).sort();
  return files.map((file) => ({ version: file.slice(0, 4), file, fullPath: path.join(dir, file) }));
}

async function connect(dbConfig) {
  return mysql.createConnection({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    socketPath: dbConfig.socketPath,
    ssl: sslOptions(dbConfig),
    multipleStatements: true,
    charset: 'utf8mb4_0900_ai_ci',
    timezone: 'Z',
  });
}

export async function migrate(dbConfig, { log = console.log, dryRun = false } = {}) {
  const conn = await connect(dbConfig);
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version CHAR(4) NOT NULL PRIMARY KEY,
      file VARCHAR(200) NOT NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
    const [rows] = await conn.query('SELECT version FROM schema_migrations');
    const applied = new Set(rows.map((row) => row.version));
    const pending = (await listMigrations()).filter((m) => !applied.has(m.version));
    if (!pending.length) {
      log('적용할 마이그레이션이 없습니다.');
      return [];
    }
    for (const migration of pending) {
      log(`${dryRun ? '[dry-run] ' : ''}적용: ${migration.file}`);
      if (dryRun) continue;
      const sql = await fs.readFile(migration.fullPath, 'utf8');
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (version, file) VALUES (?, ?)', [
        migration.version,
        migration.file,
      ]);
    }
    return pending.map((m) => m.file);
  } finally {
    await conn.end();
  }
}

/** 테스트용: 데이터베이스의 모든 테이블을 지우고 처음부터 마이그레이션한다. */
export async function resetDatabase(dbConfig) {
  const conn = await connect(dbConfig);
  try {
    const [tables] = await conn.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()',
    );
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { name } of tables) await conn.query(`DROP TABLE IF EXISTS \`${name}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    await conn.end();
  }
  await migrate(dbConfig, { log: () => {} });
}
