import { z } from 'zod';
import { formatINR, hasAtMostDecimals, lineTotal, sumMoney } from '@/lib/currency';
import { isValidISODate, todayISO } from '@/lib/date';

export const paymentMethodSchema = z.enum(['cash', 'upi', 'bank_transfer', 'cheque', 'other'], { error: 'Choose a payment method' });

export const transactionItemSchema = z.object({
  item_description: z.string().trim().min(1, 'Describe the part').max(200, 'Keep this under 200 characters'),
  quantity: z
    .number({ error: 'Enter a quantity' })
    .positive('Quantity must be more than 0')
    .max(1_000_000, 'Quantity is too large')
    .refine((v) => hasAtMostDecimals(v, 3), 'Use at most 3 decimal places'),
  unit_price: z
    .number({ error: 'Enter a price' })
    .min(0, 'Price cannot be negative')
    .max(99_999_999, 'Price is too large')
    .refine((v) => hasAtMostDecimals(v, 2), 'Use at most 2 decimal places'),
});

/** Order total computed the same way the database does: sum of round(qty × price, 2). */
export function orderTotal(items: { quantity: number; unit_price: number }[]): number {
  return sumMoney(items.map((i) => lineTotal(Number(i.quantity) || 0, Number(i.unit_price) || 0)));
}

export const transactionSchema = z
  .object({
    client_id: z.string().min(1, 'Select a client first'),
    invoice_number: z.string().trim().min(1, 'Invoice number is required').max(50, 'Keep this under 50 characters'),
    transaction_date: z
      .string()
      .refine(isValidISODate, 'Enter a valid date')
      .refine((v) => v <= todayISO(), 'The transaction date cannot be in the future'),
    due_date: z.string().refine((v) => v === '' || isValidISODate(v), 'Enter a valid date'),
    description: z.string().trim().max(300, 'Keep this under 300 characters'),
    notes: z.string().trim().max(1000, 'Keep this under 1000 characters'),
    items: z.array(transactionItemSchema).min(1, 'Add at least one item'),
    initial_payment: z
      .number({ error: 'Enter an amount (0 if nothing was paid)' })
      .min(0, 'Payment cannot be negative')
      .refine((v) => hasAtMostDecimals(v, 2), 'Use at most 2 decimal places'),
    payment_method: paymentMethodSchema,
    payment_reference: z.string().trim().max(100, 'Keep this under 100 characters'),
  })
  .superRefine((values, ctx) => {
    if (values.due_date && isValidISODate(values.transaction_date) && values.due_date < values.transaction_date) {
      ctx.addIssue({ code: 'custom', path: ['due_date'], message: 'The due date cannot be before the transaction date' });
    }
    const total = orderTotal(values.items);
    if (values.items.length > 0 && total <= 0) {
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'The order total must be more than ₹0' });
    }
    if (values.initial_payment > total) {
      ctx.addIssue({
        code: 'custom',
        path: ['initial_payment'],
        message: `The payment cannot be more than the order total (${formatINR(total)})`,
      });
    }
  });

export type TransactionFormValues = z.infer<typeof transactionSchema>;
