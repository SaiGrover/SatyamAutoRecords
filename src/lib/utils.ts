import { clsx, type ClassValue } from 'clsx';

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

/** Error raised by the database, keeping the machine-readable reason (`detail`) and `hint`. */
export class AppError extends Error {
  readonly reason?: string;
  readonly hint?: string;
  readonly code?: string;

  constructor(message: string, options: { reason?: string; hint?: string; code?: string } = {}) {
    super(message);
    this.name = 'AppError';
    this.reason = options.reason;
    this.hint = options.hint;
    this.code = options.code;
  }
}

interface SupabaseLikeError {
  message: string;
  details?: string | null;
  hint?: string | null;
  code?: string;
}

/** Converts a Supabase/PostgREST error into an AppError with a message fit to show a shop owner. */
export function toAppError(error: SupabaseLikeError): AppError {
  let message = error.message;
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    message = 'Could not reach the server. Check your internet connection and try again.';
  } else if (error.code === '42501' && !error.details) {
    message = 'You do not have permission to do this. Sign in again and retry.';
  } else if (error.code === 'PGRST301' || /jwt expired/i.test(message)) {
    message = 'Your session has expired. Sign in again.';
  }
  return new AppError(message, { reason: error.details ?? undefined, hint: error.hint ?? undefined, code: error.code });
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Try again.';
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** Escapes % , ( ) and other characters that have meaning inside a PostgREST `or=` / `ilike` filter. */
export function escapeFilterValue(value: string): string {
  return value.replace(/[%_\\]/g, (c) => `\\${c}`).replace(/[,()"]/g, ' ').trim();
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** True when a search box holds a phone number (3+ digits, with optional + - ( ) . and spaces). */
export function isPhoneSearch(value: string): boolean {
  const text = value.trim();
  return /^[0-9+() .-]+$/.test(text) && text.replace(/\D/g, '').length >= 3;
}
