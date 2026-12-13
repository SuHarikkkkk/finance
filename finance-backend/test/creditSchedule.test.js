import test from 'node:test';
import assert from 'node:assert/strict';
import {
  billingPeriodStart, nextBillingPeriodStart, periodFor, buildSchedule,
} from '../src/domain/creditSchedule.js';

const cfg = { statementDay: 25, graceDays: 55 };

test('начало расчётного периода и обрезка по длине месяца', () => {
  assert.equal(billingPeriodStart('2026-12-06', 25), '2026-11-25');
  assert.equal(billingPeriodStart('2026-12-25', 25), '2026-12-25');
  assert.equal(billingPeriodStart('2027-01-10', 25), '2026-12-25');
  assert.equal(billingPeriodStart('2027-03-05', 31), '2027-02-28');
  assert.equal(billingPeriodStart('2027-03-31', 31), '2027-03-31');
  assert.equal(nextBillingPeriodStart('2026-12-25', 25), '2027-01-25');
  assert.equal(nextBillingPeriodStart('2027-02-28', 31), '2027-03-31');
});

test('срок погашения = начало периода + грейс, но не раньше конца периода', () => {
  assert.deepEqual(periodFor('2026-12-06', cfg), { start: '2026-11-25', end: '2026-12-24', due: '2027-01-19' });
  assert.equal(periodFor('2026-12-26', cfg).due, '2027-02-18');
  assert.equal(periodFor('2026-12-15', { statementDay: 1, graceDays: 10 }).due, '2026-12-31');
});

const flows = {
  charges: [
    { date: '2026-12-06', cents: 800000 },
    { date: '2026-12-10', cents: 200000 },
    { date: '2026-12-26', cents: 500000 },
  ],
  payments: [{ date: '2026-12-20', cents: 300000 }],
};

test('график: покупки по периодам, платёж закрывает ранний срок', () => {
  const s = buildSchedule({ ...cfg, ...flows, today: '2026-12-12' });
  assert.equal(s.buckets.length, 2);
  const [a, b] = s.buckets;
  assert.deepEqual([a.due_date, a.charged, a.paid, a.unpaid, a.status], ['2027-01-19', 1000000, 300000, 700000, 'active']);
  assert.deepEqual([b.due_date, b.charged, b.unpaid], ['2027-02-18', 500000, 500000]);
  assert.equal(s.debt, 1200000);
  assert.equal(s.status, 'ok');
  assert.equal(s.nextDue.due_date, '2027-01-19');
});

test('статусы: за 3 дня — due_soon, после срока — overdue', () => {
  assert.equal(buildSchedule({ ...cfg, ...flows, today: '2027-01-16' }).buckets[0].status, 'due_soon');
  assert.equal(buildSchedule({ ...cfg, ...flows, today: '2027-01-16' }).status, 'due_soon');
  const late = buildSchedule({ ...cfg, ...flows, today: '2027-01-20' });
  assert.equal(late.buckets[0].status, 'overdue');
  assert.equal(late.status, 'overdue');
  assert.equal(late.overdueCents, 700000);
});

test('полное погашение: сроки закрыты, статус paid, долг 0', () => {
  const s = buildSchedule({
    ...cfg, ...flows, today: '2026-12-27',
    payments: [...flows.payments, { date: '2026-12-27', cents: 1200000 }],
  });
  assert.equal(s.debt, 0);
  assert.ok(s.buckets.every((b) => b.status === 'paid'));
  assert.equal(s.nextDue, null);
});

test('начальный долг гасится первым', () => {
  const s = buildSchedule({
    ...cfg, openingDebtCents: 400000, openingDueDate: '2026-12-20',
    charges: [{ date: '2026-12-06', cents: 100000 }],
    payments: [{ date: '2026-12-08', cents: 250000 }], today: '2026-12-12',
  });
  assert.equal(s.buckets[0].is_opening, true);
  assert.equal(s.buckets[0].unpaid, 150000);
  assert.equal(s.buckets[1].unpaid, 100000);
  assert.equal(s.debt, 250000);
});

test('платёж не закрывает покупки, сделанные позже; переплата — предоплата', () => {
  const s = buildSchedule({
    ...cfg, today: '2026-12-12',
    charges: [{ date: '2026-12-06', cents: 800000 }, { date: '2026-12-26', cents: 500000 }],
    payments: [{ date: '2026-12-07', cents: 2000000 }],
  });
  // 8000 закрыты платежом, оставшиеся 12000 ушли в предоплату и закрыли покупку 26.12
  assert.equal(s.buckets.every((b) => b.unpaid === 0), true);
  assert.equal(s.credit, 700000);
  assert.equal(s.debt, -700000);
});

test('возврат покупки уменьшает долг как платёж', () => {
  const s = buildSchedule({
    ...cfg, today: '2026-12-12',
    charges: [{ date: '2026-12-06', cents: 800000 }, { date: '2026-12-09', cents: -300000 }],
  });
  assert.equal(s.debt, 500000);
});
