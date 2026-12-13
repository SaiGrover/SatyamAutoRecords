import { supabase } from '@/lib/supabase';
import { findClientIdsByPhone } from './clientService';
import { escapeFilterValue, toAppError } from '@/lib/utils';
import type { AllocationRow, PageResult, PaymentRow } from '@/types';

export interface PaymentFilters {
  search: string;
  clientId: string;
  method: string;
  from: string;
  to: string;
  includeVoid: boolean;
}

export const DEFAULT_PAYMENT_FILTERS: PaymentFilters = { search: '', clientId: '', method: '', from: '', to: '', includeVoid: false };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters<Q extends { eq: any; is: any; gte: any; lte: any; or: any }>(query: Q, filters: PaymentFilters, phoneClientIds: string[] = []): Q {
  let q = query;
  if (!filters.includeVoid) q = q.is('voided_at', null);
  if (filters.clientId) q = q.eq('client_id', filters.clientId);
  if (filters.method) q = q.eq('payment_method', filters.method);
  if (filters.from) q = q.gte('payment_date', filters.from);
  if (filters.to) q = q.lte('payment_date', filters.to);
  const term = escapeFilterValue(filters.search);
  if (term) {
    const parts = [`client_name.ilike.%${term}%`, `reference_number.ilike.%${term}%`, `allocated_to.ilike.%${term}%`];
    if (phoneClientIds.length) parts.push(`client_id.in.(${phoneClientIds.join(',')})`);
    q = q.or(parts.join(','));
  }
  return q;
}

export async function listPayments(filters: PaymentFilters, page: number, pageSize: number): Promise<PageResult<PaymentRow>> {
  const from = (page - 1) * pageSize;
  const phoneIds = await findClientIdsByPhone(filters.search);
  const { data, error, count } = await applyFilters(supabase.from('payment_details').select('*', { count: 'exact' }), filters, phoneIds)
    .order('payment_date', { ascending: false })
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw toAppError(error);
  return { rows: data ?? [], total: count ?? 0 };
}

export async function fetchAllPayments(filters: PaymentFilters): Promise<PaymentRow[]> {
  const all: PaymentRow[] = [];
  const phoneIds = await findClientIdsByPhone(filters.search);
  for (let from = 0; ; from += 1000) {
    const { data, error } = await applyFilters(supabase.from('payment_details').select('*'), filters, phoneIds)
      .order('payment_date', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + 999);
    if (error) throw toAppError(error);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) return all;
  }
}

export async function getPayment(id: string): Promise<PaymentRow | null> {
  const { data, error } = await supabase.from('payment_details').select('*').eq('id', id).maybeSingle();
  if (error) throw toAppError(error);
  return data;
}

export async function getPaymentAllocations(paymentId: string): Promise<AllocationRow[]> {
  const { data, error } = await supabase
    .from('payment_allocation_details')
    .select('*')
    .eq('payment_id', paymentId)
    .order('transaction_date', { ascending: true, nullsFirst: true });
  if (error) throw toAppError(error);
  return data ?? [];
}

export interface AllocationInput {
  transaction_id?: string;
  opening_balance_id?: string;
  amount: number;
}

export interface NewPaymentInput {
  clientId: string;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  referenceNumber: string | null;
  notes: string | null;
  allocations: AllocationInput[];
  idempotencyKey: string;
}

/**
 * Records one receipt and applies it to one or more invoices. The database
 * locks the client, re-checks every balance and rejects overpayments; sending
 * the same idempotency key twice records the payment only once.
 */
export async function recordPayment(input: NewPaymentInput): Promise<{ payment_id: string; duplicate: boolean }> {
  const { data, error } = await supabase.rpc('allocate_payment_to_invoices', {
    p_client_id: input.clientId,
    p_amount: input.amount,
    p_payment_date: input.paymentDate,
    p_payment_method: input.paymentMethod,
    p_reference_number: input.referenceNumber,
    p_notes: input.notes,
    p_allocations: input.allocations as unknown as never,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) throw toAppError(error);
  return data as unknown as { payment_id: string; duplicate: boolean };
}

export async function voidPayment(id: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc('void_payment', { p_payment_id: id, p_reason: reason });
  if (error) throw toAppError(error);
}
