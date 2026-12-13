import { describe, expect, it } from 'vitest';
import { formatAmount, formatINR, hasAtMostDecimals, lineTotal, subtractMoney, sumMoney, toPaise } from '@/lib/currency';
import { isPhoneSearch } from '@/lib/utils';
import { addDaysISO, formatDate, isValidISODate, todayISO } from '@/lib/date';
import type { ClientMatch, LedgerRow, OpeningBalance, PaymentRow } from '@/types';
import { allocatedTotal, autoAllocate, toAllocationPayload, totalDue, validateAllocation, type PayableItem } from './allocation';
import { toCsv } from './csvExport';
import { buildLedgerDocument, buildStatementDocument, buildStatementEntries, describePeriod } from './exportDocuments';
import {
  EMPTY_SELECTION, isPagePartlySelected, isPageSelected, resolveSelection, selectAllFiltered, selectedCount,
  summarizeLedger, togglePage, toggleRow,
} from './exportSelection';
import { createNameIndex, decideMatch, localSuggestions } from './matching';
import { normalizeClientName } from './normalizeClientName';
import { buildStatementMessage, buildWhatsAppUrl, toWhatsAppNumber } from './whatsapp';
import { isOlderThan, SHARE_KEEP_DAYS, sharedFolderDate } from './sharedFiles';

const invoice = (id: string, total: number, paid: number, extra: Partial<LedgerRow> = {}): LedgerRow =>
  ({
    id, client_id: 'c1', client_name: 'Sharma Auto Parts', invoice_number: `INV-${id}`, transaction_date: '2026-04-01',
    due_date: null, description: 'Brake pads', total_amount: total, paid_amount: paid, balance: subtractMoney(total, paid),
    status: paid === 0 ? 'unpaid' : paid >= total ? 'paid' : 'partial', is_overdue: false, created_at: `2026-04-01T10:00:0${id}Z`,
    ...extra,
  }) as LedgerRow;

const payment = (id: string, amount: number, date: string, extra: Partial<PaymentRow> = {}): PaymentRow =>
  ({
    id, client_id: 'c1', client_name: 'Sharma Auto Parts', amount, payment_date: date, payment_method: 'upi',
    reference_number: null, allocated_to: 'INV-1', allocation_count: 1, voided_at: null, created_at: `${date}T12:00:00Z`,
    ...extra,
  }) as PaymentRow;

describe('money', () => {
  it('adds and subtracts without floating point drift', () => {
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
    expect(subtractMoney(10000, 3000.1)).toBe(6999.9);
    expect(toPaise('1250.50')).toBe(125050);
    expect(lineTotal(3, 333.33)).toBe(999.99);
  });
  it('formats in the Indian numbering system', () => {
    expect(formatINR(125000)).toBe('₹1,25,000');
    expect(formatINR(125000.5)).toBe('₹1,25,000.50');
    expect(formatAmount(12345678.5)).toBe('1,23,45,678.50');
  });
  it('detects too many decimal places', () => {
    expect(hasAtMostDecimals(10.25, 2)).toBe(true);
    expect(hasAtMostDecimals(10.255, 2)).toBe(false);
  });
});

describe('dates', () => {
  it('shows DD-MM-YYYY and validates ISO dates', () => {
    expect(formatDate('2026-12-13')).toBe('13-12-2026');
    expect(addDaysISO('2026-12-31', 1)).toBe('2027-01-01');
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-02-28')).toBe(true);
  });
  it('uses the Indian calendar day', () => {
    // 20:00 UTC on the 12th is already 01:30 on the 13th in India.
    expect(todayISO(new Date('2026-12-12T20:00:00Z'))).toBe('2026-12-13');
  });
});

describe('client name normalization', () => {
  it('treats formatting differences as the same name', () => {
    expect(normalizeClientName('A.K. Motors')).toBe(normalizeClientName('AK  motors'));
    expect(normalizeClientName('Sharma & Sons')).toBe(normalizeClientName('sharma and sons'));
    expect(normalizeClientName('  Auto-Parts   Hub ')).toBe(normalizeClientName('auto parts hub'));
  });
  it('keeps different businesses different', () => {
    expect(normalizeClientName('Sharma Auto Parts')).not.toBe(normalizeClientName('Sharma Auto Works'));
    expect(normalizeClientName(null)).toBe('');
  });
});

