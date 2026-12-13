import { formatINR } from '@/lib/currency';
import { formatDate, todayISO } from '@/lib/date';

/**
 * WhatsApp sharing.
 *
 * A website cannot send a WhatsApp message by itself, and WhatsApp's chat link
 * cannot carry an attachment. So the app opens WhatsApp (Web on a computer,
 * the app on a phone) on the client's chat with the message already typed,
 * including a private link to the PDF. The owner presses Send.
 */

/** Digits only, with India's country code added to a 10-digit mobile number. Returns null if unusable. */
export function toWhatsAppNumber(input: string | null | undefined): string | null {
  if (!input) return null;
  let digits = input.replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : null;
}

export function buildWhatsAppUrl(number: string, message: string): string {
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

export interface StatementMessageInput {
  companyName: string;
  clientName: string;
  documentTitle: string;
  outstanding: number | null;
  /** Wording for the amount line; defaults to "Balance due". */
  outstandingLabel?: string;
  recordCount: number;
  recordLabel: string;
  link: string | null;
}

export function buildStatementMessage(input: StatementMessageInput): string {
  const lines = [
    `Dear ${input.clientName},`,
    '',
    `Please find your ${input.documentTitle.toLowerCase()} from ${input.companyName} as on ${formatDate(todayISO())} (${input.recordCount} ${input.recordLabel}).`,
  ];
  if (input.outstanding !== null) {
    lines.push('', input.outstanding > 0 ? `${input.outstandingLabel ?? 'Balance due'}: ${formatINR(input.outstanding)}` : 'There is no balance due. Thank you!');
  }
  if (input.link) lines.push('', `Statement (PDF, link valid for 7 days):`, input.link);
  lines.push('', `Thank you,`, input.companyName);
  return lines.join('\n');
}

/** True on phones/tablets whose share sheet can pass a PDF file straight to WhatsApp. */
export function canShareFiles(file: File): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

export async function shareFile(file: File, text: string): Promise<boolean> {
  try {
    await navigator.share({ files: [file], text });
    return true;
  } catch {
    return false; // the owner closed the share sheet
  }
}
