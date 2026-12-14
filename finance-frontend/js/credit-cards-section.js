/**
 * Раздел «Кредитные карты»: список карт, задолженность, беспроцентный период,
 * расчётные/платёжные даты погашения, создание карты и погашение со счёта.
 */
window.CreditCardsSection = (() => {
  const {
    state,
    onSectionActivate,
    showToast,
    setSaveStatus,
    getTodayISO,
    formatExactMoney,
    createEl,
    normalizeMoneyInput,
    isValidDateInput
  } = window.AppCore;

  const dom = {
    statusBadge: document.getElementById('cc-backend-status-badge'),
    refreshBtn: document.getElementById('refresh-cc-section-btn'),
    banner: document.getElementById('cc-connection-banner'),
    cardsList: document.getElementById('cc-cards-list'),
    totalDebtEl: document.getElementById('cc-total-debt'),
    createForm: document.getElementById('create-cc-form'),
    nameInput: document.getElementById('cc-name-input'),
    limitInput: document.getElementById('cc-limit-input'),
    graceInput: document.getElementById('cc-grace-input'),
    statementDayInput: document.getElementById('cc-statement-day-input'),
    rateInput: document.getElementById('cc-rate-input'),
    debtInput: document.getElementById('cc-debt-input'),
    formError: document.getElementById('cc-form-error'),
    submitCreateBtn: document.getElementById('submit-create-cc-btn'),
    repayForm: document.getElementById('repay-cc-form'),
    repayCardSelect: document.getElementById('repay-cc-card-select'),
    repaySourceSelect: document.getElementById('repay-cc-source-select'),
    repayAmountInput: document.getElementById('repay-cc-amount-input'),
    repayDateInput: document.getElementById('repay-cc-date-input'),
    repayCommentInput: document.getElementById('repay-cc-comment-input'),
    repayError: document.getElementById('repay-cc-error'),
    submitRepayBtn: document.getElementById('submit-repay-cc-btn')
  };

  function addDaysISO(isoDate, days) {
    const dt = new Date(`${isoDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
    return dt.toISOString().slice(0, 10);
  }

  function calcNextDueDate(statementDay, graceDays, refIso = getTodayISO()) {
    const [yStr, mStr, dStr] = refIso.split('-');
    let year = Number(yStr);
    let month = Number(mStr);
    const day = Number(dStr);
    const stmt = Math.min(Math.max(Number(statementDay) || 1, 1), 28);

    // Если отчётный день в текущем месяце уже прошёл, начало периода — текущий месяц, иначе предыдущий
    let periodStartYear = year;
    let periodStartMonth = month;
    if (day < stmt) {
      periodStartMonth -= 1;
      if (periodStartMonth < 1) {
        periodStartMonth = 12;
        periodStartYear -= 1;
      }
    }
    const startIso = `${String(periodStartYear).padStart(4, '0')}-${String(periodStartMonth).padStart(2, '0')}-${String(stmt).padStart(2, '0')}`;
    const dueIso = addDaysISO(startIso, graceDays);
    return { periodStart: startIso, dueDate: dueIso };
  }

  function setStatus(online) {
    state.backendOnline = online;
    if (!dom.statusBadge) return;
    dom.statusBadge.classList.toggle('is-online', online);
    dom.statusBadge.classList.toggle('is-offline', !online);
    dom.statusBadge.textContent = online ? 'API: подключён (:3000)' : 'API: нет связи';
  }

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

  function renderSelects() {
    if (!dom.repayCardSelect || !dom.repaySourceSelect) return;
    const prevCard = dom.repayCardSelect.value;
    const prevSrc = dom.repaySourceSelect.value;

    dom.repayCardSelect.innerHTML = '';
    dom.repayCardSelect.appendChild(new Option('Выберите кредитную карту', ''));
    state.creditCards.forEach((c) => {
      dom.repayCardSelect.appendChild(
        new Option(`${c.account_name} (долг ${formatExactMoney(c.debt)} ₽)`, String(c.account_id))
      );
    });
    if (prevCard) dom.repayCardSelect.value = prevCard;

    dom.repaySourceSelect.innerHTML = '';
    dom.repaySourceSelect.appendChild(new Option('Выберите счёт списания', ''));
    state.accounts
      .filter((a) => a.account_kind !== 'credit_card')
      .forEach((a) => {
        dom.repaySourceSelect.appendChild(
          new Option(`${a.account_name} (${formatExactMoney(a.balance)} ₽)`, String(a.account_id))
        );
      });
    if (prevSrc) dom.repaySourceSelect.value = prevSrc;
  }

  function renderCards() {
    if (!dom.cardsList) return;
    dom.cardsList.innerHTML = '';

    const totalDebt = state.creditCards.reduce((sum, c) => sum + (Number(c.debt) || 0), 0);
    if (dom.totalDebtEl) {
      dom.totalDebtEl.textContent = `Общая задолженность: ${formatExactMoney(totalDebt)} ₽`;
    }

    if (!state.creditCards.length) {
      dom.cardsList.appendChild(
        createEl('p', 'muted-text', 'Кредитных карт пока нет. Добавьте карту с помощью формы справа.')
      );
      return;
    }

    state.creditCards.forEach((card) => {
      const tile = createEl('div', 'finance-item-card');
      const head = createEl('div', 'finance-item-head');
      head.appendChild(createEl('div', 'finance-item-title', card.account_name));
      head.appendChild(
        createEl(
          'span',
          Number(card.debt) > 0 ? 'badge-pill badge-warn' : 'badge-pill badge-ok',
          Number(card.debt) > 0 ? `Долг ${formatExactMoney(card.debt)} ₽` : 'Долга нет'
        )
      );
      tile.appendChild(head);

      const { periodStart, dueDate } = calcNextDueDate(card.statement_day, card.grace_period_days);

      const meta = createEl('div', 'finance-meta-grid');
      meta.appendChild(createEl('div', '', `Лимит: ${formatExactMoney(card.credit_limit)} ₽`));
      meta.appendChild(createEl('div', '', `Доступно: ${formatExactMoney(card.available_limit)} ₽`));
      meta.appendChild(createEl('div', '', `Грейс-период: до ${card.grace_period_days} дн.`));
      meta.appendChild(createEl('div', '', `Отчётный день: ${card.statement_day} число`));
      meta.appendChild(createEl('div', '', `Ставка: ${card.interest_rate}%`));
      meta.appendChild(createEl('div', '', `Период с ${periodStart} · Погашение до ${dueDate}`));
      tile.appendChild(meta);

      dom.cardsList.appendChild(tile);
    });
  }

  async function loadData() {
    const health = await window.ApiClient.checkHealth();
    setStatus(health.online);
    if (!health.online) {
      showBanner('Бэкенд недоступен. Запустите PostgreSQL и сервер (npm run dev).');
      state.creditCards = [];
      state.accounts = [];
      renderCards();
      renderSelects();
      return;
    }

    showBanner('');
    try {
      const [cards, accounts] = await Promise.all([
        window.ApiClient.getCreditCards(),
        window.ApiClient.getAccounts()
      ]);
      state.creditCards = Array.isArray(cards) ? cards : [];
      state.accounts = Array.isArray(accounts) ? accounts : [];
      renderCards();
      renderSelects();
    } catch (err) {
      showBanner(err.message || 'Не удалось загрузить кредитные карты.');
    }
  }

  async function handleCreateSubmit(e) {
    e.preventDefault();
    dom.formError.textContent = '';
    dom.formError.classList.add('hidden');

    const name = dom.nameInput.value.trim();
    const limitRes = normalizeMoneyInput(dom.limitInput.value, { allowZero: true });
    const grace = Number(dom.graceInput.value);
    const statementDay = Number(dom.statementDayInput.value);
    const rateStr = String(dom.rateInput.value || '0').trim().replace(',', '.');
    const debtRaw = dom.debtInput.value.trim();
    const debtRes = debtRaw === '' ? { ok: true, value: '0' } : normalizeMoneyInput(debtRaw, { allowZero: true });

    if (!name) {
      dom.formError.textContent = 'Введите название карты';
      dom.formError.classList.remove('hidden');
      return;
    }
    if (!limitRes.ok) {
      dom.formError.textContent = limitRes.message;
      dom.formError.classList.remove('hidden');
      return;
    }
    if (!Number.isInteger(grace) || grace < 0 || grace > 365) {
      dom.formError.textContent = 'Грейс-период должен быть целым числом от 0 до 365 дней';
      dom.formError.classList.remove('hidden');
      return;
    }
    if (!Number.isInteger(statementDay) || statementDay < 1 || statementDay > 31) {
      dom.formError.textContent = 'День выписки должен быть от 1 до 31';
      dom.formError.classList.remove('hidden');
      return;
    }
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(rateStr) || Number(rateStr) > 100) {
      dom.formError.textContent = 'Процентная ставка должна быть от 0 до 100';
      dom.formError.classList.remove('hidden');
      return;
    }
    if (!debtRes.ok) {
      dom.formError.textContent = debtRes.message;
      dom.formError.classList.remove('hidden');
      return;
    }

    dom.submitCreateBtn.disabled = true;
    setSaveStatus('saving');
    try {
      await window.ApiClient.createCreditCard({
        account_name: name,
        credit_limit: limitRes.value,
        grace_period_days: grace,
        statement_day: statementDay,
        interest_rate: rateStr,
        current_debt: debtRes.value
      });
      dom.createForm.reset();
      dom.graceInput.value = '55';
      dom.statementDayInput.value = '25';
      dom.rateInput.value = '0';
      setSaveStatus('saved');
      showToast(`Кредитная карта «${name}» добавлена.`);
      await loadData();
    } catch (err) {
      setSaveStatus('saved');
      dom.formError.textContent = err.message || 'Ошибка создания карты';
      dom.formError.classList.remove('hidden');
    } finally {
      dom.submitCreateBtn.disabled = false;
    }
  }

  async function handleRepaySubmit(e) {
    e.preventDefault();
    dom.repayError.textContent = '';
    dom.repayError.classList.add('hidden');

    const cardId = dom.repayCardSelect.value;
    const fromAccountId = dom.repaySourceSelect.value;
    const amountRes = normalizeMoneyInput(dom.repayAmountInput.value);
    const opDate = dom.repayDateInput.value;
    const comment = dom.repayCommentInput.value.trim();

    if (!cardId || !fromAccountId) {
      dom.repayError.textContent = 'Выберите карту и счёт списания';
      dom.repayError.classList.remove('hidden');
      return;
    }
    if (!amountRes.ok) {
      dom.repayError.textContent = amountRes.message;
      dom.repayError.classList.remove('hidden');
      return;
    }
    if (!opDate || !isValidDateInput(opDate)) {
      dom.repayError.textContent = 'Укажите корректную дату погашения';
      dom.repayError.classList.remove('hidden');
      return;
    }

    dom.submitRepayBtn.disabled = true;
    setSaveStatus('saving');
    try {
      const payload = {
        from_account_id: Number(fromAccountId),
        operation_amount: amountRes.value,
        operation_date: opDate
      };
      if (comment) payload.operation_comment = comment;

      await window.ApiClient.repayCreditCard(cardId, payload);
      dom.repayAmountInput.value = '';
      dom.repayCommentInput.value = '';
      setSaveStatus('saved');
      showToast('Платёж по кредитной карте проведён.');
      await loadData();
    } catch (err) {
      setSaveStatus('saved');
      dom.repayError.textContent = err.message || 'Не удалось провести погашение';
      dom.repayError.classList.remove('hidden');
    } finally {
      dom.submitRepayBtn.disabled = false;
    }
  }

  function init() {
    if (!dom.cardsList) return;
    onSectionActivate('credit-cards', () => {
      if (dom.repayDateInput && !dom.repayDateInput.value) {
        dom.repayDateInput.value = getTodayISO();
      }
      loadData();
    });
    dom.refreshBtn?.addEventListener('click', loadData);
    dom.createForm?.addEventListener('submit', handleCreateSubmit);
    dom.repayForm?.addEventListener('submit', handleRepaySubmit);
  }

  return { init, loadData };
})();