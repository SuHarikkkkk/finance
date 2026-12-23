import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mondayOf, periodsFor, buildAnnualBudget, makeBalanceAt, buildBalanceRows,
} from '../src/domain/budget.js';

test('периоды: понедельник, месяцы, кварталы, недели года', () => {
  assert.equal(mondayOf('2027-01-01'), '2026-12-28'); // пятница
  assert.equal(mondayOf('2026-12-22'), '2026-12-21'); // вторник
  assert.equal(mondayOf('2026-12-21'), '2026-12-21'); // понедельник
  const months = periodsFor(2028, 'month');
  assert.equal(months.length, 12);
  assert.deepEqual([months[1].start, months[1].end], ['2028-02-01', '2028-02-29']);
  const q = periodsFor(2027, 'quarter');
  assert.deepEqual([q[3].start, q[3].end, q[3].label], ['2027-10-01', '2027-12-31', '2027-Q4']);
  const weeks = periodsFor(2027, 'week');
  assert.equal(weeks[0].start, '2026-12-28');
  assert.ok(weeks.at(-1).end >= '2027-12-31');
  assert.ok(weeks.every((w) => mondayOf(w.start) === w.start));
});

const articles = [
  { article_id: 1, article_name: 'Еда', article_type: 'expense', parent_article_id: null, sort_order: 1, is_archived: false },
  { article_id: 2, article_name: 'Продукты', article_type: 'expense', parent_article_id: 1, sort_order: 1, is_archived: false },
  { article_id: 3, article_name: 'Кафе', article_type: 'expense', parent_article_id: 1, sort_order: 2, is_archived: false },
  { article_id: 4, article_name: 'Зарплата', article_type: 'income', parent_article_id: null, sort_order: 1, is_archived: false },
  { article_id: 5, article_name: 'Старая', article_type: 'expense', parent_article_id: null, sort_order: 9, is_archived: true },
];
const rows = [
  { article_id: 2, month: 1, status: 'plan', cents: 1000000 },
  { article_id: 2, month: 1, status: 'fact', cents: 800000 },
  { article_id: 3, month: 1, status: 'plan', cents: 500000 },
  { article_id: 1, month: 2, status: 'plan', cents: 100000 },
  { article_id: 4, month: 1, status: 'plan', cents: 10000000 },
  { article_id: 4, month: 1, status: 'fact', cents: 10000000 },
];

test('годовой бюджет: итоги родителя, кварталы, год, отклонение = План − Факт', () => {
  const b = buildAnnualBudget({ articles, rows });
  assert.equal(b.expense.articles.length, 1); // архивная статья без данных скрыта
  const food = b.expense.articles[0];
  assert.deepEqual(food.months[0], { plan: '15000.00', fact: '8000.00', deviation: '7000.00' });
  assert.equal(food.months[1].plan, '1000.00');
  assert.equal(food.quarters[0].plan, '16000.00');
  assert.equal(food.year.plan, '16000.00');
  assert.deepEqual(food.children.map((c) => c.article_name), ['Продукты', 'Кафе']);
  assert.equal(b.expense.totals.months[0].plan, '15000.00');
  assert.equal(b.income.totals.year.fact, '100000.00');
  // результат = доходы − расходы
  assert.deepEqual(b.result.months[0], { plan: '85000.00', fact: '92000.00', deviation: '-7000.00' });
});

test('архивная статья с данными остаётся в таблице', () => {
  const b = buildAnnualBudget({
    articles, rows: [...rows, { article_id: 5, month: 3, status: 'fact', cents: 100 }],
  });
  assert.equal(b.expense.articles.length, 2);
});

test('баланс на дату: начальный остаток + движения', () => {
  const at = makeBalanceAt(1000000, [
    { date: '2027-02-05', cents: -200000 }, { date: '2027-01-15', cents: 500000 }, { date: '2027-01-15', cents: 100 },
  ]);
  assert.equal(at('2027-01-14'), 1000000);
  assert.equal(at('2027-01-15'), 1500100);
  assert.equal(at('2027-02-10'), 1300100);
});

test('баланс по периодам: факт, текущий и будущий периоды', () => {
  const balanceAt = makeBalanceAt(1000000, [
    { date: '2027-01-15', cents: 500000 }, { date: '2027-02-05', cents: -200000 },
  ]);
  const flows = [
    { date: '2027-01-15', type: 'income', status: 'plan', cents: 400000 },
    { date: '2027-01-15', type: 'income', status: 'fact', cents: 500000 },
    { date: '2027-01-20', type: 'expense', status: 'plan', cents: 100000 },
    { date: '2027-02-10', type: 'income', status: 'plan', cents: 300000 },
    { date: '2027-02-05', type: 'expense', status: 'plan', cents: 250000 },
    { date: '2027-02-05', type: 'expense', status: 'fact', cents: 200000 },
    { date: '2027-03-10', type: 'income', status: 'plan', cents: 300000 },
    { date: '2027-03-12', type: 'expense', status: 'plan', cents: 250000 },
  ];
  const rowsOut = buildBalanceRows({
    periods: periodsFor(2027, 'month').slice(0, 3), flows, balanceAt, today: '2027-02-10',
  });
  const [jan, feb, mar] = rowsOut;
  assert.deepEqual([jan.state, jan.opening, jan.closing_fact, jan.forecast_closing], ['past', '10000.00', '15000.00', '15000.00']);
  assert.deepEqual(jan.income, { plan: '4000.00', fact: '5000.00', deviation: '-1000.00' });
  assert.deepEqual(jan.net, { plan: '3000.00', fact: '5000.00' });
  // февраль: факт на сегодня 13 000 + остаток дохода 3 000 − остаток расхода 500
  assert.deepEqual([feb.state, feb.closing_fact, feb.forecast_closing], ['current', '13000.00', '15500.00']);
  // март: прогноз от прошлого прогноза + план
  assert.deepEqual([mar.state, mar.opening, mar.closing_fact, mar.forecast_closing], ['future', '15500.00', null, '16000.00']);
});

test('баланс: будущий год начинается с сегодняшнего остатка', () => {
  const balanceAt = makeBalanceAt(500000, [{ date: '2026-12-01', cents: 100000 }]);
  const [first] = buildBalanceRows({
    periods: periodsFor(2027, 'quarter'), balanceAt, today: '2026-12-22',
    flows: [{ date: '2027-02-01', type: 'income', status: 'plan', cents: 200000 }],
  });
  assert.deepEqual([first.state, first.opening, first.forecast_closing], ['future', '6000.00', '8000.00']);
});
