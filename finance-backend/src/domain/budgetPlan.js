import { HttpError, toHttpError } from '../errors.js';
import { toCents, fromCents } from './money.js';
import { fmt, addMonths } from './dates.js';

// Ячейка годового бюджета «статья × месяц» хранится как одна плановая операция на 1-е число месяца
// (operation.budget_month). Пользователь задаёт ИТОГ за месяц; автоматические плановые операции
// (погашение карт и займов, ручные плановые операции) в итог входят, ручная запись добирает разницу.
export async function setCell(client, { articleId, year, month, amount }) {
  const { rows: [art] } = await client.query(
    'SELECT article_id, article_name, article_type, is_archived FROM article WHERE article_id = $1', [articleId]);
  if (!art) throw new HttpError(404, 'Статья не найдена');
  if (art.is_archived) throw new HttpError(422, `Статья «${art.article_name}» в архиве`);

  const start = fmt(year, month, 1);
  const next = addMonths(start, 1);
  const { rows: [agg] } = await client.query(
    `SELECT COALESCE(SUM(operation_amount), 0) AS other FROM operation
      WHERE article_id = $1 AND scenario_id IS NULL AND operation_status = 'plan' AND budget_month IS NULL
        AND operation_date >= $2::date AND operation_date < $3::date`,
    [articleId, start, next],
  );
  const { rows: [cell] } = await client.query(
    'SELECT operation_id, operation_amount FROM operation WHERE article_id = $1 AND budget_month = $2::date FOR UPDATE',
    [articleId, start],
  );

  const manual = toCents(amount) - toCents(agg.other);
  if (manual < 0) {
    throw new HttpError(422, `В ${start.slice(0, 7)} по статье уже запланировано ${fromCents(toCents(agg.other))}: итог не может быть меньше`,
      { planned_otherwise: fromCents(toCents(agg.other)) });
  }
  const out = { article_id: articleId, year, month, plan_total: fromCents(toCents(amount)), manual: fromCents(manual) };

  if (manual === 0) {
    if (cell) await client.query('DELETE FROM operation WHERE operation_id = $1', [cell.operation_id]);
    return { ...out, action: cell ? 'deleted' : 'none' };
  }
  if (cell) {
    if (toCents(cell.operation_amount) !== manual) {
      await client.query('UPDATE operation SET operation_amount = $2 WHERE operation_id = $1', [cell.operation_id, fromCents(manual)]);
    }
    return { ...out, action: 'updated' };
  }
  await client.query(
    `INSERT INTO operation (operation_type, operation_status, article_id, operation_amount,
                            operation_date, operation_comment, budget_month)
     VALUES ($1, 'plan', $2, $3, $4, 'Годовой бюджет', $4)`,
    [art.article_type, articleId, fromCents(manual), start],
  );
  return { ...out, action: 'created' };
}

// Массовые операции не должны падать из-за одного сверенного месяца: каждая ячейка в своём SAVEPOINT.
export async function trySetCell(client, args) {
  await client.query('SAVEPOINT budget_cell');
  try {
    const r = await setCell(client, args);
    await client.query('RELEASE SAVEPOINT budget_cell');
    return { ok: true, ...r };
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT budget_cell');
    const he = toHttpError(e);
    if (he.status !== 422) throw he;
    return { ok: false, article_id: args.articleId, month: args.month, reason: he.message };
  }
}

// Заполнить строку: одна сумма на каждый месяц либо годовая сумма поровну (остаток копеек — первым месяцам).
export async function fillRow(client, { articleId, year, amount, annualAmount, fromMonth = 1, toMonth = 12 }) {
  const months = [];
  for (let m = fromMonth; m <= toMonth; m++) months.push(m);
  let cents;
  if (annualAmount != null) {
    const total = toCents(annualAmount);
    const base = Math.floor(total / months.length);
    const rest = total - base * months.length;
    cents = months.map((_, i) => base + (i < rest ? 1 : 0));
  } else {
    cents = months.map(() => toCents(amount));
  }
  const results = [];
  for (let i = 0; i < months.length; i++) {
    results.push(await trySetCell(client, { articleId, year, month: months[i], amount: fromCents(cents[i]) }));
  }
  return results;
}

const scale = (cents, factorTenThousandths) =>
  Number((BigInt(cents) * BigInt(factorTenThousandths) + 5000n) / 10000n);

// Перенос бюджета с прошлого года: source = plan (ручные плановые суммы) или fact (фактические итоги).
// factor — коэффициент, например 1.08 для +8%. Уже заполненные ячейки не трогаем без overwrite.
export async function copyYear(client, { fromYear, toYear, source, factorTenThousandths, overwrite }) {
  const a = fmt(fromYear, 1, 1);
  const b = fmt(fromYear + 1, 1, 1);
  const { rows } = source === 'plan'
    ? await client.query(
      `SELECT article_id, EXTRACT(MONTH FROM budget_month)::int AS month, operation_amount AS amount
         FROM operation WHERE budget_month >= $1::date AND budget_month < $2::date`, [a, b])
    : await client.query(
      `SELECT o.article_id, EXTRACT(MONTH FROM o.operation_date)::int AS month, SUM(o.operation_amount) AS amount
         FROM operation o JOIN article ar ON ar.article_id = o.article_id
        WHERE o.scenario_id IS NULL AND o.operation_status = 'fact' AND o.operation_type IN ('income', 'expense')
          AND NOT ar.is_system AND o.operation_date >= $1::date AND o.operation_date < $2::date
        GROUP BY o.article_id, EXTRACT(MONTH FROM o.operation_date)`, [a, b]);

  const { rows: existing } = await client.query(
    `SELECT article_id, EXTRACT(MONTH FROM budget_month)::int AS month FROM operation
      WHERE budget_month >= $1::date AND budget_month < $2::date`, [fmt(toYear, 1, 1), fmt(toYear + 1, 1, 1)]);
  const taken = new Set(existing.map((r) => `${r.article_id}:${r.month}`));

  const out = { copied: 0, skipped: [] };
  for (const r of rows) {
    const cents = scale(toCents(r.amount), factorTenThousandths);
    if (cents <= 0) continue;
    if (!overwrite && taken.has(`${r.article_id}:${r.month}`)) {
      out.skipped.push({ article_id: r.article_id, month: r.month, reason: 'ячейка уже заполнена' });
      continue;
    }
    const res = await trySetCell(client, { articleId: r.article_id, year: toYear, month: r.month, amount: fromCents(cents) });
    if (res.ok) out.copied++;
    else out.skipped.push({ article_id: res.article_id, month: res.month, reason: res.reason });
  }
  return out;
}
