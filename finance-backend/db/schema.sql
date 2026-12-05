-- =====================================================================
--  Сервис учёта финансов: схема PostgreSQL (14+)
--  Основа: страница «ERD» в Диаграммы.drawio, TO-BE (Н0–Н12),
--          UF «Депозиты», «Кредитные карты», «Сверка», документ UI-01..03, FR-01..FR-15
--  Запуск: psql -v ON_ERROR_STOP=1 -d <db> -f finance_schema.sql
-- =====================================================================

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Типы
-- ---------------------------------------------------------------------
CREATE TYPE article_type        AS ENUM ('income', 'expense');
CREATE TYPE period_type         AS ENUM ('week', 'month', 'quarter');
CREATE TYPE operation_type      AS ENUM ('income', 'expense', 'transfer');
CREATE TYPE operation_status    AS ENUM ('plan', 'fact');
CREATE TYPE account_kind        AS ENUM ('cash', 'bank', 'credit_card', 'deposit', 'piggy_bank');
CREATE TYPE capitalization_kind AS ENUM ('none', 'monthly', 'quarterly', 'yearly');
CREATE TYPE debt_status         AS ENUM ('active', 'closed');       -- «просрочено» вычисляется во view
CREATE TYPE scenario_status     AS ENUM ('draft', 'accepted', 'rejected');
CREATE TYPE entry_side          AS ENUM ('debit', 'credit');

-- ---------------------------------------------------------------------
-- 2. Служебные функции
-- ---------------------------------------------------------------------
CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- 3. Справочник «Статьи»  (UI-03, FR-03, FR-04)
-- ---------------------------------------------------------------------
CREATE TABLE article (
    article_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    article_name      varchar(150) NOT NULL CHECK (btrim(article_name) <> ''),
    article_type      article_type NOT NULL,
    parent_article_id bigint REFERENCES article (article_id) ON DELETE RESTRICT,
    sort_order        integer      NOT NULL DEFAULT 0,
    is_system         boolean      NOT NULL DEFAULT false,
    system_code       varchar(40)  UNIQUE,                 -- стабильный код для кода приложения
    is_archived       boolean      NOT NULL DEFAULT false,
    created_at        timestamptz  NOT NULL DEFAULT now(),
    updated_at        timestamptz  NOT NULL DEFAULT now(),
    CHECK (parent_article_id IS DISTINCT FROM article_id),
    CHECK (NOT is_system OR system_code IS NOT NULL)
);
-- уникальное имя среди «соседей» одного типа
CREATE UNIQUE INDEX ux_article_sibling_name
    ON article (COALESCE(parent_article_id, 0), article_type, lower(article_name));
CREATE INDEX ix_article_parent ON article (parent_article_id, sort_order);

CREATE FUNCTION trg_article_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    p article%ROWTYPE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.is_system THEN
            RAISE EXCEPTION 'Системную статью «%» удалять нельзя', OLD.article_name
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF NEW.parent_article_id IS NOT NULL THEN
        SELECT * INTO p FROM article WHERE article_id = NEW.parent_article_id;
        IF p.parent_article_id IS NOT NULL THEN
            RAISE EXCEPTION 'Максимальная вложенность статей — 2 уровня'
                USING ERRCODE = 'check_violation';
        END IF;
        IF p.article_type <> NEW.article_type THEN
            RAISE EXCEPTION 'Тип дочерней статьи должен совпадать с типом родителя'
                USING ERRCODE = 'check_violation';
        END IF;
        -- статья, у которой есть дети, не может сама стать дочерней (иначе глубина 3)
        IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM article WHERE parent_article_id = NEW.article_id) THEN
            RAISE EXCEPTION 'Статья с вложенными статьями не может стать дочерней'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.article_type <> OLD.article_type AND (
               EXISTS (SELECT 1 FROM operation WHERE article_id = NEW.article_id)
            OR EXISTS (SELECT 1 FROM article   WHERE parent_article_id = NEW.article_id)) THEN
            RAISE EXCEPTION 'Нельзя менять тип статьи, у которой есть операции или вложенные статьи'
                USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.is_system AND (NEW.is_system IS DISTINCT FROM OLD.is_system
                           OR NEW.system_code IS DISTINCT FROM OLD.system_code
                           OR NEW.article_type <> OLD.article_type) THEN
            RAISE EXCEPTION 'Служебные свойства системной статьи менять нельзя'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER article_rules
    BEFORE INSERT OR UPDATE OR DELETE ON article
    FOR EACH ROW EXECUTE FUNCTION trg_article_rules();
