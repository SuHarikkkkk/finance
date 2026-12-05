import { Router } from 'express';
import { withTx } from '../db.js';
import { Validator } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';
import { lockAccounts, assertActive, assertNotNegative } from '../accountsLib.js';

// Перевод между счетами: проводка «Дт получатель / Кт отправитель» создаётся
// триггером БД. В доходы и расходы перевод не попадает; статья (например,
// «Накопления») указывается только для отчётности.
export async function createTransfer(client, body) {
  const v = new Validator(body);
  const data = {
    from: v.id('from_account_id'),
    to: v.id('to_account_id'),
    amount: v.money('operation_amount'),
    date: v.date('operation_date'),
    comment: v.text('operation_comment'),
    article_id: v.id('article_id', { required: false }),
  };
  v.done();
  if (data.from === data.to) {
    throw new HttpError(400, 'Ошибка валидации', { to_account_id: 'Счета отправителя и получателя совпадают' });
  }

  const accounts = await lockAccounts(client, [data.from, data.to]);
  const src = accounts.get(data.from);
  const dst = accounts.get(data.to);
  assertActive(src, 'from_account_id');
  assertActive(dst, 'to_account_id');
  if (src.account_kind === 'credit_card') {
    throw new HttpError(422, 'Перевод с кредитной карты не поддерживается', {
      from_account_id: 'Используйте операцию «расход» по карте',
    });
  }
  const depositId = dst.account_kind === 'deposit' ? dst.account_id
    : src.account_kind === 'deposit' ? src.account_id : null;

  const { rows } = await client.query(
    `INSERT INTO operation
       (operation_type, operation_status, account_id, counterpart_account_id, article_id,
        operation_amount, operation_date, operation_comment, deposit_id)
     VALUES ('transfer','fact',$1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [data.from, data.to, data.article_id, data.amount, data.date, data.comment, depositId],
  );

  await assertNotNegative(client, data.from, 'Недостаточно средств на счёте-источнике');
  if (dst.account_kind === 'credit_card') {
    await assertNotNegative(client, data.to, 'Сумма превышает долг по карте');
  }
  return rows[0];
}

export const transfersRouter = Router();

transfersRouter.post('/', wrap(async (req, res) => {
  res.status(201).json(await withTx((c) => createTransfer(c, req.body)));
}));
