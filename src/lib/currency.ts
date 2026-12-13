/**
 * Money helpers. Amounts arrive from PostgreSQL as NUMERIC(14,2); in the browser
 * all arithmetic is done in whole paise so that 0.1 + 0.2 style float errors
 * can never reach a total. The database remains the source of truth.
 */
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const plain = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const CURRENCY_SYMBOL = '₹';

export function toPaise(amount: number | string | null | undefined): number {
  const n = typeof amount === 'string' ? Number(amount) : amount ?? 0;
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100 + (n >= 0 ? 1e-7 : -1e-7));
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

/** ₹1,25,000.50 — paise are dropped only when the amount is a whole number of rupees. */
export function formatINR(amount: number | string | null | undefined): string {
  const paise = toPaise(amount);
  return paise % 100 === 0 ? inrWhole.format(paise / 100) : inr.format(paise / 100);
}

/** 1,25,000.50 — always two decimals, no symbol. Used in PDF tables and CSV-adjacent text. */
export function formatAmount(amount: number | string | null | undefined): string {
  return plain.format(toPaise(amount) / 100);
}

export function sumMoney(values: Array<number | string | null | undefined>): number {
  return fromPaise(values.reduce<number>((total, v) => total + toPaise(v), 0));
}

export function subtractMoney(a: number | string, b: number | string): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

/** quantity × unit price, rounded half-up to paise exactly like round(q * p, 2) in PostgreSQL. */
export function lineTotal(quantity: number, unitPrice: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return 0;
  // quantity has up to 3 decimals, price up to 2: work in integers (milli-units × paise).
  const milli = Math.round(quantity * 1000);
  const paise = Math.round(unitPrice * 100);
  const product = milli * paise; // thousandths of a paisa
  return fromPaise(Math.sign(product) * Math.floor((Math.abs(product) + 500) / 1000));
}

export function hasAtMostDecimals(value: number, decimals: number): boolean {
  const factor = 10 ** decimals;
  return Math.abs(value * factor - Math.round(value * factor)) < 1e-6;
}
