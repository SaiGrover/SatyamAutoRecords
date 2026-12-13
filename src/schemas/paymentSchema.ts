import { z } from 'zod';
import { hasAtMostDecimals } from '@/lib/currency';
import { isValidISODate, todayISO } from '@/lib/date';
import { paymentMethodSchema } from './transactionSchema';

export const paymentSchema = z.object({
  client_id: z.string().min(1, 'Select a client first'),
  amount: z
    .number({ error: 'Enter the amount received' })
    .positive('The amount must be more than ₹0')
    .max(999_999_999, 'This amount is too large')
    .refine((v) => hasAtMostDecimals(v, 2), 'Use at most 2 decimal places'),
  payment_date: z
    .string()
    .refine(isValidISODate, 'Enter a valid date')
    .refine((v) => v <= todayISO(), 'The payment date cannot be in the future'),
  payment_method: paymentMethodSchema,
  reference_number: z.string().trim().max(100, 'Keep this under 100 characters'),
  notes: z.string().trim().max(1000, 'Keep this under 1000 characters'),
});

export type PaymentFormValues = z.infer<typeof paymentSchema>;

export const voidSchema = z.object({
  reason: z.string().trim().min(3, 'Give a short reason (it is kept in the audit log)').max(300, 'Keep this under 300 characters'),
});

export type VoidFormValues = z.infer<typeof voidSchema>;
