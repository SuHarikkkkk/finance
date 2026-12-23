import { Router } from 'express';
import { pool, withTx } from '../db.js';
import { Validator } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';
import { todayStr, fmt } from '../domain/dates.js';
import { toCents } from '../domain/money.js';
import {
  periodsFor, buildAnnualBudget, makeBalanceAt, buildBalanceRows,
} from '../domain/budget.js';
import { setCell, fillRow, copyYear } from '../domain/budgetPlan.js';

export const budgetRouter = Router();

const yearOf = (v, field = 'year') => v.int(field, { min: 2000, max: 2100, required: false });

// Годовая таблица: статьи × 12 месяцев, кварталы и год; План, Факт, Отклонение = План − Факт.
budgetRouter.get('/annual', wrap(async (req, res) => {
  const v = new Validator(req.query);
  const year = yearOf(v) ?? Number(todayStr().slice(0, 4));
  v.done();

  const { rows: articles } = await pool.query(
    `SELECT article_id, article_name, article_type, parent_article_id, sort_order, is_archived FROM article`);
  const { rows } = await pool.query(
    `SELECT article_id, EXTRACT(MONTH FROM operation_date)::int AS month,
            operation_status AS status, SUM(operation_amount) AS amount
       FROM operation
      WHERE scenario_id IS NULL AND article_id IS NOT NULL
        AND operation_date >= $1::date AND operation_date < $2::date
      GROUP BY article_id, EXTRACT(MONTH FROM operation_date), operation_status`,
    [fmt(year, 1, 1), fmt(year + 1, 1, 1)],
  );
  res.json({
    year,
    ...buildAnnualBudget({ articles, rows: rows.map((r) => ({ ...r, cents: toCents(r.amount) })) }),
  });
}));

// Задать итог плана за месяц по статье (0 — очистить).
budgetRouter.put('/annual/cell', wrap(async (req, res) => {
  const v = new Validator(req.body);
  const d = {
    articleId: v.id('article_id'),
    year: v.int('year', { min: 2000, max: 2100 }),
    month: v.int('month', { min: 1, max: 12 }),
    amount: v.money('amount', { allowZero: true }),
  };
  v.done();
  res.json(await withTx((c) => setCell(c, d)));
}));

// Заполнить строку: `amount` на каждый месяц или `annual_amount` поровну на выбранные месяцы.
budgetRouter.post('/annual/fill', wrap(async (req, res) => {
  const v = new Validator(req.body);
  const d = {
    articleId: v.id('article_id'),
    year: v.int('year', { min: 2000, max: 2100 }),
    amount: v.money('amount', { required: false, allowZero: true }),
    annualAmount: v.money('annual_amount', { required: false, allowZero: true }),
    fromMonth: v.int('from_month', { min: 1, max: 12, required: false }) ?? 1,
    toMonth: v.int('to_month', { min: 1, max: 12, required: false }) ?? 12,
  };
  v.done();
  if ((d.amount == null) === (d.annualAmount == null)) {
    throw new HttpError(400, 'Ошибка валидации', { amount: 'Укажите ровно одно из полей: amount или annual_amount' });
  }
  if (d.fromMonth > d.toMonth) {
    throw new HttpError(400, 'Ошибка валидации', { from_month: 'Начальный месяц позже конечного' });
  }
  const results = await withTx((c) => fillRow(c, d));
  res.json({ filled: results.filter((r) => r.ok).length, skipped: results.filter((r) => !r.ok), cells: results });
}));

// Перенос на следующий год: source = plan | fact, factor — коэффициент (по умолчанию 1).
budgetRouter.post('/annual/copy', wrap(async (req, res) => {
  const body = { ...req.body };
  if (typeof body.factor === 'number') body.factor = String(body.factor); // 1.08 → "1.08"
  const v = new Validator(body);
  const d = {
    fromYear: v.int('from_year', { min: 2000, max: 2100 }),
    toYear: v.int('to_year', { min: 2000, max: 2100 }),
    source: v.oneOf('source', ['plan', 'fact'], { def: 'plan' }),
    factor: v.text('factor', { max: 10 }) ?? '1',
    overwrite: req.body?.overwrite === true,
  };
  v.done();
  if (!/^\d{1,2}(\.\d{1,4})?$/.test(d.factor) || Number(d.factor) <= 0) {
    throw new HttpError(400, 'Ошибка валидации', { factor: 'Коэффициент: положительное число, например 1.08' });
  }
  if (d.fromYear === d.toYear) {
    throw new HttpError(400, 'Ошибка валидации', { to_year: 'Годы должны различаться' });
  }
  const [int, frac = ''] = d.factor.split('.');
  const factorTenThousandths = Number(int) * 10000 + Number(frac.padEnd(4, '0'));
  res.json(await withTx((c) => copyYear(c, { ...d, factorTenThousandths })));
}));

// Баланс по периодам (неделя / месяц / квартал): остаток на начало, доходы и расходы (план, факт,
// отклонение), фактический остаток на конец и прогноз остатка на конец периода.
// «Баланс» = деньги на счетах минус долг по кредитным картам. Переводные статьи плана
// («Накопления», «Погашение кредитки») в потоках не учитываются: они не меняют баланс.
budgetRouter.get('/balance', wrap(async (req, res) => {
  const v = new Validator(req.query);
  const year = yearOf(v) ?? Number(todayStr().slice(0, 4));
  const granularity = v.oneOf('granularity', ['month', 'quarter', 'week'], { def: 'month' });
  const today = v.date('today', { required: false }) ?? todayStr();
  v.done();

  const periods = periodsFor(year, granularity);
  const from = periods[0].start;
  const to = periods.at(-1).end;

  const { rows: [base] } = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN account_kind = 'credit_card' THEN -opening_balance ELSE opening_balance END), 0) AS base
       FROM account`);
  const { rows: moves } = await pool.query(
    `SELECT o.operation_date AS date, SUM(CASE e.side WHEN 'debit' THEN e.amount ELSE -e.amount END) AS delta
       FROM entry e JOIN operation o ON o.operation_id = e.operation_id
      WHERE e.account_id IS NOT NULL
      GROUP BY o.operation_date`);
  const { rows: flows } = await pool.query(
    `SELECT o.operation_date AS date, o.operation_type AS type, o.operation_status AS status,
            SUM(o.operation_amount) AS amount
       FROM operation o LEFT JOIN article a ON a.article_id = o.article_id
      WHERE o.scenario_id IS NULL AND o.operation_type IN ('income', 'expense')
        AND o.operation_date BETWEEN $1::date AND $2::date
        AND (o.operation_status = 'fact' OR a.system_code IS NULL
             OR a.system_code NOT IN ('savings', 'credit_repayment'))
      GROUP BY o.operation_date, o.operation_type, o.operation_status`,
    [from, to],
  );

  const balanceAt = makeBalanceAt(toCents(base.base), moves.map((m) => ({ date: m.date, cents: toCents(m.delta) })));
  res.json({
    year, granularity, today,
    rows: buildBalanceRows({
      periods, balanceAt, today,
      flows: flows.map((f) => ({ date: f.date, type: f.type, status: f.status, cents: toCents(f.amount) })),
    }),
  });
}));