CREATE TRIGGER article_updated_at
    BEFORE UPDATE ON article
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- 4. Периоды  (FR-01)
--    Неделя — пн–вс, месяц и квартал — календарные.
-- ---------------------------------------------------------------------
CREATE TABLE period (
    period_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    period_type period_type NOT NULL,
    start_date  date NOT NULL,
    end_date    date NOT NULL,
    CHECK (end_date >= start_date),
    UNIQUE (period_type, start_date)
);
CREATE INDEX ix_period_dates ON period (start_date, end_date);

CREATE FUNCTION generate_periods(p_from date, p_to date) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    n integer := 0;
    c integer;
BEGIN
    INSERT INTO period (period_type, start_date, end_date)
    SELECT 'week', d::date, (d + interval '6 days')::date
    FROM generate_series(date_trunc('week', p_from::timestamp), p_to::timestamp, interval '1 week') d
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

    INSERT INTO period (period_type, start_date, end_date)
    SELECT 'month', d::date, (d + interval '1 month' - interval '1 day')::date
    FROM generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') d
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

    INSERT INTO period (period_type, start_date, end_date)
    SELECT 'quarter', d::date, (d + interval '3 months' - interval '1 day')::date
    FROM generate_series(date_trunc('quarter', p_from::timestamp), p_to::timestamp, interval '3 months') d
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS c = ROW_COUNT; n := n + c;

    RETURN n;
END $$;

