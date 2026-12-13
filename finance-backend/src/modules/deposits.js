import { Router } from 'express';
import { pool, withTx } from '../db.js';
import { Validator, paramId } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';
import { todayStr } from '../domain/dates.js';
import { toCents, fromCents } from '../domain/money.js';
import { systemArticleId } from '../domain/articles.js';
import {
  loadDeposit, depositView, previewAccrual, accrueDeposit, accrueAll,
} from '../domain/deposits.js';
import { lockAccounts } from '../accountsLib.js';
import { createTransfer } from './transfers.js';

export const depositsRouter = Router();

function asOfParam(src) {
  const v = new Validator(src);
  const asOf = v.date('as_of', { required: false }) ?? todayStr();
  v.done();
  return asOf;
}

// Открытие депозита: счёт-депозит + параметры + стартовый перевод со счёта-источника
// (двойная запись: Дт депозит / Кт источник; в статье «Накопления» — для отчётности).
depositsRouter.post('/', wrap(async (req, res) => {
  const v = new Validator(req.body);
  const d = {
    name: v.text('account_name', { max: 150, required: true }),
    amount: v.money('initial_amount'),
    rate: v.rate('deposit_rate', { required: true }),
    openDate: v.date('open_date'),
    term: v.int('term_months', { min: 1, max: 600, required: false }),
    cap: v.oneOf('capitalization', ['none', 'monthly', 'quarterly', 'yearly'], { def: 'none' }),
    source: v.id('source_account_id'),
  };
  v.done();

  const view = await withTx(async (c) => {
    const { rows } = await c.query(
      `INSERT INTO account (account_name, account_kind, opening_balance)
       VALUES ($1, 'deposit', 0) RETURNING account_id`,
      [d.name],
    );
    const id = rows[0].account_id;
    await c.query(
      `INSERT INTO deposit (account_id, deposit_rate, open_date, term_months, capitalization)
       VALUES ($1,$2,$3,$4,$5)`,
      [id, d.rate, d.openDate, d.term, d.cap],
    );
    await createTransfer(c, {
      from_account_id: d.source,
      to_account_id: id,
      operation_amount: d.amount,
      operation_date: d.openDate,
      operation_comment: `Открытие депозита «${d.name}»`,
      article_id: await systemArticleId(c, 'savings'),
    });
    return depositView(await loadDeposit(c, id));
  });
  res.status(201).json(view);
}));

depositsRouter.get('/', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT a.account_id FROM account a JOIN deposit d ON d.account_id = a.account_id
      WHERE NOT a.is_archived ORDER BY d.status, a.account_name`,
  );
  const items = await Promise.all(rows.map(async (r) => depositView(await loadDeposit(pool, r.account_id))));
  const total = items.filter((x) => x.status === 'active').reduce((s, x) => s + toCents(x.balance), 0);
  res.json({ total_saved: fromCents(total), deposits: items }); // «Всего накоплено»
}));

// Начисление процентов сразу по всем активным депозитам (его же запускает планировщик).
depositsRouter.post('/accrue-all', wrap(async (req, res) => {
  res.json(await accrueAll(asOfParam(req.body)));
}));

depositsRouter.get('/:id', wrap(async (req, res) => {
  res.json(depositView(await loadDeposit(pool, paramId(req.params.id))));
}));

// Что будет начислено к дате as_of — без записи в БД.
depositsRouter.get('/:id/interest', wrap(async (req, res) => {
  res.json(await previewAccrual(pool, paramId(req.params.id), asOfParam(req.query)));
}));

depositsRouter.post('/:id/accrue', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const asOf = asOfParam(req.body);
  res.json(await withTx((c) => accrueDeposit(c, id, asOf)));
}));

depositsRouter.post('/:id/topup', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const result = await withTx(async (c) => {
    const dep = await loadDeposit(c, id);
    if (dep.status === 'closed') throw new HttpError(422, 'Депозит закрыт');
    const operation = await createTransfer(c, {
      ...req.body,
      to_account_id: id,
      article_id: await systemArticleId(c, 'savings'),
    });
    return { operation, deposit: depositView(await loadDeposit(c, id)) };
  });
  res.status(201).json(result);
}));

// Снятие: куда — счёт или копилка. Сначала начисляются проценты, уже заработанные на эту дату.
// Без статьи: возврат собственных средств не должен выглядеть расходом в бюджете.
depositsRouter.post('/:id/withdraw', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const result = await withTx(async (c) => {
    const dep = await loadDeposit(c, id);
    if (dep.status === 'closed') throw new HttpError(422, 'Депозит закрыт');
    const v = new Validator(req.body);
    const date = v.date('operation_date');
    v.done();
    await accrueDeposit(c, id, date);
    const operation = await createTransfer(c, { ...req.body, from_account_id: id, article_id: null });
    const after = depositView(await loadDeposit(c, id));
    return { operation, deposit: after, can_close: toCents(after.balance) === 0 };
  });
  res.status(201).json(result);
}));

// Закрытие: только при нулевом остатке (сначала «Снять»). Начисление процентов останавливается.
depositsRouter.post('/:id/close', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  const v = new Validator(req.body);
  const closeDate = v.date('close_date', { required: false }) ?? todayStr();
  v.done();

  const result = await withTx(async (c) => {
    await lockAccounts(c, [id]);
    const dep = await loadDeposit(c, id);
    if (dep.status === 'closed') throw new HttpError(409, 'Депозит уже закрыт');
    if (closeDate < dep.open_date) {
      throw new HttpError(400, 'Ошибка валидации', { close_date: 'Дата закрытия раньше даты открытия' });
    }
    await accrueDeposit(c, id, closeDate); // доначисляем всё, что положено до даты закрытия
    const after = await loadDeposit(c, id);
    if (toCents(after.balance) !== 0) {
      throw new HttpError(422, 'Сначала снимите остаток', { balance: after.balance });
    }
    await c.query(`UPDATE deposit SET status = 'closed', close_date = $2 WHERE account_id = $1`, [id, closeDate]);
    return depositView(await loadDeposit(c, id));
  });
  res.json(result);
}));
