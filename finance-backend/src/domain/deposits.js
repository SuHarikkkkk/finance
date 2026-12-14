import { pool, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { diffDays } from './dates.js';
import { toCents, fromCents } from './money.js';
import { systemArticleId } from './articles.js';

export async function loadDeposit(db, accountId) {
  const { rows } = await db.query(
    `SELECT a.account_id, a.account_name, a.account_kind, a.currency, a.is_archived,
            d.deposit_rate, d.open_date, d.term_months, d.capitalization, d.status, d.close_date,
            COALESCE(b.balance, 0) AS balance,
            (SELECT MAX(o.operation_date)::text
               FROM operation o
              WHERE o.deposit_id = a.account_id
                AND o.operation_type = 'income'
                AND o.operation_status = 'fact') AS last_accrual_date
       FROM account a
       JOIN deposit d ON d.account_id = a.account_id
       LEFT JOIN v_account_balance b ON b.account_id = a.account_id
      WHERE a.account_id = $1`,
    [accountId],
  );
  if (!rows.length || rows[0].account_kind !== 'deposit') {
    throw new HttpError(404, 'Депозит не найден');
  }
  return rows[0];
}

export function depositView(dep) {
  return {
    account_id: dep.account_id,
    account_name: dep.account_name,
    currency: dep.currency,
    is_archived: dep.is_archived,
    deposit_rate: dep.deposit_rate,
    open_date: dep.open_date,
    term_months: dep.term_months,
    capitalization: dep.capitalization,
    status: dep.status,
    close_date: dep.close_date,
    balance: fromCents(toCents(dep.balance)),
    interest_accrued_until: dep.last_accrual_date ?? null,
  };
}

function calcInterestCents(dep, asOf) {
  const startDate = dep.last_accrual_date && dep.last_accrual_date > dep.open_date
    ? dep.last_accrual_date
    : dep.open_date;
  const effectiveEnd = dep.close_date && dep.close_date < asOf ? dep.close_date : asOf;
  const days = diffDays(startDate, effectiveEnd);
  const balanceCents = toCents(dep.balance);
  const rate = Number(dep.deposit_rate);

  if (days <= 0 || balanceCents <= 0 || !(rate > 0)) {
    return { days: Math.max(0, days), cents: 0, fromDate: startDate, toDate: effectiveEnd };
  }

  // Простой расчёт по дням за период (база 365 дней в году) в целых копейках
  const rawCents = (balanceCents * rate * days) / (100 * 365);
  return {
    days,
    cents: Math.round(rawCents),
    fromDate: startDate,
    toDate: effectiveEnd,
  };
}

export async function previewAccrual(db, accountId, asOf) {
  const dep = await loadDeposit(db, accountId);
  const calc = calcInterestCents(dep, asOf);
  return {
    deposit_id: dep.account_id,
    as_of: asOf,
    from_date: calc.fromDate,
    to_date: calc.toDate,
    days: calc.days,
    total_interest: fromCents(calc.cents),
  };
}

export async function accrueDeposit(client, accountId, asOf) {
  const dep = await loadDeposit(client, accountId);
  if (dep.status === 'closed') {
    return {
      deposit_id: dep.account_id,
      as_of: asOf,
      total_interest: '0.00',
      operation: null,
    };
  }

  const calc = calcInterestCents(dep, asOf);
  if (calc.cents <= 0) {
    return {
      deposit_id: dep.account_id,
      as_of: calc.toDate,
      total_interest: '0.00',
      operation: null,
    };
  }

  const interestArticleId = await systemArticleId(client, 'deposit_interest');
  const amountStr = fromCents(calc.cents);
  const { rows } = await client.query(
    `INSERT INTO operation
       (operation_type, operation_status, article_id, account_id, operation_amount,
        operation_date, operation_comment, deposit_id)
     VALUES ('income', 'fact', $1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      interestArticleId,
      dep.account_id,
      amountStr,
      calc.toDate,
      `Начисление процентов по вкладу «${dep.account_name}» (${calc.fromDate}..${calc.toDate})`,
      dep.account_id,
    ],
  );

  return {
    deposit_id: dep.account_id,
    as_of: calc.toDate,
    total_interest: amountStr,
    operation: rows[0],
  };
}

export async function accrueAll(asOf) {
  return withTx(async (c) => {
    const { rows } = await c.query(
      `SELECT d.account_id
         FROM deposit d
         JOIN account a ON a.account_id = d.account_id
        WHERE d.status = 'active' AND NOT a.is_archived
        ORDER BY d.account_id`,
    );
    const results = [];
    let totalCents = 0;
    for (const row of rows) {
      const item = await accrueDeposit(c, row.account_id, asOf);
      totalCents += toCents(item.total_interest);
      results.push(item);
    }
    return {
      as_of: asOf,
      processed: results.length,
      total_interest: fromCents(totalCents),
      items: results,
    };
  });
}