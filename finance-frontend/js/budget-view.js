window.BudgetView = (() => {
  const {
    state,
    onSectionActivate,
    showToast,
    setSaveStatus,
    getTodayISO,
    formatAmount,
    formatDeviation,
    getDeviationClass,
    normalizeMoneyInput,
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

  let useBackend = false;
  let backendError = '';
  let backendYear = Number(getTodayISO().slice(0, 4));
  let backendArticles = [];
  let backendAnnual = null;
  let backendBalance = null;
  let loadingBackend = false;

  const MONTH_NAMES = [
    'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
    'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'
  ];

  function getOrderedVisiblePeriods() {
    if (!useBackend || !backendAnnual) return [];

    const todayIso = getTodayISO();
    const currentMonth = Number(todayIso.slice(5, 7));

    if (state.budgetScale === 'month') {
      const list = Array.from({ length: 12 }, (_, idx) => {
        const m = idx + 1;
        const mm = String(m).padStart(2, '0');
        return {
          period_id: `m-${backendYear}-${mm}`,
          year: backendYear,
          month: m,
          label: MONTH_NAMES[idx],
          sub_label: `${mm}.${backendYear}`,
          is_current: m === currentMonth,
          is_future: m > currentMonth
        };
      });
      const current = list.find((p) => p.is_current);
      const others = list.filter((p) => !p.is_current);
      const offset = others.length ? ((state.periodOffset % others.length) + others.length) % others.length : 0;
      const rotated = [...others.slice(offset), ...others.slice(0, offset)];
      return current ? [current, ...rotated] : rotated;
    }

    if (state.budgetScale === 'quarter') {
      const currentQ = Math.ceil(currentMonth / 3);
      const list = [1, 2, 3, 4].map((q) => ({
        period_id: `q-${backendYear}-${q}`,
        year: backendYear,
        quarter: q,
        label: `${q} квартал`,
        sub_label: `${backendYear}`,
        is_current: q === currentQ,
        is_future: q > currentQ
      }));
      const current = list.find((p) => p.is_current);
      const others = list.filter((p) => !p.is_current);
      const offset = others.length ? ((state.periodOffset % others.length) + others.length) % others.length : 0;
      const rotated = [...others.slice(offset), ...others.slice(0, offset)];
      return current ? [current, ...rotated] : rotated;
    }

    const rows = Array.isArray(backendBalance?.rows) ? backendBalance.rows : [];
    if (!rows.length) return [];

    const list = rows.map((r, i) => ({
      period_id: r.period_start || `w-${i}`,
      label: r.label || `Нед ${i + 1}`,
      sub_label: `${r.period_start} – ${r.period_end}`,
      is_current: r.state === 'current',
      is_future: r.state === 'future',
      balanceRow: r
    }));
    const currentIdx = list.findIndex((p) => p.is_current);
    const baseIdx = currentIdx >= 0 ? currentIdx : 0;
    const start = Math.max(0, Math.min(list.length - 1, baseIdx + state.periodOffset));
    return list.slice(start, start + 4);
  }

  function findBackendArticleNode(articleId, articleType) {
    const group = articleType === 'income'
      ? (backendAnnual?.income?.articles || [])
      : (backendAnnual?.expense?.articles || []);

    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (Number(n.article_id) === Number(articleId)) return n;
        const found = walk(n.children);
        if (found) return found;
      }
      return null;
    };
    return walk(group);
  }

  function getArticlePeriodValues(article, period, articleType) {
    if (!useBackend || !backendAnnual) return { plan: 0, fact: 0 };

    if (state.budgetScale === 'month' || state.budgetScale === 'quarter') {
      const node = findBackendArticleNode(article.article_id, articleType);
      if (!node) return { plan: 0, fact: 0 };
      const cell = state.budgetScale === 'month'
        ? node.months?.[period.month - 1]
        : node.quarters?.[period.quarter - 1];
      return {
        plan: Number(cell?.plan) || 0,
        fact: Number(cell?.fact) || 0
      };
    }

    return { plan: 0, fact: 0 };
  }

  function getBackendOrderedArticles(articleType) {
    if (!useBackend || !Array.isArray(backendArticles) || !backendArticles.length) {
      return [];
    }

    const typed = backendArticles
      .filter((a) => a.article_type === articleType)
      .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));

    const roots = typed.filter((a) => !a.parent_article_id);
    const ordered = [];
    roots.forEach((root) => {
      ordered.push({ ...root, isChild: false });
      typed
        .filter((c) => c.parent_article_id === root.article_id)
        .forEach((child) => ordered.push({ ...child, isChild: true }));
    });
    return ordered;
  }

  let isSavingCell = false;

