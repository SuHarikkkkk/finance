import { Router } from 'express';
import { pool } from '../db.js';
import { Validator } from '../validate.js';
import { wrap } from '../wrap.js';

// Минимальный справочник счетов и статей — нужен, чтобы вводить операции.
// Депозиты и кредитные карты создаются своими модулями.
export const accountsRouter = Router();

accountsRouter.post('/', wrap(async (req, res) => {
  const v = new Validator(req.body);
  const d = {
    name: v.text('account_name', { max: 150, required: true }),
    kind: v.oneOf('account_kind', ['cash', 'bank', 'piggy_bank']),
    opening: v.money('opening_balance', { required: false, allowZero: true, def: '0' }),
  };
  v.done();
  const { rows } = await pool.query(
    `INSERT INTO account (account_name, account_kind, opening_balance)
     VALUES ($1,$2,$3) RETURNING *`,
    [d.name, d.kind, d.opening],
  );
  res.status(201).json(rows[0]);
}));

accountsRouter.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT * FROM v_account_balance WHERE NOT is_archived ORDER BY account_kind, account_name',
  );
  res.json(rows);
}));

export const articlesRouter = Router();

articlesRouter.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT article_id, article_name, article_type, parent_article_id, sort_order, is_system, system_code
       FROM article WHERE NOT is_archived ORDER BY article_type, sort_order, article_name`,
  );
  res.json(rows);
}));
