/**
 * Сервис локальной авторизации и регистрации пользователей.
 */
window.AuthService = (() => {
  const USERS_KEY = 'users_registry';
  const SESSION_KEY = 'active_session';

  function getUsers() {
    return window.CryptoStore ? window.CryptoStore.getItem(USERS_KEY, {}) : {};
  }

  function saveUsers(users) {
    if (window.CryptoStore) {
      window.CryptoStore.setItem(USERS_KEY, users);
    }
  }

  function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function validateCredentials(email, password) {
    const cleanEmail = normalizeEmail(email);
    const cleanPass = String(password || '');

    if (!cleanEmail) {
      return { ok: false, field: 'email', message: 'Введите адрес электронной почты' };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { ok: false, field: 'email', message: 'Введите корректный адрес почты' };
    }
    if (!cleanPass) {
      return { ok: false, field: 'password', message: 'Введите пароль' };
    }
    if (cleanPass.length < 4) {
      return { ok: false, field: 'password', message: 'Пароль должен содержать минимум 4 символа' };
    }

    return { ok: true, email: cleanEmail, password: cleanPass };
  }

  async function register({ email, password }) {
    const check = validateCredentials(email, password);
    if (!check.ok) return check;

    const users = getUsers();
    if (users[check.email]) {
      return { ok: false, field: 'email', message: 'Аккаунт с такой почтой уже зарегистрирован' };
    }

    users[check.email] = {
      email: check.email,
      password: check.password,
      createdAt: new Date().toISOString()
    };
    saveUsers(users);

    const session = { email: check.email, loggedInAt: new Date().toISOString() };
    if (window.CryptoStore) window.CryptoStore.setItem(SESSION_KEY, session);
    return { ok: true, user: session };
  }

  async function login({ email, password }) {
    const check = validateCredentials(email, password);
    if (!check.ok) return check;

    const users = getUsers();
    const existing = users[check.email];
    if (!existing) {
      // Для демо-входа разрешаем вход по demo@local.dev с любым паролем от 4 символов
      if (check.email === 'demo@local.dev') {
        const demoSession = { email: check.email, loggedInAt: new Date().toISOString() };
        if (window.CryptoStore) window.CryptoStore.setItem(SESSION_KEY, demoSession);
        return { ok: true, user: demoSession };
      }
      return { ok: false, field: 'email', message: 'Пользователь с такой почтой не найден' };
    }

    if (existing.password !== check.password) {
      return { ok: false, field: 'password', message: 'Неверный пароль' };
    }

    const session = { email: check.email, loggedInAt: new Date().toISOString() };
    if (window.CryptoStore) window.CryptoStore.setItem(SESSION_KEY, session);
    return { ok: true, user: session };
  }

  function getSession() {
    return window.CryptoStore ? window.CryptoStore.getItem(SESSION_KEY, null) : null;
  }

  function logout() {
    if (window.CryptoStore) {
      window.CryptoStore.removeItem(SESSION_KEY);
    }
  }

  return {
    register,
    login,
    getSession,
    logout
  };
})();
