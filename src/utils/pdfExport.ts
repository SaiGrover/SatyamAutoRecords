import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatAmount } from '@/lib/currency';
import { downloadBlob } from './csvExport';
import { formatDate, todayISO } from '@/lib/date';
import type { CompanySettings } from '@/types';
import type { ExportDocument } from './exportDocuments';

/**
 * PDF generation, entirely in the browser.
 *
 * Currency note: jsPDF's built-in fonts have no ₹ glyph, so amounts in the PDF
 * are written with Indian digit grouping and the label "Rs." (1,25,000.00).
 */

const INK: [number, number, number] = [32, 35, 32];
const MUTED: [number, number, number] = [110, 116, 111];
const ACCENT: [number, number, number] = [53, 78, 67];
const RULE: [number, number, number] = [214, 218, 212];
const TINT: [number, number, number] = [243, 245, 241];
const MARGIN = 14;

export type LetterheadCompany = Pick<
  CompanySettings,
  | 'company_name' | 'address' | 'state_name' | 'state_code' | 'phone' | 'email' | 'gstin' | 'website'
  | 'letterhead_header' | 'footer_text' | 'authorized_signatory'
>;

function imageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  return dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
}

/** Draws the company letterhead and returns the y position below it. */
function drawLetterhead(doc: jsPDF, company: LetterheadCompany, logo: string | null): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  let textX = MARGIN;
  const top = 14;

  if (logo) {
    try {
      const props = doc.getImageProperties(logo);
      const height = 20;
      const width = Math.min(34, (props.width / props.height) * height);
      doc.addImage(logo, imageFormat(logo), MARGIN, top - 1, width, height);
      textX = MARGIN + width + 5;
    } catch {
      // An unreadable logo must never block a statement; the letterhead is drawn without it.
    }
  }

  let y = top + 4;
  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(company.company_name.toUpperCase(), textX, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  if (company.letterhead_header) {
    y += 4.8;
    doc.setTextColor(...MUTED);
    doc.text(company.letterhead_header, textX, y);
    doc.setTextColor(...INK);
  }
  for (const line of (company.address ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    y += 4.6;
    doc.text(line, textX, y);
  }

  const labelled: [string, string][] = [];
  if (company.gstin) labelled.push(['GSTIN/UIN', company.gstin]);
  if (company.state_name) labelled.push(['State Name', company.state_code ? `${company.state_name}, Code : ${company.state_code}` : company.state_name]);
  for (const [label, value] of labelled) {
    y += 4.6;
    doc.text(label, textX, y);
    doc.text(`: ${value}`, textX + 24, y);
  }

  // Contact details sit on the right so the left block matches the printed letterhead.
  const contact = [company.phone && `Phone: ${company.phone}`, company.email, company.website].filter(Boolean) as string[];
  let contactY = top + 4;
  doc.setTextColor(...MUTED);
  for (const line of contact) {
    doc.text(line, pageWidth - MARGIN, contactY, { align: 'right' });
    contactY += 4.6;
  }

  y = Math.max(y, contactY - 4.6, top + 20) + 5;
  doc.setDrawColor(...ACCENT);
  doc.setLineWidth(0.6);
  doc.line(MARGIN, y, pageWidth - MARGIN, y);
  return y;
}

function drawTitleBlock(doc: jsPDF, document: ExportDocument, startY: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = startY + 8;

  doc.setTextColor(...INK);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text(document.title, pageWidth / 2, y, { align: 'center' });

  // The one figure the client needs first: what is still to be paid.
  if (document.pending !== undefined) {
    y += 7;
    doc.setFontSize(12);
    doc.text(document.pending > 0 ? `Payment pending: Rs. ${formatAmount(document.pending)}` : 'No payment pending', pageWidth / 2, y, { align: 'center' });
  }

  y += 8;
  doc.setFontSize(9.5);
  const left: [string, string][] = [];
  if (document.clientName) left.push(['Client', document.clientName]);
  if (document.period) left.push(['Period', document.period]);
  left.push(['Generated on', formatDate(todayISO())]);

  const summaryX = pageWidth - MARGIN - 78;
  const blockTop = y - 4.5;
  const lineHeight = 5.2;

  let leftY = y;
  for (const [label, value] of left) {
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTED);
    doc.text(label, MARGIN, leftY);
    doc.setTextColor(...INK);
    doc.setFont('helvetica', label === 'Client' ? 'bold' : 'normal');
    const wrapped = doc.splitTextToSize(value, summaryX - MARGIN - 32) as string[];
    doc.text(wrapped, MARGIN + 26, leftY);
    leftY += lineHeight * wrapped.length;
  }

  // Financial summary box.
  const boxHeight = document.summary.length * lineHeight + 5;
  doc.setFillColor(...TINT);
  doc.roundedRect(summaryX, blockTop, 78, boxHeight, 1.2, 1.2, 'F');
  let sumY = y + 1;
  for (const item of document.summary) {
    doc.setFont('helvetica', item.emphasis ? 'bold' : 'normal');
    doc.setTextColor(...(item.emphasis ? INK : MUTED));
    doc.text(item.label, summaryX + 3, sumY);
    doc.setTextColor(...INK);
    doc.text(`Rs. ${formatAmount(item.value)}`, summaryX + 75, sumY, { align: 'right' });
    sumY += lineHeight;
  }

  return Math.max(leftY, blockTop + boxHeight + 4) + 2;
}

