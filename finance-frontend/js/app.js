/**
 * Точка входа: инициализация модулей, навигация, Undo/Redo, горячие клавиши и проверка сессии.
 */
(() => {
  const {
    state,
    dom,
    switchSection,
    showWorkspace,
    showAuth,
    updateHistoryButtons,
    triggerAutoSaveFeedback
  } = window.AppCore;

  // Инициализация отдельных экранов и модальных окон
  window.AuthView.init();
  window.BudgetView.init();
  window.TransferModal.init();
  window.CreditCardsSection?.init();
  window.DepositsSection?.init();
  window.DataSection.init();

  // Переключение вкладок главного меню
  dom.mainNav.addEventListener('click', (event) => {
    const btn = event.target.closest('.nav-tab');
    if (!btn) return;
    switchSection(btn.dataset.section);
  });

  // Отменить / Вернуть
  dom.undoBtn.addEventListener('click', () => {
    if (state.undoStack.length === 0) return;
    state.redoStack.push(window.BudgetRepository.getSnapshot());
    const prevSnapshot = state.undoStack.pop();
    window.BudgetRepository.restoreSnapshot(prevSnapshot);
    updateHistoryButtons();
    triggerAutoSaveFeedback();
    if (state.activeSection === 'budget') window.BudgetView.render();
    if (state.activeSection === 'data') window.DataSection.loadData();
  });

  dom.redoBtn.addEventListener('click', () => {
    if (state.redoStack.length === 0) return;
    state.undoStack.push(window.BudgetRepository.getSnapshot());
    const nextSnapshot = state.redoStack.pop();
    window.BudgetRepository.restoreSnapshot(nextSnapshot);
    updateHistoryButtons();
    triggerAutoSaveFeedback();
    if (state.activeSection === 'budget') window.BudgetView.render();
    if (state.activeSection === 'data') window.DataSection.loadData();
  });

  // Выход из аккаунта
  dom.logoutBtn.addEventListener('click', () => {
    window.AuthService.logout();
    state.authMode = 'login';
    state.undoStack = [];
    state.redoStack = [];
    showAuth();
  });

  // Глобальные горячие клавиши (Escape, Ctrl+Z, Ctrl+Y)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.transferModalOpen) {
      window.TransferModal.close();
      return;
    }

    if (dom.workspaceScreen.classList.contains('hidden')) return;
    if (!(event.ctrlKey || event.metaKey)) return;

    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey && !dom.undoBtn.disabled) {
      event.preventDefault();
      dom.undoBtn.click();
    } else if ((key === 'y' || (key === 'z' && event.shiftKey)) && !dom.redoBtn.disabled) {
      event.preventDefault();
      dom.redoBtn.click();
    }
  });

  // Восстановление активной сессии при старте
  const existingSession = window.AuthService.getSession();
  if (existingSession && existingSession.email) {
    showWorkspace(existingSession.email);
  } else {
    showAuth();
  }
})();