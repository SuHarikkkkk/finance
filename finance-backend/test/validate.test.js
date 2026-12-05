import test from 'node:test';
import assert from 'node:assert/strict';
import { Validator } from '../src/validate.js';
import { HttpError, toHttpError } from '../src/errors.js';

test('money: принимает строки и числа с ≤2 знаками', () => {
  const v = new Validator({ a: '100', b: 12.5, c: '0.01' });
  assert.equal(v.money('a'), '100');
  assert.equal(v.money('b'), '12.5');
  assert.equal(v.money('c'), '0.01');
  assert.deepEqual(v.errors, {});
});

test('money: отклоняет 0, отрицательные, лишние знаки, мусор', () => {
  const v = new Validator({ a: 0, b: '-5', c: '1.234', d: 'abc', e: 0.1 + 0.2 });
  for (const k of 'abcde') v.money(k);
  assert.deepEqual(Object.keys(v.errors), ['a', 'b', 'c', 'd', 'e']);
  assert.throws(() => v.done(), HttpError);
});

test('money: allowZero и значение по умолчанию', () => {
  const v = new Validator({ a: '0' });
  assert.equal(v.money('a', { allowZero: true }), '0');
  assert.equal(v.money('missing', { required: false, def: '0' }), '0');
  assert.deepEqual(v.errors, {});
});

test('date: проверяет реальную дату', () => {
  const v = new Validator({ ok: '2026-12-05', bad: '2026-02-30', fmt: '05.12.2026' });
  assert.equal(v.date('ok'), '2026-12-05');
  v.date('bad'); v.date('fmt');
  assert.deepEqual(Object.keys(v.errors), ['bad', 'fmt']);
});

test('id, oneOf, int, rate, text', () => {
  const v = new Validator({ id: '15', zero: 0, t: 'fact', x: 'zzz', n: 31, r: '7.5', s: '  привет ' });
  assert.equal(v.id('id'), 15);
  v.id('zero');
  assert.equal(v.oneOf('t', ['plan', 'fact']), 'fact');
  v.oneOf('x', ['plan', 'fact']);
  assert.equal(v.int('n', { min: 1, max: 31 }), 31);
  assert.equal(v.rate('r'), '7.5');
  assert.equal(v.text('s'), 'привет');
  assert.deepEqual(Object.keys(v.errors), ['zero', 'x']);
});

test('обязательное поле и значение по умолчанию у oneOf', () => {
  const v = new Validator({});
  assert.equal(v.oneOf('operation_status', ['plan', 'fact'], { def: 'fact' }), 'fact');
  v.id('article_id');
  assert.equal(v.errors.article_id, 'Обязательное поле');
});

test('toHttpError: ошибки PostgreSQL', () => {
  assert.equal(toHttpError({ code: '23514', routine: 'exec_stmt_raise', message: 'Период сверен' }).message, 'Период сверен');
  assert.equal(toHttpError({ code: '23514', message: 'technical' }).message, 'Нарушено ограничение данных');
  assert.equal(toHttpError({ code: '23503' }).status, 409);
  assert.equal(toHttpError(new Error('boom')).status, 500);
});
