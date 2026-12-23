import { Router } from 'express';
import { pool, withTx } from '../db.js';
import { Validator, paramId } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';
import { todayStr } from '../domain/dates.js';
import { toCents, fromCents } from '../domain/money.js';
import { systemArticleId } from '../domain/articles.js';
import {
  loadLoan, loanPayments, loanView, loanState, syncLoanPlan,
} from '../domain/loans.js';
import { createOperation } from './operations.js';

// Заём («я взял»): получение денег — доход в статье «Получение займа», платежи — расход
// в статье «Возврат займа». Остаток и статус займа пересчитывает триггер БД.
export const loansRouter = Router();

function todayParam(query) {
  const v = new Validator(query);
  const today = v.date('today', { required: false }) ?? todayStr();
  v.done();
  return today;
}

loansRouter.post('/', wrap(async (req, res) => {
  const v = new Validator(req.body);
  const d = {
    lender: v.text('lender_name', { max: 150, required: true }),
    amount: v.money('loan_amount'),
    receive: v.date('receive_date'),
    due: v.date('due_date'),
    rate: v.rate('loan_rate'),
    account: v.id('account_id'), // куда зачислены деньги
  };
  v.done();
  if (d.due < d.receive) {
    throw new HttpError(400, 'Ошибка валидации', { due_date: 'Срок возврата раньше даты получения' });
  }

  const view = await withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO loan (lender_name, loan_amount, receive_date, due_date, loan_rate)
       VALUES ($1,$2,$3,$4,$5) RETURNING loan_id`,
      [d.lender, d.amount, d.receive, d.due, d.rate],
    );
    const id = rows[0].loan_id;
    await createOperation(c, {
      operation_type: 'income', operation_status: 'fact',
      article_id: await systemArticleId(c, 'loan_receipt'),
      account_id: d.account, operation_amount: d.amount, operation_date: d.receive,
      operation_comment: `Получение займа от «${d.lender}»`, loan_id: id,
    }, { internal: true });
    await syncLoanPlan(c, id);
    return loanState(c, id, { withPayments: true });
  });
  res.status(201).json(view);
}));

loansRouter.get('/', wrap(async (req, res) => {
  const today = todayParam(req.query);
  const v = new Validator(req.query);
  const status = v.oneOf('status', ['active', 'closed'], { required: false });
  v.done();

  const { rows } = await pool.query(
    `SELECT * FROM loan ${status ? 'WHERE status = $1' : ''} ORDER BY status, due_date, loan_id`,
    status ? [status] : [],
  );
  const payments = rows.length ? await loanPayments(pool, rows.map((l) => l.loan_id)) : [];
  const items = rows.map((l) => loanView(l, payments.filter((p) => p.loan_id === l.loan_id), { today }));
  const active = items.filter((i) => i.status === 'active');
  res.json({
    total_remaining: fromCents(active.reduce((s, i) => s + toCents(i.remaining), 0)),
    overdue_count: items.filter((i) => i.state === 'overdue').length,
    loans: items,
  });
}));

loansRouter.get('/:id', wrap(async (req, res) => {
  res.json(await loanState(pool, paramId(req.params.id), { today: todayParam(req.query), withPayments: true }));
}));

// Менять можно имя, срок и ставку; сумма и дата получения связаны с проводками.
loansRouter.patch('/:id', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const v = new Validator(req.body);
  const patch = {};
  if ('lender_name' in v.src) patch.lender_name = v.text('lender_name', { max: 150, required: true });
  if ('due_date' in v.src) patch.due_date = v.date('due_date');
  if ('loan_rate' in v.src) patch.loan_rate = v.rate('loan_rate');
  v.done();
  const keys = Object.keys(patch);
  if (!keys.length) throw new HttpError(400, 'Нет полей для изменения');

  res.json(await withTx(async (c) => {
    const loan = await loadLoan(c, id, { forUpdate: true });
    if ((patch.due_date ?? loan.due_date) < loan.receive_date) {
      throw new HttpError(400, 'Ошибка валидации', { due_date: 'Срок возврата раньше даты получения' });
    }
    await c.query(
      `UPDATE loan SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE loan_id = $1`, // ключи из белого списка
      [id, ...keys.map((k) => patch[k])],
    );
    await syncLoanPlan(c, id); // срок изменился — переносим плановый возврат
    return loanState(c, id, { withPayments: true });
  }));
}));

// Частичное (или полное) погашение: расход со счёта + запись платежа.
loansRouter.post('/:id/payments', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const v = new Validator(req.body);
  const d = {
    account: v.id('account_id'), // откуда платим
    amount: v.money('payment_amount'),
    date: v.date('payment_date'),
    comment: v.text('operation_comment'),
  };
  v.done();

  res.status(201).json(await withTx(async (c) => {
    const loan = await loadLoan(c, id, { forUpdate: true }); // блокировка: платежи идут по очереди
    if (loan.status === 'closed') throw new HttpError(422, 'Заём уже погашен');
    if (d.date < loan.receive_date) {
      throw new HttpError(400, 'Ошибка валидации', { payment_date: 'Платёж раньше даты получения займа' });
    }
    if (toCents(d.amount) > toCents(loan.loan_remaining)) {
      throw new HttpError(422, `Сумма больше остатка долга (${loan.loan_remaining})`, { remaining: loan.loan_remaining });
    }
    const op = await createOperation(c, {
      operation_type: 'expense', operation_status: 'fact',
      article_id: await systemArticleId(c, 'loan_return'),
      account_id: d.account, operation_amount: d.amount, operation_date: d.date,
      operation_comment: d.comment ?? `Возврат займа «${loan.lender_name}»`, loan_id: id,
    }, { internal: true });
    await c.query(
      `INSERT INTO loan_payment (loan_id, operation_id, payment_amount, payment_date) VALUES ($1,$2,$3,$4)`,
      [id, op.operation_id, d.amount, d.date],
    );
    await syncLoanPlan(c, id);
    return { operation: op, loan: await loanState(c, id, { withPayments: true }) };
  }));
}));

// Отмена платежа: удаляется операция, остаток пересчитывается триггером.
loansRouter.delete('/:id/payments/:paymentId', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const paymentId = paramId(req.params.paymentId);
  res.json(await withTx(async (c) => {
    await loadLoan(c, id, { forUpdate: true });
    const { rows } = await c.query('SELECT operation_id FROM loan_payment WHERE payment_id = $1 AND loan_id = $2', [paymentId, id]);
    if (!rows.length) throw new HttpError(404, 'Платёж не найден');
    if (rows[0].operation_id) await c.query('DELETE FROM operation WHERE operation_id = $1', [rows[0].operation_id]);
    else await c.query('DELETE FROM loan_payment WHERE payment_id = $1', [paymentId]);
    await syncLoanPlan(c, id);
    return loanState(c, id, { withPayments: true });
  }));
}));

loansRouter.post('/:id/sync-plan', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  res.json(await withTx((c) => syncLoanPlan(c, id)));
}));
