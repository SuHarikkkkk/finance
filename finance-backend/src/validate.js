import { HttpError } from './errors.js';

const MONEY = /^\d{1,13}(\.\d{1,2})?$/;
const RATE = /^\d{1,3}(\.\d{1,3})?$/;

// Деньги всегда строки ("1250.50"): numeric из PostgreSQL тоже приходит строкой,
// float в расчётах не используется.
export class Validator {
  constructor(src) {
    this.src = src && typeof src === 'object' ? src : {};
    this.errors = {};
  }

  fail(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
  }

  #raw(field, required) {
    const v = this.src[field];
    if (v === undefined || v === null || v === '') {
      if (required) this.fail(field, 'Обязательное поле');
      return undefined;
    }
    return v;
  }

  money(field, { required = true, allowZero = false, def = null } = {}) {
    const raw = this.#raw(field, required);
    if (raw === undefined) return def;
    const s = typeof raw === 'number' ? String(raw) : raw;
    if (typeof s !== 'string' || !MONEY.test(s)) {
      this.fail(field, 'Сумма должна быть числом с точностью до 2 знаков');
      return null;
    }
    if (!allowZero && !(Number(s) > 0)) {
      this.fail(field, 'Введите сумму больше 0');
      return null;
    }
    return s;
  }

  rate(field, { required = false, def = '0' } = {}) {
    const raw = this.#raw(field, required);
    if (raw === undefined) return def;
    const s = String(raw);
    if (!RATE.test(s) || Number(s) > 100) {
      this.fail(field, 'Ставка: число от 0 до 100');
      return null;
    }
    return s;
  }

  date(field, { required = true } = {}) {
    const raw = this.#raw(field, required);
    if (raw === undefined) return null;
    const ok =
      typeof raw === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(raw) &&
      new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) === raw;
    if (!ok) {
      this.fail(field, 'Дата в формате ГГГГ-ММ-ДД');
      return null;
    }
    return raw;
  }

  id(field, { required = true } = {}) {
    const raw = this.#raw(field, required);
    if (raw === undefined) return null;
    const n = typeof raw === 'number' ? raw : /^\d+$/.test(String(raw)) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(n) || n <= 0) {
      this.fail(field, 'Некорректный идентификатор');
      return null;
    }
    return n;
  }

  int(field, { min, max, required = true } = {}) {
    const raw = this.#raw(field, required);
    if (raw === undefined) return null;
    const n = typeof raw === 'number' ? raw : /^-?\d+$/.test(String(raw)) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(n) || (min !== undefined && n < min) || (max !== undefined && n > max)) {
      this.fail(field, `Целое число от ${min} до ${max}`);
      return null;
    }
    return n;
  }

  oneOf(field, values, { required = true, def } = {}) {
    const raw = this.#raw(field, required && def === undefined);
    if (raw === undefined) return def ?? null;
    if (!values.includes(raw)) {
      this.fail(field, `Допустимые значения: ${values.join(', ')}`);
      return null;
    }
    return raw;
  }

  text(field, { max = 2000, required = false } = {}) {
    const raw = this.#raw(field, required);
    if (raw === undefined) return null;
    const s = typeof raw === 'string' ? raw.trim() : '';
    if (!s || s.length > max) {
      this.fail(field, required ? `Непустая строка до ${max} символов` : `Строка до ${max} символов`);
      return null;
    }
    return s;
  }

  done() {
    if (Object.keys(this.errors).length) {
      throw new HttpError(400, 'Ошибка валидации', this.errors);
    }
  }
}

export function paramId(value) {
  const v = new Validator({ id: value });
  const id = v.id('id');
  v.done();
  return id;
}
