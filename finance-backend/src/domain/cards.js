import { HttpError } from '../errors.js';
import { toCents, fromCents } from './money.js';
import { todayStr, fmtRu } from './dates.js';
import { buildSchedule, dueDateFor } from './creditSchedule.js';
import { systemArticleId } from './articles.js';

const CARD_SQL = `
  SELECT a.account_id, a.account_name, a.currency, a.is_archived, a.opening_balance,
         a.created_at::date AS created_date,
         cc.credit_limit, cc.grace_period_days, cc.statement_day, cc.interest_rate,
         cc.opening_debt_due_date, b.balance AS debt
    FROM account a
    JOIN credit_card cc ON cc.account_id = a.account_id
    JOIN v_account_balance b ON b.account_id = a.account_id`;

// Покупки (+) и возвраты (−) по карте, а также погашения (переводы на карту).
const FLOWS_SQL = `
  SELECT operation_date AS date, 'charge' AS kind,
         CASE operation_type WHEN 'expense' THEN operation_amount ELSE -operation_amount END AS amount
    FROM operation
   WHERE account_id = $1 AND operation_status = 'fact' AND scenario_id IS NULL
     AND operation_type IN ('expense', 'income')
  UNION ALL
  SELECT operation_date, 'payment', operation_amount
    FROM operation
   WHERE counterpart_account_id = $1 AND operation_type = 'transfer'
     AND operation_status = 'fact' AND scenario_id IS NULL`;

export async function computeCardState(db, id, { today = todayStr(), remindDays = 3 } = {}) {
  const { rows } = await db.query(`${CARD_SQL} WHERE a.account_id = $1`, [id]);
  if (!rows.length) throw new HttpError(404, 'Кредитная карта не найдена');
  const card = rows[0];
  const { rows: flows } = await db.query(FLOWS_SQL, [id]);

  const cfg = { statementDay: card.statement_day, graceDays: card.grace_period_days };
  const toFlow = (r) => ({ date: r.date, cents: toCents(r.amount) });
  const schedule = buildSchedule({
    ...cfg,
    openingDebtCents: toCents(card.opening_balance),
    openingDueDate: card.opening_debt_due_date ?? dueDateFor(card.created_date, cfg),
    charges: flows.filter((r) => r.kind === 'charge').map(toFlow),
    payments: flows.filter((r) => r.kind === 'payment').map(toFlow),
    today,
    remindDays,
  });
  return { card, schedule };
}

export const bucketView = (b) => ({
  period_start: b.period_start,
  period_end: b.period_end,
  due_date: b.due_date,
  is_opening: b.is_opening,
  charged: fromCents(b.charged),
  paid: fromCents(b.paid),
  unpaid: fromCents(b.unpaid),
  days_left: b.days_left,
  status: b.status,
});

export async function cardView(db, id, opts) {
  const { card, schedule } = await computeCardState(db, id, opts);
  const next = schedule.nextDue;
  return {
    account_id: card.account_id,
    account_name: card.account_name,
    currency: card.currency,
    is_archived: card.is_archived,
    credit_limit: card.credit_limit,
    grace_period_days: card.grace_period_days,
    statement_day: card.statement_day,
    interest_rate: card.interest_rate,
    debt: card.debt, // из проводок — источник истины
    available_limit: fromCents(toCents(card.credit_limit) - toCents(card.debt)),
    status: schedule.status, // ok | due_soon | overdue
    overdue_amount: fromCents(schedule.overdueCents),
    next_due: next
      ? { due_date: next.due_date, amount: fromCents(next.unpaid), days_left: next.days_left, status: next.status }
      : null,
  };
}

// Напоминания: платежи, срок которых наступает в ближайшие remindDays дней, и просроченные.
export async function cardReminders(db, { today = todayStr(), remindDays = 3 } = {}) {
  const { rows } = await db.query(
    `SELECT account_id FROM account WHERE account_kind = 'credit_card' AND NOT is_archived ORDER BY account_name`,
  );
  const out = [];
  for (const { account_id } of rows) {
    const { card, schedule } = await computeCardState(db, account_id, { today, remindDays });
    for (const b of schedule.buckets) {
      if (b.unpaid <= 0 || (b.status !== 'overdue' && b.status !== 'due_soon')) continue;
      const amount = fromCents(b.unpaid);
      out.push({
        card_id: card.account_id,
        card_name: card.account_name,
        due_date: b.due_date,
        amount,
        currency: card.currency,
        days_left: b.days_left,
        status: b.status,
        message: b.status === 'overdue'
          ? `Просрочен платёж по карте «${card.account_name}»: ${amount} ${card.currency}, срок был ${fmtRu(b.due_date)}`
          : `Платёж по карте «${card.account_name}»: ${amount} ${card.currency} до ${fmtRu(b.due_date)}`
            + (b.days_left === 0 ? ' (сегодня)' : ` (через ${b.days_left} дн.)`),
      });
    }
  }
  return out.sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));
}

// Поддерживает плановое погашение карты в статье «Погашение кредитки»:
//  • на каждый срок с непогашенной суммой — одна плановая операция;
//  • после погашения плановая операция удаляется;
//  • даты в сверенных периодах не трогаем (их изменить нельзя).
export async function syncCardPlan(client, cardId, today = todayStr()) {
  const { card, schedule } = await computeCardState(client, cardId, { today });
  const desired = new Map();
  for (const b of schedule.buckets) {
    if (b.unpaid > 0) desired.set(b.due_date, (desired.get(b.due_date) ?? 0) + b.unpaid);
  }
  const { rows: existing } = await client.query(
    'SELECT operation_id, operation_date, operation_amount FROM operation WHERE credit_card_id = $1',
    [cardId],
  );
  const byDate = new Map(existing.map((r) => [r.operation_date, r]));
  const articleId = await systemArticleId(client, 'credit_repayment');
  const isLocked = async (d) => (await client.query('SELECT is_date_locked($1::date) AS l', [d])).rows[0].l;
  const result = { created: 0, updated: 0, deleted: 0, skipped_locked: 0 };

  for (const [date, cents] of desired) {
    const ex = byDate.get(date);
    if (ex && toCents(ex.operation_amount) === cents) continue;
    if (await isLocked(date)) { result.skipped_locked++; continue; }
    if (!ex) {
      await client.query(
        `INSERT INTO operation (operation_type, operation_status, article_id, operation_amount,
                                operation_date, operation_comment, credit_card_id)
         VALUES ('expense', 'plan', $1, $2, $3, $4, $5)`,
        [articleId, fromCents(cents), date, `Погашение кредитной карты «${card.account_name}»`, cardId],
      );
      result.created++;
    } else {
      await client.query('UPDATE operation SET operation_amount = $2 WHERE operation_id = $1',
        [ex.operation_id, fromCents(cents)]);
      result.updated++;
    }
  }
  for (const [date, ex] of byDate) {
    if (desired.has(date)) continue;
    if (await isLocked(date)) { result.skipped_locked++; continue; }
    await client.query('DELETE FROM operation WHERE operation_id = $1', [ex.operation_id]);
    result.deleted++;
  }
  return result;
}

export async function syncCardPlans(client, accountIds) {
  const ids = [...new Set(accountIds.filter(Boolean))];
  if (!ids.length) return;
  const { rows } = await client.query(
    `SELECT account_id FROM account WHERE account_id = ANY($1::bigint[]) AND account_kind = 'credit_card'`,
    [ids],
  );
  for (const r of rows) await syncCardPlan(client, r.account_id);
}
