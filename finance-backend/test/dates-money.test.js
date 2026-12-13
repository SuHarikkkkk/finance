import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, addDays, diffDays, daysInYear } from '../src/domain/dates.js';
import { toCents, fromCents } from '../src/domain/money.js';

test('addMonths: конец месяца обрезается, високосный год', () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-11-30', 3), '2027-02-28');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2026-03-15', -3), '2025-12-15');
});

test('addDays / diffDays / daysInYear', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-11-25', 55), '2027-01-19');
  assert.equal(diffDays('2027-01-19', '2026-12-12'), 38);
  assert.equal(daysInYear(2028), 366);
  assert.equal(daysInYear(2100), 365);
});

test('toCents / fromCents', () => {
  assert.equal(toCents('1250.5'), 125050);
  assert.equal(toCents('0.07'), 7);
  assert.equal(toCents('100000'), 10000000);
  assert.equal(toCents('-5.20'), -520);
  assert.equal(fromCents(125050), '1250.50');
  assert.equal(fromCents(-7), '-0.07');
  assert.throws(() => toCents('abc'));
});
