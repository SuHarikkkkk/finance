/**
 * Модальное окно переводов между счетами (внутри раздела «Бюджет»).
 */
window.TransferModal = (() => {
  const {
    ACCOUNT_KIND_LABELS,
    state,
    showToast,
    setSaveStatus,
    getTodayISO,
    formatExactMoney,
    createEl,
    normalizeMoneyInput,
    isValidDateInput
  } = window.AppCore;

  const dom = {
    openTransferModalBtn: document.getElementById('open-transfer-modal-btn'),
    transferModalBackdrop: document.getElementById('transfer-modal-backdrop'),
    closeTransferModalBtn: document.getElementById('close-transfer-modal-btn'),
    refreshTransfersBtn: document.getElementById('refresh-transfers-btn'),
    transfersConnectionBanner: document.getElementById('transfers-connection-banner'),
    transferForm: document.getElementById('transfer-form'),
    fromAccountSelect: document.getElementById('from-account-select'),
    toAccountSelect: document.getElementById('to-account-select'),
    transferAmountInput: document.getElementById('transfer-amount-input'),
    transferDateInput: document.getElementById('transfer-date-input'),
    transferArticleSelect: document.getElementById('transfer-article-select'),
    transferCommentInput: document.getElementById('transfer-comment-input'),
    fromAccountError: document.getElementById('from-account-error'),
    toAccountError: document.getElementById('to-account-error'),
    transferAmountError: document.getElementById('transfer-amount-error'),
    transferDateError: document.getElementById('transfer-date-error'),
    transferArticleError: document.getElementById('transfer-article-error'),
    transferCommentError: document.getElementById('transfer-comment-error'),
    transferFormError: document.getElementById('transfer-form-error'),
    submitTransferBtn: document.getElementById('submit-transfer-btn'),
    resetTransferBtn: document.getElementById('reset-transfer-btn'),
    accountsList: document.getElementById('transfer-accounts-list'),
    historyAccountSelect: document.getElementById('history-account-select'),
    transfersHistoryTbody: document.getElementById('transfers-history-tbody')
  };

  const transferFieldMap = {
    from_account_id: { input: dom.fromAccountSelect, error: dom.fromAccountError },
    to_account_id: { input: dom.toAccountSelect, error: dom.toAccountError },
    operation_amount: { input: dom.transferAmountInput, error: dom.transferAmountError },
    operation_date: { input: dom.transferDateInput, error: dom.transferDateError },
    article_id: { input: dom.transferArticleSelect, error: dom.transferArticleError },
    operation_comment: { input: dom.transferCommentInput, error: dom.transferCommentError }
  };

  let historyOperations = [];
  let historyLoading = false;

  function isClosedDeposit(accountId) {
    const deposits = state.depositsSummary?.deposits || [];
    const dep = deposits.find((d) => Number(d.account_id) === Number(accountId));
    return dep?.status === 'closed';
  }

  function formatDateRu(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '—';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (!match) return isoDate;
    return `${match[3]}.${match[2]}.${match[1]}`;
  }

  function formatOperationKind(op, selectedId) {
    const targetId = Number(selectedId);
    const comment = String(op.operation_comment || '').toLowerCase();

    if (op.operation_type === 'transfer') {
      if (Number(op.counterpart_account_id) === targetId) {
        return comment.includes('открытие депозита') ? 'Открытие вклада' : 'Пополнение / перевод в';
      }
      if (Number(op.account_id) === targetId) {
        return comment.includes('снят') ? 'Снятие / перевод из' : 'Перевод из';
      }
      return 'Перевод';
    }
    if (op.operation_type === 'income') {
      return comment.includes('процент') || comment.includes('%') ? 'Начисление %' : 'Доход';
    }
    if (op.operation_type === 'expense') {
      return 'Расход / списание';
    }
    return op.operation_type || 'Операция';
  }

  function open() {
    state.transferModalOpen = true;
    clearTransferErrors();
    if (!dom.transferDateInput.value) {
      dom.transferDateInput.value = getTodayISO();
    }
    dom.transferModalBackdrop.classList.remove('hidden');
    loadData();
  }

  function close() {
    state.transferModalOpen = false;
    dom.transferModalBackdrop.classList.add('hidden');
  }

  function clearTransferErrors() {
    Object.values(transferFieldMap).forEach(({ input, error }) => {
      error.textContent = '';
      input.classList.remove('is-invalid');
    });
    dom.transferFormError.textContent = '';
    dom.transferFormError.classList.add('hidden');
  }

  function setTransferFieldError(fieldName, message) {
    const entry = transferFieldMap[fieldName];
    if (entry) {
      entry.error.textContent = message;
      entry.input.classList.add('is-invalid');
    } else if (message) {
      dom.transferFormError.textContent = message;
      dom.transferFormError.classList.remove('hidden');
    }
  }

  function showTransferBanner(message) {
    if (!message) {
      dom.transfersConnectionBanner.textContent = '';
      dom.transfersConnectionBanner.classList.add('hidden');
      return;
    }
    dom.transfersConnectionBanner.textContent = message;
    dom.transfersConnectionBanner.classList.remove('hidden');
  }

  function renderAccountSelects() {
    const prevFrom = dom.fromAccountSelect.value;
    const prevTo = dom.toAccountSelect.value;

    dom.fromAccountSelect.innerHTML = '';
    dom.toAccountSelect.innerHTML = '';

    dom.fromAccountSelect.appendChild(new Option('Выберите счёт отправителя', ''));
    dom.toAccountSelect.appendChild(new Option('Выберите счёт получателя', ''));

    const transferableAccounts = state.accounts.filter(
      (acc) => acc.account_kind !== 'credit_card' && acc.account_kind !== 'deposit'
    );

    transferableAccounts.forEach((acc) => {
      const kindLabel = ACCOUNT_KIND_LABELS[acc.account_kind] || acc.account_kind;
      const balanceText = formatExactMoney(acc.balance);
      const labelText = `${acc.account_name} (${kindLabel} · ${balanceText} ₽)`;

      const fromOpt = new Option(labelText, String(acc.account_id));
      dom.fromAccountSelect.appendChild(fromOpt);

      const toOpt = new Option(labelText, String(acc.account_id));
      if (prevFrom && String(acc.account_id) === String(prevFrom)) {
        toOpt.disabled = true;
      }
      dom.toAccountSelect.appendChild(toOpt);
    });

    const allowedIds = new Set(transferableAccounts.map((a) => String(a.account_id)));
    if (prevFrom && allowedIds.has(String(prevFrom))) {
      dom.fromAccountSelect.value = prevFrom;
    } else {
      dom.fromAccountSelect.value = '';
    }

    if (
      prevTo &&
      allowedIds.has(String(prevTo)) &&
      dom.toAccountSelect.value !== dom.fromAccountSelect.value
    ) {
      dom.toAccountSelect.value = prevTo;
    } else {
      dom.toAccountSelect.value = '';
    }
  }

  function syncToAccountOptions() {
    const selectedFrom = dom.fromAccountSelect.value;
    Array.from(dom.toAccountSelect.options).forEach((opt) => {
      if (!opt.value) return;
      opt.disabled = Boolean(selectedFrom && opt.value === selectedFrom);
    });
    if (dom.toAccountSelect.value && dom.toAccountSelect.value === selectedFrom) {
      dom.toAccountSelect.value = '';
    }
  }

  function renderArticlesSelect() {
    const prevVal = dom.transferArticleSelect.value;
    dom.transferArticleSelect.innerHTML = '';
    dom.transferArticleSelect.appendChild(new Option('Без статьи (только перевод)', ''));

    state.articles.forEach((art) => {
      const prefix = art.article_type === 'expense' ? 'Расход' : 'Доход';
      dom.transferArticleSelect.appendChild(
        new Option(`${art.article_name} (${prefix})`, String(art.article_id))
      );
    });

    if (prevVal) dom.transferArticleSelect.value = prevVal;
  }

  function renderAccountsCards() {
    if (!dom.accountsList) return;
    dom.accountsList.innerHTML = '';

    const visibleAccounts = state.accounts.filter((acc) => {
      if (acc.account_kind === 'credit_card') return false;
      if (acc.account_kind === 'deposit' && isClosedDeposit(acc.account_id)) return false;
      return true;
    });

    if (!visibleAccounts.length) {
      dom.accountsList.appendChild(
        createEl('p', 'muted-text', 'Активных счетов пока нет. Создайте их во вкладке «Данные».')
      );
      return;
    }

    visibleAccounts.forEach((acc) => {
      const tile = createEl('div', 'account-tile');
      tile.appendChild(createEl('div', 'account-tile-name', acc.account_name));
      tile.appendChild(
        createEl('div', 'account-tile-kind', ACCOUNT_KIND_LABELS[acc.account_kind] || acc.account_kind)
      );
      tile.appendChild(
        createEl('div', 'account-tile-balance', `${formatExactMoney(acc.balance)} ₽`)
      );
      dom.accountsList.appendChild(tile);
    });
  }

  function getHistoryTargets() {
    const targets = [];
    const seenIds = new Set();

    state.accounts.forEach((acc) => {
      const id = Number(acc.account_id);
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);

      let typePrefix = 'Счёт';
      if (acc.account_kind === 'deposit') {
        typePrefix = isClosedDeposit(id) ? 'Депозит (закрыт)' : 'Депозит';
      } else if (acc.account_kind === 'credit_card') {
        typePrefix = 'Кредитная карта';
      } else if (acc.account_kind === 'piggy_bank') {
        typePrefix = 'Копилка';
      } else if (acc.account_kind === 'cash') {
        typePrefix = 'Наличные';
      }

      targets.push({
        id,
        name: acc.account_name,
        label: `${typePrefix}: ${acc.account_name}`
      });
    });

    const cards = Array.isArray(state.creditCards) ? state.creditCards : [];
    cards.forEach((card) => {
      const id = Number(card.account_id ?? card.card_id ?? card.id);
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);
      const cardName = card.account_name || card.card_name || card.name || `Карта #${id}`;
      targets.push({
        id,
        name: cardName,
        label: `Кредитная карта: ${cardName}`
      });
    });

    const loans = Array.isArray(state.loans) ? state.loans : [];
    loans.forEach((loan) => {
      const id = Number(loan.account_id ?? loan.loan_account_id ?? loan.loan_id ?? loan.id);
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);
      const loanName = loan.lender_name || loan.loan_name || loan.account_name || loan.name || `Займ #${id}`;
      targets.push({
        id,
        name: loanName,
        label: `Займ: ${loanName}`
      });
    });

    return targets;
  }

  function renderHistoryAccountSelect() {
    if (!dom.historyAccountSelect) return;
    const prevVal = dom.historyAccountSelect.value;
    const targets = getHistoryTargets();

    dom.historyAccountSelect.innerHTML = '';
    dom.historyAccountSelect.appendChild(new Option('Выберите счёт, депозит, карту или займ', ''));

    targets.forEach((item) => {
      dom.historyAccountSelect.appendChild(new Option(item.label, String(item.id)));
    });

    if (prevVal && targets.some((t) => String(t.id) === String(prevVal))) {
      dom.historyAccountSelect.value = prevVal;
    } else {
      dom.historyAccountSelect.value = '';
    }
  }

  function getAccountNameById(id) {
    if (!id) return '—';
    const target = getHistoryTargets().find((t) => Number(t.id) === Number(id));
    return target ? target.name : `Счёт #${id}`;
  }

  async function loadSelectedHistory() {
    const selectedId = dom.historyAccountSelect ? dom.historyAccountSelect.value : '';
    if (!selectedId) {
      historyOperations = [];
      renderOperationsHistory();
      return;
    }

    historyLoading = true;
    renderOperationsHistory();
    try {
      const ops = window.ApiClient.getOperations
        ? await window.ApiClient.getOperations({ account_id: selectedId, limit: '200' })
        : await window.ApiClient.getTransfers();

      const targetId = Number(selectedId);
      const list = Array.isArray(ops) ? ops : [];
      historyOperations = list.filter(
        (op) =>
          Number(op.account_id) === targetId ||
          Number(op.counterpart_account_id) === targetId ||
          Number(op.deposit_id) === targetId
      );
    } catch (err) {
      historyOperations = [];
      showToast(err.message || 'Не удалось загрузить историю операций.');
    } finally {
      historyLoading = false;
      renderOperationsHistory();
    }
  }

  function renderOperationsHistory() {
    dom.transfersHistoryTbody.innerHTML = '';
    const selectedId = dom.historyAccountSelect ? dom.historyAccountSelect.value : '';

    if (!selectedId) {
      const tr = document.createElement('tr');
      const td = createEl(
        'td',
        'muted-cell',
        'Выберите счёт, депозит, карту или займ, чтобы посмотреть историю операций.'
      );
      td.colSpan = 6;
      tr.appendChild(td);
      dom.transfersHistoryTbody.appendChild(tr);
      return;
    }

    if (historyLoading) {
      const tr = document.createElement('tr');
      const td = createEl('td', 'muted-cell', 'Загрузка истории операций…');
      td.colSpan = 6;
      tr.appendChild(td);
      dom.transfersHistoryTbody.appendChild(tr);
      return;
    }

    if (!historyOperations.length) {
      const tr = document.createElement('tr');
      const td = createEl('td', 'muted-cell', 'Операций по выбранному объекту пока нет.');
      td.colSpan = 6;
      tr.appendChild(td);
      dom.transfersHistoryTbody.appendChild(tr);
      return;
    }

    historyOperations.forEach((op) => {
      const tr = document.createElement('tr');
      const targetId = Number(selectedId);
      const isTransfer = op.operation_type === 'transfer';

      let destinationText = formatOperationKind(op, selectedId);
      if (isTransfer) {
        if (Number(op.account_id) === targetId && op.counterpart_account_id) {
          destinationText = getAccountNameById(op.counterpart_account_id);
        } else if (Number(op.counterpart_account_id) === targetId && op.account_id) {
          destinationText = `${getAccountNameById(op.account_id)} (входящий)`;
        }
      }

      tr.appendChild(createEl('td', '', formatDateRu(op.operation_date)));
      tr.appendChild(createEl('td', '', getAccountNameById(op.account_id)));
      tr.appendChild(createEl('td', '', destinationText));

      const tdAmount = createEl('td', 'num-col', formatExactMoney(op.operation_amount));
      tdAmount.style.fontWeight = '600';
      tr.appendChild(tdAmount);

      tr.appendChild(createEl('td', '', op.operation_comment || '—'));

      const tdAction = createEl('td', 'action-col');
      const delBtn = createEl('button', 'danger-mini-btn', 'Удалить');
      delBtn.type = 'button';
      delBtn.title = 'Удалить операцию и откатить проводки';
      delBtn.addEventListener('click', () => handleDeleteTransfer(op.operation_id, delBtn));
      tdAction.appendChild(delBtn);
      tr.appendChild(tdAction);

      dom.transfersHistoryTbody.appendChild(tr);
    });
  }

  async function loadData() {
    const health = await window.ApiClient.checkHealth();
    state.backendOnline = health.online;

    if (!health.online) {
      showTransferBanner(
        'Сервер сейчас недоступен. Запустите базу данных и сервер, затем нажмите «Обновить».'
      );
      state.accounts = [];
      state.articles = [];
      state.creditCards = [];
      state.loans = [];
      state.depositsSummary = { total_saved: '0.00', deposits: [] };
      historyOperations = [];
      renderAccountSelects();
      renderArticlesSelect();
      renderAccountsCards();
      renderHistoryAccountSelect();
      renderOperationsHistory();
      return;
    }

    showTransferBanner('');
    try {
      const [accounts, articles, creditCards, loansRes, depositsSummary] = await Promise.all([
        window.ApiClient.getAccounts(),
        window.ApiClient.getArticles(),
        window.ApiClient.getCreditCards ? window.ApiClient.getCreditCards().catch(() => []) : Promise.resolve([]),
        window.ApiClient.getLoans ? window.ApiClient.getLoans().catch(() => []) : Promise.resolve([]),
        window.ApiClient.getDeposits ? window.ApiClient.getDeposits().catch(() => ({ deposits: [] })) : Promise.resolve({ deposits: [] })
      ]);
      state.accounts = Array.isArray(accounts) ? accounts : [];
      state.articles = Array.isArray(articles) ? articles : [];
      state.creditCards = Array.isArray(creditCards) ? creditCards : [];
      const loansList = Array.isArray(loansRes) ? loansRes : (loansRes?.loans || []);
      state.loans = loansList;
      state.loansSummary = {
        total_remaining: loansRes?.total_remaining || '0.00',
        overdue_count: loansRes?.overdue_count || 0,
        loans: loansList
      };
      state.depositsSummary = depositsSummary || { total_saved: '0.00', deposits: [] };
      renderAccountSelects();
      renderArticlesSelect();
      renderAccountsCards();
      renderHistoryAccountSelect();
      await loadSelectedHistory();
    } catch (err) {
      showTransferBanner(err.message || 'Не удалось загрузить данные с сервера.');
    }
  }

  function setTransferSubmitting(isBusy) {
    state.transferSubmitting = isBusy;
    dom.submitTransferBtn.disabled = isBusy;
    dom.resetTransferBtn.disabled = isBusy;
    dom.fromAccountSelect.disabled = isBusy;
    dom.toAccountSelect.disabled = isBusy;
    dom.transferAmountInput.disabled = isBusy;
    dom.transferDateInput.disabled = isBusy;
    dom.transferArticleSelect.disabled = isBusy;
    dom.transferCommentInput.disabled = isBusy;
  }

  async function handleTransferSubmit(event) {
    event.preventDefault();
    if (state.transferSubmitting) return;

    clearTransferErrors();

    const fromRaw = dom.fromAccountSelect.value;
    const toRaw = dom.toAccountSelect.value;
    const amountRes = normalizeMoneyInput(dom.transferAmountInput.value);
    const dateRaw = dom.transferDateInput.value;
    const articleRaw = dom.transferArticleSelect.value;
    const commentRaw = dom.transferCommentInput.value.trim();

    let hasClientError = false;

    const fromAcc = state.accounts.find((a) => String(a.account_id) === String(fromRaw));
    if (fromAcc && (fromAcc.account_kind === 'credit_card' || fromAcc.account_kind === 'deposit')) {
      setTransferFieldError('from_account_id', 'Перевод с этого типа счёта недоступен');
      hasClientError = true;
    }

    const toAcc = state.accounts.find((a) => String(a.account_id) === String(toRaw));
    if (toAcc && (toAcc.account_kind === 'credit_card' || toAcc.account_kind === 'deposit')) {
      setTransferFieldError('to_account_id', 'Перевод на этот тип счёта недоступен');
      hasClientError = true;
    }

    if (!fromRaw) {
      setTransferFieldError('from_account_id', 'Выберите счёт отправителя');
      hasClientError = true;
    }
    if (!toRaw) {
      setTransferFieldError('to_account_id', 'Выберите счёт получателя');
      hasClientError = true;
    }
    if (fromRaw && toRaw && fromRaw === toRaw) {
      setTransferFieldError('to_account_id', 'Счета отправителя и получателя должны различаться');
      hasClientError = true;
    }

    if (!amountRes.ok) {
      setTransferFieldError('operation_amount', amountRes.message);
      hasClientError = true;
    }

    if (!dateRaw || !isValidDateInput(dateRaw)) {
      setTransferFieldError('operation_date', 'Укажите корректную дату');
      hasClientError = true;
    }

    if (commentRaw.length > 2000) {
      setTransferFieldError('operation_comment', 'Комментарий не должен превышать 2000 символов');
      hasClientError = true;
    }

    if (hasClientError) return;

    const payload = {
      from_account_id: Number(fromRaw),
      to_account_id: Number(toRaw),
      operation_amount: amountRes.value,
      operation_date: dateRaw
    };
    if (articleRaw) payload.article_id = Number(articleRaw);
    if (commentRaw) payload.operation_comment = commentRaw;

    setTransferSubmitting(true);
    setSaveStatus('saving');

    try {
      await window.ApiClient.createTransfer(payload);
      dom.transferAmountInput.value = '';
      dom.transferCommentInput.value = '';
      setSaveStatus('saved');
      showToast('Перевод выполнен.');
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      if (err.details && typeof err.details === 'object') {
        Object.entries(err.details).forEach(([field, msg]) => {
          setTransferFieldError(field, String(msg));
        });
      }
      dom.transferFormError.textContent = err.message || 'Не удалось выполнить перевод';
      dom.transferFormError.classList.remove('hidden');
    } finally {
      setTransferSubmitting(false);
    }
  }

  async function handleDeleteTransfer(operationId, buttonEl) {
    if (!operationId) return;
    buttonEl.disabled = true;
    setSaveStatus('saving');
    try {
      await window.ApiClient.deleteOperation(operationId);
      setSaveStatus('saved');
      showToast('Операция удалена, остатки пересчитаны.');
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      buttonEl.disabled = false;
      showToast(err.message || 'Не удалось удалить операцию.');
    }
  }

  function init() {
    dom.openTransferModalBtn.addEventListener('click', open);
    dom.closeTransferModalBtn.addEventListener('click', close);
    dom.transferModalBackdrop.addEventListener('click', (event) => {
      if (event.target === dom.transferModalBackdrop) {
        close();
      }
    });

    dom.fromAccountSelect.addEventListener('change', () => {
      dom.fromAccountError.textContent = '';
      dom.fromAccountSelect.classList.remove('is-invalid');
      dom.transferFormError.classList.add('hidden');
      syncToAccountOptions();
    });

    dom.toAccountSelect.addEventListener('change', () => {
      dom.toAccountError.textContent = '';
      dom.toAccountSelect.classList.remove('is-invalid');
      dom.transferFormError.classList.add('hidden');
    });

    dom.transferAmountInput.addEventListener('input', () => {
      dom.transferAmountError.textContent = '';
      dom.transferAmountInput.classList.remove('is-invalid');
      dom.transferFormError.classList.add('hidden');
    });

    dom.transferDateInput.addEventListener('change', () => {
      dom.transferDateError.textContent = '';
      dom.transferDateInput.classList.remove('is-invalid');
      dom.transferFormError.classList.add('hidden');
    });

    dom.historyAccountSelect?.addEventListener('change', () => {
      loadSelectedHistory();
    });

    dom.transferForm.addEventListener('submit', handleTransferSubmit);

    dom.resetTransferBtn.addEventListener('click', () => {
      dom.transferForm.reset();
      dom.transferDateInput.value = getTodayISO();
      clearTransferErrors();
      syncToAccountOptions();
    });

    dom.refreshTransfersBtn.addEventListener('click', () => {
      loadData();
    });
  }

  return {
    init,
    open,
    close,
    loadData
  };
})();