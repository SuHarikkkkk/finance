import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rateToMilli, accrualDates, periodInterestCents, computeAccruals,
} from '../src/domain/interest.js';

const open = { date: '2027-01-01', cents: 10_000_000 }; // 100 000,00

test('rateToMilli', () => {
  assert.equal(rateToMilli('12'), 12000);
  assert.equal(rateToMilli('12.000'), 12000);
  assert.equal(rateToMilli('18.5'), 18500);
  assert.equal(rateToMilli('0.125'), 125);
});

test('проценты за январь: 100 000 ₽ под 12% за 31 день / 365', () => {
  assert.equal(periodInterestCents({ deltas: [open], from: '2027-01-01', to: '2027-02-01', rateMilli: 12000 }), 101918);
});

test('граница високосного года: 17 дней /365 + 14 дней /366', () => {
  const deltas = [{ date: '2027-12-15', cents: 10_000_000 }];
  assert.equal(periodInterestCents({ deltas, from: '2027-12-15', to: '2028-01-15', rateMilli: 10000 }), 84827);
});

test('пополнение и снятие внутри периода', () => {
  const topup = [open, { date: '2027-01-11', cents: 5_000_000 }];
  assert.equal(periodInterestCents({ deltas: topup, from: '2027-01-01', to: '2027-02-01', rateMilli: 12000 }), 136438);
  const withdraw = [open, { date: '2027-01-16', cents: -4_000_000 }];
  assert.equal(periodInterestCents({ deltas: withdraw, from: '2027-01-01', to: '2027-02-01', rateMilli: 12000 }), 80877);
});

test('нулевой остаток не даёт процентов', () => {
  assert.equal(periodInterestCents({ deltas: [], from: '2027-01-01', to: '2027-02-01', rateMilli: 12000 }), 0);
});

test('даты начисления: ежемесячно от даты открытия, продолжение после accruedUntil', () => {
  const base = { openDate: '2027-01-31', termMonths: null, capitalization: 'monthly' };
  assert.deepEqual(accrualDates({ ...base, from: '2027-01-31', until: '2027-04-30' }), ['2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(accrualDates({ ...base, from: '2027-02-28', until: '2027-03-31' }), ['2027-03-31']);
  assert.deepEqual(accrualDates({ ...base, from: '2027-01-31', until: '2027-02-27' }), []);
});

test('даты начисления: срок ограничивает начисление, неполный последний период', () => {
  const dates = accrualDates({
    openDate: '2027-01-01', termMonths: 4, capitalization: 'quarterly', from: '2027-01-01', until: '2030-01-01',
  });
  assert.deepEqual(dates, ['2027-04-01', '2027-05-01']);
});

test('без капитализации: одна выплата в дату окончания срока', () => {
  const base = { openDate: '2027-01-01', termMonths: 3, capitalization: 'none' };
  assert.deepEqual(accrualDates({ ...base, from: '2027-01-01', until: '2027-03-31' }), []);
  assert.deepEqual(accrualDates({ ...base, from: '2027-01-01', until: '2027-06-01' }), ['2027-04-01']);
  assert.deepEqual(accrualDates({ openDate: '2027-01-01', termMonths: null, capitalization: 'none', from: '2027-01-01', until: '2030-01-01' }), []);
});

test('капитализация ежемесячно: проценты начисляются на проценты', () => {
  const periods = computeAccruals({
    openDate: '2027-01-01', termMonths: null, capitalization: 'monthly', rateMilli: 12000,
    accruedUntil: null, closeDate: null, asOf: '2027-04-01', deltas: [open],
  });
  assert.deepEqual(periods.map((p) => p.interest_cents), [101918, 92993, 103904]);
  assert.deepEqual(periods.map((p) => p.to), ['2027-02-01', '2027-03-01', '2027-04-01']);
});

test('простые проценты на 3 месяца без капитализации', () => {
  const periods = computeAccruals({
    openDate: '2027-01-01', termMonths: 3, capitalization: 'none', rateMilli: 12000,
    accruedUntil: null, closeDate: null, asOf: '2027-12-31', deltas: [open],
  });
  assert.deepEqual(periods.map((p) => [p.to, p.interest_cents]), [['2027-04-01', 295890]]);
});

test('повторный запуск не начисляет дважды; закрытие останавливает начисление', () => {
  const args = {
    openDate: '2027-01-01', termMonths: null, capitalization: 'monthly', rateMilli: 12000,
    closeDate: null, deltas: [open],
  };
  assert.equal(computeAccruals({ ...args, accruedUntil: '2027-04-01', asOf: '2027-04-15' }).length, 0);
  assert.equal(computeAccruals({ ...args, accruedUntil: null, closeDate: '2027-02-15', asOf: '2027-06-01' }).length, 1);
});

test('квартальная капитализация по ставке 18,5%', () => {
  const [p] = computeAccruals({
    openDate: '2027-01-01', termMonths: null, capitalization: 'quarterly', rateMilli: 18500,
    accruedUntil: null, closeDate: null, asOf: '2027-04-01', deltas: [{ date: '2027-01-01', cents: 5_000_000 }],
  });
  assert.equal(p.interest_cents, 228082);
});
