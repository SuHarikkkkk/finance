import pg from 'pg';

const { Pool, types } = pg;

// date → строка 'ГГГГ-ММ-ДД' (без сдвигов часовых поясов); bigint → number.
// numeric намеренно остаётся строкой.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(20, (v) => Number(v));

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

export async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
