/**
 * Клиент для взаимодействия фронтенда с finance-backend (Express + PostgreSQL).
 */
window.ApiClient = (() => {
  const DEFAULT_BASE_URL = '';

  function getBaseUrl() {
    return typeof window.APP_API_BASE_URL === 'string'
      ? window.APP_API_BASE_URL
      : DEFAULT_BASE_URL;
  }

  async function request(path, options = {}) {
    const url = `${getBaseUrl()}${path}`;
    const headers = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    };

    let response;
    try {
      response = await fetch(url, {
        method: options.method || 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch (_networkErr) {
      const err = new Error('Ошибка сети. Попробуйте повторить запрос позже.');
      err.isNetworkError = true;
      err.status = 0;
      throw err;
    }

    const contentType = response.headers.get('content-type') || '';
    let payload = null;
    if (contentType.includes('application/json')) {
      payload = await response.json().catch(() => null);
    } else if (response.status !== 204) {
      const text = await response.text().catch(() => '');
      payload = text ? { error: text } : null;
    }

    if (!response.ok) {
      const message =
        (payload && payload.error) ||
        `Ошибка сервера (HTTP ${response.status})`;
      const err = new Error(message);
      err.status = response.status;
      err.details = payload && payload.details ? payload.details : null;
      throw err;
    }

    return payload;
  }

  async function checkHealth() {
    try {
      const data = await request('/health');
      return { online: true, data };
    } catch (err) {
      return { online: false, error: err };
    }
  }

  function getAccounts() {
    return request('/api/accounts');
  }

  function createAccount(payload) {
    return request('/api/accounts', { method: 'POST', body: payload });
  }

  function deleteAccount(accountId) {
    return request(`/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE'
    });
  }

  function getArticles() {
    return request('/api/articles');
  }

  function createTransfer(payload) {
    return request('/api/transfers', { method: 'POST', body: payload });
  }

  function getTransfers(params = {}) {
    const query = new URLSearchParams({ type: 'transfer', limit: '100', ...params });
    return request(`/api/operations?${query.toString()}`);
  }

  function deleteOperation(operationId) {
    return request(`/api/operations/${encodeURIComponent(operationId)}`, {
      method: 'DELETE'
    });
  }

  function getCreditCards() {
    return request('/api/credit-cards');
  }

  function createCreditCard(payload) {
    return request('/api/credit-cards', { method: 'POST', body: payload });
  }

  function repayCreditCard(cardId, payload) {
    return request(`/api/credit-cards/${encodeURIComponent(cardId)}/repay`, {
      method: 'POST',
      body: payload
    });
  }

  function getDeposits() {
    return request('/api/deposits');
  }

  function createDeposit(payload) {
    return request('/api/deposits', { method: 'POST', body: payload });
  }

  function topupDeposit(depositId, payload) {
    return request(`/api/deposits/${encodeURIComponent(depositId)}/topup`, {
      method: 'POST',
      body: payload
    });
  }

  function withdrawDeposit(depositId, payload) {
    return request(`/api/deposits/${encodeURIComponent(depositId)}/withdraw`, {
      method: 'POST',
      body: payload
    });
  }

  function closeDeposit(depositId, payload) {
    return request(`/api/deposits/${encodeURIComponent(depositId)}/close`, {
      method: 'POST',
      body: payload
    });
  }

  function getOperations(params = {}) {
    const query = new URLSearchParams({ limit: '200', ...params });
    return request(`/api/operations?${query.toString()}`);
  }

  function getLoans(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/loans${qs ? `?${qs}` : ''}`);
  }

  function getLoan(loanId, params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/api/loans/${encodeURIComponent(loanId)}${qs ? `?${qs}` : ''}`);
  }

  function createLoan(payload) {
    return request('/api/loans', { method: 'POST', body: payload });
  }

  function patchLoan(loanId, payload) {
    return request(`/api/loans/${encodeURIComponent(loanId)}`, {
      method: 'PATCH',
      body: payload
    });
  }

  function createLoanPayment(loanId, payload) {
    return request(`/api/loans/${encodeURIComponent(loanId)}/payments`, {
      method: 'POST',
      body: payload
    });
  }

  function deleteLoanPayment(loanId, paymentId) {
    return request(
      `/api/loans/${encodeURIComponent(loanId)}/payments/${encodeURIComponent(paymentId)}`,
      { method: 'DELETE' }
    );
  }

  function getAnnualBudget(year) {
    return request(`/api/budget/annual?year=${encodeURIComponent(year)}`);
  }

  function setAnnualBudgetCell(payload) {
    return request('/api/budget/annual/cell', { method: 'PUT', body: payload });
  }

  function getBudgetBalance({ year, granularity = 'month', today } = {}) {
    const params = { granularity };
    if (year !== undefined && year !== null && year !== '') params.year = String(year);
    if (today) params.today = String(today);
    return request(`/api/budget/balance?${new URLSearchParams(params).toString()}`);
  }

  function previewDepositInterest(depositId, asOf) {
    const query = asOf ? `?as_of=${encodeURIComponent(asOf)}` : '';
    return request(`/api/deposits/${encodeURIComponent(depositId)}/interest${query}`);
  }

  function accrueDeposit(depositId, asOf) {
    return request(`/api/deposits/${encodeURIComponent(depositId)}/accrue`, {
      method: 'POST',
      body: asOf ? { as_of: asOf } : {}
    });
  }

  return {
    getBaseUrl,
    request,
    checkHealth,
    getAccounts,
    createAccount,
    deleteAccount,
    getArticles,
    createTransfer,
    getTransfers,
    getOperations,
    deleteOperation,
    getCreditCards,
    createCreditCard,
    repayCreditCard,
    getDeposits,
    createDeposit,
    topupDeposit,
    withdrawDeposit,
    closeDeposit,
    previewDepositInterest,
    accrueDeposit,
    getLoans,
    getLoan,
    createLoan,
    patchLoan,
    createLoanPayment,
    deleteLoanPayment,
    getAnnualBudget,
    setAnnualBudgetCell,
    getBudgetBalance
  };
})();