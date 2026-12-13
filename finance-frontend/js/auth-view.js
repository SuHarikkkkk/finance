/**
 * Экран входа и регистрации пользователей.
 */
window.AuthView = (() => {
  const { state, showWorkspace } = window.AppCore;

  const dom = {
    authTitle: document.getElementById('auth-title'),
    authSubtitle: document.getElementById('auth-subtitle'),
    authForm: document.getElementById('auth-form'),
    emailInput: document.getElementById('email-input'),
    passwordInput: document.getElementById('password-input'),
    emailError: document.getElementById('email-error'),
    passwordError: document.getElementById('password-error'),
    formAlert: document.getElementById('form-alert'),
    submitBtn: document.getElementById('submit-btn'),
    togglePasswordBtn: document.getElementById('toggle-password-btn'),
    eyeOpen: document.getElementById('eye-open'),
    eyeClosed: document.getElementById('eye-closed'),
    switchPrompt: document.getElementById('switch-prompt'),
    switchModeBtn: document.getElementById('switch-mode-btn')
  };

  function clearErrors() {
    dom.emailError.textContent = '';
    dom.passwordError.textContent = '';
    dom.emailInput.classList.remove('is-invalid');
    dom.passwordInput.classList.remove('is-invalid');
    dom.formAlert.textContent = '';
    dom.formAlert.classList.add('hidden');
  }

  function showFieldError(field, message) {
    if (field === 'email') {
      dom.emailError.textContent = message;
      dom.emailInput.classList.add('is-invalid');
    } else if (field === 'password') {
      dom.passwordError.textContent = message;
      dom.passwordInput.classList.add('is-invalid');
    } else if (message) {
      dom.formAlert.textContent = message;
      dom.formAlert.classList.remove('hidden');
    }
  }

  function resetPasswordVisibility() {
    dom.passwordInput.type = 'password';
    dom.togglePasswordBtn.setAttribute('aria-pressed', 'false');
    dom.togglePasswordBtn.setAttribute('aria-label', 'Показать пароль');
    dom.eyeOpen.classList.remove('hidden');
    dom.eyeClosed.classList.add('hidden');
  }

  function renderAuthMode() {
    const isRegister = state.authMode === 'register';
    document.title = isRegister ? 'Личные финансы — Регистрация' : 'Личные финансы — Вход';
    dom.authTitle.textContent = isRegister ? 'Регистрация' : 'Вход';
    dom.authSubtitle.textContent = isRegister
      ? 'Создайте аккаунт с помощью почты и пароля'
      : 'Введите почту и пароль для доступа к учётной записи';
    dom.submitBtn.textContent = isRegister ? 'Зарегистрироваться' : 'Войти';
    dom.passwordInput.setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');
    dom.switchPrompt.textContent = isRegister ? 'Уже есть аккаунт?' : 'Ещё нет аккаунта?';
    dom.switchModeBtn.textContent = isRegister ? 'Войти' : 'Зарегистрироваться';
    clearErrors();
  }

  function setSubmitting(isSubmitting) {
    state.submitting = isSubmitting;
    dom.submitBtn.disabled = isSubmitting;
    dom.switchModeBtn.disabled = isSubmitting;
    dom.emailInput.disabled = isSubmitting;
    dom.passwordInput.disabled = isSubmitting;
  }

  function resetOnLogout() {
    dom.passwordInput.value = '';
    resetPasswordVisibility();
    renderAuthMode();
  }

  function init() {
    dom.togglePasswordBtn.addEventListener('click', () => {
      const willShow = dom.passwordInput.type === 'password';
      dom.passwordInput.type = willShow ? 'text' : 'password';
      dom.togglePasswordBtn.setAttribute('aria-pressed', String(willShow));
      dom.togglePasswordBtn.setAttribute('aria-label', willShow ? 'Скрыть пароль' : 'Показать пароль');
      dom.eyeOpen.classList.toggle('hidden', willShow);
      dom.eyeClosed.classList.toggle('hidden', !willShow);
    });

    dom.switchModeBtn.addEventListener('click', () => {
      state.authMode = state.authMode === 'login' ? 'register' : 'login';
      renderAuthMode();
    });

    dom.emailInput.addEventListener('input', () => {
      dom.emailError.textContent = '';
      dom.emailInput.classList.remove('is-invalid');
      dom.formAlert.classList.add('hidden');
    });

    dom.passwordInput.addEventListener('input', () => {
      dom.passwordError.textContent = '';
      dom.passwordInput.classList.remove('is-invalid');
      dom.formAlert.classList.add('hidden');
    });

    dom.authForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (state.submitting) return;

      clearErrors();
      setSubmitting(true);

      const credentials = {
        email: dom.emailInput.value,
        password: dom.passwordInput.value
      };

      const result =
        state.authMode === 'register'
          ? await window.AuthService.register(credentials)
          : await window.AuthService.login(credentials);

      setSubmitting(false);

      if (!result.ok) {
        showFieldError(result.field, result.message);
        return;
      }

      state.activeSection = 'budget';
      showWorkspace(result.user.email);
    });
  }

  return {
    init,
    renderAuthMode,
    resetOnLogout
  };
})();