function drawSignature(doc: jsPDF, company: LetterheadCompany, tableEndY: number) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const needed = 34;
  let y = tableEndY + 12;
  if (y + needed > pageHeight - 18) {
    doc.addPage();
    y = 24;
  }
  const right = pageWidth - MARGIN;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...INK);
  doc.text(`For ${company.company_name.toUpperCase()}`, right, y, { align: 'right' });
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.3);
  doc.line(right - 58, y + 20, right, y + 20);
  doc.setTextColor(...MUTED);
  doc.text(company.authorized_signatory ? `${company.authorized_signatory}, Authorised Signatory` : 'Authorised Signatory', right, y + 25, { align: 'right' });
}

function drawFooters(doc: jsPDF, company: LetterheadCompany) {
  const pages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(MARGIN, pageHeight - 12, pageWidth - MARGIN, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...MUTED);
    const footer = company.footer_text?.trim() || 'This is a computer-generated statement.';
    doc.text(doc.splitTextToSize(footer, pageWidth - MARGIN * 2 - 30)[0] as string, MARGIN, pageHeight - 7.5);
    doc.text(`Page ${page} of ${pages}`, pageWidth - MARGIN, pageHeight - 7.5, { align: 'right' });
  }
}

/** Renders an export document on the company letterhead. */
export function renderPdf(document: ExportDocument, company: LetterheadCompany, logo: string | null = null): jsPDF {
  const doc = new jsPDF({ orientation: document.orientation, unit: 'mm', format: 'a4' });
  doc.setProperties({ title: document.fileName, author: company.company_name, creator: company.company_name });

  const pageWidth = doc.internal.pageSize.getWidth();
  const usable = pageWidth - MARGIN * 2;
  const totalWeight = document.columns.reduce((sum, c) => sum + (c.weight ?? 1), 0);

  const headerEnd = drawLetterhead(doc, company, logo);
  const tableStart = drawTitleBlock(doc, document, headerEnd);

  autoTable(doc, {
    startY: tableStart,
    margin: { left: MARGIN, right: MARGIN, top: 16, bottom: 18 },
    head: [document.columns.map((c) => c.header)],
    body: document.rows.length ? document.rows : [[{ content: 'No records', colSpan: document.columns.length, styles: { halign: 'center', textColor: MUTED } }]],
    foot: document.totals && document.rows.length ? [document.totals] : undefined,
    showHead: 'everyPage', // table headers repeat on every page
    showFoot: 'lastPage', // grand totals once, at the end
    rowPageBreak: 'avoid', // never split one record across two pages
    theme: 'plain',
    styles: { font: 'helvetica', fontSize: 8.8, cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }, textColor: INK, lineColor: RULE, lineWidth: { bottom: 0.15 }, overflow: 'linebreak' },
    headStyles: { fillColor: ACCENT, textColor: [255, 255, 255], fontStyle: 'bold', lineWidth: 0 },
    footStyles: { fillColor: TINT, textColor: INK, fontStyle: 'bold', lineWidth: { top: 0.4 }, lineColor: ACCENT },
    alternateRowStyles: { fillColor: [250, 251, 249] },
    columnStyles: Object.fromEntries(
      document.columns.map((c, index) => [index, { halign: c.align ?? 'left', cellWidth: (usable * (c.weight ?? 1)) / totalWeight }]),
    ),
    didParseCell: (data) => {
      // Header and totals cells follow the alignment of their column.
      if (data.section !== 'body') data.cell.styles.halign = document.columns[data.column.index]?.align ?? 'left';
    },
  });

  const tableEnd = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? tableStart;
  drawSignature(doc, company, tableEnd);
  drawFooters(doc, company);
  return doc;
}

export function pdfBlob(doc: jsPDF): Blob {
  return doc.output('blob');
}

/** Saves the PDF under the given name (client name and date), never a browser-generated one. */
export function downloadPdf(doc: jsPDF, fileName: string) {
  downloadBlob(pdfBlob(doc), fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}

/**
 * Opens the browser's print dialog for the PDF from a hidden frame in this page,
 * so no extra tab with a random address is opened.
 */
export function printPdf(doc: jsPDF): boolean {
  doc.autoPrint();
  const url = URL.createObjectURL(pdfBlob(doc));
  const frame = window.document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank');
    }
  };
  window.document.body.appendChild(frame);
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 10 * 60_000);
  return true;
}
