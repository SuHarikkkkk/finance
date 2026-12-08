/**
 * Репозиторий данных главной таблицы бюджета (демо-набор + сохранение в CryptoStore + снапшоты Undo/Redo).
 */
window.BudgetRepository = (() => {
  const STORAGE_KEY = 'budget_data_v1';

  function createDefaultData() {
    return {
      initial_balance: 108000,
      locked_periods: {
        w11: true
      },
      articles: [
        { article_id: 1, article_name: 'Зарплата', article_type: 'income', parent_article_id: null, sort_order: 10, is_system: false },
        { article_id: 2, article_name: 'Проценты по депозитам', article_type: 'income', parent_article_id: null, sort_order: 20, is_system: false },

        { article_id: 10, article_name: 'Еда', article_type: 'expense', parent_article_id: null, sort_order: 10, is_system: false },
        { article_id: 11, article_name: 'Продукты', article_type: 'expense', parent_article_id: 10, sort_order: 11, is_system: false },
        { article_id: 12, article_name: 'Кафе', article_type: 'expense', parent_article_id: 10, sort_order: 12, is_system: false },

        { article_id: 20, article_name: 'Транспорт', article_type: 'expense', parent_article_id: null, sort_order: 20, is_system: false },
        { article_id: 21, article_name: 'Бензин', article_type: 'expense', parent_article_id: 20, sort_order: 21, is_system: false },

        { article_id: 30, article_name: 'Накопления', article_type: 'expense', parent_article_id: null, sort_order: 30, is_system: true },
        { article_id: 40, article_name: 'Возврат займа', article_type: 'expense', parent_article_id: null, sort_order: 40, is_system: true }
      ],
      periods_by_scale: {
        week: [
          { period_id: 'w12', label: 'Нед 12', sub_label: '09.11 – 15.11', is_current: true, is_future: false },
          { period_id: 'w11', label: 'Нед 11', sub_label: '02.11 – 08.11', is_current: false, is_future: false },
          { period_id: 'w13', label: 'Нед 13', sub_label: '16.11 – 22.11', is_current: false, is_future: true },
          { period_id: 'w14', label: 'Нед 14', sub_label: '23.11 – 29.11', is_current: false, is_future: true }
        ],
        month: [
          { period_id: 'm11', label: 'Ноябрь', sub_label: '01.11 – 30.11', is_current: true, is_future: false },
          { period_id: 'm10', label: 'Октябрь', sub_label: '01.10 – 31.10', is_current: false, is_future: false },
          { period_id: 'm12', label: 'Декабрь', sub_label: '01.12 – 31.12', is_current: false, is_future: true }
        ],
        quarter: [
          { period_id: 'q4', label: 'IV квартал', sub_label: 'Окт – Дек', is_current: true, is_future: false },
          { period_id: 'q3', label: 'III квартал', sub_label: 'Июл – Сен', is_current: false, is_future: false },
          { period_id: 'q1_next', label: 'I квартал', sub_label: 'Янв – Мар', is_current: false, is_future: true }
        ]
      },
      operations: [
        // Нед 12 (текущая)
        { operation_id: 101, article_id: 1, period_id: 'w12', operation_status: 'plan', amount: 40000 },
        { operation_id: 102, article_id: 1, period_id: 'w12', operation_status: 'fact', amount: 40000 },
        { operation_id: 103, article_id: 2, period_id: 'w12', operation_status: 'fact', amount: 350 },
        { operation_id: 104, article_id: 11, period_id: 'w12', operation_status: 'plan', amount: 6000 },
        { operation_id: 105, article_id: 11, period_id: 'w12', operation_status: 'fact', amount: 6800 },
        { operation_id: 106, article_id: 12, period_id: 'w12', operation_status: 'plan', amount: 2000 },
        { operation_id: 107, article_id: 12, period_id: 'w12', operation_status: 'fact', amount: 1500 },
        { operation_id: 108, article_id: 21, period_id: 'w12', operation_status: 'plan', amount: 3000 },
        { operation_id: 109, article_id: 21, period_id: 'w12', operation_status: 'fact', amount: 2900 },
        { operation_id: 110, article_id: 30, period_id: 'w12', operation_status: 'plan', amount: 5000 },
        { operation_id: 111, article_id: 30, period_id: 'w12', operation_status: 'fact', amount: 5000 },

        // Нед 11 (сверено)
        { operation_id: 201, article_id: 1, period_id: 'w11', operation_status: 'plan', amount: 40000 },
        { operation_id: 202, article_id: 1, period_id: 'w11', operation_status: 'fact', amount: 40000 },
        { operation_id: 203, article_id: 2, period_id: 'w11', operation_status: 'fact', amount: 350 },
        { operation_id: 204, article_id: 11, period_id: 'w11', operation_status: 'plan', amount: 6000 },
        { operation_id: 205, article_id: 11, period_id: 'w11', operation_status: 'fact', amount: 6800 },
        { operation_id: 206, article_id: 12, period_id: 'w11', operation_status: 'plan', amount: 2000 },
        { operation_id: 207, article_id: 12, period_id: 'w11', operation_status: 'fact', amount: 1500 },
        { operation_id: 208, article_id: 21, period_id: 'w11', operation_status: 'plan', amount: 3000 },
        { operation_id: 209, article_id: 21, period_id: 'w11', operation_status: 'fact', amount: 2900 },
        { operation_id: 210, article_id: 30, period_id: 'w11', operation_status: 'plan', amount: 5000 },
        { operation_id: 211, article_id: 30, period_id: 'w11', operation_status: 'fact', amount: 5000 },

        // Нед 13 (план на будущее)
        { operation_id: 301, article_id: 1, period_id: 'w13', operation_status: 'plan', amount: 40000 },
        { operation_id: 302, article_id: 11, period_id: 'w13', operation_status: 'plan', amount: 6000 },
        { operation_id: 303, article_id: 12, period_id: 'w13', operation_status: 'plan', amount: 2000 },
        { operation_id: 304, article_id: 21, period_id: 'w13', operation_status: 'plan', amount: 3000 },
        { operation_id: 305, article_id: 30, period_id: 'w13', operation_status: 'plan', amount: 5000 },

        // Нед 14 (план на будущее)
        { operation_id: 401, article_id: 1, period_id: 'w14', operation_status: 'plan', amount: 40000 },
        { operation_id: 402, article_id: 11, period_id: 'w14', operation_status: 'plan', amount: 6500 },
        { operation_id: 403, article_id: 12, period_id: 'w14', operation_status: 'plan', amount: 2000 },
        { operation_id: 404, article_id: 21, period_id: 'w14', operation_status: 'plan', amount: 3000 },
        { operation_id: 405, article_id: 30, period_id: 'w14', operation_status: 'plan', amount: 5000 },

        // Агрегированные данные для месяца и квартала
        { operation_id: 501, article_id: 1, period_id: 'm11', operation_status: 'plan', amount: 160000 },
        { operation_id: 502, article_id: 1, period_id: 'm11', operation_status: 'fact', amount: 160000 },
        { operation_id: 503, article_id: 11, period_id: 'm11', operation_status: 'plan', amount: 24500 },
        { operation_id: 504, article_id: 11, period_id: 'm11', operation_status: 'fact', amount: 25200 },
        { operation_id: 505, article_id: 12, period_id: 'm11', operation_status: 'plan', amount: 8000 },
        { operation_id: 506, article_id: 12, period_id: 'm11', operation_status: 'fact', amount: 6500 },
        { operation_id: 507, article_id: 21, period_id: 'm11', operation_status: 'plan', amount: 12000 },
        { operation_id: 508, article_id: 21, period_id: 'm11', operation_status: 'fact', amount: 11600 },
        { operation_id: 509, article_id: 30, period_id: 'm11', operation_status: 'plan', amount: 20000 },
        { operation_id: 510, article_id: 30, period_id: 'm11', operation_status: 'fact', amount: 20000 },

        { operation_id: 601, article_id: 1, period_id: 'q4', operation_status: 'plan', amount: 480000 },
        { operation_id: 602, article_id: 1, period_id: 'q4', operation_status: 'fact', amount: 320000 },
        { operation_id: 603, article_id: 11, period_id: 'q4', operation_status: 'plan', amount: 72000 },
        { operation_id: 604, article_id: 11, period_id: 'q4', operation_status: 'fact', amount: 51000 },
        { operation_id: 605, article_id: 30, period_id: 'q4', operation_status: 'plan', amount: 60000 },
        { operation_id: 606, article_id: 30, period_id: 'q4', operation_status: 'fact', amount: 40000 }
      ]
    };
  }

  let data = (window.CryptoStore && window.CryptoStore.getItem(STORAGE_KEY, null)) || createDefaultData();

  function persist() {
    if (window.CryptoStore) {
      window.CryptoStore.setItem(STORAGE_KEY, data);
    }
  }

  function getPeriods(scale) {
    return (data.periods_by_scale && data.periods_by_scale[scale]) || [];
  }

  function getOrderedArticlesByType(articleType) {
    const typed = (data.articles || [])
      .filter((a) => a.article_type === articleType)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

    const roots = typed.filter((a) => !a.parent_article_id);
    const ordered = [];

    roots.forEach((root) => {
      ordered.push({ ...root, isChild: false });
      const children = typed.filter((c) => c.parent_article_id === root.article_id);
      children.forEach((child) => {
        ordered.push({ ...child, isChild: true });
      });
    });

    return ordered;
  }

  function sumOperationsForArticleAndPeriod(article, period, status) {
    const children = (data.articles || []).filter((a) => a.parent_article_id === article.article_id);
    const targetIds = children.length > 0
      ? [article.article_id, ...children.map((c) => c.article_id)]
      : [article.article_id];

    return (data.operations || [])
      .filter(
        (op) =>
          targetIds.includes(op.article_id) &&
          op.period_id === period.period_id &&
          op.operation_status === status
      )
      .reduce((acc, op) => acc + (Number(op.amount) || 0), 0);
  }

  function getOperationsForCell(articleId, periodId) {
    return (data.operations || []).filter(
      (op) => op.article_id === articleId && op.period_id === periodId
    );
  }

  function getInitialBalance() {
    return Number(data.initial_balance) || 0;
  }

  function isPeriodLocked(periodId) {
    return Boolean(data.locked_periods && data.locked_periods[periodId]);
  }

  function togglePeriodReconcile(periodId) {
    if (!data.locked_periods) data.locked_periods = {};
    data.locked_periods[periodId] = !data.locked_periods[periodId];
    persist();
    return Boolean(data.locked_periods[periodId]);
  }

  function getSnapshot() {
    return JSON.parse(JSON.stringify(data));
  }

  function restoreSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return false;
    data = JSON.parse(JSON.stringify(snapshot));
    persist();
    return true;
  }

  function validateAndImportSnapshot(rawObj) {
    if (!rawObj || typeof rawObj !== 'object') {
      return { ok: false, message: 'Файл должен содержать JSON-объект.' };
    }
    if (!Array.isArray(rawObj.articles) || !Array.isArray(rawObj.operations) || !rawObj.periods_by_scale) {
      return { ok: false, message: 'Неверная структура файла: отсутствуют обязательные разделы (articles, operations, periods_by_scale).' };
    }
    data = JSON.parse(JSON.stringify(rawObj));
    persist();
    return { ok: true };
  }

  return {
    getPeriods,
    getOrderedArticlesByType,
    sumOperationsForArticleAndPeriod,
    getOperationsForCell,
    getInitialBalance,
    isPeriodLocked,
    togglePeriodReconcile,
    getSnapshot,
    restoreSnapshot,
    validateAndImportSnapshot
  };
})();
