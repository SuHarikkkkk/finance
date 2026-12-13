import { Router } from 'express';
<<<<<<< HEAD
import { pool } from '../db.js';
import { Validator } from '../validate.js';
=======
import { pool, withTx } from '../db.js';
import { Validator, paramId } from '../validate.js';
import { HttpError } from '../errors.js';
>>>>>>> 0a1786520ddc7cc6b967f882bc78ab39ce635f76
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

<<<<<<< HEAD
=======
accountsRouter.delete('/:id', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  await withTx(async (c) => {
    const { rows: found } = await c.query(
      'SELECT account_id, account_name FROM account WHERE account_id = $1 FOR UPDATE',
      [id],
    );
    if (!found.length) {
      throw new HttpError(404, 'Счёт не найден');
    }

    const { rows: ops } = await c.query(
      `SELECT 1 FROM operation
        WHERE account_id = $1 OR counterpart_account_id = $1
        LIMIT 1`,
      [id],
    );
    if (ops.length) {
      throw new HttpError(
        409,
        `Нельзя удалить счёт «${found[0].account_name}»: по нему уже есть операции или переводы. Сначала удалите связанные операции.`,
      );
    }

    await c.query('DELETE FROM account WHERE account_id = $1', [id]);
  });
  res.status(204).end();
}));

>>>>>>> 0a1786520ddc7cc6b967f882bc78ab39ce635f76
export const articlesRouter = Router();

articlesRouter.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT article_id, article_name, article_type, parent_article_id, sort_order, is_system, system_code
       FROM article WHERE NOT is_archived ORDER BY article_type, sort_order, article_name`,
  );
  res.json(rows);
<<<<<<< HEAD
}));
=======
}));
>>>>>>> 0a1786520ddc7cc6b967f882bc78ab39ce635f76
