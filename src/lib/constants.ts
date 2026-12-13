import type { InvoiceStatus, PaymentMethod } from '@/types';

export const APP_NAME = 'Satyam Auto Store';

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
];

export function paymentMethodLabel(method: string | null | undefined): string {
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? '—';
}

export const STATUS_LABELS: Record<InvoiceStatus | 'overdue', string> = {
  paid: 'Paid',
  partial: 'Partially paid',
  unpaid: 'Unpaid',
  overdue: 'Overdue',
  void: 'Void',
};

export const PAGE_SIZE = 25;
