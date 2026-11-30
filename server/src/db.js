import mysql from 'mysql2/promise';

/** DB_SSL=require(암호화만) 또는 DB_SSL_CA=CA 파일(인증서 검증). 같은 서버의 소켓 연결이면 필요 없다. */
export function sslOptions(dbConfig) {
  if (dbConfig.sslCa) return { ca: dbConfig.sslCa, rejectUnauthorized: true };
  if (dbConfig.ssl) return { rejectUnauthorized: false };
  return undefined;
}

export function createPool(dbConfig) {
  const pool = mysql.createPool({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    socketPath: dbConfig.socketPath,
    ssl: sslOptions(dbConfig),
    connectionLimit: dbConfig.connectionLimit,
    waitForConnections: true,
    queueLimit: 100,
    charset: 'utf8mb4_0900_ai_ci',
    timezone: 'Z',
    supportBigNumbers: true,
    bigNumberStrings: false,
    decimalNumbers: true,
    enableKeepAlive: true,
  });
  // 집계·중복 판정이 커밋된 최신 값을 보도록 READ COMMITTED를 쓰고, 경쟁 구간은 행 잠금으로 직렬화한다.
  pool.pool.on('connection', (connection) => {
    connection.query("SET SESSION transaction_isolation = 'READ-COMMITTED', SESSION time_zone = '+00:00'", (error) => {
      if (error) connection.destroy();
    });
  });
  return pool;
}

const RETRYABLE = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

/**
 * fn(conn)을 한 트랜잭션에서 실행한다. 교착 상태면 최대 3번 다시 시도한다.
 * fn 안에서 던진 오류는 롤백 후 그대로 다시 던진다.
 */
export async function withTransaction(pool, fn, { retries = 3 } = {}) {
  for (let attempt = 1; ; attempt++) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (error) {
      try {
        await conn.rollback();
      } catch {
        // 연결이 끊긴 경우 롤백 실패는 무시한다(서버가 자동 롤백).
      }
      if (RETRYABLE.has(error?.code) && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 20 * attempt + Math.random() * 30));
        continue;
      }
      throw error;
    } finally {
      conn.release();
    }
  }
}

export async function one(conn, sql, params) {
  const [rows] = await conn.query(sql, params);
  return rows[0] ?? null;
}

export async function all(conn, sql, params) {
  const [rows] = await conn.query(sql, params);
  return rows;
}

export async function run(conn, sql, params) {
  const [result] = await conn.query(sql, params);
  return result;
}
