import { HttpError } from '../errors.js';
import { toCents, fromCents } from './money.js';
import { todayStr, diffDays } from './dates.js';
import { rateToMilli, periodInterestCents } from './interest.js';
import { systemArticleId } from './articles.js';

export async function loadLoan(db, id, { forUpdate = false } = {}) {
  const { rows } = await db.query(`SELECT * FROM loan WHERE loan_id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id]);
  if (!rows.length) throw new HttpError(404, 'Заём не найден');
  return rows[0];
}

export async function loanPayments(db, loanIds) {
  const { rows } = await db.query(
    `SELECT payment_id, loan_id, operation_id, payment_amount, payment_date
       FROM loan_payment WHERE loan_id = ANY($1::bigint[]) ORDER BY payment_date, payment_id`,
    [loanIds],
  );
  return rows;
}

// Остаток = сумма − платежи (считает триггер БД). Проценты — справочная оценка:
// простые, на фактический остаток, от даты получения до `today`.
export function loanView(loan, payments, { today = todayStr(), withPayments = false } = {}) {
  const days_left = diffDays(loan.due_date, today);
  let state = 'active';
  if (loan.status === 'closed') state = 'closed';
  else if (days_left < 0) state = 'overdue';
  else if (days_left <= 3) state = 'due_soon';

  const amount = toCents(loan.loan_amount);
  const remaining = toCents(loan.loan_remaining);
  const deltas = [
    { date: loan.receive_date, cents: amount },
    ...payments.map((p) => ({ date: p.payment_date, cents: -toCents(p.payment_amount) })),
  ];
  const interest = today > loan.receive_date
    ? periodInterestCents({ deltas, from: loan.receive_date, to: today, rateMilli: rateToMilli(loan.loan_rate) })
    : 0;

  return {
    loan_id: loan.loan_id,
    lender_name: loan.lender_name,
    loan_amount: loan.loan_amount,
    receive_date: loan.receive_date,
    due_date: loan.due_date,
    loan_rate: loan.loan_rate,
    remaining: loan.loan_remaining,
    paid: fromCents(amount - remaining),
    paid_percent: amount ? Math.round(((amount - remaining) / amount) * 1000) / 10 : 0,
    status: loan.status,
    state, // active | due_soon | overdue | closed
    days_left,
    accrued_interest: loan.status === 'closed' ? '0.00' : fromCents(interest),
    payoff_amount: loan.status === 'closed' ? '0.00' : fromCents(remaining + interest),
    ...(withPayments ? { payments: payments.map((p) => ({
      payment_id: p.payment_id, operation_id: p.operation_id,
      payment_amount: p.payment_amount, payment_date: p.payment_date,
    })) } : {}),
  };
}

export async function loanState(db, id, opts) {
  const loan = await loadLoan(db, id);
  return loanView(loan, await loanPayments(db, [id]), opts);
}

// Планирование возврата: одна плановая операция в статье «Возврат займа» на срок возврата
// на сумму остатка. После платежей сумма уменьшается, при полном погашении запись удаляется.
// Даты в сверенных периодах не трогаем.
export async function syncLoanPlan(client, loanId) {
  const loan = await loadLoan(client, loanId);
  const remaining = toCents(loan.loan_remaining);
  const wanted = loan.status === 'active' && remaining > 0;
  const { rows: [ex] } = await client.query(
    `SELECT operation_id, operation_date, operation_amount FROM operation
      WHERE loan_id = $1 AND operation_status = 'plan' AND scenario_id IS NULL`,
    [loanId],
  );
  const locked = async (d) => (await client.query('SELECT is_date_locked($1::date) AS l', [d])).rows[0].l;
  const res = { created: 0, updated: 0, deleted: 0, skipped_locked: 0 };

  if (!wanted) {
    if (!ex) return res;
    if (await locked(ex.operation_date)) res.skipped_locked++;
    else {
      await client.query('DELETE FROM operation WHERE operation_id = $1', [ex.operation_id]);
      res.deleted++;
    }
    return res;
  }
  if (!ex) {
    if (await locked(loan.due_date)) { res.skipped_locked++; return res; }
    await client.query(
      `INSERT INTO operation (operation_type, operation_status, article_id, operation_amount,
                              operation_date, operation_comment, loan_id)
       VALUES ('expense', 'plan', $1, $2, $3, $4, $5)`,
      [await systemArticleId(client, 'loan_return'), fromCents(remaining), loan.due_date,
        `Возврат займа «${loan.lender_name}»`, loanId],
    );
    res.created++;
    return res;
  }
  if (ex.operation_date !== loan.due_date || toCents(ex.operation_amount) !== remaining) {
    if ((await locked(ex.operation_date)) || (await locked(loan.due_date))) { res.skipped_locked++; return res; }
    await client.query(
      'UPDATE operation SET operation_amount = $2, operation_date = $3 WHERE operation_id = $1',
      [ex.operation_id, fromCents(remaining), loan.due_date],
    );
    res.updated++;
  }
  return res;
}
