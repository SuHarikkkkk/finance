import { addDays, addMonths, fmt, toDays, fromDays } from './dates.js';
import { fromCents } from './money.js';

// ---------- периоды ----------

export function mondayOf(date) {
  const d = toDays(date);
  return fromDays(d - ((((d + 3) % 7) + 7) % 7)); // 1970-01-01 — четверг
}

export function periodsFor(year, granularity = 'month') {
  const out = [];
  if (granularity === 'month') {
    for (let m = 1; m <= 12; m++) {
      const start = fmt(year, m, 1);
      out.push({ start, end: addDays(addMonths(start, 1), -1), label: start.slice(0, 7) });
    }
  } else if (granularity === 'quarter') {
    for (let q = 0; q < 4; q++) {
      const start = fmt(year, q * 3 + 1, 1);
      out.push({ start, end: addDays(addMonths(start, 3), -1), label: `${year}-Q${q + 1}` });
    }
  } else {
    // недели пн–вс, покрывающие весь год (первая и последняя могут выходить за его границы)
    for (let s = mondayOf(fmt(year, 1, 1)); s <= fmt(year, 12, 31); s = addDays(s, 7)) {
      out.push({ start: s, end: addDays(s, 6), label: s });
    }
  }
  return out;
}

// ---------- годовая таблица: статьи × месяцы ----------

const zeros = () => Array(12).fill(0);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const cell = (plan, fact) => ({ plan: fromCents(plan), fact: fromCents(fact), deviation: fromCents(plan - fact) });

function series(plan, fact) {
  const quarter = (arr, q) => sum(arr.slice(q * 3, q * 3 + 3));
  return {
    months: plan.map((p, i) => cell(p, fact[i])),
    quarters: [0, 1, 2, 3].map((q) => cell(quarter(plan, q), quarter(fact, q))),
    year: cell(sum(plan), sum(fact)),
  };
}

/**
 * @param articles [{ article_id, article_name, article_type, parent_article_id, sort_order, is_archived }]
 * @param rows     [{ article_id, month (1–12), status: 'plan'|'fact', cents }]
 * Итоги родительской статьи = собственные операции + дочерние статьи. Отклонение = План − Факт.
 */
export function buildAnnualBudget({ articles, rows }) {
  const own = new Map(articles.map((a) => [a.article_id, { plan: zeros(), fact: zeros() }]));
  for (const r of rows) {
    const o = own.get(r.article_id);
    if (o) o[r.status][r.month - 1] += r.cents;
  }
  const kidsOf = new Map();
  for (const a of articles) {
    if (a.parent_article_id) kidsOf.set(a.parent_article_id, [...(kidsOf.get(a.parent_article_id) ?? []), a]);
  }
  const order = (a, b) => a.sort_order - b.sort_order || a.article_name.localeCompare(b.article_name, 'ru');

  const build = (a) => {
    const kids = (kidsOf.get(a.article_id) ?? []).sort(order).map(build).filter(Boolean);
    const plan = [...own.get(a.article_id).plan];
    const fact = [...own.get(a.article_id).fact];
    for (const k of kids) for (let i = 0; i < 12; i++) { plan[i] += k.plan[i]; fact[i] += k.fact[i]; }
    if (a.is_archived && !sum(plan) && !sum(fact)) return null; // архивные без данных не показываем
    return {
      plan, fact,
      node: {
        article_id: a.article_id, article_name: a.article_name, article_type: a.article_type,
        parent_article_id: a.parent_article_id, ...series(plan, fact),
        children: kids.map((k) => k.node),
      },
    };
  };

  const group = (type) => {
    const items = articles.filter((a) => !a.parent_article_id && a.article_type === type)
      .sort(order).map(build).filter(Boolean);
    const plan = zeros();
    const fact = zeros();
    for (const it of items) for (let i = 0; i < 12; i++) { plan[i] += it.plan[i]; fact[i] += it.fact[i]; }
    return { articles: items.map((i) => i.node), totals: series(plan, fact), plan, fact };
  };

  const income = group('income');
  const expense = group('expense');
  return {
    income: { articles: income.articles, totals: income.totals },
    expense: { articles: expense.articles, totals: expense.totals },
    result: series(income.plan.map((v, i) => v - expense.plan[i]), income.fact.map((v, i) => v - expense.fact[i])),
  };
}

// ---------- баланс по периодам ----------

/** Фактический баланс на конец дня: начальные остатки + все проводки по счетам до этой даты включительно. */
export function makeBalanceAt(baseCents, moves) {
  const sorted = [...moves].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let s = baseCents;
  const cum = sorted.map((m) => ({ date: m.date, balance: (s += m.cents) }));
  return (date) => {
    let lo = 0;
    let hi = cum.length - 1;
    let ans = baseCents;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid].date <= date) { ans = cum[mid].balance; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  };
}

/**
 * @param flows [{ date, type: 'income'|'expense', status: 'plan'|'fact', cents }]
 * Для прошедших периодов — факт; для текущего — факт на сегодня + невыполненная часть плана;
 * для будущих — прогноз по плану от предыдущего прогноза.
 */
export function buildBalanceRows({ periods, flows, balanceAt, today }) {
  const rows = periods.map((p) => ({ ...p, income_plan: 0, income_fact: 0, expense_plan: 0, expense_fact: 0 }));
  for (const f of flows) {
    const r = rows.find((x) => f.date >= x.start && f.date <= x.end);
    if (r) r[`${f.type}_${f.status}`] += f.cents;
  }
  const dayBefore = addDays(rows[0].start, -1);
  let prev = balanceAt(dayBefore <= today ? dayBefore : today);

  return rows.map((r) => {
    const opening = prev;
    let state;
    let closingFact = null;
    let forecast;
    if (r.end < today) {
      state = 'past';
      closingFact = balanceAt(r.end);
      forecast = closingFact;
    } else if (r.start <= today) {
      state = 'current';
      closingFact = balanceAt(today);
      forecast = closingFact + Math.max(r.income_plan - r.income_fact, 0) - Math.max(r.expense_plan - r.expense_fact, 0);
    } else {
      state = 'future';
      forecast = opening + r.income_plan - r.expense_plan;
    }
    prev = forecast;
    return {
      period_start: r.start, period_end: r.end, label: r.label, state,
      opening: fromCents(opening),
      income: cell(r.income_plan, r.income_fact),
      expense: cell(r.expense_plan, r.expense_fact),
      net: { plan: fromCents(r.income_plan - r.expense_plan), fact: fromCents(r.income_fact - r.expense_fact) },
      closing_fact: closingFact === null ? null : fromCents(closingFact),
      forecast_closing: fromCents(forecast),
    };
  });
}
