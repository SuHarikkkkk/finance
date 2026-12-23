<<<<<<< HEAD
export function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseUtcDate(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatUtcDate(dateObj) {
  return dateObj.toISOString().slice(0, 10);
}

export function diffDays(fromStr, toStr) {
  const ms = parseUtcDate(toStr).getTime() - parseUtcDate(fromStr).getTime();
  return Math.floor(ms / 86_400_000);
}
=======
// Даты — строки 'ГГГГ-ММ-ДД'. Вся арифметика в UTC, без сдвигов часовых поясов.
const pad = (n, w = 2) => String(n).padStart(w, '0');

export const fmt = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInYear = (y) => (isLeap(y) ? 366 : 365);

export const toDays = (s) => {
  const { y, m, d } = parseDate(s);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
};

export function fromDays(n) {
  const dt = new Date(n * 86400000);
  return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export const addDays = (s, n) => fromDays(toDays(s) + n);
export const diffDays = (a, b) => toDays(a) - toDays(b); // a − b

// Конец месяца обрезается: 31 января + 1 месяц = 28 (29) февраля.
export function addMonths(s, n) {
  const { y, m, d } = parseDate(s);
  const t = y * 12 + (m - 1) + n;
  const ny = Math.floor(t / 12);
  const nm = (t % 12) + 1;
  return fmt(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function todayStr() {
  const d = new Date();
  return fmt(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export const fmtRu = (s) => {
  const { y, m, d } = parseDate(s);
  return `${pad(d)}.${pad(m)}.${y}`;
};
>>>>>>> 2d39aff (сделаны текущие задачи и подключена БД)
