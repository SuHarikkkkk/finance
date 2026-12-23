/**
 * Модальное окно «Сверка баланса» (открывается кнопкой из раздела «Бюджет»):
 * явное применение фильтров, валидация даты и расчёт по GET /api/budget/balance.
 */
window.ReconciliationSection = (() => {
  const {
    state,
    getTodayISO,
    formatExactMoney,
    isValidDateInput,
    createEl
  } = window.AppCore;

  const dom = {
    openBtn: document.getElementById('open-reconciliation-modal-btn'),
    backdrop: document.getElementById('reconciliation-modal-backdrop'),
    closeBtn: document.getElementById('close-reconciliation-modal-btn'),
    form: document.getElementById('reconciliation-filter-form'),
    yearInput: document.getElementById('rec-year-input'),
    granularitySelect: document.getElementById('rec-granularity-select'),
    todayInput: document.getElementById('rec-today-input'),
    refreshBtn: document.getElementById('rec-refresh-btn'),
    banner: document.getElementById('rec-banner'),
    errorEl: document.getElementById('rec-error'),
    tbody: document.getElementById('rec-tbody')
  };

  const STATE_LABELS = {
    past: 'Прошедший',
    current: 'Текущий',
    future: 'Будущий'
  };

  function showBanner(msg) {
    if (!dom.banner) return;
    if (!msg) {
      dom.banner.textContent = '';
      dom.banner.classList.add('hidden');
      return;
    }
    dom.banner.textContent = msg;
    dom.banner.classList.remove('hidden');
  }

  function showError(msg) {
    if (!dom.errorEl) return;
    if (!msg) {
      dom.errorEl.textContent = '';
      dom.errorEl.classList.add('hidden');
      return;
    }
    dom.errorEl.textContent = msg;
    dom.errorEl.classList.remove('hidden');
  }

  function renderRows(rows) {
    if (!dom.tbody) return;
    dom.tbody.innerHTML = '';

    if (!Array.isArray(rows) || !rows.length) {
      const tr = document.createElement('tr');
      const td = createEl('td', 'muted-cell', 'Нет данных для сверки.');
      td.colSpan = 8;
      tr.appendChild(td);
      dom.tbody.appendChild(tr);
      return;
    }

    rows.forEach((r) => {
      const tr = document.createElement('tr');
      tr.appendChild(createEl('td', '', r.label || '—'));
      tr.appendChild(createEl('td', '', STATE_LABELS[r.state] || r.state || '—'));
      tr.appendChild(createEl('td', 'num-col', formatExactMoney(r.opening)));
      tr.appendChild(
        createEl(
          'td',
          'num-col',
          `${formatExactMoney(r.income?.fact)} / ${formatExactMoney(r.income?.plan)}`
        )
      );
      tr.appendChild(
        createEl(
          'td',
          'num-col',
          `${formatExactMoney(r.expense?.fact)} / ${formatExactMoney(r.expense?.plan)}`
        )
      );
      tr.appendChild(createEl('td', 'num-col', formatExactMoney(r.net?.fact)));
      tr.appendChild(
        createEl(
          'td',
          'num-col',
          r.closing_fact === null || r.closing_fact === undefined
            ? '—'
            : formatExactMoney(r.closing_fact)
        )
      );
      tr.appendChild(createEl('td', 'num-col', formatExactMoney(r.forecast_closing)));
      dom.tbody.appendChild(tr);
    });
  }

  async function loadData() {
    showError('');

    const yearRaw = Number(dom.yearInput?.value);
    if (!Number.isInteger(yearRaw) || yearRaw < 2000 || yearRaw > 2100) {
      showError('Укажите корректный год (от 2000 до 2100).');
      return;
    }

    const todayRaw = (dom.todayInput?.value || '').trim();
    if (!todayRaw || !isValidDateInput(todayRaw)) {
      showError('Укажите корректную опорную дату в формате ГГГГ-ММ-ДД.');
      return;
    }

    const granularity = dom.granularitySelect?.value || 'month';

    const health = await window.ApiClient.checkHealth();
    state.backendOnline = Boolean(health?.online);
    if (!health.online) {
      showBanner('Бэкенд недоступен. Запустите PostgreSQL и сервер для расчёта сверки.');
      renderRows([]);
      return;
    }

    showBanner('');
    try {
      const res = await window.ApiClient.getBudgetBalance({
        year: yearRaw,
        granularity,
        today: todayRaw
      });
      renderRows(res?.rows || []);
    } catch (err) {
      showBanner(err.message || 'Ошибка загрузки сверки баланса.');
      renderRows([]);
    }
  }

  function open() {
    state.reconciliationModalOpen = true;
    showError('');
    if (dom.yearInput && !dom.yearInput.value) {
      dom.yearInput.value = getTodayISO().slice(0, 4);
    }
    if (dom.todayInput && !dom.todayInput.value) {
      dom.todayInput.value = getTodayISO();
    }
    dom.backdrop?.classList.remove('hidden');
    loadData();
  }

  function close() {
    state.reconciliationModalOpen = false;
    dom.backdrop?.classList.add('hidden');
  }

  function init() {
    if (!dom.tbody) return;

    dom.openBtn?.addEventListener('click', open);
    dom.closeBtn?.addEventListener('click', close);
    dom.backdrop?.addEventListener('click', (event) => {
      if (event.target === dom.backdrop) close();
    });

    dom.form?.addEventListener('submit', (event) => {
      event.preventDefault();
      loadData();
    });
    dom.refreshBtn?.addEventListener('click', loadData);
  }

  return { init, open, close, loadData };
})();