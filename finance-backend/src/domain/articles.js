import { HttpError } from '../errors.js';

export async function systemArticleId(db, systemCode) {
  const { rows } = await db.query(
    `SELECT article_id FROM article WHERE system_code = $1 AND NOT is_archived LIMIT 1`,
    [systemCode],
  );
  if (!rows.length) {
    throw new HttpError(500, `Системная статья «${systemCode}» не найдена: примените миграции из db/migrations`);
  }
  return rows[0].article_id;
}