-- ---------------------------------------------------------------------
-- 5. Счета, кредитные карты, депозиты  (Н0, Н4, Н5)
--    Депозит и кредитка — это счёт + расширение со своими параметрами.
-- ---------------------------------------------------------------------
CREATE TABLE account (
    account_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_name    varchar(150)  NOT NULL CHECK (btrim(account_name) <> ''),
    account_kind    account_kind  NOT NULL,
    currency        char(3)       NOT NULL DEFAULT 'RUB',
    -- для кредитной карты — начальный долг, для остальных — начальный остаток
    opening_balance numeric(15,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
    is_archived     boolean       NOT NULL DEFAULT false,
    created_at      timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (account_id, account_kind)                 -- нужен для составных FK ниже
);
CREATE UNIQUE INDEX ux_account_name ON account (lower(account_name));

CREATE TABLE credit_card (
    account_id          bigint PRIMARY KEY,
    account_kind        account_kind NOT NULL DEFAULT 'credit_card' CHECK (account_kind = 'credit_card'),
    credit_limit        numeric(15,2) NOT NULL CHECK (credit_limit >= 0),
    grace_period_days   smallint      NOT NULL CHECK (grace_period_days >= 0),   -- беспроцентный период
    statement_day       smallint      NOT NULL CHECK (statement_day BETWEEN 1 AND 31),
    interest_rate       numeric(6,3)  NOT NULL DEFAULT 0 CHECK (interest_rate >= 0),
    FOREIGN KEY (account_id, account_kind) REFERENCES account (account_id, account_kind) ON DELETE CASCADE
);

CREATE TABLE deposit (          -- ERD: deposit_name → account.account_name; deposit_amount → вычисляется
    account_id      bigint PRIMARY KEY,
    account_kind    account_kind NOT NULL DEFAULT 'deposit' CHECK (account_kind = 'deposit'),
    deposit_rate    numeric(6,3) NOT NULL CHECK (deposit_rate >= 0),
    open_date       date         NOT NULL,
    term_months     smallint     CHECK (term_months > 0),
    capitalization  capitalization_kind NOT NULL DEFAULT 'none',
    status          debt_status  NOT NULL DEFAULT 'active',     -- active / closed
    close_date      date,
    CHECK ((status = 'closed') = (close_date IS NOT NULL)),
    FOREIGN KEY (account_id, account_kind) REFERENCES account (account_id, account_kind) ON DELETE CASCADE
);

-- ---------------------------------------------------------------------
-- 6. Займы и «Мне должны»  (Н9)
-- ---------------------------------------------------------------------
CREATE TABLE loan (             -- пользователь взял
    loan_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    lender_name    varchar(150)  NOT NULL,
    loan_amount    numeric(15,2) NOT NULL CHECK (loan_amount > 0),
    receive_date   date          NOT NULL,
    due_date       date          NOT NULL,                  -- ERD: loan_date
    loan_rate      numeric(6,3)  NOT NULL DEFAULT 0 CHECK (loan_rate >= 0),
    loan_remaining numeric(15,2) NOT NULL,        -- заполняется триггером = loan_amount
    status         debt_status   NOT NULL DEFAULT 'active',
    created_at     timestamptz   NOT NULL DEFAULT now(),
    updated_at     timestamptz   NOT NULL DEFAULT now(),
    CHECK (due_date >= receive_date),
    CHECK (loan_remaining BETWEEN 0 AND loan_amount)
);

CREATE TABLE receivable (       -- пользователю должны (в ERD dept_* → debt_*)
    receivable_id  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    borrower_name  varchar(150)  NOT NULL,
    debt_amount    numeric(15,2) NOT NULL CHECK (debt_amount > 0),
    issue_date     date          NOT NULL,
    expected_date  date          NOT NULL,
    debt_remaining numeric(15,2) NOT NULL,
    debt_comment   text,
    status         debt_status   NOT NULL DEFAULT 'active',
    created_at     timestamptz   NOT NULL DEFAULT now(),
    updated_at     timestamptz   NOT NULL DEFAULT now(),
    CHECK (expected_date >= issue_date),
    CHECK (debt_remaining BETWEEN 0 AND debt_amount)
);

-- ---------------------------------------------------------------------
-- 7. Сценарии бюджета  (Н11, «согласовать»)
-- ---------------------------------------------------------------------
CREATE TABLE scenario (
    scenario_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scenario_name varchar(150) NOT NULL,
    status        scenario_status NOT NULL DEFAULT 'draft',
    created_at    timestamptz NOT NULL DEFAULT now(),
    resolved_at   timestamptz
);

-- ---------------------------------------------------------------------
-- 8. Операции  (UI-02, FR-05, FR-06)
-- ---------------------------------------------------------------------
-- ОТЛИЧИЕ ОТ ERD: поля ref_period_id нет. Одна операция попадает сразу в неделю,
-- месяц и квартал, поэтому период определяется по operation_date (см. v_budget).
CREATE TABLE operation (
    operation_id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scenario_id            bigint REFERENCES scenario (scenario_id) ON DELETE CASCADE,  -- NULL = основной бюджет
    article_id             bigint REFERENCES article (article_id) ON DELETE RESTRICT,
    account_id             bigint REFERENCES account (account_id) ON DELETE RESTRICT,   -- для плана может быть NULL
    counterpart_account_id bigint REFERENCES account (account_id) ON DELETE RESTRICT,   -- только для перевода
    operation_amount       numeric(15,2) NOT NULL CHECK (operation_amount > 0),
    operation_date         date          NOT NULL,
    operation_type         operation_type   NOT NULL,
    operation_status       operation_status NOT NULL DEFAULT 'fact',
    operation_comment      text,
    -- связи, которых не хватало в ERD (см. документ, раздел 6.2)
    loan_id                bigint REFERENCES loan (loan_id)             ON DELETE RESTRICT,
    receivable_id          bigint REFERENCES receivable (receivable_id) ON DELETE RESTRICT,
    deposit_id             bigint REFERENCES deposit (account_id)       ON DELETE RESTRICT,
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),

    CHECK (operation_type = 'transfer'
           OR (article_id IS NOT NULL AND counterpart_account_id IS NULL)),
    CHECK (operation_type <> 'transfer'
           OR (account_id IS NOT NULL AND counterpart_account_id IS NOT NULL
               AND account_id <> counterpart_account_id AND operation_status = 'fact')),
    CHECK (operation_status = 'plan' OR account_id IS NOT NULL),
    CHECK (scenario_id IS NULL OR operation_status = 'plan'),
    CHECK (num_nonnulls(loan_id, receivable_id, deposit_id) <= 1)
);
CREATE INDEX ix_operation_date        ON operation (operation_date);
CREATE INDEX ix_operation_article     ON operation (article_id, operation_date, operation_status);
CREATE INDEX ix_operation_account     ON operation (account_id, operation_date);
CREATE INDEX ix_operation_scenario    ON operation (scenario_id) WHERE scenario_id IS NOT NULL;
CREATE INDEX ix_operation_loan        ON operation (loan_id)       WHERE loan_id IS NOT NULL;
CREATE INDEX ix_operation_receivable  ON operation (receivable_id) WHERE receivable_id IS NOT NULL;
CREATE INDEX ix_operation_deposit     ON operation (deposit_id)    WHERE deposit_id IS NOT NULL;

