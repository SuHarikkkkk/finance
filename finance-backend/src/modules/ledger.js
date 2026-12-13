import { Router } from 'express';
import { pool } from '../db.js';
import { Validator, paramId } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';

// Двойная запись. Проводки создаёт триггер БД при сохранении факта:
//   доход:   Дт счёт        / Кт статья
//   расход:  Дт статья      / Кт счёт
//   перевод: Дт получатель  / Кт отправитель
// Здесь — просмотр проводок, журнал по счёту и проверка целостности.
export const ledgerRouter = Router();

ledgerRouter.get('/operations/:id/entries', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const { rows: ops } = await pool.query('SELECT * FROM operation WHERE operation_id = $1', [id]);
  if (!ops.length) throw new HttpError(404, 'Операция не найдена');
  const { rows: entries } = await pool.query(
    `SELECT e.entry_id, e.side, e.amount,
            e.account_id, ac.account_name, e.article_id, ar.article_name
       FROM entry e
       LEFT JOIN account ac ON ac.account_id = e.account_id
       LEFT JOIN article ar ON ar.article_id = e.article_id
      WHERE e.operation_id = $1
      ORDER BY e.side, e.entry_id`,
    [id],
  );
  res.json({ operation: ops[0], entries });
}));

// Журнал счёта с нарастающим остатком. Для кредитки остаток — это долг.
ledgerRouter.get('/accounts/:id/ledger', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const v = new Validator(req.query);
  const from = v.date('from', { required: false });
  const to = v.date('to', { required: false });
  v.done();

  const { rows: acc } = await pool.query(
    'SELECT account_id, account_name, account_kind, opening_balance FROM account WHERE account_id = $1', [id]);
  if (!acc.length) throw new HttpError(404, 'Счёт не найден');

  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT e.entry_id, o.operation_id, o.operation_date, o.operation_type,
              o.operation_comment, e.side, e.amount,
              a.opening_balance + SUM(
                CASE WHEN (e.side = 'debit') = (a.account_kind <> 'credit_card') THEN e.amount ELSE -e.amount END
              ) OVER (ORDER BY o.operation_date, e.entry_id) AS balance
         FROM entry e
         JOIN operation o ON o.operation_id = e.operation_id
         JOIN account a ON a.account_id = e.account_id
        WHERE e.account_id = $1
     ) t
      WHERE ($2::date IS NULL OR operation_date >= $2::date)
        AND ($3::date IS NULL OR operation_date <= $3::date)
      ORDER BY operation_date, entry_id`,
    [id, from, to],
  );
  res.json({ account: acc[0], entries: rows });
}));

// Проверка целостности: Σ Дт = Σ Кт и каждая операция записана корректно.
ledgerRouter.get('/ledger/verify', wrap(async (_req, res) => {
  const q = async (sql) => (await pool.query(sql)).rows;
  const [totals] = await q(`
    SELECT COALESCE(SUM(amount) FILTER (WHERE side = 'debit'), 0)  AS debit,
           COALESCE(SUM(amount) FILTER (WHERE side = 'credit'), 0) AS credit,
           COALESCE(SUM(amount) FILTER (WHERE side = 'debit'), 0)
             = COALESCE(SUM(amount) FILTER (WHERE side = 'credit'), 0) AS balanced
      FROM entry`);
  const problems = {
    unbalanced_operations: await q(`
      SELECT operation_id, SUM(CASE side WHEN 'debit' THEN amount ELSE -amount END) AS difference
        FROM entry GROUP BY operation_id
       HAVING SUM(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0`),
    facts_without_entries: await q(`
      SELECT o.operation_id FROM operation o
       WHERE o.operation_status = 'fact'
         AND NOT EXISTS (SELECT 1 FROM entry e WHERE e.operation_id = o.operation_id)`),
    plans_with_entries: await q(`
      SELECT DISTINCT e.operation_id FROM entry e
        JOIN operation o ON o.operation_id = e.operation_id
       WHERE o.operation_status <> 'fact'`),
    amount_mismatch: await q(`
      SELECT o.operation_id, o.operation_amount,
             SUM(e.amount) FILTER (WHERE e.side = 'debit')  AS debit,
             SUM(e.amount) FILTER (WHERE e.side = 'credit') AS credit
        FROM operation o JOIN entry e ON e.operation_id = o.operation_id
       GROUP BY o.operation_id, o.operation_amount
      HAVING SUM(e.amount) FILTER (WHERE e.side = 'debit')  <> o.operation_amount
          OR SUM(e.amount) FILTER (WHERE e.side = 'credit') <> o.operation_amount`),
  };
  const ok = totals.balanced && Object.values(problems).every((p) => p.length === 0);
  res.json({ ok, totals: { debit: totals.debit, credit: totals.credit }, problems });
}));
