import { pool, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { toCents, fromCents } from './money.js';
import { todayStr, fmtRu } from './dates.js';
import { rateToMilli, maturityDate, computeAccruals } from './interest.js';
import { systemArticleId } from './articles.js';
import { lockAccounts } from '../accountsLib.js';

const DEPOSIT_SQL = `
  SELECT a.account_id, a.account_name, a.currency, a.is_archived,
         d.deposit_rate, d.open_date, d.term_months, d.capitalization, d.status,
         d.close_date, d.interest_accrued_until, b.balance
    FROM account a
    JOIN deposit d ON d.account_id = a.account_id
    JOIN v_account_balance b ON b.account_id = a.account_id`;

export async function loadDeposit(db, id) {
  const { rows } = await db.query(`${DEPOSIT_SQL} WHERE a.account_id = $1`, [id]);
  if (!rows.length) throw new HttpError(404, 'Депозит не найден');
  return rows[0];
}

export const depositView = (d) => ({
  account_id: d.account_id,
  account_name: d.account_name,
  currency: d.currency,
  is_archived: d.is_archived,
  balance: d.balance,
  deposit_rate: d.deposit_rate,
  open_date: d.open_date,
  term_months: d.term_months,
  maturity_date: maturityDate(d.open_date, d.term_months),
  capitalization: d.capitalization,
  status: d.status,
  close_date: d.close_date,
  interest_accrued_until: d.interest_accrued_until,
});

// Движения по счёту депозита из проводок: Дт — пополнение (+), Кт — снятие (−).
async function loadDeltas(db, accountId) {
  const { rows } = await db.query(
    `SELECT o.operation_date AS date, e.side, e.amount
       FROM entry e JOIN operation o ON o.operation_id = e.operation_id
      WHERE e.account_id = $1`,
    [accountId],
  );
  return rows.map((r) => ({ date: r.date, cents: (r.side === 'debit' ? 1 : -1) * toCents(r.amount) }));
}

async function planFor(db, dep, asOf) {
  const deltas = await loadDeltas(db, dep.account_id);
  return computeAccruals({
    openDate: dep.open_date,
    termMonths: dep.term_months,
    capitalization: dep.capitalization,
    rateMilli: rateToMilli(dep.deposit_rate),
    accruedUntil: dep.interest_accrued_until,
    closeDate: dep.close_date,
    asOf,
    deltas,
  });
}

const periodView = (p) => ({ from: p.from, to: p.to, interest: fromCents(p.interest_cents) });

// Расчёт без записи в БД.
export async function previewAccrual(db, id, asOf = todayStr()) {
  const dep = await loadDeposit(db, id);
  const periods = await planFor(db, dep, asOf);
  return {
    as_of: asOf,
    periods: periods.map(periodView),
    total_interest: fromCents(periods.reduce((s, p) => s + p.interest_cents, 0)),
  };
}

// Начисление: доход в статье «Проценты по депозитам» + проводка на счёт депозита.
export async function accrueDeposit(client, id, asOf = todayStr()) {
  await lockAccounts(client, [id]);
  const dep = await loadDeposit(client, id);
  const periods = await planFor(client, dep, asOf);
  if (!periods.length) return { account_id: id, accrued: 0, total_interest: '0.00', periods: [] };

  const articleId = await systemArticleId(client, 'deposit_interest');
  let total = 0;
  for (const p of periods) {
    if (p.interest_cents > 0) {
      await client.query(
        `INSERT INTO operation (operation_type, operation_status, article_id, account_id,
                                operation_amount, operation_date, operation_comment, deposit_id)
         VALUES ('income', 'fact', $1, $2, $3, $4, $5, $2)`,
        [articleId, id, fromCents(p.interest_cents), p.to,
          `Проценты по депозиту «${dep.account_name}» за ${fmtRu(p.from)}–${fmtRu(p.to)}`],
      );
      total += p.interest_cents;
    }
  }
  await client.query('UPDATE deposit SET interest_accrued_until = $2 WHERE account_id = $1',
    [id, periods.at(-1).to]);
  return {
    account_id: id,
    accrued: periods.filter((p) => p.interest_cents > 0).length,
    total_interest: fromCents(total),
    periods: periods.map(periodView),
  };
}

// Все активные депозиты; возвращаем сводку { as_of, processed, total_interest, items }.
export async function accrueAll(asOf = todayStr()) {
  const { rows } = await pool.query(
    `SELECT account_id FROM deposit WHERE status = 'active' ORDER BY account_id`,
  );
  const items = [];
  let totalCents = 0;
  for (const { account_id } of rows) {
    try {
      const res = await withTx((c) => accrueDeposit(c, account_id, asOf));
      totalCents += toCents(res.total_interest);
      items.push(res);
    } catch (e) {
      items.push({ account_id, accrued: 0, total_interest: '0.00', error: e.message });
    }
  }
  return {
    as_of: asOf,
    processed: items.length,
    total_interest: fromCents(totalCents),
    items,
  };
}