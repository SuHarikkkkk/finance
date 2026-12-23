/**
 * Ядро приложения: общее состояние, роутинг разделов, toast, статус сохранения, Undo/Redo и хелперы.
 */
window.AppCore = (() => {
  const SECTIONS = {
    budget: {
      title: 'Бюджет',
      description: ''
    },
    articles: {
      title: 'Статьи',
      description: 'Справочник статей доходов и расходов до 2 уровней вложенности, сортировка перетаскиванием и защита системных статей.'
    },
    'credit-cards': {
      title: 'Кредитные карты',
      description: 'Список кредитных карт, контроль задолженности, беспроцентный период и даты погашения.'
    },
    deposits: {
      title: 'Депозиты',
      description: 'Учёт вкладов, ставок, начисленных процентов, общий баланс и пополнение.'
    },
    loans: {
      title: 'Займы',
      description: 'Контроль кредитов и займов, предупреждение при сроке более 100 дней и частичное погашение с пересчётом остатка.'
    },
    receivables: {
      title: 'Мне должны',
      description: 'Список должников, контроль сроков возврата, отметка частичного/полного возврата и напоминание за 3 дня.'
    },
    analytics: {
      title: 'Аналитика',
      description: 'Доли статей, график динамики баланса, сравнение с прошлым периодом и тепловая карта расходов.'
    },
    data: {
      title: 'Данные',
      description: 'Экспорт и импорт базы в формате .json с проверкой структуры, статус локального шифрования и история до 20 шагов.'
    }
  };

  const ACCOUNT_KIND_LABELS = {
    cash: 'Наличные',
    bank: 'Банковский счёт',
    credit_card: 'Кредитная карта',
    deposit: 'Депозит',
    piggy_bank: 'Копилка'
  };

  const MAX_HISTORY_STEPS = 20;

  const state = {
    authMode: 'login',
    submitting: false,
    activeSection: 'budget',
    budgetScale: 'week',
    periodOffset: 0,
    selectedCellKey: null,
    undoStack: [],
    redoStack: [],
    transferModalOpen: false,
    reconciliationModalOpen: false,
    backendOnline: false,
    accounts: [],
    articles: [],
    transfers: [],
    creditCards: [],
    loans: [],
    loansSummary: { total_remaining: '0.00', overdue_count: 0, loans: [] },
    depositsSummary: { total_saved: '0.00', deposits: [] },
    transferSubmitting: false,
    accountSubmitting: false
  };

  const dom = {
    appShell: document.getElementById('app'),
    authScreen: document.getElementById('auth-screen'),
    workspaceScreen: document.getElementById('workspace-screen'),
    mainNav: document.getElementById('main-nav'),
    undoBtn: document.getElementById('undo-btn'),
    redoBtn: document.getElementById('redo-btn'),
    saveIndicator: document.getElementById('save-indicator'),
    saveStatusText: document.getElementById('save-status-text'),
    activeUserEmail: document.getElementById('active-user-email'),
    logoutBtn: document.getElementById('logout-btn'),
    sectionBudget: document.getElementById('section-budget'),
    sectionCreditCards: document.getElementById('section-credit-cards'),
    sectionDeposits: document.getElementById('section-deposits'),
    sectionLoans: document.getElementById('section-loans'),
    sectionData: document.getElementById('section-data'),
    sectionPlaceholder: document.getElementById('section-placeholder'),
    toastBanner: document.getElementById('toast-banner')
  };

  const sectionListeners = {};
  let toastTimer = null;
  let saveTimer = null;

  function onSectionActivate(sectionKey, handler) {
    if (!sectionListeners[sectionKey]) sectionListeners[sectionKey] = [];
    sectionListeners[sectionKey].push(handler);
  }

  function showToast(message) {
    dom.toastBanner.textContent = message;
    dom.toastBanner.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.toastBanner.classList.add('hidden');
    }, 3400);
  }

  // Статус «Сохранено» выставляется только после подтверждённого сохранения в БД.
  function setSaveStatus(status) {
    if (!dom.saveIndicator || !dom.saveStatusText) return;
    dom.saveIndicator.classList.remove('is-saved', 'is-saving', 'is-error');

    if (status === 'saving') {
      dom.saveIndicator.classList.add('is-saving');
      dom.saveStatusText.textContent = 'Сохранение…';
    } else if (status === 'saved') {
      dom.saveIndicator.classList.add('is-saved');
      dom.saveStatusText.textContent = 'Сохранено';
    } else if (status === 'error') {
      dom.saveIndicator.classList.add('is-error');
      dom.saveStatusText.textContent = 'Не сохранено';
    } else {
      dom.saveStatusText.textContent = 'Ожидание';
    }
  }

  // Для локальных операций (Undo/Redo, импорт JSON): не помечает как «Сохранено в БД».
  function triggerAutoSaveFeedback() {
    if (saveTimer) clearTimeout(saveTimer);
    setSaveStatus('idle');
  }

  function updateHistoryButtons() {
    dom.undoBtn.disabled = state.undoStack.length === 0;
    dom.redoBtn.disabled = state.redoStack.length === 0;
  }

  function pushUndoSnapshot() {
    state.undoStack.push(window.BudgetRepository.getSnapshot());
    if (state.undoStack.length > MAX_HISTORY_STEPS) {
      state.undoStack.shift();
    }
    state.redoStack = [];
    updateHistoryButtons();
  }

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function formatAmount(value) {
    const num = Math.round(Number(value) || 0);
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function formatExactMoney(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return '0.00';
    return num.toLocaleString('ru-RU', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function formatDeviation(value) {
    const num = Math.round(Number(value) || 0);
    if (num > 0) return `+${formatAmount(num)}`;
    if (num < 0) return `−${formatAmount(Math.abs(num))}`;
    return '0';
  }

  function getDeviationClass(articleType, deviation) {
    if (deviation === 0) return 'dev-neutral';
    if (articleType === 'expense') {
      return deviation > 0 ? 'dev-good' : 'dev-bad';
    }
    return deviation < 0 ? 'dev-good' : 'dev-bad';
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function normalizeMoneyInput(rawValue, { allowZero = false } = {}) {
    const trimmed = String(rawValue ?? '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!/^\d{1,13}(\.\d{1,2})?$/.test(trimmed)) {
      return { ok: false, message: 'Введите сумму числом (до 2 знаков после точки), например 1250.50' };
    }
    const num = Number(trimmed);
    if (allowZero ? num < 0 : !(num > 0)) {
      return { ok: false, message: allowZero ? 'Сумма не может быть отрицательной' : 'Введите сумму больше 0' };
    }
    return { ok: true, value: trimmed };
  }

  function isValidDateInput(rawDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return false;
    const check = new Date(`${rawDate}T00:00:00Z`);
    return !Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === rawDate;
  }

  function switchSection(sectionKey) {
    const config = SECTIONS[sectionKey];
    if (!config) return;

    state.activeSection = sectionKey;
    const tabs = dom.mainNav.querySelectorAll('.nav-tab');
    tabs.forEach((tab) => {
      const isCurrent = tab.dataset.section === sectionKey;
      tab.classList.toggle('is-active', isCurrent);
      if (isCurrent) {
        tab.setAttribute('aria-current', 'page');
      } else {
        tab.removeAttribute('aria-current');
      }
    });

    dom.sectionBudget.classList.add('hidden');
    if (dom.sectionCreditCards) dom.sectionCreditCards.classList.add('hidden');
    if (dom.sectionDeposits) dom.sectionDeposits.classList.add('hidden');
    if (dom.sectionLoans) dom.sectionLoans.classList.add('hidden');
    dom.sectionData.classList.add('hidden');
    dom.sectionPlaceholder.classList.add('hidden');

    if (sectionKey === 'budget') {
      dom.sectionBudget.classList.remove('hidden');
    } else if (sectionKey === 'credit-cards' && dom.sectionCreditCards) {
      dom.sectionCreditCards.classList.remove('hidden');
    } else if (sectionKey === 'deposits' && dom.sectionDeposits) {
      dom.sectionDeposits.classList.remove('hidden');
    } else if (sectionKey === 'loans' && dom.sectionLoans) {
      dom.sectionLoans.classList.remove('hidden');
    } else if (sectionKey === 'data') {
      dom.sectionData.classList.remove('hidden');
    } else {
      dom.sectionPlaceholder.classList.remove('hidden');
    }

    const listeners = sectionListeners[sectionKey] || [];
    listeners.forEach((fn) => fn(config, sectionKey));

    if (!sectionListeners[sectionKey] && window.PlaceholderSection) {
      window.PlaceholderSection.render(config);
    }

    document.title = `Личные финансы — ${config.title}`;
  }

  function showWorkspace(email) {
    dom.activeUserEmail.textContent = email;
    dom.activeUserEmail.title = `Текущий аккаунт: ${email}`;
    dom.appShell.classList.remove('is-auth-view');
    dom.authScreen.classList.add('hidden');
    dom.workspaceScreen.classList.remove('hidden');
    updateHistoryButtons();
    setSaveStatus('idle');
    switchSection(state.activeSection);
  }

  function showAuth() {
    if (window.TransferModal) {
      window.TransferModal.close();
    }
    if (window.ReconciliationSection?.close) {
      window.ReconciliationSection.close();
    }
    dom.workspaceScreen.classList.add('hidden');
    dom.authScreen.classList.remove('hidden');
    dom.appShell.classList.add('is-auth-view');
    if (window.AuthView) {
      window.AuthView.resetOnLogout();
    }
  }

  return {
    SECTIONS,
    ACCOUNT_KIND_LABELS,
    MAX_HISTORY_STEPS,
    state,
    dom,
    onSectionActivate,
    showToast,
    setSaveStatus,
    triggerAutoSaveFeedback,
    updateHistoryButtons,
    pushUndoSnapshot,
    getTodayISO,
    formatAmount,
    formatExactMoney,
    formatDeviation,
    getDeviationClass,
    createEl,
    normalizeMoneyInput,
    isValidDateInput,
    switchSection,
    showWorkspace,
    showAuth
  };
})();