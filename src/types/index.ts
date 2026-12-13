import type { Database } from './database.types';

export type { ClientStatus, InvoiceStatus, Json, MatchType, PaymentMethod } from './database.types';

type Tables = Database['public']['Tables'];
type Views = Database['public']['Views'];
type Functions = Database['public']['Functions'];

export type Client = Tables['clients']['Row'];
export type ClientUpdate = Tables['clients']['Update'];
export type TransactionItem = Tables['transaction_items']['Row'];
export type CompanySettings = Tables['company_settings']['Row'];
export type CompanySettingsUpdate = Tables['company_settings']['Update'];

/** One invoice with its derived paid amount, balance and status. */
export type LedgerRow = Views['transaction_balances']['Row'];
export type ClientBalance = Views['client_balances']['Row'];
export type OpeningBalance = Views['opening_balance_balances']['Row'];
export type PaymentRow = Views['payment_details']['Row'];
export type AllocationRow = Views['payment_allocation_details']['Row'];

export type ClientMatch = Functions['search_similar_clients']['Returns'][number];
export type OutstandingRow = Functions['get_outstanding_report']['Returns'][number];

export interface ClientSummary {
  client_id: string;
  business_name: string;
  opening_balance: number;
  opening_balance_due: number;
  total_orders: number;
  total_purchases: number;
  total_paid: number;
  outstanding: number;
  overdue_amount: number;
  last_transaction_date: string | null;
  last_payment_date: string | null;
  status: 'paid' | 'outstanding' | 'overdue';
  paid_invoices: number;
  partial_invoices: number;
  unpaid_invoices: number;
  overdue_invoices: number;
}

export interface PageResult<T> {
  rows: T[];
  total: number;
}
