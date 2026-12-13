/**
 * Раздел «Бюджет»: главная таблица план/факт/отклонение, масштаб и навигация по периодам.
 */
window.BudgetView = (() => {
  const {
    state,
    onSectionActivate,
    showToast,
    triggerAutoSaveFeedback,
    pushUndoSnapshot,
    formatAmount,
    formatDeviation,
    getDeviationClass,
    createEl
  } = window.AppCore;

  const dom = {
    scaleSwitch: document.getElementById('scale-switch'),
    readonlyHint: document.getElementById('readonly-hint'),
    prevPeriodBtn: document.getElementById('prev-period-btn'),
    nextPeriodBtn: document.getElementById('next-period-btn'),
    periodRangeLabel: document.getElementById('period-range-label'),
    budgetTable: document.getElementById('budget-table'),
    budgetThead: document.getElementById('budget-thead'),
    budgetTbody: document.getElementById('budget-tbody'),
    budgetTfoot: document.getElementById('budget-tfoot')
  };

  function getOrderedVisiblePeriods() {
    const allPeriods = window.BudgetRepository.getPeriods(state.budgetScale);
    if (allPeriods.length === 0) return [];

    const current = allPeriods.find((p) => p.is_current);
    const others = allPeriods.filter((p) => !p.is_current);

    if (others.length === 0) return current ? [current] : [];

    const normalizedOffset = ((state.periodOffset % others.length) + others.length) % others.length;
    const rotatedOthers = [
      ...others.slice(normalizedOffset),
      ...others.slice(0, normalizedOffset)
    ];

    return current ? [current, ...rotatedOthers] : rotatedOthers;
  }

  function applyCurrentPeriodSticky(cell, period, subColIndex) {
    if (!period.is_current) return;
    cell.classList.add('is-current-period-col');
    cell.style.left = `${240 + subColIndex * 96}px`;
    if (subColIndex === 0) cell.classList.add('current-period-left');
    if (subColIndex === 2) cell.classList.add('current-period-right');
  }

  function configureDataCell(cell, { article, period, status, locked, isWeekScale }) {
    const cellKey = `${article.article_id}:${period.period_id}:${status}`;
    if (state.selectedCellKey === cellKey) {
      cell.classList.add('is-selected');
    }

    if (locked) {
      cell.classList.add('locked-cell');
      cell.title = 'Период сверен — редактирование заблокировано';
      cell.addEventListener('click', () => {
        showToast('Период сверен: ячейки заблокированы от редактирования.');
      });
      return;
    }

    if (!isWeekScale) {
      cell.classList.add('readonly-scale-cell');
      cell.title = 'Режим только для чтения: переключитесь на масштаб «Неделя» для ввода';
      return;
    }

    cell.classList.add('editable-cell');
    const statusLabel = status === 'plan' ? 'План' : 'Факт';
    cell.title = `${article.article_name} · ${period.label} · ${statusLabel}`;

    cell.addEventListener('click', () => {
      state.selectedCellKey = cellKey;
      dom.budgetTable.querySelectorAll('.editable-cell.is-selected').forEach((el) => {
        el.classList.remove('is-selected');
      });
      cell.classList.add('is-selected');
      const ops = window.BudgetRepository.getOperationsForCell(article.article_id, period.period_id)
        .filter((op) => op.operation_status === status);
      showToast(`${article.article_name} (${period.label} · ${statusLabel}): операций — ${ops.length}.`);
    });

    cell.addEventListener('dblclick', () => {
      showToast(`Поп-ап ввода: «${article.article_name}» · ${period.label} · ${statusLabel}.`);
    });
  }

  function render() {
    const scale = state.budgetScale;
    const isWeekScale = scale === 'week';

    dom.scaleSwitch.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.scale === scale);
    });
    dom.readonlyHint.classList.toggle('hidden', isWeekScale);

    const periods = getOrderedVisiblePeriods();
    const incomeArticles = window.BudgetRepository.getOrderedArticlesByType('income');
    const expenseArticles = window.BudgetRepository.getOrderedArticlesByType('expense');

    if (periods.length > 0) {
      const firstSub = periods[0].sub_label || periods[0].label;
      const lastSub = periods[periods.length - 1].sub_label || periods[periods.length - 1].label;
      dom.periodRangeLabel.textContent = `${firstSub} — ${lastSub}`;
    } else {
      dom.periodRangeLabel.textContent = 'Нет периодов';
    }

    dom.budgetThead.innerHTML = '';
    dom.budgetTbody.innerHTML = '';
    dom.budgetTfoot.innerHTML = '';

    const headRow1 = document.createElement('tr');
    const headRow2 = document.createElement('tr');

    const thArticle = createEl('th', 'col-article', 'Статья');
    thArticle.rowSpan = 2;
    headRow1.appendChild(thArticle);

    periods.forEach((period) => {
      const locked = window.BudgetRepository.isPeriodLocked(period.period_id);
      const thPeriod = createEl('th', 'period-header period-group-end');
      thPeriod.colSpan = 3;

      if (locked) thPeriod.classList.add('is-locked-period');
      if (period.is_current) {
        thPeriod.classList.add('is-current-period-col', 'current-period-left', 'current-period-right');
        thPeriod.style.left = '240px';
      }

      let titleText = period.label;
      if (period.is_current) titleText += ' ★';
      if (locked) titleText += ' 🔒';

      thPeriod.appendChild(createEl('span', '', titleText));
      thPeriod.appendChild(createEl('span', 'period-subdates', period.sub_label));
      headRow1.appendChild(thPeriod);

      ['План', 'Факт', 'Откл.'].forEach((subTitle, idx) => {
        const thSub = createEl('th', 'subcol-header', subTitle);
        if (idx === 2) thSub.classList.add('period-group-end');
        applyCurrentPeriodSticky(thSub, period, idx);
        headRow2.appendChild(thSub);
      });
    });

    dom.budgetThead.appendChild(headRow1);
    dom.budgetThead.appendChild(headRow2);

    function appendSectionRows(sectionLabel, articles, articleType) {
      const bannerRow = createEl('tr', 'row-section-banner');
      bannerRow.appendChild(createEl('td', 'col-article', sectionLabel));

      periods.forEach((period) => {
        const filler = createEl('td', 'period-group-end');
        filler.colSpan = 3;
        if (period.is_current) {
          filler.classList.add('is-current-period-col', 'current-period-left', 'current-period-right');
          filler.style.left = '240px';
        }
        bannerRow.appendChild(filler);
      });
      dom.budgetTbody.appendChild(bannerRow);

      articles.forEach((article) => {
        const rowClass = article.isChild ? 'row-child-article' : 'row-parent-article';
        const tr = createEl('tr', rowClass);

        const tdName = createEl('td', 'col-article');
        const nameWrap = createEl('div', 'article-name-wrap');
        nameWrap.appendChild(createEl('span', '', article.article_name));
        if (article.is_system) {
          nameWrap.appendChild(createEl('span', 'article-tag-system', 'системная'));
        }
        tdName.appendChild(nameWrap);
        tr.appendChild(tdName);

        periods.forEach((period) => {
          const locked = window.BudgetRepository.isPeriodLocked(period.period_id);
          const plan = window.BudgetRepository.sumOperationsForArticleAndPeriod(article, period, 'plan');
          const fact = window.BudgetRepository.sumOperationsForArticleAndPeriod(article, period, 'fact');
          const deviation = plan - fact;

          const tdPlan = createEl('td', 'num-cell', formatAmount(plan));
          applyCurrentPeriodSticky(tdPlan, period, 0);
          configureDataCell(tdPlan, { article, period, status: 'plan', locked, isWeekScale });

          const factText = period.is_future && fact === 0 ? '—' : formatAmount(fact);
          const tdFact = createEl('td', 'num-cell', factText);
          if (period.is_future && fact === 0) tdFact.classList.add('future-empty');
          applyCurrentPeriodSticky(tdFact, period, 1);
          configureDataCell(tdFact, { article, period, status: 'fact', locked, isWeekScale });

          const devText = period.is_future && fact === 0 ? '—' : formatDeviation(deviation);
          const tdDev = createEl('td', 'num-cell period-group-end', devText);
          if (period.is_future && fact === 0) {
            tdDev.classList.add('future-empty');
          } else {
            tdDev.classList.add(getDeviationClass(articleType, deviation));
          }
          applyCurrentPeriodSticky(tdDev, period, 2);

          tr.appendChild(tdPlan);
          tr.appendChild(tdFact);
          tr.appendChild(tdDev);
        });

        dom.budgetTbody.appendChild(tr);
      });

      const rootArticles = articles.filter((a) => !a.isChild);
      const totalTitle = articleType === 'income' ? 'Итого доходов' : 'Итого расходов';
      const trTotal = createEl('tr', 'row-subtotal');
      trTotal.appendChild(createEl('td', 'col-article', totalTitle));

      const totalsByPeriod = {};

      periods.forEach((period) => {
        let totalPlan = 0;
        let totalFact = 0;

        rootArticles.forEach((root) => {
          totalPlan += window.BudgetRepository.sumOperationsForArticleAndPeriod(root, period, 'plan');
          totalFact += window.BudgetRepository.sumOperationsForArticleAndPeriod(root, period, 'fact');
        });

        const totalDev = totalPlan - totalFact;
        totalsByPeriod[period.period_id] = { plan: totalPlan, fact: totalFact };

        const tdPlan = createEl('td', 'num-cell', formatAmount(totalPlan));
        applyCurrentPeriodSticky(tdPlan, period, 0);

        const factText = period.is_future && totalFact === 0 ? '—' : formatAmount(totalFact);
        const tdFact = createEl('td', 'num-cell', factText);
        if (period.is_future && totalFact === 0) tdFact.classList.add('future-empty');
        applyCurrentPeriodSticky(tdFact, period, 1);

        const devText = period.is_future && totalFact === 0 ? '—' : formatDeviation(totalDev);
        const tdDev = createEl('td', 'num-cell period-group-end', devText);
        if (period.is_future && totalFact === 0) {
          tdDev.classList.add('future-empty');
        } else {
          tdDev.classList.add(getDeviationClass(articleType, totalDev));
        }
        applyCurrentPeriodSticky(tdDev, period, 2);

        trTotal.appendChild(tdPlan);
        trTotal.appendChild(tdFact);
        trTotal.appendChild(tdDev);
      });

      dom.budgetTbody.appendChild(trTotal);
      return totalsByPeriod;
    }

    const incomeTotals = appendSectionRows('Доходы', incomeArticles, 'income');
    const expenseTotals = appendSectionRows('Расходы', expenseArticles, 'expense');

    const trBalance = createEl('tr', 'row-balance');
    trBalance.appendChild(createEl('td', 'col-article', 'Баланс на конец периода'));

    const baseBalance = window.BudgetRepository.getInitialBalance();

    periods.forEach((period) => {
      const inc = incomeTotals[period.period_id] || { plan: 0, fact: 0 };
      const exp = expenseTotals[period.period_id] || { plan: 0, fact: 0 };

      const planBalance = baseBalance + inc.plan - exp.plan;
      const factBalance = baseBalance + inc.fact - exp.fact;

      const tdPlan = createEl('td', 'num-cell', formatAmount(planBalance));
      applyCurrentPeriodSticky(tdPlan, period, 0);

      const factText = period.is_future && inc.fact === 0 && exp.fact === 0
        ? '—'
        : formatAmount(factBalance);
      const tdFact = createEl('td', 'num-cell', factText);
      if (factText === '—') tdFact.classList.add('future-empty');
      applyCurrentPeriodSticky(tdFact, period, 1);

      const tdEmpty = createEl('td', 'num-cell period-group-end', '');
      applyCurrentPeriodSticky(tdEmpty, period, 2);

      trBalance.appendChild(tdPlan);
      trBalance.appendChild(tdFact);
      trBalance.appendChild(tdEmpty);
    });

    const trReconcile = createEl('tr', 'row-reconcile');
    trReconcile.appendChild(createEl('td', 'col-article', 'Сверено'));

    periods.forEach((period) => {
      const locked = window.BudgetRepository.isPeriodLocked(period.period_id);
      const tdRec = createEl('td', 'reconcile-cell period-group-end');
      tdRec.colSpan = 3;

      if (period.is_current) {
        tdRec.classList.add('is-current-period-col', 'current-period-left', 'current-period-right');
        tdRec.style.left = '240px';
      }

      const label = createEl('label', 'reconcile-label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'reconcile-checkbox';
      checkbox.checked = locked;

      if (period.is_future) {
        label.classList.add('is-disabled');
        checkbox.disabled = true;
        label.appendChild(checkbox);
        label.appendChild(createEl('span', '', '(недоступно)'));
      } else {
        label.appendChild(checkbox);
        label.appendChild(createEl('span', '', locked ? '🔒 Сверено' : 'Сверить период'));

        checkbox.addEventListener('change', () => {
          pushUndoSnapshot();
          const nowLocked = window.BudgetRepository.togglePeriodReconcile(period.period_id);
          triggerAutoSaveFeedback();
          render();
          showToast(
            nowLocked
              ? `Период «${period.label}» сверен и заблокирован от изменений.`
              : `Блокировка сверки для периода «${period.label}» снята.`
          );
        });
      }

      tdRec.appendChild(label);
      trReconcile.appendChild(tdRec);
    });

    dom.budgetTfoot.appendChild(trBalance);
    dom.budgetTfoot.appendChild(trReconcile);
  }

  function init() {
    onSectionActivate('budget', () => {
      render();
    });

    dom.scaleSwitch.addEventListener('click', (event) => {
      const btn = event.target.closest('.seg-btn');
      if (!btn) return;
      state.budgetScale = btn.dataset.scale;
      state.periodOffset = 0;
      render();
    });

    dom.prevPeriodBtn.addEventListener('click', () => {
      state.periodOffset -= 1;
      render();
    });

    dom.nextPeriodBtn.addEventListener('click', () => {
      state.periodOffset += 1;
      render();
    });
  }

  return {
    init,
    render
  };
})();
