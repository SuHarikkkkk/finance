import { Router } from 'express';
import { pool, withTx } from '../db.js';
import { Validator, paramId } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';
import { createTransfer } from './transfers.js';

// Кредитная карта = счёт (account_kind = 'credit_card') + параметры в credit_card.
// Баланс счёта-карты — это ДОЛГ (для пассивов кредит увеличивает долг, дебет гасит).
const SELECT_CARD = `
  SELECT a.account_id, a.account_name, a.currency, a.is_archived,
         cc.credit_limit, cc.grace_period_days, cc.statement_day, cc.interest_rate,
         b.balance AS debt, (cc.credit_limit - b.balance) AS available_limit
    FROM account a
    JOIN credit_card cc ON cc.account_id = a.account_id
    JOIN v_account_balance b ON b.account_id = a.account_id`;

async function getCard(db, id) {
  const { rows } = await db.query(`${SELECT_CARD} WHERE a.account_id = $1`, [id]);
  if (!rows.length) throw new HttpError(404, 'Кредитная карта не найдена');
  return rows[0];
}

export const creditCardsRouter = Router();

creditCardsRouter.post('/', wrap(async (req, res) => {
  const v = new Validator(req.body);
  const d = {
    name: v.text('account_name', { max: 150, required: true }),
    limit: v.money('credit_limit', { allowZero: true }),
    grace: v.int('grace_period_days', { min: 0, max: 365 }),
    statementDay: v.int('statement_day', { min: 1, max: 31 }),
    rate: v.rate('interest_rate'),
    debt: v.money('current_debt', { required: false, allowZero: true, def: '0' }),
  };
  v.done();
  if (Number(d.debt) > Number(d.limit)) {
    throw new HttpError(400, 'Ошибка валидации', { current_debt: 'Текущий долг больше лимита' });
  }

  const card = await withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO account (account_name, account_kind, opening_balance)
       VALUES ($1, 'credit_card', $2) RETURNING account_id`,
      [d.name, d.debt],
    );
    const id = rows[0].account_id;
    await c.query(
      `INSERT INTO credit_card (account_id, credit_limit, grace_period_days, statement_day, interest_rate)
       VALUES ($1,$2,$3,$4,$5)`,
      [id, d.limit, d.grace, d.statementDay, d.rate],
    );
    return getCard(c, id);
  });
  res.status(201).json(card);
}));

creditCardsRouter.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(`${SELECT_CARD} WHERE NOT a.is_archived ORDER BY a.account_name`);
  res.json(rows);
}));

creditCardsRouter.get('/:id', wrap(async (req, res) => {
  res.json(await getCard(pool, paramId(req.params.id)));
}));

// Погашение = перевод со счёта-источника на карту: долг уменьшается, в расходы не попадает.
creditCardsRouter.post('/:id/repay', wrap(async (req, res) => {
  const cardId = paramId(req.params.id);
  const result = await withTx(async (c) => {
    await getCard(c, cardId); // 404, если это не карта
    const op = await createTransfer(c, { ...req.body, to_account_id: cardId });
    return { operation: op, card: await getCard(c, cardId) };
  });
  res.status(201).json(result);
}));
