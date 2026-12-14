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