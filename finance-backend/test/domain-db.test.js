import test from 'node:test';
import assert from 'node:assert/strict';
import { syncCardPlan } from '../src/domain/cards.js';
import { accrueDeposit, previewAccrual } from '../src/domain/deposits.js';

// Имитация БД: отвечает на запросы по фрагментам SQL и запоминает записи.
function fakeDb(handlers) {
  const writes = [];
  return {
    writes,
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      for (const [needle, reply] of handlers) {
        if (text.includes(needle)) return { rows: typeof reply === 'function' ? reply(params) : reply, rowCount: 1 };
      }
      writes.push({ sql: text, params });
      return { rows: [], rowCount: 1 };
    },
  };
}

const card = {
  account_id: 3, account_name: 'Кредитка', currency: 'RUB', is_archived: false, opening_balance: '0.00',
  created_date: '2026-12-01', credit_limit: '100000.00', grace_period_days: 55, statement_day: 25,
  interest_rate: '0', opening_debt_due_date: null, debt: '12000.00',
};
const flows = [
  { date: '2026-12-06', kind: 'charge', amount: '8000.00' },
  { date: '2026-12-10', kind: 'charge', amount: '2000.00' },
  { date: '2026-12-26', kind: 'charge', amount: '5000.00' },
  { date: '2026-12-20', kind: 'payment', amount: '3000.00' },
];
const cardDb = (existing = [], locked = []) => fakeDb([
  ["'charge' AS kind", flows],
  ['FROM operation WHERE credit_card_id', existing],
  ['FROM article WHERE system_code', [{ article_id: 7 }]],
  ['is_date_locked', (p) => [{ l: locked.includes(p[0]) }]],
  ['JOIN credit_card cc', [card]],
]);

test('план погашения: создаётся по одной операции на срок', async () => {
  const db = cardDb();
  const r = await syncCardPlan(db, 3, '2026-12-12');
  assert.deepEqual(r, { created: 2, updated: 0, deleted: 0, skipped_locked: 0 });
  const inserts = db.writes.filter((w) => w.sql.startsWith('INSERT'));
  assert.deepEqual(inserts.map((w) => [w.params[1], w.params[2], w.params[4]]),
    [['7000.00', '2027-01-19', 3], ['5000.00', '2027-02-18', 3]]);
});

test('план погашения: актуальные записи не трогаем, устаревшие обновляем и удаляем', async () => {
  const same = cardDb([
    { operation_id: 1, operation_date: '2027-01-19', operation_amount: '7000.00' },
    { operation_id: 2, operation_date: '2027-02-18', operation_amount: '5000.00' },
  ]);
  assert.deepEqual(await syncCardPlan(same, 3, '2026-12-12'), { created: 0, updated: 0, deleted: 0, skipped_locked: 0 });
  assert.equal(same.writes.length, 0);

  const stale = cardDb([
    { operation_id: 1, operation_date: '2027-01-19', operation_amount: '10000.00' }, // сумма изменилась
    { operation_id: 2, operation_date: '2027-02-18', operation_amount: '5000.00' },
    { operation_id: 9, operation_date: '2026-11-05', operation_amount: '900.00' },   // срок уже закрыт
  ]);
  assert.deepEqual(await syncCardPlan(stale, 3, '2026-12-12'), { created: 0, updated: 1, deleted: 1, skipped_locked: 0 });
  assert.ok(stale.writes.some((w) => w.sql.startsWith('UPDATE') && w.params[1] === '7000.00'));
  assert.ok(stale.writes.some((w) => w.sql.startsWith('DELETE') && w.params[0] === 9));
});

test('план погашения: сверенные даты пропускаются', async () => {
  const db = cardDb([], ['2027-01-19']);
  const r = await syncCardPlan(db, 3, '2026-12-12');
  assert.deepEqual(r, { created: 1, updated: 0, deleted: 0, skipped_locked: 1 });
});

const dep = {
  account_id: 5, account_name: 'Вклад', currency: 'RUB', is_archived: false, deposit_rate: '12.000',
  open_date: '2027-01-01', term_months: null, capitalization: 'monthly', status: 'active',
  close_date: null, interest_accrued_until: null, balance: '100000.00',
};
const depositDb = (row = dep) => fakeDb([
  ['FOR UPDATE', [{ account_id: 5, account_name: 'Вклад', account_kind: 'deposit', is_archived: false }]],
  ['JOIN deposit d', [row]],
  ['FROM entry e', [{ date: '2027-01-01', side: 'debit', amount: '100000.00' }]],
  ['FROM article WHERE system_code', [{ article_id: 11 }]],
]);

test('депозит: начисление за три месяца с капитализацией', async () => {
  const db = depositDb();
  const r = await accrueDeposit(db, 5, '2027-04-01');
  assert.equal(r.accrued, 3);
  assert.equal(r.total_interest, '2988.15');
  const inserts = db.writes.filter((w) => w.sql.startsWith('INSERT'));
  assert.deepEqual(inserts.map((w) => [w.params[2], w.params[3]]),
    [['1019.18', '2027-02-01'], ['929.93', '2027-03-01'], ['1039.04', '2027-04-01']]);
  const update = db.writes.find((w) => w.sql.startsWith('UPDATE deposit'));
  assert.deepEqual(update.params, [5, '2027-04-01']);
});

test('депозит: до даты начисления ничего не пишется; предпросмотр не пишет никогда', async () => {
  const early = depositDb();
  assert.equal((await accrueDeposit(early, 5, '2027-01-20')).accrued, 0);
  assert.equal(early.writes.length, 0);

  const db = depositDb();
  const p = await previewAccrual(db, 5, '2027-03-01');
  assert.equal(p.periods.length, 2);
  assert.equal(p.total_interest, '1949.11');
  assert.equal(db.writes.length, 0);
});

test('депозит: проценты уже начислены до 01.03 — продолжаем с марта', async () => {
  const db = depositDb({ ...dep, interest_accrued_until: '2027-03-01' });
  const r = await accrueDeposit(db, 5, '2027-04-01');
  assert.equal(r.periods.length, 1);
  assert.equal(r.periods[0].from, '2027-03-01');
});
