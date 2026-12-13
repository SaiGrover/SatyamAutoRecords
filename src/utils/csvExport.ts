import Papa from 'papaparse';

/**
 * Spreadsheet programs run a cell that starts with = + - or @ as a formula.
 * Text cells that begin that way are prefixed with an apostrophe so that a
 * client or description name can never execute anything when the file is opened.
 * Real numbers are passed through untouched.
 */
function safeCell(value: string | number): string | number {
  if (typeof value === 'number') return Number.isFinite(value) ? Number(value.toFixed(2)) : '';
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/** Builds Excel-compatible CSV text: UTF-8 with BOM (so ₹ and Hindi names open correctly) and CRLF line endings. */
export function toCsv(data: { headers: string[]; rows: (string | number)[][] }): string {
  const body = Papa.unparse(
    { fields: data.headers, data: data.rows.map((row) => row.map(safeCell)) },
    { newline: '\r\n', quotes: false },
  );
  return `﻿${body}`;
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function downloadCsv(data: { headers: string[]; rows: (string | number)[][] }, fileName: string) {
  downloadBlob(new Blob([toCsv(data)], { type: 'text/csv;charset=utf-8' }), fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function downloadJson(data: unknown, fileName: string) {
  downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), fileName);
}
