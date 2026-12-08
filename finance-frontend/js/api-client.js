/**
 * Клиент для взаимодействия фронтенда с finance-backend (Express + PostgreSQL).
 */
window.ApiClient = (() => {
  const DEFAULT_BASE_URL = 'http://localhost:3000';

  function getBaseUrl() {
    return window.APP_API_BASE_URL || DEFAULT_BASE_URL;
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
      const err = new Error(
        'Не удалось подключиться к бэкенду (http://localhost:3000). Проверьте, запущен ли сервер и база PostgreSQL.'
      );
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
    deleteOperation
  };
})();