-- Проводки (Дт/Кт). Одна сторона — счёт, другая — счёт или статья.
CREATE TABLE entry (
    entry_id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation_id bigint NOT NULL REFERENCES operation (operation_id) ON DELETE CASCADE,
    side         entry_side NOT NULL,
    account_id   bigint REFERENCES account (account_id) ON DELETE RESTRICT,
    article_id   bigint REFERENCES article (article_id) ON DELETE RESTRICT,
    amount       numeric(15,2) NOT NULL CHECK (amount > 0),
    CHECK (num_nonnulls(account_id, article_id) = 1)
);
CREATE INDEX ix_entry_operation ON entry (operation_id);
CREATE INDEX ix_entry_account   ON entry (account_id) WHERE account_id IS NOT NULL;

-- ---------------------------------------------------------------------
-- 9. Платежи по займам и возвраты долгов  (Н9)
-- ---------------------------------------------------------------------
CREATE TABLE loan_payment (
    payment_id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    loan_id        bigint NOT NULL REFERENCES loan (loan_id) ON DELETE CASCADE,
    operation_id   bigint UNIQUE REFERENCES operation (operation_id) ON DELETE SET NULL,
    payment_amount numeric(15,2) NOT NULL CHECK (payment_amount > 0),
    payment_date   date NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_loan_payment_loan ON loan_payment (loan_id);

CREATE TABLE receivable_return (
    return_id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    receivable_id bigint NOT NULL REFERENCES receivable (receivable_id) ON DELETE CASCADE,
    operation_id  bigint UNIQUE REFERENCES operation (operation_id) ON DELETE SET NULL,
    return_amount numeric(15,2) NOT NULL CHECK (return_amount > 0),
    return_date   date NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_receivable_return_rec ON receivable_return (receivable_id);

-- Остаток = сумма − платежи; статус closed при остатке 0.
CREATE FUNCTION trg_recalc_loan() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_id bigint := COALESCE(NEW.loan_id, OLD.loan_id);
BEGIN
    UPDATE loan l
       SET loan_remaining = l.loan_amount - COALESCE((SELECT sum(payment_amount) FROM loan_payment WHERE loan_id = v_id), 0)
     WHERE l.loan_id = v_id;                    -- CHECK (remaining >= 0) отсекает переплату
    UPDATE loan SET status = CASE WHEN loan_remaining = 0 THEN 'closed' ELSE 'active' END
     WHERE loan_id = v_id;
    RETURN NULL;
END $$;

CREATE FUNCTION trg_recalc_receivable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_id bigint := COALESCE(NEW.receivable_id, OLD.receivable_id);
BEGIN
    UPDATE receivable r
       SET debt_remaining = r.debt_amount - COALESCE((SELECT sum(return_amount) FROM receivable_return WHERE receivable_id = v_id), 0)
     WHERE r.receivable_id = v_id;
    UPDATE receivable SET status = CASE WHEN debt_remaining = 0 THEN 'closed' ELSE 'active' END
     WHERE receivable_id = v_id;
    RETURN NULL;
END $$;

CREATE FUNCTION trg_init_debt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'loan' THEN
        NEW.loan_remaining := NEW.loan_amount;
    ELSE
        NEW.debt_remaining := NEW.debt_amount;
    END IF;
    NEW.status := 'active';
    RETURN NEW;
END $$;

CREATE TRIGGER loan_init       BEFORE INSERT ON loan       FOR EACH ROW EXECUTE FUNCTION trg_init_debt();
CREATE TRIGGER receivable_init BEFORE INSERT ON receivable FOR EACH ROW EXECUTE FUNCTION trg_init_debt();

CREATE TRIGGER loan_payment_recalc
    AFTER INSERT OR UPDATE OR DELETE ON loan_payment
    FOR EACH ROW EXECUTE FUNCTION trg_recalc_loan();
CREATE TRIGGER receivable_return_recalc
    AFTER INSERT OR UPDATE OR DELETE ON receivable_return
    FOR EACH ROW EXECUTE FUNCTION trg_recalc_receivable();

-- ---------------------------------------------------------------------
-- 10. Сверка баланса  (Н8, FR-15)
-- ---------------------------------------------------------------------
CREATE TABLE balance_check (
    check_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    check_period_id bigint NOT NULL UNIQUE REFERENCES period (period_id) ON DELETE RESTRICT,
    check_datetime timestamptz NOT NULL DEFAULT now(),
    is_checked     boolean NOT NULL DEFAULT false
);

CREATE TABLE balance_check_line (
    line_id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    check_id           bigint NOT NULL REFERENCES balance_check (check_id) ON DELETE CASCADE,
    account_id         bigint NOT NULL REFERENCES account (account_id) ON DELETE RESTRICT,
    calculated_balance numeric(15,2) NOT NULL,           -- по проводкам
    actual_balance     numeric(15,2) NOT NULL,           -- ввёл пользователь
    difference         numeric(15,2) GENERATED ALWAYS AS (actual_balance - calculated_balance) STORED,
    UNIQUE (check_id, account_id)
);

-- Дата попадает в сверенный период? (любой ширины: неделя, месяц, квартал)
CREATE FUNCTION is_date_locked(d date) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1
          FROM balance_check bc
          JOIN period p ON p.period_id = bc.check_period_id
         WHERE bc.is_checked AND d BETWEEN p.start_date AND p.end_date);
$$;

-- ---------------------------------------------------------------------
-- 11. Правила операций: блокировка сверенных периодов, согласованность типа
-- ---------------------------------------------------------------------
CREATE FUNCTION trg_operation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    a article%ROWTYPE;
BEGIN
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        IF OLD.scenario_id IS NULL AND is_date_locked(OLD.operation_date) THEN
            RAISE EXCEPTION 'Период сверен: операция % изменению не подлежит', OLD.operation_id
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    IF NEW.scenario_id IS NULL AND is_date_locked(NEW.operation_date) THEN
        RAISE EXCEPTION 'Дата % попадает в сверенный период', NEW.operation_date
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.article_id IS NOT NULL THEN
        SELECT * INTO a FROM article WHERE article_id = NEW.article_id;
        IF a.is_archived THEN
            IF TG_OP = 'INSERT' THEN
                RAISE EXCEPTION 'Статья «%» в архиве', a.article_name USING ERRCODE = 'check_violation';
            ELSIF NEW.article_id IS DISTINCT FROM OLD.article_id THEN
                RAISE EXCEPTION 'Статья «%» в архиве', a.article_name USING ERRCODE = 'check_violation';
            END IF;
        END IF;
        -- для перевода статья нужна только для отчётности (напр. «Накопления»), тип не сверяем
        IF NEW.operation_type <> 'transfer' AND a.article_type::text <> NEW.operation_type::text THEN
            RAISE EXCEPTION 'Тип операции (%) не совпадает с типом статьи «%»', NEW.operation_type, a.article_name
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER operation_guard
    BEFORE INSERT OR UPDATE OR DELETE ON operation
    FOR EACH ROW EXECUTE FUNCTION trg_operation_guard();
CREATE TRIGGER operation_updated_at
    BEFORE UPDATE ON operation
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Автоматические проводки для факта (план баланс не двигает):
--   доход:    Дт счёт      / Кт статья
--   расход:   Дт статья    / Кт счёт
--   перевод:  Дт получатель/ Кт отправитель
-- Для кредитки (пассив) Кт увеличивает долг, Дт — гасит его.
CREATE FUNCTION trg_operation_post() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM entry WHERE operation_id = NEW.operation_id;
    IF NEW.operation_status <> 'fact' THEN
        RETURN NULL;
    END IF;

    IF NEW.operation_type = 'income' THEN
        INSERT INTO entry (operation_id, side, account_id, amount) VALUES (NEW.operation_id, 'debit',  NEW.account_id, NEW.operation_amount);
        INSERT INTO entry (operation_id, side, article_id, amount) VALUES (NEW.operation_id, 'credit', NEW.article_id, NEW.operation_amount);
    ELSIF NEW.operation_type = 'expense' THEN
        INSERT INTO entry (operation_id, side, article_id, amount) VALUES (NEW.operation_id, 'debit',  NEW.article_id, NEW.operation_amount);
        INSERT INTO entry (operation_id, side, account_id, amount) VALUES (NEW.operation_id, 'credit', NEW.account_id, NEW.operation_amount);
    ELSE
        INSERT INTO entry (operation_id, side, account_id, amount) VALUES (NEW.operation_id, 'debit',  NEW.counterpart_account_id, NEW.operation_amount);
        INSERT INTO entry (operation_id, side, account_id, amount) VALUES (NEW.operation_id, 'credit', NEW.account_id, NEW.operation_amount);
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER operation_post
    AFTER INSERT OR UPDATE ON operation
    FOR EACH ROW EXECUTE FUNCTION trg_operation_post();

-- Страховка: Σ Дт = Σ Кт по каждой операции (проверка в конце транзакции)
CREATE FUNCTION trg_entry_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_op bigint := COALESCE(NEW.operation_id, OLD.operation_id);
    v_diff numeric;
BEGIN
    SELECT COALESCE(sum(CASE side WHEN 'debit' THEN amount ELSE -amount END), 0)
      INTO v_diff FROM entry WHERE operation_id = v_op;
    IF v_diff <> 0 THEN
        RAISE EXCEPTION 'Проводки операции % не сбалансированы (разница %)', v_op, v_diff
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER entry_balanced
    AFTER INSERT OR UPDATE OR DELETE ON entry
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION trg_entry_balanced();

-- ---------------------------------------------------------------------
-- 12. Журнал действий и откат  (Н12, NFR-04: до 20 шагов)
--     Причину действия (например, снятие сверки) приложение передаёт так:
--        SET LOCAL app.action_reason = 'текст';
-- ---------------------------------------------------------------------
CREATE TABLE action_log (
    log_id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    action_at    timestamptz NOT NULL DEFAULT now(),
    action_type  varchar(10)  NOT NULL CHECK (action_type IN ('insert', 'update', 'delete')),
    entity_table varchar(60)  NOT NULL,
    entity_id    bigint,
    old_data     jsonb,
    new_data     jsonb,
    reason       text,
    is_undone    boolean NOT NULL DEFAULT false
);
CREATE INDEX ix_action_log_at ON action_log (action_at DESC, log_id DESC);
CREATE INDEX ix_action_log_entity ON action_log (entity_table, entity_id);

CREATE FUNCTION trg_log_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    pk   text := TG_ARGV[0];
    j    jsonb := to_jsonb(CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END);
BEGIN
    INSERT INTO action_log (action_type, entity_table, entity_id, old_data, new_data, reason)
    VALUES (lower(TG_OP), TG_TABLE_NAME, (j ->> pk)::bigint,
            CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END,
            CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) END,
            NULLIF(current_setting('app.action_reason', true), ''));
    RETURN NULL;