function startInlineEditPlanCell(td, { article, period, currentPlan }) {
  if (!useBackend || state.budgetScale !== 'month' || !period.month) {
    showToast('Ручное изменение плана доступно в масштабе «Месяц».');
    return;
  }
  if (td.querySelector('input.cell-inline-input')) return;

  const prevText = td.textContent;
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.className = 'cell-inline-input';
  input.value = String(currentPlan ?? 0);
  input.style.width = '100%';
  input.style.boxSizing = 'border-box';

  td.textContent = '';
  td.appendChild(input);
  input.focus();
  input.select();

  let finished = false;

  const cancel = () => {
    if (finished) return;
    finished = true;
    td.textContent = prevText;
  };

  const commit = async () => {
    if (finished || isSavingCell) return;
    finished = true;

    const raw = input.value.trim();
    if (raw === '') {
      td.textContent = prevText;
      return;
    }

    const moneyRes = normalizeMoneyInput(raw, { allowZero: true });
    if (!moneyRes.ok) {
      td.textContent = prevText;
      showToast(moneyRes.message);
      return;
    }

    isSavingCell = true;
    setSaveStatus('saving');
    td.textContent = '…';

    try {
      await window.ApiClient.setAnnualBudgetCell({
        article_id: Number(article.article_id),
        year: backendYear,
        month: period.month,
        amount: moneyRes.value
      });
      setSaveStatus('saved');
      showToast('План обновлён.');
      await loadBackendData();
    } catch (err) {
      setSaveStatus('error');
      td.textContent = prevText;
      const details = err?.details ? ` (${JSON.stringify(err.details)})` : '';
      showToast((err?.message || 'Ошибка сети. Попробуйте повторить запрос позже.') + details);
    } finally {
      isSavingCell = false;
    }
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      input.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  });

  input.addEventListener('blur', () => {
    void commit();
  });
}

  function applyCurrentPeriodSticky(cell, period, subColIndex) {
    if (!period.is_current) return;
    cell.classList.add('is-current-period-col');
    cell.style.left = `${240 + subColIndex * 96}px`;
    if (subColIndex === 0) cell.classList.add('current-period-left');
    if (subColIndex === 2) cell.classList.add('current-period-right');
  }

  function configureDataCell(cell, { article, period, status, canEditPlan, planValue }) {
    const cellKey = `${article.article_id}:${period.period_id}:${status}`;
    if (state.selectedCellKey === cellKey) {
      cell.classList.add('is-selected');
    }

    if (status === 'plan' && canEditPlan) {
      cell.classList.add('editable-cell');
      cell.title = `${article.article_name} · ${period.label} · План (двойной клик для изменения)`;
      cell.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        startInlineEditPlanCell(cell, { article, period, currentPlan: planValue });
      });
      cell.addEventListener('dblclick', () => {
        void startInlineEditPlanCell(article, period, planValue);
      });
      return;
    }

    cell.classList.add('readonly-scale-cell');
    cell.title = 'Режим только для чтения';
  }

  function render() {
    const scale = state.budgetScale;
    const canEditPlan = useBackend && scale === 'month';
    const isWeekScale = scale === 'week';

    dom.scaleSwitch.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.scale === scale);
    });
    dom.readonlyHint.classList.toggle('hidden', isWeekScale || canEditPlan);

    dom.budgetThead.innerHTML = '';
    dom.budgetTbody.innerHTML = '';
    dom.budgetTfoot.innerHTML = '';

    if (loadingBackend && !useBackend) {
      dom.periodRangeLabel.textContent = 'Загрузка…';
      const tr = document.createElement('tr');
      const td = createEl('td', 'muted-cell', 'Загрузка данных бюджета из БД…');
      td.colSpan = 4;
      tr.appendChild(td);
      dom.budgetTbody.appendChild(tr);
      return;
    }

    if (!useBackend) {
      dom.periodRangeLabel.textContent = 'Нет подключения к API';
      const tr = document.createElement('tr');
      const td = createEl(
        'td',
        'muted-cell',
        backendError || 'Эндпоинт бюджета недоступен (404)'
      );
      td.colSpan = 4;
      tr.appendChild(td);
      dom.budgetTbody.appendChild(tr);
      return;
    }

    const periods = getOrderedVisiblePeriods();
    const incomeArticles = getBackendOrderedArticles('income');
    const expenseArticles = getBackendOrderedArticles('expense');

    if (periods.length > 0) {
      const firstSub = periods[0].sub_label || periods[0].label;
      const lastSub = periods[periods.length - 1].sub_label || periods[periods.length - 1].label;
      dom.periodRangeLabel.textContent = `${firstSub} — ${lastSub}`;
    } else {
      dom.periodRangeLabel.textContent = 'Нет периодов';
    }

    const headRow1 = document.createElement('tr');
    const headRow2 = document.createElement('tr');

    const thArticle = createEl('th', 'col-article', 'Статья');
    thArticle.rowSpan = 2;
    headRow1.appendChild(thArticle);

    periods.forEach((period) => {
      const thPeriod = createEl('th', 'period-header period-group-end');
      thPeriod.colSpan = 3;

      if (period.is_current) {
        thPeriod.classList.add('is-current-period-col', 'current-period-left', 'current-period-right');
        thPeriod.style.left = '240px';
      }

      let titleText = period.label;
      if (period.is_current) titleText += ' ★';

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
          const { plan, fact } = getArticlePeriodValues(article, period, articleType);
          const deviation = plan - fact;

          const tdPlan = createEl('td', 'num-cell', formatAmount(plan));
          applyCurrentPeriodSticky(tdPlan, period, 0);
          configureDataCell(tdPlan, { article, period, status: 'plan', canEditPlan, planValue: plan });

          const factText = period.is_future && fact === 0 ? '—' : formatAmount(fact);
          const tdFact = createEl('td', 'num-cell', factText);
          if (period.is_future && fact === 0) tdFact.classList.add('future-empty');
          applyCurrentPeriodSticky(tdFact, period, 1);
          configureDataCell(tdFact, { article, period, status: 'fact', canEditPlan: false, planValue: plan });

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

      const totalTitle = articleType === 'income' ? 'Итого доходов' : 'Итого расходов';
      const trTotal = createEl('tr', 'row-subtotal');
      trTotal.appendChild(createEl('td', 'col-article', totalTitle));

      const totalsByPeriod = {};

      periods.forEach((period) => {
        let totalPlan = 0;
        let totalFact = 0;

        if (backendAnnual && (state.budgetScale === 'month' || state.budgetScale === 'quarter')) {
          const totals = articleType === 'income' ? backendAnnual.income?.totals : backendAnnual.expense?.totals;
          const cell = state.budgetScale === 'month'
            ? totals?.months?.[period.month - 1]
            : totals?.quarters?.[period.quarter - 1];
          totalPlan = Number(cell?.plan) || 0;
          totalFact = Number(cell?.fact) || 0;
        }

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

    appendSectionRows('Доходы', incomeArticles, 'income');
    appendSectionRows('Расходы', expenseArticles, 'expense');

    const trBalance = createEl('tr', 'row-balance');
    trBalance.appendChild(createEl('td', 'col-article', 'Баланс на конец периода'));

    periods.forEach((period) => {
      const row = period.balanceRow;
      const forecastText = row?.forecast_closing != null ? formatAmount(row.forecast_closing) : '—';
      const factText = row?.closing_fact != null ? formatAmount(row.closing_fact) : '—';

      const tdPlan = createEl('td', 'num-cell', forecastText);
      if (forecastText === '—') tdPlan.classList.add('future-empty');
      applyCurrentPeriodSticky(tdPlan, period, 0);

      const tdFact = createEl('td', 'num-cell', factText);
      if (factText === '—') tdFact.classList.add('future-empty');
      applyCurrentPeriodSticky(tdFact, period, 1);

      const tdEmpty = createEl('td', 'num-cell period-group-end', '');
      applyCurrentPeriodSticky(tdEmpty, period, 2);

      trBalance.appendChild(tdPlan);
      trBalance.appendChild(tdFact);
      trBalance.appendChild(tdEmpty);
    });

    dom.budgetTfoot.appendChild(trBalance);
  }

  async function loadBackendData() {
    if (loadingBackend) return;
    loadingBackend = true;
    render();
    try {
      const health = await window.ApiClient.checkHealth();
      state.backendOnline = Boolean(health?.online);
      if (!state.backendOnline) {
        useBackend = false;
        backendAnnual = null;
        backendBalance = null;
        backendError = 'Бэкенд недоступен. Запустите PostgreSQL и сервер.';
        render();
        return;
      }

      const granularity = state.budgetScale === 'week' ? 'week' : state.budgetScale;
      const [articles, annual, balance] = await Promise.all([
        window.ApiClient.getArticles(),
        window.ApiClient.getAnnualBudget(backendYear),
        window.ApiClient.getBudgetBalance({ year: backendYear, granularity, today: getTodayISO() })
      ]);
      backendArticles = Array.isArray(articles) ? articles : [];
      backendAnnual = annual || null;
      backendBalance = balance || null;
      useBackend = Boolean(backendAnnual);
      backendError = useBackend ? '' : 'Эндпоинт бюджета недоступен (404)';
      state.articles = backendArticles;
    } catch (err) {
      useBackend = false;
      backendAnnual = null;
      backendBalance = null;
      backendError = err?.status === 404
        ? 'Эндпоинт бюджета недоступен (404)'
        : (err?.message || 'Ошибка загрузки бюджета из БД');
      showToast(backendError);
    } finally {
      loadingBackend = false;
      render();
    }
  }

  function init() {
    onSectionActivate('budget', () => {
      void loadBackendData();
    });

    dom.scaleSwitch.addEventListener('click', (event) => {
      const btn = event.target.closest('.seg-btn');
      if (!btn) return;
      state.budgetScale = btn.dataset.scale;
      state.periodOffset = 0;
      void loadBackendData();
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
    render,
    loadBackendData
  };
})();