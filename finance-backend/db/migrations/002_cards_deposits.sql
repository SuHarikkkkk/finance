-- =====================================================================
--  Миграция 002: логика кредитных карт и депозитов
--  Применить к уже созданной БД:
--    psql -v ON_ERROR_STOP=1 -d finance -f db/migrations/002_cards_deposits.sql
--  Скрипт можно запускать повторно.
-- =====================================================================
BEGIN;

-- Срок погашения начального долга карты (если не задан — считается по правилам беспроцентного периода)
ALTER TABLE credit_card ADD COLUMN IF NOT EXISTS opening_debt_due_date date;

-- До какой даты по депозиту уже начислены проценты
ALTER TABLE deposit ADD COLUMN IF NOT EXISTS interest_accrued_until date;

-- Связь планового погашения с картой (статья «Погашение кредитки», статус plan)
ALTER TABLE operation
    ADD COLUMN IF NOT EXISTS credit_card_id bigint REFERENCES credit_card (account_id) ON DELETE CASCADE;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deposit_accrued_chk') THEN
        ALTER TABLE deposit ADD CONSTRAINT deposit_accrued_chk
            CHECK (interest_accrued_until IS NULL OR interest_accrued_until >= open_date);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'operation_card_plan_chk') THEN
        ALTER TABLE operation ADD CONSTRAINT operation_card_plan_chk
            CHECK (credit_card_id IS NULL
                   OR (operation_status = 'plan' AND operation_type = 'expense'
                       AND num_nonnulls(loan_id, receivable_id, deposit_id) = 0));
    END IF;
END $$;

-- Одно плановое погашение на карту и дату
CREATE UNIQUE INDEX IF NOT EXISTS ux_operation_card_plan
    ON operation (credit_card_id, operation_date) WHERE credit_card_id IS NOT NULL;

-- Проценты и комиссии банка по кредиткам — отдельный расход (user flow «Кредитные карты»)
INSERT INTO article (article_name, article_type, is_system, system_code, sort_order)
VALUES ('Проценты и комиссии по кредиткам', 'expense', true, 'credit_interest', 1004)
ON CONFLICT (system_code) DO NOTHING;

COMMIT;