END $$;

CREATE TRIGGER log_article          AFTER INSERT OR UPDATE OR DELETE ON article           FOR EACH ROW EXECUTE FUNCTION trg_log_change('article_id');
CREATE TRIGGER log_account          AFTER INSERT OR UPDATE OR DELETE ON account           FOR EACH ROW EXECUTE FUNCTION trg_log_change('account_id');
CREATE TRIGGER log_operation        AFTER INSERT OR UPDATE OR DELETE ON operation         FOR EACH ROW EXECUTE FUNCTION trg_log_change('operation_id');
CREATE TRIGGER log_balance_check    AFTER INSERT OR UPDATE OR DELETE ON balance_check     FOR EACH ROW EXECUTE FUNCTION trg_log_change('check_id');
CREATE TRIGGER log_loan             AFTER INSERT OR UPDATE OR DELETE ON loan              FOR EACH ROW EXECUTE FUNCTION trg_log_change('loan_id');
CREATE TRIGGER log_loan_payment     AFTER INSERT OR UPDATE OR DELETE ON loan_payment      FOR EACH ROW EXECUTE FUNCTION trg_log_change('payment_id');
CREATE TRIGGER log_receivable       AFTER INSERT OR UPDATE OR DELETE ON receivable        FOR EACH ROW EXECUTE FUNCTION trg_log_change('receivable_id');
CREATE TRIGGER log_receivable_ret   AFTER INSERT OR UPDATE OR DELETE ON receivable_return FOR EACH ROW EXECUTE FUNCTION trg_log_change('return_id');
CREATE TRIGGER log_scenario         AFTER INSERT OR UPDATE OR DELETE ON scenario          FOR EACH ROW EXECUTE FUNCTION trg_log_change('scenario_id');

