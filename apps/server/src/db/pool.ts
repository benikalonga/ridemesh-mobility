import mariadb from 'mariadb';
import type { PoolConnection } from 'mariadb';
import { config } from '../config';

export const pool = mariadb.createPool({
  host: config.DB_HOST,
  port: config.DB_PORT,
  user: config.DB_USER,
  password: config.DB_PASSWORD,
  database: config.DB_NAME,
  connectionLimit: config.DB_POOL_SIZE,
  bigIntAsNumber: true,
  insertIdAsNumber: true,
  decimalAsNumber: false,
  dateStrings: true,
  timezone: 'Z',
});

export type Conn = PoolConnection;

/** Run fn inside a transaction, committing on success and rolling back on error. */
export async function withTx<T>(fn: (conn: Conn) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export function parseJson<T = unknown>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
