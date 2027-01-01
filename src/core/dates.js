const pad = (n) => String(n).padStart(2, '0');

export const todayIso = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const monthOf = (iso) => iso.slice(0, 7);

export function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

export function daysInMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const lastDay = (month) => `${month}-${pad(daysInMonth(month))}`;
const utc = (iso) => Date.parse(`${iso}T00:00:00Z`);
export const addDays = (iso, days) => new Date(utc(iso) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86_400_000);
export const weekday = (iso) => (new Date(utc(iso)).getUTCDay() + 6) % 7; // Monday is 0.

// How far through a month "today" is: past months are complete, future ones untouched.
export function monthProgress(month, today) {
  const total = daysInMonth(month);
  const current = monthOf(today);
  if (month < current) return { day: total, total, left: 0 };
  if (month > current) return { day: 0, total, left: total };
  const day = Number(today.slice(8, 10));
  return { day, total, left: total - day };
}

// Written out by hand because Hermes doesn't ship every Intl locale.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (month) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const monthShort = (month) => MONTHS[Number(month.slice(5, 7)) - 1].slice(0, 3);
export const shortDate = (iso) => `${Number(iso.slice(8, 10))} ${monthShort(iso)}`;
export const longDate = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
