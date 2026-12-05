import { HttpError } from './errors.js';

// Блокируем счета в порядке возрастания id — так параллельные запросы не уходят в deadlock,
// а проверки остатка внутри транзакции не гоняются друг с другом.
export async function lockAccounts(client, ids) {
  const uniq = [...new Set(ids.filter(Boolean))].sort((a, b) => a - b);
  const map = new Map();
  if (!uniq.length) return map;
  const { rows } = await client.query(
    `SELECT account_id, account_name, account_kind, is_archived
       FROM account WHERE account_id = ANY($1::bigint[])
      ORDER BY account_id FOR UPDATE`,
    [uniq],
  );
  for (const r of rows) map.set(r.account_id, r);
  for (const id of uniq) {
    if (!map.has(id)) throw new HttpError(404, `Счёт ${id} не найден`);
  }
  return map;
}

export function assertActive(account, field) {
  if (account.is_archived) {
    throw new HttpError(422, `Счёт «${account.account_name}» в архиве`, { [field]: 'Счёт в архиве' });
  }
}

// Остаток не должен уйти в минус (для кредитки balance = долг, минус = переплата).
export async function assertNotNegative(client, accountId, message) {
  const { rows } = await client.query('SELECT balance < 0 AS negative FROM v_account_balance WHERE account_id = $1', [accountId]);
  if (rows[0]?.negative) throw new HttpError(422, message);
}

export async function assertCardWithinLimit(client, accountId) {
  const { rows } = await client.query(
    `SELECT b.balance > cc.credit_limit AS over, cc.credit_limit
       FROM v_account_balance b JOIN credit_card cc ON cc.account_id = b.account_id
      WHERE b.account_id = $1`,
    [accountId],
  );
  if (rows[0]?.over) {
    throw new HttpError(422, 'Превышен кредитный лимит карты', { credit_limit: rows[0].credit_limit });
  }
}

// Проверки после проводки: триггер БД уже пересчитал остатки внутри транзакции,
// при нарушении бросаем ошибку — withTx откатит всё.
export async function checkCardAfterPosting(client, account) {
  if (account?.account_kind !== 'credit_card') return;
  await assertCardWithinLimit(client, account.account_id);
  await assertNotNegative(client, account.account_id, 'Операция делает долг по карте отрицательным');
}
