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
    backendStatusBadge: document.getElementById('backend-status-badge'),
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
    accountsList: document.getElementById('accounts-list'),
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

  function formatDateRu(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return '—';
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
    if (!match) return isoDate;
    return `${match[3]}.${match[2]}.${match[1]}`;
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

  function setBackendBadge(online) {
    state.backendOnline = online;
    if (!dom.backendStatusBadge) return;
    dom.backendStatusBadge.classList.toggle('is-online', online);
    dom.backendStatusBadge.classList.toggle('is-offline', !online);
  }

  function renderAccountSelects() {
    const prevFrom = dom.fromAccountSelect.value;
    const prevTo = dom.toAccountSelect.value;

    dom.fromAccountSelect.innerHTML = '';
    dom.toAccountSelect.innerHTML = '';

    dom.fromAccountSelect.appendChild(new Option('Выберите счёт отправителя', ''));
    dom.toAccountSelect.appendChild(new Option('Выберите счёт получателя', ''));

    state.accounts.forEach((acc) => {
      const kindLabel = ACCOUNT_KIND_LABELS[acc.account_kind] || acc.account_kind;
      const balanceText = formatExactMoney(acc.balance);
      const isCard = acc.account_kind === 'credit_card';
      const labelText = isCard
        ? `${acc.account_name} (${kindLabel} · долг ${balanceText} ₽)`
        : `${acc.account_name} (${kindLabel} · ${balanceText} ₽)`;

      const fromOpt = new Option(labelText, String(acc.account_id));
      if (isCard) {
        fromOpt.disabled = true;
        fromOpt.textContent = `${acc.account_name} (кредитная карта — перевод запрещён)`;
      }
      dom.fromAccountSelect.appendChild(fromOpt);

      const toOpt = new Option(labelText, String(acc.account_id));
      if (prevFrom && String(acc.account_id) === String(prevFrom)) {
        toOpt.disabled = true;
      }
      dom.toAccountSelect.appendChild(toOpt);
    });

    if (prevFrom) dom.fromAccountSelect.value = prevFrom;
    if (prevTo && prevTo !== prevFrom) dom.toAccountSelect.value = prevTo;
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
    dom.accountsList.innerHTML = '';
    if (!state.accounts.length) {
      dom.accountsList.appendChild(
        createEl('p', 'muted-text', 'Счетов пока нет. Создайте их во вкладке «Данные».')
      );
      return;
    }

    state.accounts.forEach((acc) => {
      const tile = createEl('div', 'account-tile');
      tile.appendChild(createEl('div', 'account-tile-name', acc.account_name));
      tile.appendChild(
        createEl('div', 'account-tile-kind', ACCOUNT_KIND_LABELS[acc.account_kind] || acc.account_kind)
      );
      const balLabel = acc.account_kind === 'credit_card'
        ? `Долг: ${formatExactMoney(acc.balance)} ₽`
        : `${formatExactMoney(acc.balance)} ₽`;
      tile.appendChild(createEl('div', 'account-tile-balance', balLabel));
      dom.accountsList.appendChild(tile);
    });
  }

  function renderHistoryAccountSelect() {
    if (!dom.historyAccountSelect) return;
    const prevVal = dom.historyAccountSelect.value;
    dom.historyAccountSelect.innerHTML = '';
    dom.historyAccountSelect.appendChild(new Option('Выберите счёт, депозит или карту', ''));

    state.accounts.forEach((acc) => {
      const kindLabel = ACCOUNT_KIND_LABELS[acc.account_kind] || acc.account_kind;
      dom.historyAccountSelect.appendChild(
        new Option(`${acc.account_name} (${kindLabel})`, String(acc.account_id))
      );
    });

    if (prevVal && state.accounts.some((a) => String(a.account_id) === String(prevVal))) {
      dom.historyAccountSelect.value = prevVal;
    } else {
      dom.historyAccountSelect.value = '';
    }
  }

  function getAccountNameById(id) {
    const found = state.accounts.find((a) => Number(a.account_id) === Number(id));
    return found ? found.account_name : `Счёт #${id}`;
  }

  function renderTransfersHistory() {
    dom.transfersHistoryTbody.innerHTML = '';
    const selectedId = dom.historyAccountSelect ? dom.historyAccountSelect.value : '';

    if (!selectedId) {
      const tr = document.createElement('tr');
      const td = createEl(
        'td',
        'muted-cell',
        'Выберите счёт, депозит или кредитную карту, чтобы посмотреть историю переводов.'
      );
      td.colSpan = 6;
      tr.appendChild(td);
      dom.transfersHistoryTbody.appendChild(tr);
      return;
    }

    const targetId = Number(selectedId);
    const filteredTransfers = state.transfers.filter(
      (op) =>
        Number(op.account_id) === targetId ||
        Number(op.counterpart_account_id) === targetId
    );

    if (!filteredTransfers.length) {
      const tr = document.createElement('tr');
      const td = createEl('td', 'muted-cell', 'Переводов по выбранному объекту пока нет.');
      td.colSpan = 6;
      tr.appendChild(td);
      dom.transfersHistoryTbody.appendChild(tr);
      return;
    }

    filteredTransfers.forEach((op) => {
      const tr = document.createElement('tr');
      tr.appendChild(createEl('td', '', formatDateRu(op.operation_date)));
      tr.appendChild(createEl('td', '', getAccountNameById(op.account_id)));
      tr.appendChild(createEl('td', '', getAccountNameById(op.counterpart_account_id)));

      const tdAmount = createEl('td', 'num-col', formatExactMoney(op.operation_amount));
      tdAmount.style.fontWeight = '600';
      tr.appendChild(tdAmount);

      tr.appendChild(createEl('td', '', op.operation_comment || '—'));

      const tdAction = createEl('td', 'action-col');
      const delBtn = createEl('button', 'danger-mini-btn', 'Удалить');
      delBtn.type = 'button';
      delBtn.title = 'Удалить перевод и откатить проводки';
      delBtn.addEventListener('click', () => handleDeleteTransfer(op.operation_id, delBtn));
      tdAction.appendChild(delBtn);
      tr.appendChild(tdAction);

      dom.transfersHistoryTbody.appendChild(tr);
    });
  }

  async function loadData() {
    const health = await window.ApiClient.checkHealth();
    setBackendBadge(health.online);

    if (!health.online) {
      showTransferBanner(
        'Сервер сейчас недоступен. Запустите базу данных и сервер, затем нажмите «Обновить».'
      );
      state.accounts = [];
      state.articles = [];
      state.transfers = [];
      renderAccountSelects();
      renderArticlesSelect();
      renderAccountsCards();
      renderHistoryAccountSelect();
      renderTransfersHistory();
      return;
    }

    showTransferBanner('');
    try {
      const [accounts, articles, transfers] = await Promise.all([
        window.ApiClient.getAccounts(),
        window.ApiClient.getArticles(),
        window.ApiClient.getTransfers()
      ]);
      state.accounts = Array.isArray(accounts) ? accounts : [];
      state.articles = Array.isArray(articles) ? articles : [];
      state.transfers = Array.isArray(transfers) ? transfers : [];
      renderAccountSelects();
      renderArticlesSelect();
      renderAccountsCards();
      renderHistoryAccountSelect();
      renderTransfersHistory();
    } catch (err) {
      showTransferBanner(err.message || 'Не удалось загрузить данные переводов с сервера.');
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

    const fromAcc = state.accounts.find((a) => String(a.account_id) === String(fromRaw));
    if (fromAcc && fromAcc.account_kind === 'credit_card') {
      setTransferFieldError('from_account_id', 'Перевод с кредитной карты не поддерживается');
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
      showToast('Перевод выполнен и сохранён в базе данных.');
      await loadData();
    } catch (err) {
      setSaveStatus('saved');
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
      showToast('Перевод удалён, остатки счетов пересчитаны.');
      await loadData();
    } catch (err) {
      setSaveStatus('saved');
      buttonEl.disabled = false;
      showToast(err.message || 'Не удалось удалить перевод.');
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
      renderTransfersHistory();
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