import { z } from 'zod';
import { hasAtMostDecimals } from '@/lib/currency';
import { isValidISODate, todayISO } from '@/lib/date';
import { normalizeClientName } from '@/utils/normalizeClientName';

const optionalText = (max: number) => z.string().trim().max(max, `Keep this under ${max} characters`).optional().or(z.literal(''));

const phone = z
  .string()
  .trim()
  .refine((v) => v === '' || /^\+?[\d\s-]{7,16}$/.test(v), 'Enter a valid phone number')
  .optional()
  .or(z.literal(''));

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const clientSchema = z.object({
  business_name: z
    .string()
    .trim()
    .min(1, 'Business name is required')
    .max(150, 'Keep the business name under 150 characters')
    .refine((v) => normalizeClientName(v) !== '', 'Business name must contain letters or numbers'),
  contact_person: optionalText(100),
  phone,
  alternate_phone: phone,
  whatsapp_number: phone,
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => v === '' || GSTIN_PATTERN.test(v), 'GSTIN should look like 07ABCDE1234F1Z5')
    .optional()
    .or(z.literal('')),
  address: optionalText(300),
  city: optionalText(80),
  state: optionalText(80),
  pincode: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{6}$/.test(v), 'Pincode has 6 digits')
    .optional()
    .or(z.literal('')),
  notes: optionalText(1000),
  opening_balance: z
    .number({ error: 'Enter an amount' })
    .min(0, 'Opening balance cannot be negative')
    .max(999_999_999, 'This amount is too large')
    .refine((v) => hasAtMostDecimals(v, 2), 'Use at most 2 decimal places'),
  opening_date: z
    .string()
    .refine((v) => v === '' || isValidISODate(v), 'Enter a valid date')
    .refine((v) => v === '' || v <= todayISO(), 'This date cannot be in the future')
    .optional()
    .or(z.literal('')),
});

export type ClientFormValues = z.infer<typeof clientSchema>;

export const emptyClientForm: ClientFormValues = {
  business_name: '',
  contact_person: '',
  phone: '',
  alternate_phone: '',
  whatsapp_number: '',
  gstin: '',
  address: '',
  city: '',
  state: '',
  pincode: '',
  notes: '',
  opening_balance: 0,
  opening_date: '',
};
