import { supabase } from '@/lib/supabase';
import { findClientIdsByPhone } from './clientService';
import { chunk, escapeFilterValue, toAppError } from '@/lib/utils';
import type { AllocationRow, LedgerRow, PageResult, TransactionItem } from '@/types';

export type LedgerStatusFilter = 'all' | 'paid' | 'partial' | 'unpaid' | 'overdue' | 'outstanding' | 'void';
export type LedgerSortColumn = 'transaction_date' | 'client_name' | 'invoice_number' | 'total_amount' | 'paid_amount' | 'balance' | 'due_date';

export interface LedgerFilters {
  search: string;
  clientId: string;
  status: LedgerStatusFilter;
  from: string;
  to: string;
  sort: LedgerSortColumn;
  ascending: boolean;
}

export const DEFAULT_LEDGER_FILTERS: LedgerFilters = {
  search: '', clientId: '', status: 'all', from: '', to: '', sort: 'transaction_date', ascending: false,
};

const FETCH_BATCH = 1000;

/**
 * Applies the ledger filters to a query on transaction_balances. The list
 * page, "select all filtered" and the exports all go through this one
 * function, so what is exported is exactly what the filters describe.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters<Q extends { eq: any; neq: any; gt: any; gte: any; lte: any; or: any }>(query: Q, filters: LedgerFilters, phoneClientIds: string[] = []): Q {
  let q = query;
  switch (filters.status) {
    case 'void': q = q.eq('status', 'void'); break;
    case 'overdue': q = q.eq('is_overdue', true); break;
    case 'outstanding': q = q.gt('balance', 0); break;
    case 'all': q = q.neq('status', 'void'); break;
    default: q = q.eq('status', filters.status);
  }
  if (filters.clientId) q = q.eq('client_id', filters.clientId);
  if (filters.from) q = q.gte('transaction_date', filters.from);
  if (filters.to) q = q.lte('transaction_date', filters.to);
  const term = escapeFilterValue(filters.search);
  if (term) {
    const parts = [`client_name.ilike.%${term}%`, `description.ilike.%${term}%`];
    if (phoneClientIds.length) parts.push(`client_id.in.(${phoneClientIds.join(',')})`);
    q = q.or(parts.join(','));
  }
  return q;
}

export async function listLedger(filters: LedgerFilters, page: number, pageSize: number): Promise<PageResult<LedgerRow>> {
  const from = (page - 1) * pageSize;
  const phoneIds = await findClientIdsByPhone(filters.search);
  const { data, error, count } = await applyFilters(supabase.from('transaction_balances').select('*', { count: 'exact' }), filters, phoneIds)
    .order(filters.sort, { ascending: filters.ascending, nullsFirst: false })
    .order('created_at', { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) throw toAppError(error);
  return { rows: data ?? [], total: count ?? 0 };
}

/** Every row matching the filters, across all pages. Used for "select all filtered" and exports. */
export async function fetchAllLedger(filters: LedgerFilters): Promise<LedgerRow[]> {
  const all: LedgerRow[] = [];
  const phoneIds = await findClientIdsByPhone(filters.search);
  for (let from = 0; ; from += FETCH_BATCH) {
    const { data, error } = await applyFilters(supabase.from('transaction_balances').select('*'), filters, phoneIds)
      .order(filters.sort, { ascending: filters.ascending, nullsFirst: false })
      .order('created_at', { ascending: false })
      .order('id')
      .range(from, from + FETCH_BATCH - 1);
    if (error) throw toAppError(error);
    all.push(...(data ?? []));
    if (!data || data.length < FETCH_BATCH) return all;
  }
}

/** Exactly the given invoices, in ledger order. Used for "export selected". */
export async function fetchLedgerByIds(ids: string[]): Promise<LedgerRow[]> {
  const rows: LedgerRow[] = [];
  for (const group of chunk(ids, 150)) {
    const { data, error } = await supabase.from('transaction_balances').select('*').in('id', group);
    if (error) throw toAppError(error);
    rows.push(...(data ?? []));
  }
  return rows.sort((a, b) => b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at));
}

export async function getLedgerRow(id: string): Promise<LedgerRow | null> {
  const { data, error } = await supabase.from('transaction_balances').select('*').eq('id', id).maybeSingle();
  if (error) throw toAppError(error);
  return data;
}

export async function getTransactionItems(transactionId: string): Promise<TransactionItem[]> {
  const { data, error } = await supabase.from('transaction_items').select('*').eq('transaction_id', transactionId).order('position');
  if (error) throw toAppError(error);
  return data ?? [];
}

export async function getTransactionPayments(transactionId: string): Promise<AllocationRow[]> {
  const { data, error } = await supabase
    .from('payment_allocation_details')
    .select('*')
    .eq('transaction_id', transactionId)
    .order('payment_date', { ascending: true });
  if (error) throw toAppError(error);
  return data ?? [];
}

/** Invoices of one client that still have a balance, oldest first (the order payments are applied in). */
export async function listPendingInvoices(clientId: string): Promise<LedgerRow[]> {
  const { data, error } = await supabase
    .from('transaction_balances')
    .select('*')
    .eq('client_id', clientId)
    .gt('balance', 0)
    .order('transaction_date', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) throw toAppError(error);
  return data ?? [];
}

export async function suggestInvoiceNumber(): Promise<string> {
  const { data, error } = await supabase.rpc('suggest_invoice_number');
  if (error) throw toAppError(error);
  return data ?? '';
}

export interface NewTransactionInput {
  clientId: string;
  transactionDate: string;
  dueDate: string | null;
  description: string | null;
  notes: string | null;
  items: { item_description: string; quantity: number; unit_price: number }[];
  initialPayment: number;
  paymentMethod: string | null;
  paymentReference: string | null;
  idempotencyKey: string;
}

export interface NewTransactionResult {
  transaction_id: string;
  payment_id: string | null;
  total_amount?: number;
  duplicate: boolean;
}

/**
 * Saves the transaction and the optional initial payment in one database transaction.
 * The internal reference number is assigned automatically; if another tab took the
 * same number a moment earlier, the next one is fetched and the save is retried.
 */
export async function createTransaction(input: NewTransactionInput): Promise<NewTransactionResult> {
  for (let attempt = 1; ; attempt += 1) {
    const { data, error } = await supabase.rpc('create_transaction_with_initial_payment', {
      p_client_id: input.clientId,
      p_invoice_number: await suggestInvoiceNumber(),
      p_transaction_date: input.transactionDate,
      p_due_date: input.dueDate,
      p_description: input.description,
      p_notes: input.notes,
      p_items: input.items,
      p_initial_payment: input.initialPayment,
      p_payment_method: input.paymentMethod,
      p_payment_reference: input.paymentReference,
      p_idempotency_key: input.idempotencyKey,
    });
    if (!error) return data as unknown as NewTransactionResult;
    const failure = toAppError(error);
    if (failure.reason !== 'DUPLICATE_INVOICE' || attempt >= 4) throw failure;
  }
}

export async function voidTransaction(id: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc('void_transaction', { p_transaction_id: id, p_reason: reason });
  if (error) throw toAppError(error);
}

export async function updateTransactionDetails(id: string, values: { dueDate: string | null; description: string | null; notes: string | null }): Promise<void> {
  const { error } = await supabase.rpc('update_transaction_details', {
    p_transaction_id: id, p_due_date: values.dueDate, p_description: values.description, p_notes: values.notes,
  });
  if (error) throw toAppError(error);
}
