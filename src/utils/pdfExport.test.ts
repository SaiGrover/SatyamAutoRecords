// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { LedgerRow } from '@/types';
import { buildLedgerDocument } from './exportDocuments';
import { pdfBlob, renderPdf, type LetterheadCompany } from './pdfExport';

const company = {
  company_name: 'Satyam Auto Store',
  address: '141/1, Ganda Nala Bazar, Kashmere Gate\nDelhi-110006',
  state_name: 'Delhi', state_code: '07', gstin: '07ATFPG6805K1ZL',
  phone: null, email: null, website: null, letterhead_header: null,
  footer_text: 'Thank you for your business', authorized_signatory: 'Authorised Signatory',
} as unknown as LetterheadCompany;

const rows = (count: number): LedgerRow[] =>
  Array.from({ length: count }, (_, i) => ({
    id: String(i), client_id: 'c', client_name: `Client ${i % 7} Auto Parts`, invoice_number: `INV-${String(i + 1).padStart(4, '0')}`,
    transaction_date: '2026-04-01', due_date: '2026-05-01', description: `Part ${i + 1}`,
    total_amount: 1000 + i, paid_amount: 400, balance: 600 + i, status: 'partial', is_overdue: false, created_at: '2026-04-01T00:00:00Z',
  })) as unknown as LedgerRow[];

/** Text drawn on one page, read back from the uncompressed PDF stream. */
function pageText(doc: ReturnType<typeof renderPdf>, page: number): string {
  const internal = doc.internal as unknown as { pages: string[][] };
  return internal.pages[page].join('\n');
}

describe('PDF export', () => {
  it('prints the letterhead exactly as the company header', () => {
    const doc = renderPdf(buildLedgerDocument(rows(3)), company);
    const text = pageText(doc, 1);
    expect(doc.getNumberOfPages()).toBe(1);
    expect(text).toContain('SATYAM AUTO STORE');
    expect(text).toContain('141/1, Ganda Nala Bazar, Kashmere Gate');
    expect(text).toContain('Delhi-110006');
    // Label and value are separate, column-aligned strings, as on the printed letterhead.
    for (const piece of ['(GSTIN/UIN)', '(: 07ATFPG6805K1ZL)', '(State Name)', '(: Delhi, Code : 07)']) expect(text).toContain(piece);
    expect(text).toContain('TRANSACTION STATEMENT');
    expect(text).toContain('Page 1 of 1');
  });

  it('paginates long reports, repeats the table header and numbers every page', () => {
    const document = buildLedgerDocument(rows(180));
    const doc = renderPdf(document, company);
    const pages = doc.getNumberOfPages();
    expect(pages).toBeGreaterThan(3);
    for (let p = 1; p <= pages; p += 1) {
      const text = pageText(doc, p);
      expect(text).toContain(`Page ${p} of ${pages}`);
      expect(text).toContain('Description');
    }
    // Every record is present exactly once, first and last included.
    const everything = Array.from({ length: pages }, (_, i) => pageText(doc, i + 1)).join('\n');
    expect(everything.split('(Part 1)').length - 1).toBe(1);
    expect(everything.split('(Part 180)').length - 1).toBe(1);
    expect(pageText(doc, pages)).toContain('Authorised Signatory');
    expect(document.recordCount).toBe(180);
  });

  it('prints the pending payment at the top when the export is for one client', () => {
    const document = buildLedgerDocument(rows(3), { clientName: 'Sharma Auto Parts' });
    document.pending = 11701;
    const text = pageText(renderPdf(document, company), 1);
    expect(text).toContain('(Payment pending: Rs. 11,701.00)');
    expect(text).not.toContain('Invoice');
  });

  it('produces a real PDF file', async () => {
    const blob = pdfBlob(renderPdf(buildLedgerDocument(rows(2)), company));
    expect(blob.type).toBe('application/pdf');
    expect(new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });
});
