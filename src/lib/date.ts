import { format, isValid, parseISO } from 'date-fns';

/** The shop keeps its books in India Standard Time, whatever the device clock says. */
const IST = 'Asia/Kolkata';

/** Today's date in IST as YYYY-MM-DD (the format PostgreSQL DATE columns use). */
export function todayISO(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function addDaysISO(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 2025-04-18 -> 18-04-2025 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = parseISO(iso.slice(0, 10));
  return isValid(d) ? format(d, 'dd-MM-yyyy') : '—';
}

/** 2025-04-18 -> 18 Apr 2025 (used where a friendlier date reads better, e.g. the top bar). */
export function formatDateLong(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = parseISO(iso.slice(0, 10));
  return isValid(d) ? format(d, 'd MMM yyyy') : '—';
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = parseISO(iso);
  return isValid(d) ? format(d, 'dd-MM-yyyy, h:mm a') : '—';
}

export function isValidISODate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value));
}
