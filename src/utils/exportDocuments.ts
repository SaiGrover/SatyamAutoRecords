import { STATUS_LABELS, paymentMethodLabel } from '@/lib/constants';
import { formatAmount, fromPaise, sumMoney, toPaise } from '@/lib/currency';
import { formatDate, todayISO } from '@/lib/date';
import type { ClientBalance, LedgerRow, OpeningBalance, OutstandingRow, PaymentRow } from '@/types';
import { summarizeLedger } from './exportSelection';

export type Align = 'left' | 'right' | 'center';

export interface ExportColumn {
  header: string;
  align?: Align;
  /** Relative width hint for the PDF table. */
  weight?: number;
}

/**
 * A finished, format-independent export: the same rows feed the preview,
 * the PDF and the CSV, so the three can never disagree.
 */
export interface ExportDocument {
  title: string;
  fileName: string;
  clientName?: string;
  /** What this client still has to pay in total. Printed prominently at the top. */
  pending?: number;
  period?: string;
  recordCount: number;
  recordLabel: string;
  /** Totals shown in the confirmation screen and in the PDF summary box. */
  summary: { label: string; value: number; emphasis?: boolean }[];
  columns: ExportColumn[];
  rows: string[][];
  totals?: string[];
  orientation: 'portrait' | 'landscape';
  csv: { headers: string[]; rows: (string | number)[][] };
}

/** File name without extension: the client (or report) name followed by today's date, e.g. "Sharma Auto Parts 13-12-2026". */
function fileBase(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Export';
  return `${clean} ${formatDate(todayISO())}`;
}

export function describePeriod(from: string, to: string): string | undefined {
  if (from && to) return `${formatDate(from)} to ${formatDate(to)}`;
  if (from) return `From ${formatDate(from)}`;
  if (to) return `Up to ${formatDate(to)}`;
  return undefined;
}

function statusLabel(row: LedgerRow): string {
  if (row.status === 'void') return STATUS_LABELS.void;
  return row.is_overdue ? `${STATUS_LABELS[row.status]} (overdue)` : STATUS_LABELS[row.status];
}

// ----------------------------- transaction ledger ---------------------------

export function buildLedgerDocument(
  rows: LedgerRow[],
  options: { title?: string; clientName?: string; period?: string; fileLabel?: string } = {},
): ExportDocument {
  const totals = summarizeLedger(rows);
  const title = options.title ?? 'TRANSACTION STATEMENT';
  const singleClient = Boolean(options.clientName);

  const columns: ExportColumn[] = [
    { header: 'Date', weight: 1.1 },
    ...(singleClient ? [] : [{ header: 'Client', weight: 2.2 } as ExportColumn]),
    { header: 'Description', weight: 2.4 },
    { header: 'Total', align: 'right', weight: 1.3 },
    { header: 'Paid', align: 'right', weight: 1.3 },
    { header: 'Outstanding', align: 'right', weight: 1.3 },
    { header: 'Status', weight: 1.3 },
    { header: 'Due Date', weight: 1.1 },
  ];

  return {
    title,
    fileName: fileBase(options.clientName ?? (options.fileLabel ?? 'Transactions').replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())),
    clientName: options.clientName,
    period: options.period,
    recordCount: totals.count,
    recordLabel: totals.count === 1 ? 'transaction' : 'transactions',
    summary: [
      { label: 'Total transaction amount', value: totals.total },
      { label: 'Total paid', value: totals.paid },
      { label: 'Total outstanding', value: totals.outstanding, emphasis: true },
    ],
    columns,
    rows: rows.map((r) => [
      formatDate(r.transaction_date),
      ...(singleClient ? [] : [r.client_name]),
      r.description ?? '',
      formatAmount(r.total_amount),
      formatAmount(r.paid_amount),
      formatAmount(r.balance),
      statusLabel(r),
      r.due_date ? formatDate(r.due_date) : '',
    ]),
    totals: [
      'Total', ...(singleClient ? [] : ['']), '',
      formatAmount(totals.total), formatAmount(totals.paid), formatAmount(totals.outstanding), '', '',
    ],
    orientation: 'landscape',
    csv: {
      headers: ['Date', 'Client Name', 'Description', 'Total Amount', 'Paid Amount', 'Outstanding', 'Status', 'Due Date'],
      rows: rows.map((r) => [
        formatDate(r.transaction_date), r.client_name, r.description ?? '',
        r.total_amount, r.paid_amount, r.balance, statusLabel(r), r.due_date ? formatDate(r.due_date) : '',
      ]),
    },
  };
}

// ------------------------------ customer ledger -----------------------------