CREATE TRIGGER loan_updated_at       BEFORE UPDATE ON loan       FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER receivable_updated_at BEFORE UPDATE ON receivable FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------
-- 13. Представления
-- ---------------------------------------------------------------------

-- Остатки счетов. Активы: Дт − Кт; кредитка (долг): начальный долг + Кт − Дт.
CREATE VIEW v_account_balance AS
SELECT a.account_id, a.account_name, a.account_kind, a.is_archived,
       CASE WHEN a.account_kind = 'credit_card'
            THEN a.opening_balance + COALESCE(sum(CASE e.side WHEN 'credit' THEN e.amount ELSE -e.amount END), 0)
            ELSE a.opening_balance + COALESCE(sum(CASE e.side WHEN 'debit'  THEN e.amount ELSE -e.amount END), 0)
       END AS balance          -- для credit_card это размер долга
FROM account a
LEFT JOIN entry e ON e.account_id = a.account_id
GROUP BY a.account_id;

-- Главная таблица (UI-01): план, факт, отклонение = План − Факт.
-- Основной бюджет (scenario_id IS NULL). Итоги по родителю считает приложение.
CREATE VIEW v_budget AS
SELECT p.period_id, p.period_type, p.start_date, p.end_date,
       ar.article_id, ar.article_name, ar.article_type, ar.parent_article_id, ar.sort_order,
       COALESCE(sum(o.operation_amount) FILTER (WHERE o.operation_status = 'plan'), 0) AS plan_amount,
       COALESCE(sum(o.operation_amount) FILTER (WHERE o.operation_status = 'fact'), 0) AS fact_amount,
       COALESCE(sum(o.operation_amount) FILTER (WHERE o.operation_status = 'plan'), 0)
     - COALESCE(sum(o.operation_amount) FILTER (WHERE o.operation_status = 'fact'), 0) AS deviation,
       EXISTS (SELECT 1 FROM balance_check bc WHERE bc.check_period_id = p.period_id AND bc.is_checked) AS is_reconciled
