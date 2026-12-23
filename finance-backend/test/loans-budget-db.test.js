import test from 'node:test';
import assert from 'node:assert/strict';
import { loanView, syncLoanPlan } from '../src/domain/loans.js';
import { setCell, fillRow } from '../src/domain/budgetPlan.js';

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
const dml = (db) => db.writes.filter((w) => /^(INSERT|UPDATE|DELETE)/.test(w.sql));

// ---------- займы ----------
const loan = {
  loan_id: 4, lender_name: 'Иван', loan_amount: '100000.00', receive_date: '2027-01-01',
  due_date: '2027-03-01', loan_rate: '12.000', loan_remaining: '60000.00', status: 'active',
};

test('займ: остаток, процент выплаты, проценты на фактический остаток', () => {
  const payments = [{ payment_id: 1, payment_date: '2027-01-16', payment_amount: '40000.00' }];
  const v = loanView(loan, payments, { today: '2027-02-01' });
  assert.equal(v.remaining, '60000.00');
  assert.equal(v.paid, '40000.00');
  assert.equal(v.paid_percent, 40);
  assert.equal(v.accrued_interest, '808.77'); // 100 000 ₽ 15 дней + 60 000 ₽ 16 дней под 12%
  assert.equal(v.payoff_amount, '60808.77');
  assert.equal(v.state, 'active');
});

test('займ: статусы по сроку возврата', () => {
  assert.equal(loanView(loan, [], { today: '2027-02-27' }).state, 'due_soon');
  assert.equal(loanView(loan, [], { today: '2027-03-02' }).state, 'overdue');
  assert.equal(loanView(loan, [], { today: '2027-03-02' }).days_left, -1);
  const closed = loanView({ ...loan, status: 'closed', loan_remaining: '0.00' }, [], { today: '2027-03-02' });
  assert.deepEqual([closed.state, closed.payoff_amount], ['closed', '0.00']);
});

const loanDb = (row, existing, locked = []) => fakeDb([
  ['SELECT * FROM loan WHERE loan_id', [row]],
  ['FROM operation WHERE loan_id', existing ? [existing] : []],
  ['FROM article WHERE system_code', [{ article_id: 9 }]],
  ['is_date_locked', (p) => [{ l: locked.includes(p[0]) }]],
]);

test('план возврата займа: создаётся на срок возврата на сумму остатка', async () => {
  const db = loanDb(loan, null);
  assert.deepEqual(await syncLoanPlan(db, 4), { created: 1, updated: 0, deleted: 0, skipped_locked: 0 });
  assert.deepEqual(dml(db)[0].params.slice(0, 3).concat(dml(db)[0].params[4]), [9, '60000.00', '2027-03-01', 4]);
});

test('план возврата займа: обновляется после платежа и переносе срока, актуальный не трогаем', async () => {
  const stale = loanDb(loan, { operation_id: 7, operation_date: '2027-03-01', operation_amount: '100000.00' });
  assert.equal((await syncLoanPlan(stale, 4)).updated, 1);
  assert.deepEqual(dml(stale)[0].params, [7, '60000.00', '2027-03-01']);

  const moved = loanDb({ ...loan, due_date: '2027-04-01' }, { operation_id: 7, operation_date: '2027-03-01', operation_amount: '60000.00' });
  await syncLoanPlan(moved, 4);
  assert.deepEqual(dml(moved)[0].params, [7, '60000.00', '2027-04-01']);

  const same = loanDb(loan, { operation_id: 7, operation_date: '2027-03-01', operation_amount: '60000.00' });
  await syncLoanPlan(same, 4);
  assert.equal(dml(same).length, 0);
});

test('план возврата займа: полное погашение удаляет план; сверенные даты не трогаем', async () => {
  const closed = loanDb({ ...loan, status: 'closed', loan_remaining: '0.00' },
    { operation_id: 7, operation_date: '2027-03-01', operation_amount: '60000.00' });
  assert.equal((await syncLoanPlan(closed, 4)).deleted, 1);
  assert.match(dml(closed)[0].sql, /^DELETE/);

  const locked = loanDb(loan, null, ['2027-03-01']);
  assert.deepEqual(await syncLoanPlan(locked, 4), { created: 0, updated: 0, deleted: 0, skipped_locked: 1 });
  assert.equal(dml(locked).length, 0);
});

// ---------- годовой бюджет ----------
const cellDb = ({ other = '0', cell = null, archived = false } = {}) => fakeDb([
  ['FROM article WHERE article_id', [{ article_id: 2, article_name: 'Продукты', article_type: 'expense', is_archived: archived }]],
  ['AS other', [{ other }]],
  ['budget_month = $2::date FOR UPDATE', cell ? [cell] : []],
]);

test('ячейка бюджета: ручная запись добирает итог до заданной суммы', async () => {
  const db = cellDb({ other: '3000.00' });
  const r = await setCell(db, { articleId: 2, year: 2027, month: 3, amount: '10000' });
  assert.deepEqual([r.action, r.manual, r.plan_total], ['created', '7000.00', '10000.00']);
  assert.deepEqual(dml(db)[0].params, ['expense', 2, '7000.00', '2027-03-01']);
});

test('ячейка бюджета: обновление, очистка и защита от суммы меньше уже запланированного', async () => {
  const upd = cellDb({ cell: { operation_id: 5, operation_amount: '1000.00' } });
  assert.equal((await setCell(upd, { articleId: 2, year: 2027, month: 3, amount: '2500' })).action, 'updated');
  assert.deepEqual(dml(upd)[0].params, [5, '2500.00']);

  const same = cellDb({ cell: { operation_id: 5, operation_amount: '2500.00' } });
  await setCell(same, { articleId: 2, year: 2027, month: 3, amount: '2500' });
  assert.equal(dml(same).length, 0);

  const clear = cellDb({ cell: { operation_id: 5, operation_amount: '1000.00' } });
  assert.equal((await setCell(clear, { articleId: 2, year: 2027, month: 3, amount: '0' })).action, 'deleted');

  await assert.rejects(() => setCell(cellDb({ other: '5000.00' }), { articleId: 2, year: 2027, month: 3, amount: '4000' }),
    (e) => e.status === 422);
  await assert.rejects(() => setCell(cellDb({ archived: true }), { articleId: 2, year: 2027, month: 3, amount: '1' }),
    (e) => e.status === 422);
});

test('строка бюджета: годовая сумма делится поровну, остаток копеек — первым месяцам; занятый месяц пропускается', async () => {
  const db = cellDb();
  const res = await fillRow(db, { articleId: 2, year: 2027, annualAmount: '100.00', fromMonth: 1, toMonth: 3 });
  assert.deepEqual(res.map((r) => r.plan_total), ['33.34', '33.33', '33.33']);

  // в феврале уже запланировано больше, чем нужно: месяц пропущен, остальные заполнены
  const db2 = fakeDb([
    ['FROM article WHERE article_id', [{ article_id: 2, article_name: 'Продукты', article_type: 'expense', is_archived: false }]],
    ['AS other', (p) => [{ other: p[1] === '2027-02-01' ? '999.00' : '0' }]],
    ['budget_month = $2::date FOR UPDATE', []],
  ]);
  const res2 = await fillRow(db2, { articleId: 2, year: 2027, amount: '100', fromMonth: 1, toMonth: 3 });
  assert.deepEqual(res2.map((r) => r.ok), [true, false, true]);
  assert.ok(db2.writes.some((w) => w.sql.startsWith('ROLLBACK TO SAVEPOINT')));
});