export interface StatementEntry {
  date: string;
  particulars: string;
  reference: string;
  debit: number;
  credit: number;
  balance: number;
}

/**
 * Chronological account of one client: opening balance and invoices are
 * debits, payments are credits, with a running balance.
 */
export function buildStatementEntries(opening: OpeningBalance | null, invoices: LedgerRow[], payments: PaymentRow[]): StatementEntry[] {
  type Raw = Omit<StatementEntry, 'balance'> & { order: number; created: string };
  const raw: Raw[] = [];

  if (opening) {
    raw.push({
      date: opening.effective_date, particulars: 'Previous balance', reference: '', debit: opening.amount, credit: 0,
      order: 0, created: opening.created_at,
    });
  }
  for (const inv of invoices) {
    if (inv.status === 'void') continue;
    raw.push({
      date: inv.transaction_date, particulars: inv.description || 'Sale', reference: '',
      debit: inv.total_amount, credit: 0, order: 1, created: inv.created_at,
    });
  }
  for (const pay of payments) {
    if (pay.voided_at) continue;
    const method = paymentMethodLabel(pay.payment_method);
    raw.push({
      date: pay.payment_date,
      particulars: `Payment received (${method})${pay.allocated_to ? ` against ${pay.allocated_to}` : ''}`,
      reference: pay.reference_number ?? '', debit: 0, credit: pay.amount, order: 2, created: pay.created_at,
    });
  }

  raw.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.created.localeCompare(b.created));

  let running = 0;
  return raw.map(({ order: _order, created: _created, ...entry }) => {
    running += toPaise(entry.debit) - toPaise(entry.credit);
    return { ...entry, balance: fromPaise(running) };
  });
}

export function buildStatementDocument(
  clientName: string,
  opening: OpeningBalance | null,
  invoices: LedgerRow[],
  payments: PaymentRow[],
): ExportDocument {
  const entries = buildStatementEntries(opening, invoices, payments);
  const debit = sumMoney(entries.map((e) => e.debit));
  const credit = sumMoney(entries.map((e) => e.credit));
  const closing = entries.length ? entries[entries.length - 1].balance : 0;

  return {
    title: 'CUSTOMER LEDGER',
    fileName: fileBase(clientName),
    clientName,
    pending: closing,
    period: entries.length ? `${formatDate(entries[0].date)} to ${formatDate(todayISO())}` : undefined,
    recordCount: entries.length,
    recordLabel: entries.length === 1 ? 'entry' : 'entries',
    summary: [
      { label: 'Total amount', value: debit },
      { label: 'Amount paid', value: credit },
      { label: 'Balance', value: closing, emphasis: true },
    ],
    columns: [
      { header: 'Date', weight: 1.1 },
      { header: 'Particulars', weight: 3.4 },
      { header: 'Reference', weight: 1.4 },
      { header: 'Debit', align: 'right', weight: 1.3 },
      { header: 'Credit', align: 'right', weight: 1.3 },
      { header: 'Balance', align: 'right', weight: 1.4 },
    ],
    rows: entries.map((e) => [
      formatDate(e.date), e.particulars, e.reference,
      e.debit ? formatAmount(e.debit) : '', e.credit ? formatAmount(e.credit) : '', formatAmount(e.balance),
    ]),
    totals: ['Total', '', '', formatAmount(debit), formatAmount(credit), formatAmount(closing)],
    orientation: 'portrait',
    csv: {
      headers: ['Date', 'Client Name', 'Particulars', 'Reference', 'Debit', 'Credit', 'Balance'],
      rows: entries.map((e) => [formatDate(e.date), clientName, e.particulars, e.reference, e.debit || '', e.credit || '', e.balance]),
    },
  };
}

// ------------------------------ payment report ------------------------------

