import { supabase } from '@/lib/supabase';
import { toAppError } from '@/lib/utils';
import type { OutstandingRow } from '@/types';

export async function getOutstandingReport(onlyOverdue: boolean): Promise<OutstandingRow[]> {
  const { data, error } = await supabase.rpc('get_outstanding_report', { p_only_overdue: onlyOverdue });
  if (error) throw toAppError(error);
  return data ?? [];
}

const BACKUP_TABLES = [
  'company_settings', 'clients', 'opening_balances', 'transactions', 'transaction_items',
  'payments', 'payment_allocations', 'audit_logs',
] as const;

async function fetchWholeTable(table: (typeof BACKUP_TABLES)[number]): Promise<unknown[]> {
  const all: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select('*').order('id').range(from, from + 999);
    if (error) throw toAppError(error);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) return all;
  }
}

/** A complete copy of the business's raw records (not derived totals), for safekeeping. */
export async function buildFinancialBackup(): Promise<{ generated_at: string; format: string; tables: Record<string, unknown[]> }> {
  const tables: Record<string, unknown[]> = {};
  for (const table of BACKUP_TABLES) tables[table] = await fetchWholeTable(table);
  return { generated_at: new Date().toISOString(), format: 'satyam-ledger-backup/1', tables };
}
