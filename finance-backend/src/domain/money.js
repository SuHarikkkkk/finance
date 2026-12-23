<<<<<<< HEAD
export function toCents(value) {
  if (value === null || value === undefined || value === '') return 0;
  const s = String(value).trim();
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) {
    throw new Error(`Некорректная денежная сумма: ${value}`);
  }
  const sign = m[1] === '-' ? -1 : 1;
  const whole = Number(m[2]);
  const fracPadded = (m[3] ?? '').padEnd(3, '0');
  const centsTwo = Number(fracPadded.slice(0, 2));
  const thirdDigit = Number(fracPadded[2] ?? '0');
  const roundedCents = centsTwo + (thirdDigit >= 5 ? 1 : 0);
  return sign * (whole * 100 + roundedCents);
}

export function fromCents(cents) {
  const n = Math.round(Number(cents) || 0);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const whole = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${rem}`;
}
=======
// Деньги считаем в целых копейках. Максимум суммы в схеме — 13 знаков + 2, это < 2^53.
export function toCents(value) {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!m) throw new Error(`Некорректная сумма: ${value}`);
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}

export function fromCents(cents) {
  const abs = Math.abs(cents);
  const s = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
  return cents < 0 ? `-${s}` : s;
}
>>>>>>> 2d39aff (сделаны текущие задачи и подключена БД)
