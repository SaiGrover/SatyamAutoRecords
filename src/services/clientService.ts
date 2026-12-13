import { supabase } from '@/lib/supabase';
import { escapeFilterValue, toAppError, isPhoneSearch } from '@/lib/utils';
import type { Client, ClientBalance, ClientMatch, ClientSummary, ClientUpdate, OpeningBalance, PageResult } from '@/types';
import { normalizeClientName } from '@/utils/normalizeClientName';
import type { ClientFormValues } from '@/schemas/clientSchema';

export type ClientFilter = 'all' | 'outstanding' | 'paid' | 'overdue' | 'recent' | 'inactive';
export type ClientSort = 'name' | 'highest' | 'lowest' | 'recent' | 'oldest_pending';

export interface ClientListParams {
  search: string;
  filter: ClientFilter;
  sort: ClientSort;
  page: number;
  pageSize: number;
}

/** Fuzzy server-side lookup (pg_trgm + edit distance). Results are already scoped to the owner by RLS. */
export async function searchSimilarClients(query: string, limit = 8): Promise<ClientMatch[]> {
  const { data, error } = await supabase.rpc('search_similar_clients', { p_query: query, p_limit: limit });
  if (error) throw toAppError(error);
  return data ?? [];
}

/**
 * Ids of clients whose phone, alternate phone or WhatsApp number contains the
 * searched digits. Returns [] unless the search looks like a phone number.
 */
export async function findClientIdsByPhone(search: string): Promise<string[]> {
  if (!isPhoneSearch(search)) return [];
  const { data, error } = await supabase.rpc('find_clients_by_phone', { p_phone: search.trim() });
  if (error) throw toAppError(error);
  return data ?? [];
}

/** Lightweight id + name list used for instant (Fuse.js) suggestions and for filter dropdowns. */
export async function listClientNames(): Promise<Pick<Client, 'id' | 'business_name' | 'is_active'>[]> {
  const { data, error } = await supabase
    .from('clients')
    .select('id, business_name, is_active')
    .order('business_name')
    .limit(2000);
  if (error) throw toAppError(error);
  return data ?? [];
}

export async function listClients(params: ClientListParams): Promise<PageResult<ClientBalance>> {
  const phoneIds = await findClientIdsByPhone(params.search);
  let query = supabase.from('client_balances').select('*', { count: 'exact' });

  const normalized = normalizeClientName(params.search);
  if (normalized) {
    const raw = escapeFilterValue(params.search);
    const parts = [`normalized_business_name.ilike.%${escapeFilterValue(normalized)}%`];
    if (raw) parts.push(`phone.ilike.%${raw}%`, `contact_person.ilike.%${raw}%`);
    if (phoneIds.length) parts.push(`id.in.(${phoneIds.join(',')})`);
    query = query.or(parts.join(','));
  }

  if (params.filter === 'inactive') query = query.eq('is_active', false);
  else query = query.eq('is_active', true);
  if (params.filter === 'outstanding') query = query.gt('outstanding', 0);
  if (params.filter === 'paid') query = query.lte('outstanding', 0);
  if (params.filter === 'overdue') query = query.gt('overdue_amount', 0);
  if (params.filter === 'recent') query = query.not('last_activity_date', 'is', null);

  switch (params.filter === 'recent' ? 'recent' : params.sort) {
    case 'highest': query = query.order('outstanding', { ascending: false }); break;
    case 'lowest': query = query.order('outstanding', { ascending: true }); break;
    case 'recent': query = query.order('last_activity_date', { ascending: false, nullsFirst: false }); break;
    case 'oldest_pending': query = query.order('oldest_pending_date', { ascending: true, nullsFirst: false }); break;
    default: break;
  }
  query = query.order('business_name', { ascending: true });

  const from = (params.page - 1) * params.pageSize;
  const { data, error, count } = await query.range(from, from + params.pageSize - 1);
  if (error) throw toAppError(error);
  return { rows: data ?? [], total: count ?? 0 };
}

export async function getClient(id: string): Promise<Client | null> {
  const { data, error } = await supabase.from('clients').select('*').eq('id', id).maybeSingle();
  if (error) throw toAppError(error);
  return data;
}

export async function getClientSummary(id: string): Promise<ClientSummary | null> {
  const { data, error } = await supabase.rpc('get_client_financial_summary', { p_client_id: id });
  if (error) throw toAppError(error);
  return (data as unknown as ClientSummary | null) ?? null;
}

export async function getOpeningBalance(clientId: string): Promise<OpeningBalance | null> {
  const { data, error } = await supabase.from('opening_balance_balances').select('*').eq('client_id', clientId).maybeSingle();
  if (error) throw toAppError(error);
  return data;
}

function profileFields(values: ClientFormValues) {
  return {
    business_name: values.business_name.trim().replace(/\s+/g, ' '),
    contact_person: values.contact_person?.trim() || null,
    phone: values.phone?.trim() || null,
    alternate_phone: values.alternate_phone?.trim() || null,
    whatsapp_number: values.whatsapp_number?.trim() || null,
    gstin: values.gstin?.trim().toUpperCase() || null,
    address: values.address?.trim() || null,
    city: values.city?.trim() || null,
    state: values.state?.trim() || null,
    pincode: values.pincode?.trim() || null,
    notes: values.notes?.trim() || null,
  };
}

/**
 * Creates a client (and its opening balance) atomically. The database rejects
 * exact duplicates always, and very similar names unless `confirmDistinct` is set.
 */
export async function createClient(values: ClientFormValues, options: { confirmDistinct: boolean }): Promise<string> {
  const { data, error } = await supabase.rpc('create_client', {
    p_client: profileFields(values),
    p_opening_balance: values.opening_balance || 0,
    p_opening_date: values.opening_date || null,
    p_confirm_distinct: options.confirmDistinct,
  });
  if (error) throw toAppError(error);
  return data;
}

export async function updateClient(id: string, values: ClientFormValues): Promise<void> {
  const update: ClientUpdate = profileFields(values);
  const { error } = await supabase.from('clients').update(update).eq('id', id);
  if (error) {
    if (error.code === '23505') throw toAppError({ ...error, message: 'Another client already uses this business name.' });
    throw toAppError(error);
  }
}

export async function setClientActive(id: string, isActive: boolean): Promise<void> {
  const { error } = await supabase.from('clients').update({ is_active: isActive }).eq('id', id);
  if (error) throw toAppError(error);
}

export async function setOpeningBalance(clientId: string, amount: number, effectiveDate: string, notes: string | null): Promise<void> {
  const { error } = await supabase.rpc('set_opening_balance', {
    p_client_id: clientId, p_amount: amount, p_effective_date: effectiveDate || null, p_notes: notes,
  });
  if (error) throw toAppError(error);
}

/** Every client with balances, fetched in pages (used by exports and backups only). */
export async function fetchAllClientBalances(): Promise<ClientBalance[]> {
  const all: ClientBalance[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('client_balances').select('*').order('business_name').range(from, from + 999);
    if (error) throw toAppError(error);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) return all;
  }
}

/** Name and WhatsApp number (falling back to the phone number) for sharing a document with a client. */
export async function getShareTarget(clientId: string): Promise<{ clientName: string; number: string | null; outstanding: number } | null> {
  const { data, error } = await supabase.from('client_balances').select('business_name, phone, whatsapp_number, outstanding').eq('id', clientId).maybeSingle();
  if (error) throw toAppError(error);
  if (!data) return null;
  return { clientName: data.business_name, number: data.whatsapp_number || data.phone || null, outstanding: data.outstanding };
}
