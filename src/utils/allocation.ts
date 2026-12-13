import { formatINR, fromPaise, toPaise } from '@/lib/currency';

/** Something a payment can be applied to: an invoice or the client's opening balance. */
export interface PayableItem {
  key: string;
  kind: 'invoice' | 'opening';
  id: string;
  label: string;
  date: string;
  dueDate: string | null;
  total: number;
  balance: number;
}

export type AllocationMap = Record<string, number>;

/** Applies an amount to the given items in order (oldest first), filling each before moving on. */
export function autoAllocate(amount: number, items: PayableItem[]): AllocationMap {
  let remaining = Math.max(0, toPaise(amount));
  const result: AllocationMap = {};
  for (const item of items) {
    if (remaining <= 0) break;
    const applied = Math.min(remaining, Math.max(0, toPaise(item.balance)));
    if (applied > 0) {
      result[item.key] = fromPaise(applied);
      remaining -= applied;
    }
  }
  return result;
}

export function allocatedTotal(allocations: AllocationMap): number {
  return fromPaise(Object.values(allocations).reduce((sum, v) => sum + toPaise(v), 0));
}

export function totalDue(items: PayableItem[]): number {
  return fromPaise(items.reduce((sum, i) => sum + toPaise(i.balance), 0));
}

/**
 * Checks an allocation before it is sent. The database repeats every one of
 * these checks under a lock; this only gives the owner immediate feedback.
 */
export function validateAllocation(amount: number, allocations: AllocationMap, items: PayableItem[]): string | null {
  const amountPaise = toPaise(amount);
  if (!(amountPaise > 0)) return 'Enter the amount received.';

  let allocated = 0;
  for (const item of items) {
    const value = allocations[item.key] ?? 0;
    const paise = toPaise(value);
    if (paise < 0) return `The amount for ${item.label} cannot be negative.`;
    if (paise > toPaise(item.balance)) {
      return `${formatINR(value)} is more than the ${formatINR(item.balance)} due on ${item.label}.`;
    }
    allocated += paise;
  }

  if (allocated === 0) return 'Apply the payment to at least one invoice.';
  if (allocated < amountPaise) {
    return `${formatINR(fromPaise(amountPaise - allocated))} of this payment is not applied to any invoice yet.`;
  }
  if (allocated > amountPaise) {
    return `The invoices add up to ${formatINR(fromPaise(allocated))}, which is more than the ${formatINR(amount)} received.`;
  }
  return null;
}

/** The allocation rows to send to allocate_payment_to_invoices(), skipping empty ones. */
export function toAllocationPayload(allocations: AllocationMap, items: PayableItem[]) {
  return items
    .filter((item) => toPaise(allocations[item.key] ?? 0) > 0)
    .map((item) =>
      item.kind === 'invoice'
        ? { transaction_id: item.id, amount: fromPaise(toPaise(allocations[item.key])) }
        : { opening_balance_id: item.id, amount: fromPaise(toPaise(allocations[item.key])) },
    );
}
