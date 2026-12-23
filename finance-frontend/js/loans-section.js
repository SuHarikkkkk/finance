/**
 * Раздел «Займы»: список займов, сроки возврата, проценты, создание займа,
 * частичное/полное погашение и просмотр/отмена платежей.
 */
window.LoansSection = (() => {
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
    refreshBtn: document.getElementById('refresh-loans-btn'),
    statusFilter: document.getElementById('loans-status-filter'),
    banner: document.getElementById('loans-connection-banner'),
    summaryEl: document.getElementById('loans-summary'),
    listEl: document.getElementById('loans-list'),
    createForm: document.getElementById('create-loan-form'),
    lenderInput: document.getElementById('loan-lender-input'),
    amountInput: document.getElementById('loan-amount-input'),
    receiveDateInput: document.getElementById('loan-receive-date-input'),
    dueDateInput: document.getElementById('loan-due-date-input'),
    rateInput: document.getElementById('loan-rate-input'),
    accountSelect: document.getElementById('loan-account-select'),
    createError: document.getElementById('loan-create-error'),
    submitCreateBtn: document.getElementById('submit-create-loan-btn'),
    paymentForm: document.getElementById('loan-payment-form'),
    paymentLoanSelect: document.getElementById('loan-payment-loan-select'),
    paymentAccountSelect: document.getElementById('loan-payment-account-select'),
    paymentAmountInput: document.getElementById('loan-payment-amount-input'),
    paymentDateInput: document.getElementById('loan-payment-date-input'),
    paymentCommentInput: document.getElementById('loan-payment-comment-input'),
    paymentError: document.getElementById('loan-payment-error'),
    submitPaymentBtn: document.getElementById('submit-loan-payment-btn')
  };

  const expandedLoanIds = new Set();
  const detailsById = {};

  function clearDetailsCache() {
    expandedLoanIds.clear();
    Object.keys(detailsById).forEach((key) => {
      delete detailsById[key];
    });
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

  function stateBadge(loan) {
    if (loan.status === 'closed' || loan.state === 'closed') {
      return ['badge-muted', 'Закрыт'];
    }
    if (loan.state === 'overdue') {
      return ['badge-danger', `Просрочен (${Math.abs(Number(loan.days_left) || 0)} дн.)`];
    }
    if (loan.state === 'due_soon') {
      return ['badge-warn', `Срок через ${Number(loan.days_left) || 0} дн.`];
    }
    return ['badge-ok', `Осталось ${Number(loan.days_left) || 0} дн.`];
  }

  function renderSelects() {
    const loans = state.loansSummary?.loans || [];
    const activeLoans = loans.filter((l) => l.status === 'active');

    if (dom.paymentLoanSelect) {
      const prev = dom.paymentLoanSelect.value;
      dom.paymentLoanSelect.innerHTML = '';
      dom.paymentLoanSelect.appendChild(new Option('Выберите активный займ', ''));
      activeLoans.forEach((l) => {
        dom.paymentLoanSelect.appendChild(
          new Option(`${l.lender_name} (остаток ${formatExactMoney(l.remaining)} ₽)`, String(l.loan_id))
        );
      });
      if (prev) dom.paymentLoanSelect.value = prev;
    }

    const accounts = state.accounts.filter(
      (a) => a.account_kind !== 'credit_card' && a.account_kind !== 'deposit'
    );
    [dom.accountSelect, dom.paymentAccountSelect].forEach((sel) => {
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = '';
      sel.appendChild(new Option('Выберите счёт', ''));
      accounts.forEach((a) => {
        sel.appendChild(
          new Option(`${a.account_name} (${formatExactMoney(a.balance)} ₽)`, String(a.account_id))
        );
      });
      if (prev) sel.value = prev;
    });
  }

  async function toggleLoanDetails(loanId) {
    if (expandedLoanIds.has(loanId)) {
      expandedLoanIds.delete(loanId);
      renderLoans();
      return;
    }
    expandedLoanIds.add(loanId);
    try {
      detailsById[loanId] = await window.ApiClient.getLoan(loanId);
    } catch (err) {
      showToast(err.message || 'Не удалось загрузить детали займа');
    }
    renderLoans();
  }

  async function handleDeletePayment(loanId, paymentId, btn) {
    if (!loanId || !paymentId) return;
    btn.disabled = true;
    setSaveStatus('saving');
    try {
      await window.ApiClient.deleteLoanPayment(loanId, paymentId);
      delete detailsById[loanId];
      setSaveStatus('saved');
      showToast('Платёж отменён, остаток пересчитан.');
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      btn.disabled = false;
      showToast(err.message || 'Не удалось отменить платёж');
    }
  }

  function renderLoans() {
    if (!dom.listEl) return;
    const summary = state.loansSummary || { total_remaining: '0.00', overdue_count: 0, loans: [] };
    if (dom.summaryEl) {
      dom.summaryEl.textContent = `Остаток: ${formatExactMoney(summary.total_remaining)} ₽ · Просрочено: ${summary.overdue_count || 0}`;
    }

    dom.listEl.innerHTML = '';
    if (!summary.loans.length) {
      dom.listEl.appendChild(createEl('p', 'muted-text', 'Займов пока нет. Добавьте первый займ в форме справа.'));
      return;
    }

    summary.loans.forEach((loan) => {
      const card = createEl('div', 'finance-item-card');
      const head = createEl('div', 'finance-item-head');
      head.appendChild(createEl('div', 'finance-item-title', loan.lender_name));
      const [cls, label] = stateBadge(loan);
      head.appendChild(createEl('span', `badge-pill ${cls}`, label));
      card.appendChild(head);

      const meta = createEl('div', 'finance-meta-grid');
      meta.appendChild(createEl('div', '', `Сумма займа: ${formatExactMoney(loan.loan_amount)} ₽`));
      meta.appendChild(createEl('div', '', `Остаток долга: ${formatExactMoney(loan.remaining)} ₽`));
      meta.appendChild(createEl('div', '', `Выплачено: ${formatExactMoney(loan.paid)} ₽ (${loan.paid_percent || 0}%)`));
      meta.appendChild(createEl('div', '', `Получен: ${loan.receive_date}`));
      meta.appendChild(createEl('div', '', `Срок возврата: ${loan.due_date}`));
      meta.appendChild(createEl('div', '', `Ставка: ${loan.loan_rate}% · Проценты: ${formatExactMoney(loan.accrued_interest)} ₽`));
      card.appendChild(meta);

      const actions = createEl('div', 'finance-card-actions');
      if (loan.status === 'active') {
        const payBtn = createEl('button', 'secondary-btn', 'Выбрать для погашения');
        payBtn.type = 'button';
        payBtn.addEventListener('click', () => {
          if (dom.paymentLoanSelect) dom.paymentLoanSelect.value = String(loan.loan_id);
          if (dom.paymentAmountInput) dom.paymentAmountInput.value = loan.remaining;
          dom.paymentAmountInput?.focus();
        });
        actions.appendChild(payBtn);
      }

      const detailsBtn = createEl(
        'button',
        'toolbar-btn',
        expandedLoanIds.has(loan.loan_id) ? 'Скрыть платежи' : 'Платежи'
      );
      detailsBtn.type = 'button';
      detailsBtn.addEventListener('click', () => toggleLoanDetails(loan.loan_id));
      actions.appendChild(detailsBtn);
      card.appendChild(actions);

      if (expandedLoanIds.has(loan.loan_id)) {
        const detail = detailsById[loan.loan_id];
        const payments = detail?.payments || [];
        const box = createEl('div', 'data-note-box');
        if (!payments.length) {
          box.textContent = 'Платежей по этому займу пока нет.';
        } else {
          payments.forEach((p) => {
            const row = createEl('div', 'panel-head-inline');
            row.appendChild(
              createEl('span', '', `${p.payment_date} · ${formatExactMoney(p.payment_amount)} ₽${p.operation_comment ? ` — ${p.operation_comment}` : ''}`)
            );
            const delBtn = createEl('button', 'danger-mini-btn', 'Отменить');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => handleDeletePayment(loan.loan_id, p.payment_id, delBtn));
            row.appendChild(delBtn);
            box.appendChild(row);
          });
        }
        card.appendChild(box);
      }

      dom.listEl.appendChild(card);
    });
  }

  async function loadData() {
    const health = await window.ApiClient.checkHealth();
    state.backendOnline = health.online;
    if (!health.online) {
      showBanner('Бэкенд недоступен. Запустите PostgreSQL и сервер (npm run dev).');
      state.loans = [];
      state.loansSummary = { total_remaining: '0.00', overdue_count: 0, loans: [] };
      renderLoans();
      renderSelects();
      return;
    }

    showBanner('');
    try {
      const status = dom.statusFilter?.value || '';
      const [loansRes, accounts] = await Promise.all([
        window.ApiClient.getLoans(status ? { status } : {}),
        window.ApiClient.getAccounts()
      ]);
      const summary = Array.isArray(loansRes)
        ? { total_remaining: '0.00', overdue_count: 0, loans: loansRes }
        : (loansRes || { total_remaining: '0.00', overdue_count: 0, loans: [] });
      state.loansSummary = summary;
      state.loans = Array.isArray(summary.loans) ? summary.loans : [];
      state.accounts = Array.isArray(accounts) ? accounts : [];
      renderLoans();
      renderSelects();
    } catch (err) {
      showBanner(err.message || 'Не удалось загрузить займы.');
    }
  }

  async function handleCreateSubmit(e) {
    e.preventDefault();
    dom.createError.textContent = '';
    dom.createError.classList.add('hidden');

    const lender = dom.lenderInput.value.trim();
    const amountRes = normalizeMoneyInput(dom.amountInput.value);
    const receiveDate = dom.receiveDateInput.value;
    const dueDate = dom.dueDateInput.value;
    const rate = String(dom.rateInput.value || '0').trim().replace(',', '.');
    const accountId = dom.accountSelect.value;

    if (!lender) {
      dom.createError.textContent = 'Введите название кредитора или займа';
      dom.createError.classList.remove('hidden');
      return;
    }
    if (!amountRes.ok) {
      dom.createError.textContent = amountRes.message;
      dom.createError.classList.remove('hidden');
      return;
    }
    if (!isValidDateInput(receiveDate) || !isValidDateInput(dueDate)) {
      dom.createError.textContent = 'Укажите корректные даты получения и возврата';
      dom.createError.classList.remove('hidden');
      return;
    }
    if (dueDate < receiveDate) {
      dom.createError.textContent = 'Срок возврата не может быть раньше даты получения';
      dom.createError.classList.remove('hidden');
      return;
    }
    if (!accountId) {
      dom.createError.textContent = 'Выберите счёт зачисления';
      dom.createError.classList.remove('hidden');
      return;
    }

    dom.submitCreateBtn.disabled = true;
    setSaveStatus('saving');
    try {
      await window.ApiClient.createLoan({
        lender_name: lender,
        loan_amount: amountRes.value,
        receive_date: receiveDate,
        due_date: dueDate,
        loan_rate: rate,
        account_id: Number(accountId)
      });
      dom.createForm.reset();
      dom.rateInput.value = '0';
      dom.receiveDateInput.value = getTodayISO();
      setSaveStatus('saved');
      showToast(`Займ «${lender}» добавлен.`);
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      dom.createError.textContent = err.message || 'Не удалось создать займ';
      dom.createError.classList.remove('hidden');
    } finally {
      dom.submitCreateBtn.disabled = false;
    }
  }

  async function handlePaymentSubmit(e) {
    e.preventDefault();
    dom.paymentError.textContent = '';
    dom.paymentError.classList.add('hidden');

    const loanId = dom.paymentLoanSelect.value;
    const accountId = dom.paymentAccountSelect.value;
    const amountRes = normalizeMoneyInput(dom.paymentAmountInput.value);
    const payDate = dom.paymentDateInput.value;
    const comment = dom.paymentCommentInput.value.trim();

    if (!loanId || !accountId) {
      dom.paymentError.textContent = 'Выберите займ и счёт списания';
      dom.paymentError.classList.remove('hidden');
      return;
    }
    if (!amountRes.ok) {
      dom.paymentError.textContent = amountRes.message;
      dom.paymentError.classList.remove('hidden');
      return;
    }
    if (!isValidDateInput(payDate)) {
      dom.paymentError.textContent = 'Укажите корректную дату платежа';
      dom.paymentError.classList.remove('hidden');
      return;
    }

    dom.submitPaymentBtn.disabled = true;
    setSaveStatus('saving');
    try {
      const payload = {
        account_id: Number(accountId),
        payment_amount: amountRes.value,
        payment_date: payDate
      };
      if (comment) payload.operation_comment = comment;

      await window.ApiClient.createLoanPayment(loanId, payload);
      delete detailsById[Number(loanId)];
      dom.paymentAmountInput.value = '';
      dom.paymentCommentInput.value = '';
      setSaveStatus('saved');
      showToast('Платёж по займу проведён.');
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      dom.paymentError.textContent = err.message || 'Не удалось провести платёж';
      dom.paymentError.classList.remove('hidden');
    } finally {
      dom.submitPaymentBtn.disabled = false;
    }
  }

  function init() {
    if (!dom.listEl) return;
    onSectionActivate('loans', () => {
      if (dom.receiveDateInput && !dom.receiveDateInput.value) {
        dom.receiveDateInput.value = getTodayISO();
      }
      if (dom.paymentDateInput && !dom.paymentDateInput.value) {
        dom.paymentDateInput.value = getTodayISO();
      }
      loadData();
    });
    dom.refreshBtn?.addEventListener('click', loadData);
    dom.statusFilter?.addEventListener('change', () => {
      clearDetailsCache();
      loadData();
    });
    dom.createForm?.addEventListener('submit', handleCreateSubmit);
    dom.paymentForm?.addEventListener('submit', handlePaymentSubmit);
  }

  return { init, loadData };
})();