export function buildPaymentsDocument(rows: PaymentRow[], options: { clientName?: string; period?: string } = {}): ExportDocument {
  const active = rows.filter((r) => !r.voided_at);
  const total = sumMoney(active.map((r) => r.amount));
  const singleClient = Boolean(options.clientName);

  return {
    title: 'PAYMENT REPORT',
    fileName: fileBase(options.clientName ? `${options.clientName} payments` : 'Payments'),
    clientName: options.clientName,
    period: options.period,
    recordCount: rows.length,
    recordLabel: rows.length === 1 ? 'payment' : 'payments',
    summary: [{ label: 'Total received', value: total, emphasis: true }],
    columns: [
      { header: 'Date', weight: 1.1 },
      ...(singleClient ? [] : [{ header: 'Client', weight: 2.2 } as ExportColumn]),
      { header: 'Applied To', weight: 2.2 },
      { header: 'Method', weight: 1.2 },
      { header: 'Reference', weight: 1.4 },
      { header: 'Amount', align: 'right', weight: 1.3 },
    ],
    rows: rows.map((r) => [
      formatDate(r.payment_date),
      ...(singleClient ? [] : [r.client_name]),
      r.allocated_to ?? '',
      paymentMethodLabel(r.payment_method) + (r.voided_at ? ' (void)' : ''),
      r.reference_number ?? '',
      r.voided_at ? `(${formatAmount(r.amount)})` : formatAmount(r.amount),
    ]),
    totals: ['Total received', ...(singleClient ? [] : ['']), '', '', '', formatAmount(total)],
    orientation: 'portrait',
    csv: {
      headers: ['Payment Date', 'Client Name', 'Applied To', 'Payment Method', 'Reference Number', 'Amount', 'Status', 'Notes'],
      rows: rows.map((r) => [
        formatDate(r.payment_date), r.client_name, r.allocated_to ?? '', paymentMethodLabel(r.payment_method),
        r.reference_number ?? '', r.amount, r.voided_at ? 'Void' : 'Received', r.notes ?? '',
      ]),
    },
  };
}

// ---------------------------- outstanding report ----------------------------

export function buildOutstandingDocument(rows: OutstandingRow[], onlyOverdue: boolean): ExportDocument {
  const purchases = sumMoney(rows.flatMap((r) => [r.total_purchases, r.opening_balance]));
  const payments = sumMoney(rows.map((r) => r.total_payments));
  const outstanding = sumMoney(rows.map((r) => r.outstanding));

  return {
    title: 'OUTSTANDING REPORT',
    fileName: fileBase(onlyOverdue ? 'Overdue balances' : 'Outstanding balances'),
    period: `As on ${formatDate(todayISO())}`,
    recordCount: rows.length,
    recordLabel: rows.length === 1 ? 'client' : 'clients',
    summary: [
      { label: 'Total amount', value: purchases },
      { label: 'Amount paid', value: payments },
      { label: 'Balance', value: outstanding, emphasis: true },
    ],
    columns: [
      { header: 'Client', weight: 2.6 },
      { header: 'Total Amount', align: 'right', weight: 1.4 },
      { header: 'Amount Paid', align: 'right', weight: 1.4 },
      { header: 'Balance', align: 'right', weight: 1.4 },
      { header: 'Oldest Pending', weight: 1.4 },
      { header: 'Last Payment', weight: 1.2 },
      { header: 'Days Overdue', align: 'right', weight: 1 },
    ],
    rows: rows.map((r) => [
      r.client_name,
      formatAmount(sumMoney([r.total_purchases, r.opening_balance])),
      formatAmount(r.total_payments),
      formatAmount(r.outstanding),
      r.oldest_pending_invoice_date ? formatDate(r.oldest_pending_invoice_date) : r.opening_balance > 0 ? 'Previous balance' : '',
      r.last_payment_date ? formatDate(r.last_payment_date) : '',
      r.days_overdue > 0 ? String(r.days_overdue) : '',
    ]),
    totals: ['Total', formatAmount(purchases), formatAmount(payments), formatAmount(outstanding), '', '', ''],
    orientation: 'landscape',
    csv: {
      headers: ['Client Name', 'Phone', 'Total Amount', 'Amount Paid', 'Balance', 'Overdue Amount',
        'Oldest Pending Date', 'Last Payment', 'Days Overdue'],
      rows: rows.map((r) => [
        r.client_name, r.phone ?? '', sumMoney([r.total_purchases, r.opening_balance]), r.total_payments, r.outstanding, r.overdue_amount,
        r.oldest_pending_invoice_date ? formatDate(r.oldest_pending_invoice_date) : '',
        r.last_payment_date ? formatDate(r.last_payment_date) : '', r.days_overdue,
      ]),
    },
  };
}

// --------------------------------- clients ----------------------------------

export function buildClientsCsv(rows: ClientBalance[]): ExportDocument['csv'] {
  return {
    headers: ['Client Name', 'Contact Person', 'Phone', 'WhatsApp', 'City', 'Active', 'Transactions',
      'Total Amount', 'Amount Paid', 'Balance', 'Last Transaction', 'Last Payment'],
    rows: rows.map((c) => [
      c.business_name, c.contact_person ?? '', c.phone ?? '', c.whatsapp_number ?? '', c.city ?? '', c.is_active ? 'Yes' : 'No',
      c.total_orders, sumMoney([c.total_purchases, c.opening_balance]), c.total_paid, c.outstanding,
      c.last_transaction_date ? formatDate(c.last_transaction_date) : '', c.last_payment_date ? formatDate(c.last_payment_date) : '',
    ]),
  };
}
