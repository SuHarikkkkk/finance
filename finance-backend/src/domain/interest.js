import { addMonths, daysInYear, parseDate, diffDays } from './dates.js';

// Модель начисления процентов по депозиту (нужно согласовать с заказчиком):
//  • процент годовой; за каждый день: остаток × ставка / число дней в году (365 или 366);
//  • день внесения учитывается, день начисления — нет: период [с, по);
//  • капитализация monthly / quarterly / yearly: проценты зачисляются на депозит в дни
//    open_date + k месяцев (от даты открытия, чтобы 31-е число не «уплывало») и далее
//    сами приносят доход;
//  • capitalization = none: простые проценты, одна выплата на депозит в дату окончания срока;
//  • после даты окончания срока и после закрытия проценты не начисляются.

export const CAP_STEP = { monthly: 1, quarterly: 3, yearly: 12 };
const LCM = 133590n; // НОК(365, 366): общий знаменатель для обычного и високосного года

export function rateToMilli(rate) {
  const m = /^(\d{1,3})(?:\.(\d{1,3}))?$/.exec(String(rate));
  if (!m) throw new Error(`Некорректная ставка: ${rate}`);
  return Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
}

export const maturityDate = (openDate, termMonths) => (termMonths ? addMonths(openDate, termMonths) : null);

// Даты зачисления процентов d: from < d <= until
export function accrualDates({ openDate, termMonths, capitalization, from, until }) {
  const maturity = maturityDate(openDate, termMonths);
  const end = maturity && maturity < until ? maturity : until;
  const dates = [];
  if (capitalization === 'none') {
    if (maturity && maturity > from && maturity <= end) dates.push(maturity);
    return dates;
  }
  const step = CAP_STEP[capitalization];
  for (let k = 1; k < 12000; k++) {
    const d = addMonths(openDate, k * step);
    if (d > end) break;
    if (d > from) dates.push(d);
  }
  if (maturity && maturity > from && maturity <= end && dates.at(-1) !== maturity) dates.push(maturity);
  return dates;
}

/**
 * Проценты за период [from, to) в копейках.
 * @param deltas движения по счёту депозита: [{ date, cents }], + пополнение, − снятие
 */
export function periodInterestCents({ deltas, from, to, rateMilli }) {
  const sorted = [...deltas].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let balance = 0;
  let i = 0;
  while (i < sorted.length && sorted[i].date <= from) balance += sorted[i++].cents;

  let numerator = 0n;
  const segment = (segFrom, segTo, bal) => {
    let s = segFrom;
    while (s < segTo) {
      const y = parseDate(s).y;
      const yearEnd = `${String(y + 1).padStart(4, '0')}-01-01`;
      const e = segTo < yearEnd ? segTo : yearEnd;
      if (bal > 0) {
        numerator += BigInt(bal) * BigInt(diffDays(e, s)) * BigInt(rateMilli) * (LCM / BigInt(daysInYear(y)));
      }
      s = e;
    }
  };

  let cursor = from;
  while (i < sorted.length && sorted[i].date < to) {
    const day = sorted[i].date;
    segment(cursor, day, balance);
    cursor = day;
    while (i < sorted.length && sorted[i].date === day) balance += sorted[i++].cents;
  }
  segment(cursor, to, balance);

  const denominator = 100000n * LCM; // ставка в тысячных долях процента → /1000 /100
  return Number((numerator * 2n + denominator) / (2n * denominator)); // округление до копейки (half up)
}

/** Все начисления, которые должны быть сделаны к дате asOf. Ничего не пишет в БД. */
export function computeAccruals({
  openDate, termMonths, capitalization, rateMilli, accruedUntil, closeDate, asOf, deltas,
}) {
  const from0 = accruedUntil ?? openDate;
  const until = closeDate && closeDate < asOf ? closeDate : asOf;
  const dates = accrualDates({ openDate, termMonths, capitalization, from: from0, until });
  const live = [...deltas];
  const periods = [];
  let from = from0;
  for (const to of dates) {
    const cents = periodInterestCents({ deltas: live, from, to, rateMilli });
    periods.push({ from, to, interest_cents: cents });
    if (cents > 0) live.push({ date: to, cents }); // капитализация: проценты растут вместе с остатком
    from = to;
  }
  return periods;
}
