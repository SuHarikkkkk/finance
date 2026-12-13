/**
 * Раздел «Данные»: создание и удаление счетов через API (/api/accounts), список активных счетов,
 * экспорт/импорт резервной копии .json и диагностика состояния.
 */
window.DataSection = (() => {
  const {
    ACCOUNT_KIND_LABELS,
    MAX_HISTORY_STEPS,
    state,
    onSectionActivate,
    showToast,
    setSaveStatus,
    triggerAutoSaveFeedback,
    updateHistoryButtons,
    pushUndoSnapshot,
    formatExactMoney,
    createEl,
    normalizeMoneyInput
  } = window.AppCore;

  const dom = {
    backendStatusBadge: document.getElementById('data-backend-status-badge'),
    refreshBtn: document.getElementById('refresh-data-section-btn'),
    connectionBanner: document.getElementById('data-connection-banner'),
    createAccountForm: document.getElementById('create-account-form'),
    accountNameInput: document.getElementById('account-name-input'),
    accountKindSelect: document.getElementById('account-kind-select'),
    accountOpeningInput: document.getElementById('account-opening-input'),
    accountNameError: document.getElementById('account-name-error'),
    accountKindError: document.getElementById('account-kind-error'),
    accountOpeningError: document.getElementById('account-opening-error'),
    createAccountFormError: document.getElementById('create-account-form-error'),
    submitCreateAccountBtn: document.getElementById('submit-create-account-btn'),
    resetCreateAccountBtn: document.getElementById('reset-create-account-btn'),
    accountsList: document.getElementById('data-accounts-list'),
    accountsTotal: document.getElementById('data-accounts-total'),
    exportJsonBtn: document.getElementById('export-json-btn'),
    importJsonBtn: document.getElementById('import-json-btn'),
    importJsonFileInput: document.getElementById('import-json-file-input'),
    importStatus: document.getElementById('data-import-status'),
    diagUserEmail: document.getElementById('diag-user-email'),
    diagCryptoStatus: document.getElementById('diag-crypto-status'),
    diagHistoryCount: document.getElementById('diag-history-count'),
    diagApiUrl: document.getElementById('diag-api-url')
  };

  const fieldMap = {
    account_name: { input: dom.accountNameInput, error: dom.accountNameError },
    account_kind: { input: dom.accountKindSelect, error: dom.accountKindError },
    opening_balance: { input: dom.accountOpeningInput, error: dom.accountOpeningError }
  };

  function clearErrors() {
    Object.values(fieldMap).forEach(({ input, error }) => {
      error.textContent = '';
      input.classList.remove('is-invalid');
    });
    dom.createAccountFormError.textContent = '';
    dom.createAccountFormError.classList.add('hidden');
  }

  function setFieldError(fieldName, message) {
    const entry = fieldMap[fieldName];
    if (entry) {
      entry.error.textContent = message;
      entry.input.classList.add('is-invalid');
    } else if (message) {
      dom.createAccountFormError.textContent = message;
      dom.createAccountFormError.classList.remove('hidden');
    }
  }

  function showConnectionBanner(message) {
    if (!message) {
      dom.connectionBanner.textContent = '';
      dom.connectionBanner.classList.add('hidden');
      return;
    }
    dom.connectionBanner.textContent = message;
    dom.connectionBanner.classList.remove('hidden');
  }

  function setBackendBadge(online) {
    state.backendOnline = online;
    dom.backendStatusBadge.classList.toggle('is-online', online);
    dom.backendStatusBadge.classList.toggle('is-offline', !online);
    dom.backendStatusBadge.textContent = online ? 'API: подключён (:3000)' : 'API: нет связи';
  }

  function renderDiagnostics() {
    const session = window.AuthService ? window.AuthService.getSession() : null;
    dom.diagUserEmail.textContent = session?.email || '—';
    const cryptoOk = window.CryptoStore && window.CryptoStore.isAvailable();
    dom.diagCryptoStatus.textContent = cryptoOk ? 'Активно (localStorage)' : 'Недоступно';
    dom.diagHistoryCount.textContent = `${state.undoStack.length} / ${state.redoStack.length} (макс. ${MAX_HISTORY_STEPS})`;
    dom.diagApiUrl.textContent = window.ApiClient.getBaseUrl();
  }

  async function handleDeleteAccount(account, buttonEl) {
    if (!account || !account.account_id) return;
    buttonEl.disabled = true;
    setSaveStatus('saving');
    try {
      await window.ApiClient.deleteAccount(account.account_id);
      setSaveStatus('saved');
      showToast(`Счёт «${account.account_name}» удалён.`);
      await loadData();
    } catch (err) {
      setSaveStatus('saved');
      buttonEl.disabled = false;
      showToast(err.message || 'Не удалось удалить счёт.');
    }
  }

  function renderAccountsList() {
    dom.accountsList.innerHTML = '';

    if (!state.accounts.length) {
      dom.accountsTotal.textContent = '';
      dom.accountsList.appendChild(
        createEl('p', 'muted-text', 'Активных счетов пока нет. Создайте первый счёт с помощью формы выше.')
      );
      return;
    }

    const totalSum = state.accounts.reduce((acc, item) => {
      if (item.account_kind === 'credit_card') return acc;
      return acc + (Number(item.balance) || 0);
    }, 0);
    dom.accountsTotal.textContent = `Всего средств: ${formatExactMoney(totalSum)} ₽`;

    state.accounts.forEach((acc) => {
      const tile = createEl('div', 'account-tile');

      const head = createEl('div', 'account-tile-head');
      head.appendChild(createEl('div', 'account-tile-name', acc.account_name));

      const delBtn = createEl('button', 'account-delete-btn', '✕');
      delBtn.type = 'button';
      delBtn.title = `Удалить счёт «${acc.account_name}»`;
      delBtn.setAttribute('aria-label', `Удалить счёт ${acc.account_name}`);
      delBtn.addEventListener('click', () => handleDeleteAccount(acc, delBtn));
      head.appendChild(delBtn);

      tile.appendChild(head);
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

  async function loadData() {
    renderDiagnostics();
    const health = await window.ApiClient.checkHealth();
    setBackendBadge(health.online);

    if (!health.online) {
      showConnectionBanner(
        'Бэкенд на http://localhost:3000 сейчас не запущен. Запустите PostgreSQL и сервер (npm run dev в finance-backend), затем нажмите «Обновить».'
      );
      state.accounts = [];
      renderAccountsList();
      return;
    }

    showConnectionBanner('');
    try {
      const accounts = await window.ApiClient.getAccounts();
      state.accounts = Array.isArray(accounts) ? accounts : [];
      renderAccountsList();
    } catch (err) {
      showConnectionBanner(err.message || 'Не удалось загрузить список счетов с сервера.');
    }
  }

  function setSubmitting(isBusy) {
    state.accountSubmitting = isBusy;
    dom.submitCreateAccountBtn.disabled = isBusy;
    dom.resetCreateAccountBtn.disabled = isBusy;
    dom.accountNameInput.disabled = isBusy;
    dom.accountKindSelect.disabled = isBusy;
    dom.accountOpeningInput.disabled = isBusy;
  }

  async function handleCreateAccountSubmit(event) {
    event.preventDefault();
    if (state.accountSubmitting) return;

    clearErrors();

    const nameRaw = dom.accountNameInput.value.trim();
    const kindRaw = dom.accountKindSelect.value;
    const openingRaw = dom.accountOpeningInput.value.trim();

    let hasClientError = false;

    if (!nameRaw) {
      setFieldError('account_name', 'Введите название счёта');
      hasClientError = true;
    } else if (nameRaw.length > 150) {
      setFieldError('account_name', 'Название не должно превышать 150 символов');
      hasClientError = true;
    }

    if (!['bank', 'cash', 'piggy_bank'].includes(kindRaw)) {
      setFieldError('account_kind', 'Выберите корректный тип счёта');
      hasClientError = true;
    }

    let openingValue = '0';
    if (openingRaw !== '') {
      const moneyRes = normalizeMoneyInput(openingRaw, { allowZero: true });
      if (!moneyRes.ok) {
        setFieldError('opening_balance', moneyRes.message);
        hasClientError = true;
      } else {
        openingValue = moneyRes.value;
      }
    }

    if (hasClientError) return;

    setSubmitting(true);
    setSaveStatus('saving');

    try {
      await window.ApiClient.createAccount({
        account_name: nameRaw,
        account_kind: kindRaw,
        opening_balance: openingValue
      });
      dom.createAccountForm.reset();
      dom.accountKindSelect.value = 'bank';
      setSaveStatus('saved');
      showToast(`Счёт «${nameRaw}» создан и сохранён в базе данных.`);
      await loadData();
    } catch (err) {
      setSaveStatus('saved');
      if (err.details && typeof err.details === 'object') {
        Object.entries(err.details).forEach(([field, msg]) => {
          setFieldError(field, String(msg));
        });
      }
      dom.createAccountFormError.textContent = err.message || 'Не удалось создать счёт';
      dom.createAccountFormError.classList.remove('hidden');
    } finally {
      setSubmitting(false);
    }
  }

  function handleExportJson() {
    const snapshot = window.BudgetRepository.getSnapshot();
    const payload = {
      exported_at: new Date().toISOString(),
      version: 1,
      budget: snapshot
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `finance-backup-${dateStamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    dom.importStatus.textContent = `Резервная копия выгружена (${link.download}).`;
    dom.importStatus.classList.remove('hidden');
    showToast('Резервная копия бюджета выгружена в JSON.');
  }

  function handleImportFileSelected(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const budgetPayload = parsed && parsed.budget ? parsed.budget : parsed;
        pushUndoSnapshot();
        const res = window.BudgetRepository.validateAndImportSnapshot(budgetPayload);
        if (!res.ok) {
          state.undoStack.pop();
          updateHistoryButtons();
          dom.importStatus.textContent = `Ошибка импорта: ${res.message}`;
          dom.importStatus.classList.remove('hidden');
          showToast(res.message);
          return;
        }
        triggerAutoSaveFeedback();
        renderDiagnostics();
        dom.importStatus.textContent = `Данные успешно импортированы из файла «${file.name}».`;
        dom.importStatus.classList.remove('hidden');
        showToast('Резервная копия успешно восстановлена.');
      } catch (_err) {
        dom.importStatus.textContent = 'Ошибка импорта: не удалось прочитать JSON-файл.';
        dom.importStatus.classList.remove('hidden');
        showToast('Некорректный JSON-файл.');
      } finally {
        dom.importJsonFileInput.value = '';
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  function init() {
    onSectionActivate('data', () => {
      loadData();
    });

    dom.accountNameInput.addEventListener('input', () => {
      dom.accountNameError.textContent = '';
      dom.accountNameInput.classList.remove('is-invalid');
      dom.createAccountFormError.classList.add('hidden');
    });

    dom.accountOpeningInput.addEventListener('input', () => {
      dom.accountOpeningError.textContent = '';
      dom.accountOpeningInput.classList.remove('is-invalid');
      dom.createAccountFormError.classList.add('hidden');
    });

    dom.createAccountForm.addEventListener('submit', handleCreateAccountSubmit);

    dom.resetCreateAccountBtn.addEventListener('click', () => {
      dom.createAccountForm.reset();
      dom.accountKindSelect.value = 'bank';
      clearErrors();
    });

    dom.refreshBtn.addEventListener('click', () => {
      loadData();
    });

    dom.exportJsonBtn.addEventListener('click', handleExportJson);

    dom.importJsonBtn.addEventListener('click', () => {
      dom.importJsonFileInput.click();
    });

    dom.importJsonFileInput.addEventListener('change', handleImportFileSelected);
  }

  return {
    init,
    loadData
  };
})();