describe('match decision', () => {
  const m = (id: string, match_type: ClientMatch['match_type']) => ({ id, business_name: id, match_type, score: 0.9 }) as ClientMatch;
  it('selects only on an exact match', () => {
    expect(decideMatch([m('a', 'high'), m('b', 'exact')])).toMatchObject({ kind: 'exact', client: { id: 'b' } });
  });
  it('asks for confirmation on a very close match and never selects it', () => {
    const d = decideMatch([m('a', 'high'), m('b', 'medium'), m('c', 'low')]);
    expect(d.kind).toBe('confirm');
    if (d.kind === 'confirm') expect(d.others.map((o) => o.id)).toEqual(['b']);
  });
  it('lists possible matches, and offers a new client when nothing is close', () => {
    expect(decideMatch([m('a', 'medium'), m('c', 'low')])).toMatchObject({ kind: 'possible', matches: [{ id: 'a' }] });
    expect(decideMatch([m('c', 'low')])).toEqual({ kind: 'none' });
    expect(decideMatch([])).toEqual({ kind: 'none' });
  });
  it('suggests names despite typos and spacing', () => {
    const index = createNameIndex([
      { id: '1', business_name: 'Sharma Auto Parts', is_active: true },
      { id: '2', business_name: 'Gupta Motors', is_active: true },
    ]);
    expect(localSuggestions(index, 'sharma autoparts')[0]?.id).toBe('1');
    expect(localSuggestions(index, 'gupta motrs')[0]?.id).toBe('2');
    expect(localSuggestions(index, 'g')).toEqual([]);
  });
});

describe('payment allocation', () => {
  const items: PayableItem[] = [
    { key: 'o', kind: 'opening', id: 'ob1', label: 'Opening balance', date: '2026-01-01', dueDate: null, total: 5000, balance: 5000 },
    { key: 'a', kind: 'invoice', id: 't1', label: 'INV-1', date: '2026-02-01', dueDate: null, total: 10000, balance: 10000 },
    { key: 'b', kind: 'invoice', id: 't2', label: 'INV-2', date: '2026-03-01', dueDate: null, total: 8000, balance: 8000 },
  ];
  it('fills the oldest dues first', () => {
    expect(autoAllocate(20000, items)).toEqual({ o: 5000, a: 10000, b: 5000 });
    expect(autoAllocate(3000.5, items)).toEqual({ o: 3000.5 });
    expect(totalDue(items)).toBe(23000);
  });
  it('never allocates more than is due in total', () => {
    expect(allocatedTotal(autoAllocate(50000, items))).toBe(23000);
  });
  it('rejects unapplied, over-applied and over-invoice amounts', () => {
    expect(validateAllocation(20000, { o: 5000, a: 10000, b: 5000 }, items)).toBeNull();
    expect(validateAllocation(20000, { a: 10000 }, items)).toMatch(/not applied/);
    expect(validateAllocation(5000, { a: 6000 }, items)).toMatch(/more than/);
    expect(validateAllocation(12000, { a: 12000 }, items)).toMatch(/more than the ₹10,000 due/);
    expect(validateAllocation(0, {}, items)).toMatch(/amount received/);
    expect(validateAllocation(100, {}, items)).toMatch(/not applied/);
  });
  it('builds the payload for the database function', () => {
    expect(toAllocationPayload({ o: 5000, a: 0, b: 2500 }, items)).toEqual([
      { opening_balance_id: 'ob1', amount: 5000 },
      { transaction_id: 't2', amount: 2500 },
    ]);
  });
});

describe('export selection', () => {
  const page1 = ['1', '2', '3'];
  const all = ['1', '2', '3', '4', '5'].map((id) => invoice(id, 1000, id === '1' ? 400 : 0));

  it('selecting a page selects only that page', () => {
    const s = togglePage(EMPTY_SELECTION, page1);
    expect(isPageSelected(s, page1)).toBe(true);
    expect(selectedCount(s, all.length)).toBe(3);
    expect(resolveSelection(s, all).map((r) => r.id)).toEqual(page1);
    expect(selectedCount(togglePage(s, page1), all.length)).toBe(0);
  });
  it('selecting all filtered covers every page and honours un-ticked rows', () => {
    let s = selectAllFiltered();
    expect(selectedCount(s, all.length)).toBe(5);
    s = toggleRow(s, '4');
    expect(selectedCount(s, all.length)).toBe(4);
    expect(resolveSelection(s, all).map((r) => r.id)).toEqual(['1', '2', '3', '5']);
  });
  it('keeps hand-picked rows across pages', () => {
    let s = toggleRow(EMPTY_SELECTION, '2');
    s = toggleRow(s, '5');
    expect(isPagePartlySelected(s, page1)).toBe(true);
    expect(resolveSelection(s, all).map((r) => r.id)).toEqual(['2', '5']);
    expect(selectedCount(toggleRow(s, '2'), all.length)).toBe(1);
  });
  it('totals come from exactly the exported rows', () => {
    const picked = resolveSelection(toggleRow(toggleRow(EMPTY_SELECTION, '1'), '2'), all);
    expect(summarizeLedger(picked)).toEqual({ count: 2, total: 2000, paid: 400, outstanding: 1600 });
    const doc = buildLedgerDocument(picked);
    expect(doc.recordCount).toBe(2);
    expect(doc.rows).toHaveLength(2);
    expect(doc.csv.rows).toHaveLength(2);
    expect(doc.summary.map((s) => s.value)).toEqual([2000, 400, 1600]);
  });
});

