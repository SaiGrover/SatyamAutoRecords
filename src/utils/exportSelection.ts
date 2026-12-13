import { sumMoney } from '@/lib/currency';

/**
 * Row selection for the ledger.
 *
 * Two clearly separate modes, so "everything on this page" is never confused
 * with "everything that matches the filters":
 *   some         an explicit set of row ids (possibly gathered across pages)
 *   allFiltered  every row matching the current filters, on every page,
 *                minus any rows the owner un-ticked afterwards
 */
export type Selection =
  | { mode: 'some'; ids: ReadonlySet<string> }
  | { mode: 'allFiltered'; excluded: ReadonlySet<string> };

export const EMPTY_SELECTION: Selection = { mode: 'some', ids: new Set() };

export function isSelected(selection: Selection, id: string): boolean {
  return selection.mode === 'some' ? selection.ids.has(id) : !selection.excluded.has(id);
}

export function selectedCount(selection: Selection, totalFiltered: number): number {
  return selection.mode === 'some' ? selection.ids.size : Math.max(0, totalFiltered - selection.excluded.size);
}

export function toggleRow(selection: Selection, id: string): Selection {
  if (selection.mode === 'some') {
    const ids = new Set(selection.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    return { mode: 'some', ids };
  }
  const excluded = new Set(selection.excluded);
  if (excluded.has(id)) excluded.delete(id);
  else excluded.add(id);
  return { mode: 'allFiltered', excluded };
}

export function isPageSelected(selection: Selection, pageIds: string[]): boolean {
  return pageIds.length > 0 && pageIds.every((id) => isSelected(selection, id));
}

export function isPagePartlySelected(selection: Selection, pageIds: string[]): boolean {
  const count = pageIds.filter((id) => isSelected(selection, id)).length;
  return count > 0 && count < pageIds.length;
}

/** Ticks or un-ticks only the rows currently visible on the page. */
export function togglePage(selection: Selection, pageIds: string[]): Selection {
  const select = !isPageSelected(selection, pageIds);
  if (selection.mode === 'some') {
    const ids = new Set(selection.ids);
    for (const id of pageIds) {
      if (select) ids.add(id);
      else ids.delete(id);
    }
    return { mode: 'some', ids };
  }
  const excluded = new Set(selection.excluded);
  for (const id of pageIds) {
    if (select) excluded.delete(id);
    else excluded.add(id);
  }
  return { mode: 'allFiltered', excluded };
}

export function selectAllFiltered(): Selection {
  return { mode: 'allFiltered', excluded: new Set() };
}

/** Given every filtered row, returns exactly the selected ones. */
export function resolveSelection<T extends { id: string }>(selection: Selection, rows: T[]): T[] {
  return rows.filter((row) => isSelected(selection, row.id));
}

export interface LedgerTotals {
  count: number;
  total: number;
  paid: number;
  outstanding: number;
}

/** Totals for the export preview, computed from precisely the rows that will be exported. */
export function summarizeLedger(rows: { total_amount: number; paid_amount: number; balance: number }[]): LedgerTotals {
  return {
    count: rows.length,
    total: sumMoney(rows.map((r) => r.total_amount)),
    paid: sumMoney(rows.map((r) => r.paid_amount)),
    outstanding: sumMoney(rows.map((r) => r.balance)),
  };
}