FROM period p
CROSS JOIN article ar
LEFT JOIN operation o
       ON o.article_id = ar.article_id
      AND o.scenario_id IS NULL
      AND o.operation_date BETWEEN p.start_date AND p.end_date
WHERE NOT ar.is_archived
GROUP BY p.period_id, ar.article_id;

CREATE VIEW v_loan AS
SELECT l.*,
       (l.status = 'active' AND l.due_date < current_date)                              AS is_overdue,
       (l.status = 'active' AND l.due_date BETWEEN current_date AND current_date + 3)   AS is_due_soon
FROM loan l;

CREATE VIEW v_receivable AS
SELECT r.*,
       (r.status = 'active' AND r.expected_date < current_date)                             AS is_overdue,
       (r.status = 'active' AND r.expected_date BETWEEN current_date AND current_date + 3)  AS is_due_soon
FROM receivable r;

-- ---------------------------------------------------------------------
-- 14. Начальные данные
-- ---------------------------------------------------------------------
INSERT INTO article (article_name, article_type, is_system, system_code, sort_order) VALUES
    ('Накопления',                'expense', true, 'savings',            1000),
    ('Возврат займа',             'expense', true, 'loan_return',        1001),
    ('Погашение кредитки',        'expense', true, 'credit_repayment',   1002),
    ('Корректировка (расход)',    'expense', true, 'correction_expense', 1003),
    ('Проценты по депозитам',     'income',  true, 'deposit_interest',   1000),
    ('Корректировка (доход)',     'income',  true, 'correction_income',  1001);

SELECT generate_periods(date '2026-01-01', date '2028-12-31');

COMMIT;