describe('customer ledger statement', () => {
  const opening = { id: 'ob', amount: 5000, effective_date: '2026-03-31', created_at: '2026-03-31T00:00:00Z' } as OpeningBalance;
  const invoices = [invoice('1', 50000, 30000), invoice('2', 7000, 0, { status: 'void' } as Partial<LedgerRow>)];
  const payments = [
    payment('p1', 10000, '2026-04-01'),
    payment('p2', 20000, '2026-04-10'),
    payment('p3', 999, '2026-04-11', { voided_at: '2026-04-12T00:00:00Z' }),
  ];

  it('keeps a running balance in date order and ignores voided records', () => {
    const entries = buildStatementEntries(opening, invoices, payments);
    expect(entries.map((e) => e.balance)).toEqual([5000, 55000, 45000, 25000]);
    expect(entries.map((e) => [e.debit, e.credit])).toEqual([[5000, 0], [50000, 0], [0, 10000], [0, 20000]]);
  });
  it('summarises purchases, payments and the balance due', () => {
    const doc = buildStatementDocument('Sharma Auto Parts', opening, invoices, payments);
    expect(doc.summary).toEqual([
      { label: 'Total amount', value: 55000 },
      { label: 'Amount paid', value: 30000 },
      { label: 'Balance', value: 25000, emphasis: true },
    ]);
    expect(doc.totals?.slice(3)).toEqual(['55,000.00', '30,000.00', '25,000.00']);
    expect(doc.recordCount).toBe(4);
    // What the client still owes goes at the top, and the file is named client + date.
    expect(doc.pending).toBe(25000);
    expect(doc.fileName).toMatch(/^Sharma Auto Parts \d{2}-\d{2}-\d{4}$/);
  });
  it('describes the period', () => {
    expect(describePeriod('2026-04-01', '2026-04-30')).toBe('01-04-2026 to 30-04-2026');
    expect(describePeriod('', '')).toBeUndefined();
  });
});

describe('CSV', () => {
  it('is Excel compatible and neutralises formulas', () => {
    const csv = toCsv({ headers: ['Client', 'Amount'], rows: [['=HYPERLINK("x")', 1250.5], ['Gupta, Sons & Co', -20]] });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Client,Amount');
    expect(lines[1].startsWith(`"'=HYPERLINK`)).toBe(true);
    expect(lines[2]).toBe('"Gupta, Sons & Co",-20');
  });
});

describe('WhatsApp', () => {
  it('normalises Indian numbers', () => {
    expect(toWhatsAppNumber('98765 43210')).toBe('919876543210');
    expect(toWhatsAppNumber('+91-98765-43210')).toBe('919876543210');
    expect(toWhatsAppNumber('09876543210')).toBe('919876543210');
    expect(toWhatsAppNumber('12345')).toBeNull();
    expect(toWhatsAppNumber(null)).toBeNull();
  });
  it('builds a chat link with the message pre-typed', () => {
    const message = buildStatementMessage({
      companyName: 'Satyam Auto Store', clientName: 'Sharma Auto Parts', documentTitle: 'CUSTOMER LEDGER',
      outstanding: 25000, recordCount: 4, recordLabel: 'entries', link: 'https://example.test/s.pdf',
    });
    expect(message).toContain('Dear Sharma Auto Parts,');
    expect(message).toContain('Balance due: ₹25,000');
    expect(message).toContain('https://example.test/s.pdf');
    const url = buildWhatsAppUrl('919876543210', message);
    expect(url.startsWith('https://wa.me/919876543210?text=Dear%20Sharma')).toBe(true);
    expect(decodeURIComponent(url.split('text=')[1])).toBe(message);
  });
});

describe('phone search detection', () => {
  it('treats digit-only text as a phone search', () => {
    expect(isPhoneSearch('98765 43210')).toBe(true);
    expect(isPhoneSearch('+91-98765')).toBe(true);
    expect(isPhoneSearch('98')).toBe(false);
    expect(isPhoneSearch('INV-0042')).toBe(false);
    expect(isPhoneSearch('Sharma 98765')).toBe(false);
  });
});

describe('shared PDF clean-up', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  it('reads the upload date from the folder name', () => {
    expect(sharedFolderDate('2026-11-01_3f2a')?.toISOString().slice(0, 10)).toBe('2026-11-01');
    expect(sharedFolderDate('0b0e4c3e-1111-2222-3333-444455556666')).toBeNull();
  });
  it('keeps files while their 7-day link can still work and only then treats them as expired', () => {
    expect(SHARE_KEEP_DAYS).toBe(8);
    expect(isOlderThan(sharedFolderDate('2026-12-04_x')!, now, SHARE_KEEP_DAYS)).toBe(true);
    expect(isOlderThan(sharedFolderDate('2026-12-06_x')!, now, SHARE_KEEP_DAYS)).toBe(false);
    expect(isOlderThan(sharedFolderDate('2026-12-13_x')!, now, SHARE_KEEP_DAYS)).toBe(false);
  });
});
