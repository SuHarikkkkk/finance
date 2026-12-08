import { Router } from 'express';
import { pool, withTx } from '../db.js';
import { Validator, paramId } from '../validate.js';
import { HttpError } from '../errors.js';
import { wrap } from '../wrap.js';
import { lockAccounts, assertActive, checkCardAfterPosting } from '../accountsLib.js';

// Правила, которые держит БД (см. db/schema.sql): блокировка сверенного периода,
// совпадение типа операции и статьи, проводки Дт/Кт для факта. Здесь — валидация
// входных данных и проверки, требующие контекста (счета, кредитный лимит).

export async function createOperation(client, body) {
  const v = new Validator(body);
  const status = v.oneOf('operation_status', ['plan', 'fact'], { def: 'fact' });
  const data = {
    operation_type: v.oneOf('operation_type', ['income', 'expense']),
    operation_status: status,
    article_id: v.id('article_id'),
    account_id: v.id('account_id', { required: status === 'fact' }),
    operation_amount: v.money('operation_amount'),
    operation_date: v.date('operation_date'),
    operation_comment: v.text('operation_comment'),
    loan_id: v.id('loan_id', { required: false }),
    receivable_id: v.id('receivable_id', { required: false }),
  };
  v.done();

  const accounts = await lockAccounts(client, [data.account_id]);
  const account = accounts.get(data.account_id) ?? null;
  if (account) assertActive(account, 'account_id');

  const { rows } = await client.query(
    `INSERT INTO operation
       (operation_type, operation_status, article_id, account_id, operation_amount,
        operation_date, operation_comment, loan_id, receivable_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      data.operation_type, data.operation_status, data.article_id, data.account_id,
      data.operation_amount, data.operation_date, data.operation_comment,
      data.loan_id, data.receivable_id,
    ],
  );
  if (data.operation_status === 'fact') await checkCardAfterPosting(client, account);
  return rows[0];
}

const PATCH_RULES = {
  operation_type: (v) => v.oneOf('operation_type', ['income', 'expense']),
  operation_status: (v) => v.oneOf('operation_status', ['plan', 'fact']),
  article_id: (v) => v.id('article_id'),
  account_id: (v) => v.id('account_id', { required: false }),
  operation_amount: (v) => v.money('operation_amount'),
  operation_date: (v) => v.date('operation_date'),
  operation_comment: (v) => v.text('operation_comment'),
  loan_id: (v) => v.id('loan_id', { required: false }),
  receivable_id: (v) => v.id('receivable_id', { required: false }),
};

export async function updateOperation(client, id, body) {
  const { rows: cur } = await client.query('SELECT * FROM operation WHERE operation_id = $1 FOR UPDATE', [id]);
  if (!cur.length) throw new HttpError(404, 'Операция не найдена');
  const old = cur[0];
  if (old.operation_type === 'transfer') {
    throw new HttpError(422, 'Перевод нельзя редактировать: удалите его и создайте заново');
  }

  const v = new Validator(body);
  const patch = {};
  for (const [key, rule] of Object.entries(PATCH_RULES)) {
    if (key in v.src) patch[key] = rule(v);
  }
  v.done();
  const keys = Object.keys(patch);
  if (!keys.length) throw new HttpError(400, 'Нет полей для изменения');

  const newAccountId = 'account_id' in patch ? patch.account_id : old.account_id;
  const accounts = await lockAccounts(client, [old.account_id, newAccountId]);
  if (newAccountId) assertActive(accounts.get(newAccountId), 'account_id');

  const set = keys.map((k, i) => `${k} = $${i + 2}`).join(', '); // ключи — из белого списка
  const { rows } = await client.query(
    `UPDATE operation SET ${set} WHERE operation_id = $1 RETURNING *`,
    [id, ...keys.map((k) => patch[k])],
  );
  const updated = rows[0];
  for (const accId of new Set([old.account_id, updated.account_id])) {
    if (accId) await checkCardAfterPosting(client, accounts.get(accId));
  }
  return updated;
}

export const operationsRouter = Router();

operationsRouter.post('/', wrap(async (req, res) => {
  res.status(201).json(await withTx((c) => createOperation(c, req.body)));
}));

operationsRouter.get('/', wrap(async (req, res) => {
  const v = new Validator(req.query);
  const f = {
    from: v.date('from', { required: false }),
    to: v.date('to', { required: false }),
    status: v.oneOf('status', ['plan', 'fact'], { required: false }),
    type: v.oneOf('type', ['income', 'expense', 'transfer'], { required: false }),
    article_id: v.id('article_id', { required: false }),
    account_id: v.id('account_id', { required: false }),
    limit: v.int('limit', { min: 1, max: 500, required: false }) ?? 100,
    offset: v.int('offset', { min: 0, max: 1e9, required: false }) ?? 0,
  };
  v.done();

  const where = [];
  const args = [];
  const add = (sql, value) => { args.push(value); where.push(sql.replace('?', `$${args.length}`)); };
  if (f.from) add('operation_date >= ?', f.from);
  if (f.to) add('operation_date <= ?', f.to);
  if (f.status) add('operation_status = ?', f.status);
  if (f.type) add('operation_type = ?', f.type);
  if (f.article_id) add('article_id = ?', f.article_id);
  if (f.account_id) {
    args.push(f.account_id);
    where.push(`(account_id = $${args.length} OR counterpart_account_id = $${args.length})`);
  }
  where.push('scenario_id IS NULL');
  args.push(f.limit, f.offset);

  const { rows } = await pool.query(
    `SELECT * FROM operation WHERE ${where.join(' AND ')}
      ORDER BY operation_date DESC, operation_id DESC
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );
  res.json(rows);
}));

operationsRouter.get('/:id', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM operation WHERE operation_id = $1', [paramId(req.params.id)]);
  if (!rows.length) throw new HttpError(404, 'Операция не найдена');
  res.json(rows[0]);
}));

operationsRouter.patch('/:id', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  res.json(await withTx((c) => updateOperation(c, id, req.body)));
}));

// Удаление работает и для переводов; проводки удаляются каскадом.
operationsRouter.delete('/:id', wrap(async (req, res) => {
  const id = paramId(req.params.id);
  await withTx(async (c) => {
    const r = await c.query('DELETE FROM operation WHERE operation_id = $1', [id]);
    if (!r.rowCount) throw new HttpError(404, 'Операция не найдена');
  });
  res.status(204).end();
}));
