import { HttpError } from '../errors.js';

<<<<<<< HEAD
export async function systemArticleId(db, systemCode) {
  const { rows } = await db.query(
    `SELECT article_id FROM article WHERE system_code = $1 AND NOT is_archived LIMIT 1`,
    [systemCode],
  );
  if (!rows.length) {
    throw new HttpError(500, `Не найдена системная статья с кодом «${systemCode}»`);
  }
  return rows[0].article_id;
}
=======
export async function systemArticleId(client, code) {
  const { rows } = await client.query('SELECT article_id FROM article WHERE system_code = $1', [code]);
  if (!rows.length) {
    throw new HttpError(500, `Системная статья «${code}» не найдена: примените миграции из db/migrations`);
  }
  return rows[0].article_id;
}
>>>>>>> 2d39aff (сделаны текущие задачи и подключена БД)
