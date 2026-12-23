/**
 * Раздел «Депозиты»: список вкладов, общий баланс, отображение/начисление процентов,
 * создание депозита, пополнение и закрытие.
 */
window.DepositsSection = (() => {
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
    statusBadge: document.getElementById('dep-backend-status-badge'),
    refreshBtn: document.getElementById('refresh-dep-section-btn'),
    banner: document.getElementById('dep-connection-banner'),
    totalSavedEl: document.getElementById('dep-total-saved'),
    depositsList: document.getElementById('dep-list'),
    createForm: document.getElementById('create-dep-form'),
    nameInput: document.getElementById('dep-name-input'),
    amountInput: document.getElementById('dep-amount-input'),
    rateInput: document.getElementById('dep-rate-input'),
    openDateInput: document.getElementById('dep-open-date-input'),
    termInput: document.getElementById('dep-term-input'),
    capSelect: document.getElementById('dep-cap-select'),
    sourceSelect: document.getElementById('dep-source-select'),
    createError: document.getElementById('dep-create-error'),
    submitCreateBtn: document.getElementById('submit-create-dep-btn'),
    topupForm: document.getElementById('topup-dep-form'),
    topupDepSelect: document.getElementById('topup-dep-select'),
    topupSourceSelect: document.getElementById('topup-dep-source-select'),
    topupAmountInput: document.getElementById('topup-dep-amount-input'),
    topupDateInput: document.getElementById('topup-dep-date-input'),
    topupCommentInput: document.getElementById('topup-dep-comment-input'),
    topupError: document.getElementById('topup-dep-error'),
    submitTopupBtn: document.getElementById('submit-topup-dep-btn')
  };

  let closeModalDom = {};
  let closingDeposit = null;

  const previewsById = {};
  const calcDatesById = {};
  const datePickerOpenById = {};

  function calcDaysBetweenISO(fromIso, toIso) {
    if (!fromIso || !toIso) return 0;
    const [fy, fm, fd] = String(fromIso).split('-').map(Number);
    const [ty, tm, td] = String(toIso).split('-').map(Number);
    const fromUtc = Date.UTC(fy, (fm || 1) - 1, fd || 1);
    const toUtc = Date.UTC(ty, (tm || 1) - 1, td || 1);
    return Math.max(0, Math.floor((toUtc - fromUtc) / 86_400_000));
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
    const deposits = state.depositsSummary?.deposits || [];
    const activeDeposits = deposits.filter((d) => d.status === 'active');

    if (dom.topupDepSelect) {
      const prev = dom.topupDepSelect.value;
      dom.topupDepSelect.innerHTML = '';
      dom.topupDepSelect.appendChild(new Option('Выберите активный вклад', ''));
      activeDeposits.forEach((d) => {
        dom.topupDepSelect.appendChild(
          new Option(`${d.account_name} (${formatExactMoney(d.balance)} ₽)`, String(d.account_id))
        );
      });
      if (prev) dom.topupDepSelect.value = prev;
    }

    const sourceAccounts = state.accounts.filter(
      (a) => a.account_kind !== 'credit_card' && a.account_kind !== 'deposit'
    );

    [dom.sourceSelect, dom.topupSourceSelect].forEach((sel) => {
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = '';
      sel.appendChild(new Option('Выберите счёт списания', ''));
      sourceAccounts.forEach((a) => {
        sel.appendChild(
          new Option(`${a.account_name} (${formatExactMoney(a.balance)} ₽)`, String(a.account_id))
        );
      });
      if (prev) sel.value = prev;
    });
  }

  function openCloseDepositModal(dep) {
    if (!closeModalDom.backdrop) {
      showToast('Модальное окно закрытия депозита не найдено в разметке.');
      return;
    }

    closingDeposit = dep;
    closeModalDom.errorEl.textContent = '';
    closeModalDom.errorEl.classList.add('hidden');
    closeModalDom.subtitle.textContent = `Вклад: «${dep.account_name}»`;
    closeModalDom.dateInput.value = getTodayISO();

    const balanceNum = Number(dep.balance) || 0;
    if (balanceNum > 0) {
      closeModalDom.balanceInfo.textContent =
        `Остаток на депозите: ${formatExactMoney(balanceNum)} ₽. При завершении он будет переведён на выбранный счёт (с предварительным начислением процентов на дату закрытия).`;
      closeModalDom.targetGroup.classList.remove('hidden');

      const targets = state.accounts.filter(
        (a) => Number(a.account_id) !== Number(dep.account_id) && a.account_kind !== 'credit_card'
      );
      closeModalDom.targetSelect.innerHTML = '';
      closeModalDom.targetSelect.appendChild(new Option('Выберите счёт зачисления', ''));
      targets.forEach((a) => {
        closeModalDom.targetSelect.appendChild(
          new Option(`${a.account_name} (${formatExactMoney(a.balance)} ₽)`, String(a.account_id))
        );
      });
    } else {
      closeModalDom.balanceInfo.textContent =
        'Остаток на депозите 0,00 ₽. Вклад будет переведён в статус «Закрыт».';
      closeModalDom.targetGroup.classList.add('hidden');
    }

    closeModalDom.backdrop.classList.remove('hidden');
  }

  function closeCloseDepositModal() {
    closingDeposit = null;
    closeModalDom.backdrop?.classList.add('hidden');
  }

  async function handleCloseDepositSubmit(e) {
    e.preventDefault();
    if (!closingDeposit) return;

    closeModalDom.errorEl.textContent = '';
    closeModalDom.errorEl.classList.add('hidden');

    const closeDate = closeModalDom.dateInput.value;
    const balanceNum = Number(closingDeposit.balance) || 0;
    const targetId = closeModalDom.targetSelect?.value || '';

    if (!closeDate || !isValidDateInput(closeDate)) {
      closeModalDom.errorEl.textContent = 'Укажите корректную дату закрытия';
      closeModalDom.errorEl.classList.remove('hidden');
      return;
    }

    if (balanceNum > 0 && !targetId) {
      closeModalDom.errorEl.textContent = 'Выберите счёт, куда перевести остаток средств';
      closeModalDom.errorEl.classList.remove('hidden');
      return;
    }

    closeModalDom.submitBtn.disabled = true;
    setSaveStatus('saving');
    try {
      if (balanceNum > 0) {
        await window.ApiClient.withdrawDeposit(closingDeposit.account_id, {
          to_account_id: Number(targetId),
          operation_amount: closingDeposit.balance,
          operation_date: closeDate,
          operation_comment: `Закрытие депозита «${closingDeposit.account_name}»`
        });
      }
      await window.ApiClient.closeDeposit(closingDeposit.account_id, { close_date: closeDate });
      const closedName = closingDeposit.account_name;
      setSaveStatus('saved');
      showToast(`Депозит «${closedName}» закрыт.`);
      closeCloseDepositModal();
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      closeModalDom.errorEl.textContent = err.message || 'Не удалось закрыть депозит';
      closeModalDom.errorEl.classList.remove('hidden');
    } finally {
      closeModalDom.submitBtn.disabled = false;
    }
  }

  async function runPreviewForDeposit(depId, targetDate, calcBtn) {
    if (!targetDate || !isValidDateInput(targetDate)) {
      showToast('Выберите корректную дату расчёта');
      return;
    }
    calcDatesById[depId] = targetDate;
    if (calcBtn) calcBtn.disabled = true;
    try {
      previewsById[depId] = await window.ApiClient.previewDepositInterest(depId, targetDate);
      renderDeposits();
    } catch (err) {
      showToast(err.message || 'Не удалось рассчитать проценты');
    } finally {
      if (calcBtn) calcBtn.disabled = false;
    }
  }

  function renderDeposits() {
    if (!dom.depositsList) return;
    const summary = state.depositsSummary || { total_saved: '0.00', deposits: [] };
    const todayIso = getTodayISO();

    if (dom.totalSavedEl) {
      dom.totalSavedEl.textContent = `Общий баланс вкладов: ${formatExactMoney(summary.total_saved)} ₽`;
    }

    dom.depositsList.innerHTML = '';
    if (!summary.deposits.length) {
      dom.depositsList.appendChild(
        createEl('p', 'muted-text', 'Депозитов пока нет. Откройте первый вклад в форме справа.')
      );
      return;
    }

    summary.deposits.forEach((dep) => {
      const tile = createEl('div', 'finance-item-card');
      const head = createEl('div', 'finance-item-head');
      head.appendChild(createEl('div', 'finance-item-title', dep.account_name));
      head.appendChild(
        createEl(
          'span',
          dep.status === 'active' ? 'badge-pill badge-ok' : 'badge-pill badge-muted',
          dep.status === 'active' ? 'Активен' : 'Закрыт'
        )
      );
      tile.appendChild(head);

      const preview = previewsById[dep.account_id];
      const accruedText = preview
        ? `${formatExactMoney(preview.total_interest)} ₽ (на ${preview.as_of})`
        : dep.interest_accrued_until
          ? `Начислено до ${dep.interest_accrued_until}`
          : 'Не начислялись';

      const daysSinceOpen = calcDaysBetweenISO(dep.open_date, todayIso);

      const meta = createEl('div', 'finance-meta-grid');
      meta.appendChild(createEl('div', '', `Баланс: ${formatExactMoney(dep.balance)} ₽`));
      meta.appendChild(createEl('div', '', `Ставка: ${dep.deposit_rate}% годовых`));

      const openBlock = createEl('div', '');
      openBlock.appendChild(createEl('div', '', `Открыт: ${dep.open_date}`));
      openBlock.appendChild(createEl('div', 'muted-text', `Сегодня: ${todayIso}`));
      openBlock.appendChild(createEl('div', 'muted-text', `Прошло с открытия: ${daysSinceOpen} дн.`));
      if (dep.close_date) {
        openBlock.appendChild(createEl('div', 'muted-text', `Закрыт: ${dep.close_date}`));
      }
      meta.appendChild(openBlock);

      meta.appendChild(
        createEl('div', '', `Срок: ${dep.term_months ? `${dep.term_months} мес.` : 'бессрочный'}`)
      );
      meta.appendChild(createEl('div', '', `Капитализация: ${dep.capitalization}`));
      meta.appendChild(createEl('div', '', `Проценты: ${accruedText}`));
      tile.appendChild(meta);

      if (dep.status === 'active') {
        const actions = createEl('div', 'finance-card-actions');
        const chosenDate = calcDatesById[dep.account_id] || todayIso;

        const dateInput = document.createElement('input');
        dateInput.type = 'date';
        dateInput.className = 'text-input';
        dateInput.value = chosenDate;
        dateInput.title = 'Дата, на которую рассчитываются проценты';
        if (!datePickerOpenById[dep.account_id]) {
          dateInput.classList.add('hidden');
        }

        const calcBtn = createEl('button', 'secondary-btn', 'Рассчитать %');
        calcBtn.type = 'button';
        calcBtn.addEventListener('click', async () => {
          if (!datePickerOpenById[dep.account_id]) {
            datePickerOpenById[dep.account_id] = true;
            renderDeposits();
            return;
          }
          await runPreviewForDeposit(dep.account_id, dateInput.value, calcBtn);
        });

        dateInput.addEventListener('change', async () => {
          if (dateInput.value) {
            await runPreviewForDeposit(dep.account_id, dateInput.value, calcBtn);
          }
        });

        const accrueBtn = createEl('button', 'toolbar-btn toolbar-btn-accent', 'Начислить %');
        accrueBtn.type = 'button';
        accrueBtn.addEventListener('click', async () => {
          accrueBtn.disabled = true;
          setSaveStatus('saving');
          try {
            const res = await window.ApiClient.accrueDeposit(dep.account_id, getTodayISO());
            delete previewsById[dep.account_id];
            setSaveStatus('saved');
            showToast(`Начислено процентов: ${formatExactMoney(res.total_interest)} ₽`);
            await loadData();
          } catch (err) {
            setSaveStatus('error');
            showToast(err.message || 'Не удалось начислить проценты');
          } finally {
            accrueBtn.disabled = false;
          }
        });

        const closeBtn = createEl('button', 'secondary-btn', 'Закрыть');
        closeBtn.type = 'button';
        closeBtn.addEventListener('click', () => openCloseDepositModal(dep));

        actions.appendChild(calcBtn);
        actions.appendChild(dateInput);
        actions.appendChild(accrueBtn);
        actions.appendChild(closeBtn);
        tile.appendChild(actions);
      }

      dom.depositsList.appendChild(tile);
    });
  }

  async function loadData() {
    const health = await window.ApiClient.checkHealth();
    setStatus(health.online);
    if (!health.online) {
      showBanner('Бэкенд недоступен. Запустите PostgreSQL и сервер (npm run dev).');
      state.depositsSummary = { total_saved: '0.00', deposits: [] };
      state.accounts = [];
      renderDeposits();
      renderSelects();
      return;
    }

    showBanner('');
    try {
      const [summary, accounts] = await Promise.all([
        window.ApiClient.getDeposits(),
        window.ApiClient.getAccounts()
      ]);
      state.depositsSummary = summary || { total_saved: '0.00', deposits: [] };
      state.accounts = Array.isArray(accounts) ? accounts : [];
      renderDeposits();
      renderSelects();
    } catch (err) {
      showBanner(err.message || 'Не удалось загрузить депозиты.');
    }
  }

  async function handleCreateSubmit(e) {
    e.preventDefault();
    dom.createError.textContent = '';
    dom.createError.classList.add('hidden');

    const name = dom.nameInput.value.trim();
    const amountRes = normalizeMoneyInput(dom.amountInput.value);
    const rateStr = String(dom.rateInput.value || '').trim().replace(',', '.');
    const openDate = dom.openDateInput.value;
    const termRaw = dom.termInput.value.trim();
    const cap = dom.capSelect.value;
    const sourceId = dom.sourceSelect.value;

    if (!name) {
      dom.createError.textContent = 'Введите название депозита';
      dom.createError.classList.remove('hidden');
      return;
    }
    if (!amountRes.ok) {
      dom.createError.textContent = amountRes.message;
      dom.createError.classList.remove('hidden');
      return;
    }
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(rateStr) || Number(rateStr) > 100) {
      dom.createError.textContent = 'Укажите ставку от 0 до 100';
      dom.createError.classList.remove('hidden');
      return;
    }
    if (!openDate || !isValidDateInput(openDate)) {
      dom.createError.textContent = 'Укажите корректную дату открытия';
      dom.createError.classList.remove('hidden');
      return;
    }
    let termMonths = null;
    if (termRaw !== '') {
      const t = Number(termRaw);
      if (!Number.isInteger(t) || t < 1 || t > 600) {
        dom.createError.textContent = 'Срок в месяцах должен быть от 1 до 600';
        dom.createError.classList.remove('hidden');
        return;
      }
      termMonths = t;
    }
    if (!sourceId) {
      dom.createError.textContent = 'Выберите счёт-источник средств';
      dom.createError.classList.remove('hidden');
      return;
    }

    dom.submitCreateBtn.disabled = true;
    setSaveStatus('saving');
    try {
      const payload = {
        account_name: name,
        initial_amount: amountRes.value,
        deposit_rate: rateStr,
        open_date: openDate,
        capitalization: cap,
        source_account_id: Number(sourceId)
      };
      if (termMonths !== null) payload.term_months = termMonths;

      await window.ApiClient.createDeposit(payload);
      dom.createForm.reset();
      dom.openDateInput.value = getTodayISO();
      dom.capSelect.value = 'none';
      setSaveStatus('saved');
      showToast(`Депозит «${name}» открыт.`);
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      dom.createError.textContent = err.message || 'Не удалось открыть депозит';
      dom.createError.classList.remove('hidden');
    } finally {
      dom.submitCreateBtn.disabled = false;
    }
  }

  async function handleTopupSubmit(e) {
    e.preventDefault();
    dom.topupError.textContent = '';
    dom.topupError.classList.add('hidden');

    const depId = dom.topupDepSelect.value;
    const sourceId = dom.topupSourceSelect.value;
    const amountRes = normalizeMoneyInput(dom.topupAmountInput.value);
    const opDate = dom.topupDateInput.value;
    const comment = dom.topupCommentInput.value.trim();

    if (!depId || !sourceId) {
      dom.topupError.textContent = 'Выберите вклад и счёт списания';
      dom.topupError.classList.remove('hidden');
      return;
    }
    if (!amountRes.ok) {
      dom.topupError.textContent = amountRes.message;
      dom.topupError.classList.remove('hidden');
      return;
    }
    if (!opDate || !isValidDateInput(opDate)) {
      dom.topupError.textContent = 'Укажите корректную дату пополнения';
      dom.topupError.classList.remove('hidden');
      return;
    }

    dom.submitTopupBtn.disabled = true;
    setSaveStatus('saving');
    try {
      const payload = {
        from_account_id: Number(sourceId),
        operation_amount: amountRes.value,
        operation_date: opDate
      };
      if (comment) payload.operation_comment = comment;

      await window.ApiClient.topupDeposit(depId, payload);
      dom.topupAmountInput.value = '';
      dom.topupCommentInput.value = '';
      setSaveStatus('saved');
      showToast('Депозит пополнен.');
      await loadData();
    } catch (err) {
      setSaveStatus('error');
      dom.topupError.textContent = err.message || 'Не удалось пополнить депозит';
      dom.topupError.classList.remove('hidden');
    } finally {
      dom.submitTopupBtn.disabled = false;
    }
  }

  function init() {
    if (!dom.depositsList) return;

    closeModalDom = {
      backdrop: document.getElementById('close-deposit-modal-backdrop'),
      closeBtn: document.getElementById('close-deposit-modal-btn'),
      cancelBtn: document.getElementById('cancel-close-deposit-btn'),
      subtitle: document.getElementById('close-deposit-subtitle'),
      balanceInfo: document.getElementById('close-deposit-balance-info'),
      targetGroup: document.getElementById('close-deposit-target-group'),
      targetSelect: document.getElementById('close-deposit-target-select'),
      dateInput: document.getElementById('close-deposit-date-input'),
      errorEl: document.getElementById('close-deposit-error'),
      form: document.getElementById('close-deposit-form'),
      submitBtn: document.getElementById('submit-close-deposit-btn')
    };

    onSectionActivate('deposits', () => {
      if (dom.openDateInput && !dom.openDateInput.value) {
        dom.openDateInput.value = getTodayISO();
      }
      if (dom.topupDateInput && !dom.topupDateInput.value) {
        dom.topupDateInput.value = getTodayISO();
      }
      loadData();
    });

    dom.refreshBtn?.addEventListener('click', loadData);
    dom.createForm?.addEventListener('submit', handleCreateSubmit);
    dom.topupForm?.addEventListener('submit', handleTopupSubmit);

    closeModalDom.closeBtn?.addEventListener('click', closeCloseDepositModal);
    closeModalDom.cancelBtn?.addEventListener('click', closeCloseDepositModal);
    closeModalDom.backdrop?.addEventListener('click', (event) => {
      if (event.target === closeModalDom.backdrop) {
        closeCloseDepositModal();
      }
    });
    closeModalDom.form?.addEventListener('submit', handleCloseDepositSubmit);
  }

  return { init, loadData };
})();