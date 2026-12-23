-- =====================================================================
--  Миграция 003: займы и годовое планирование бюджета
--  Применить: psql -v ON_ERROR_STOP=1 -d finance -f db/migrations/003_loans_budget.sql
--  Требует миграцию 002. Скрипт можно запускать повторно.
-- =====================================================================
BEGIN;

-- Системная статья дохода: деньги, полученные в долг
INSERT INTO article (article_name, article_type, is_system, system_code, sort_order)
VALUES ('Получение займа', 'income', true, 'loan_receipt', 1002)
ON CONFLICT (system_code) DO NOTHING;

-- Платёж по займу не должен переживать свою операцию: удалили операцию — остаток займа пересчитался
ALTER TABLE loan_payment DROP CONSTRAINT IF EXISTS loan_payment_operation_id_fkey;
ALTER TABLE loan_payment ADD CONSTRAINT loan_payment_operation_id_fkey
    FOREIGN KEY (operation_id) REFERENCES operation (operation_id) ON DELETE CASCADE;

-- Одно плановое погашение на заём (основной бюджет)
CREATE UNIQUE INDEX IF NOT EXISTS ux_operation_loan_plan
    ON operation (loan_id)
    WHERE operation_status = 'plan' AND scenario_id IS NULL AND loan_id IS NOT NULL;

-- Месячная плановая запись годового бюджета: статья × месяц (дата операции = 1-е число месяца)
ALTER TABLE operation ADD COLUMN IF NOT EXISTS budget_month date;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operation_budget_month_chk') THEN
        ALTER TABLE operation ADD CONSTRAINT operation_budget_month_chk
            CHECK (budget_month IS NULL
                   OR (operation_status = 'plan' AND operation_type IN ('income', 'expense')
                       AND scenario_id IS NULL AND article_id IS NOT NULL
                       AND operation_date = budget_month AND EXTRACT(day FROM budget_month) = 1
                       AND num_nonnulls(loan_id, receivable_id, deposit_id, credit_card_id) = 0));
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_operation_budget_cell
    ON operation (article_id, budget_month) WHERE budget_month IS NOT NULL;

COMMIT;
