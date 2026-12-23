import { addDays, daysInMonth, parseDate, fmt, diffDays } from './dates.js';

// Модель беспроцентного периода (нужно согласовать с заказчиком):
//  • «день выписки» (statement_day) — день месяца, с которого начинается расчётный период;
//  • все покупки расчётного периода гасятся к одной дате: начало периода + grace_period_days
//    (но не раньше последнего дня самого периода — иначе срок наступил бы до покупки);
//  • платежи закрывают самые ранние сроки первыми, но только из уже совершённых покупок;
//  • переплата хранится как предоплата и закрывает следующие покупки.

const startIn = (y, m, day) => fmt(y, m, Math.min(day, daysInMonth(y, m)));

export function billingPeriodStart(date, statementDay) {
  const { y, m } = parseDate(date);
  const cand = startIn(y, m, statementDay);
  if (cand <= date) return cand;
  return m === 1 ? startIn(y - 1, 12, statementDay) : startIn(y, m - 1, statementDay);
}

export function nextBillingPeriodStart(start, statementDay) {
  const { y, m } = parseDate(start);
  return m === 12 ? startIn(y + 1, 1, statementDay) : startIn(y, m + 1, statementDay);
}

export function periodFor(date, { statementDay, graceDays }) {
  const start = billingPeriodStart(date, statementDay);
  const end = addDays(nextBillingPeriodStart(start, statementDay), -1);
  const byGrace = addDays(start, graceDays);
  return { start, end, due: byGrace > end ? byGrace : end };
}

export const dueDateFor = (date, cfg) => periodFor(date, cfg).due;

/**
 * @param charges  покупки (+) и возвраты (−): [{ date, cents }]
 * @param payments погашения: [{ date, cents }] (cents > 0)
 * @returns { buckets, debt, credit, status, nextDue, overdueCents }
 */
export function buildSchedule({
  statementDay, graceDays, openingDebtCents = 0, openingDueDate,
  charges = [], payments = [], today, remindDays = 3,
}) {
  const cfg = { statementDay, graceDays };
  const buckets = new Map();
  const bucket = (key, init) => {
    if (!buckets.has(key)) buckets.set(key, { ...init, charged: 0, paid: 0 });
    return buckets.get(key);
  };
  if (openingDebtCents > 0) {
    bucket('opening', { period_start: null, period_end: null, due_date: openingDueDate, is_opening: true })
      .charged = openingDebtCents;
  }

  const byDue = () => [...buckets.values()].sort((a, b) =>
    a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : (a.is_opening ? -1 : b.is_opening ? 1 : 0));

  let credit = 0; // предоплата
  const pay = (amount) => {
    let left = amount;
    for (const b of byDue()) {
      if (left <= 0) break;
      const unpaid = b.charged - b.paid;
      if (unpaid <= 0) continue;
      const take = Math.min(unpaid, left);
      b.paid += take;
      left -= take;
    }
    credit += left;
  };

  const events = [
    ...charges.map((c) => ({ date: c.date, cents: c.cents, charge: c.cents > 0 })),
    ...payments.map((p) => ({ date: p.date, cents: -p.cents, charge: false })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.charge ? 0 : 1) - (b.charge ? 0 : 1)));

  for (const ev of events) {
    if (ev.charge) {
      const p = periodFor(ev.date, cfg);
      const b = bucket(p.start, { period_start: p.start, period_end: p.end, due_date: p.due, is_opening: false });
      const use = Math.min(credit, ev.cents);
      credit -= use;
      b.charged += ev.cents;
      b.paid += use;
    } else {
      pay(-ev.cents); // платёж или возврат средств по карте
    }
  }

  const list = byDue().map((b) => {
    const unpaid = b.charged - b.paid;
    const days_left = diffDays(b.due_date, today);
    let status = 'active';
    if (unpaid === 0) status = 'paid';
    else if (days_left < 0) status = 'overdue';
    else if (days_left <= remindDays) status = 'due_soon';
    return { ...b, unpaid, days_left, status };
  });

  const open = list.filter((b) => b.unpaid > 0);
  const overdueCents = open.filter((b) => b.status === 'overdue').reduce((s, b) => s + b.unpaid, 0);
  const status = overdueCents > 0 ? 'overdue' : open.some((b) => b.status === 'due_soon') ? 'due_soon' : 'ok';

  return {
    buckets: list,
    debt: open.reduce((s, b) => s + b.unpaid, 0) - credit,
    credit,
    status,
    nextDue: open[0] ?? null,
    overdueCents,
  };
}
