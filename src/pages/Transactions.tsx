import { ArrowDown, ArrowUp, ChevronDown, Download, Eye, Plus, ScrollText, Search, Wallet, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOverlays } from '@/components/layout/Overlays';
import { Button, IconButton } from '@/components/shared/Button';
import { Money, PageHeader, Pagination, Panel, StatusBadge, TD, TH } from '@/components/shared/DataDisplay';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/shared/Feedback';
import { FilterInput, FilterSelect } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';
import { useClientNames } from '@/hooks/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { useLedger } from '@/hooks/useTransactions';
import { PAGE_SIZE } from '@/lib/constants';
import { formatDate, todayISO } from '@/lib/date';
import { cn, errorMessage } from '@/lib/utils';
import { getShareTarget } from '@/services/clientService';
import {
  DEFAULT_LEDGER_FILTERS, fetchAllLedger, fetchLedgerByIds,
  type LedgerFilters, type LedgerSortColumn, type LedgerStatusFilter,
} from '@/services/transactionService';
import type { LedgerRow } from '@/types';
import { buildLedgerDocument, describePeriod } from '@/utils/exportDocuments';
import {
  EMPTY_SELECTION, isPagePartlySelected, isPageSelected, isSelected, resolveSelection, selectAllFiltered,
  selectedCount, togglePage, toggleRow, type Selection,
} from '@/utils/exportSelection';

type ExportScope = 'selected' | 'filtered' | 'all' | 'outstanding';

const STATUS_OPTIONS: { value: LedgerStatusFilter; label: string }[] = [
  { value: 'all', label: 'All status' },
  { value: 'paid', label: 'Paid' },
  { value: 'partial', label: 'Partially paid' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'outstanding', label: 'Any balance due' },
  { value: 'void', label: 'Void' },
];

const COLUMNS: { key: LedgerSortColumn | null; label: string; align?: 'right' }[] = [
  { key: 'transaction_date', label: 'Date' },
  { key: 'client_name', label: 'Client Name' },
  { key: 'invoice_number', label: 'Invoice No.' },
  { key: null, label: 'Description' },
  { key: 'total_amount', label: 'Total Amount', align: 'right' },
  { key: 'paid_amount', label: 'Paid', align: 'right' },
  { key: 'balance', label: 'Balance', align: 'right' },
  { key: null, label: 'Status' },
];

function ExportMenu({ onExport, selected, filtered, busy }: { onExport: (scope: ExportScope) => void; selected: number; filtered: number; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const options: { scope: ExportScope; label: string; detail: string; disabled?: boolean }[] = [
    { scope: 'selected', label: 'Export selected', detail: selected > 0 ? `${selected} ticked` : 'Tick rows first', disabled: selected === 0 },
    { scope: 'filtered', label: 'Export filtered', detail: `${filtered} matching the filters`, disabled: filtered === 0 },
    { scope: 'all', label: 'Export all', detail: 'Every transaction' },
    { scope: 'outstanding', label: 'Export outstanding only', detail: 'Invoices with a balance due' },
  ];

  return (
    <div ref={ref} className="relative">
      <Button icon={Download} loading={busy} onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
        Export <ChevronDown className="size-4" aria-hidden />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-line bg-surface p-2 shadow-pop">
          {options.map((option) => (
            <button
              key={option.scope}
              role="menuitem"
              type="button"
              disabled={option.disabled}
              onClick={() => {
                setOpen(false);
                onExport(option.scope);
              }}
              className="flex w-full flex-col rounded-lg px-3 py-2.5 text-left hover:bg-accent-soft disabled:opacity-45 disabled:hover:bg-transparent"
            >
              <span className="text-[15px] font-medium text-ink">{option.label}</span>
              <span className="text-sm text-muted">{option.detail}</span>
            </button>
          ))}
          <p className="border-t border-line px-3 pt-2.5 pb-1 text-sm text-muted">You will see the totals before the PDF or CSV is created.</p>
        </div>
      )}
    </div>
  );
}

export default function Transactions() {
  const toast = useToast();
  const { openInvoice, openRecordPayment, openExport } = useOverlays();
  const clientNames = useClientNames();

  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState<LedgerFilters>(DEFAULT_LEDGER_FILTERS);
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  const [exporting, setExporting] = useState(false);

  const debouncedSearch = useDebounce(searchText.trim(), 300);
  const activeFilters = useMemo(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);

  // A selection only makes sense for the filters it was made under.
  const filterKey = JSON.stringify({ ...activeFilters, sort: undefined, ascending: undefined });
  useEffect(() => {
    setPage(1);
    setSelection(EMPTY_SELECTION);
  }, [filterKey]);

  const ledger = useLedger(activeFilters, page, PAGE_SIZE);
  const rows = ledger.data?.rows ?? [];
  const total = ledger.data?.total ?? 0;
  const pageIds = rows.map((r) => r.id);
  const count = selectedCount(selection, total);
  const pageFullySelected = isPageSelected(selection, pageIds);

  const filtersActive = Boolean(debouncedSearch || filters.clientId || filters.status !== 'all' || filters.from || filters.to);
  const update = (patch: Partial<LedgerFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const clearFilters = () => {
    setSearchText('');
    setFilters(DEFAULT_LEDGER_FILTERS);
  };

  const sortBy = (column: LedgerSortColumn) =>
    setFilters((f) => (f.sort === column ? { ...f, ascending: !f.ascending } : { ...f, sort: column, ascending: column === 'client_name' || column === 'invoice_number' }));

  const runExport = async (scope: ExportScope) => {
    setExporting(true);
    try {
      let exportRows: LedgerRow[];
      let period: string | undefined;
      let fileLabel = 'transactions';

      if (scope === 'selected') {
        // Only what is ticked: an explicit id list, or everything filtered minus the un-ticked rows.
        exportRows = selection.mode === 'some' ? await fetchLedgerByIds([...selection.ids]) : resolveSelection(selection, await fetchAllLedger(activeFilters));
        fileLabel = 'selected-transactions';
      } else if (scope === 'filtered') {
        exportRows = await fetchAllLedger(activeFilters);
        period = describePeriod(activeFilters.from, activeFilters.to);
        fileLabel = 'filtered-transactions';
      } else if (scope === 'outstanding') {
        exportRows = await fetchAllLedger({ ...DEFAULT_LEDGER_FILTERS, status: 'outstanding', sort: 'transaction_date', ascending: true });
        fileLabel = 'outstanding-invoices';
      } else {
        exportRows = await fetchAllLedger(DEFAULT_LEDGER_FILTERS);
        fileLabel = 'all-transactions';
      }

      const clientIds = new Set(exportRows.map((r) => r.client_id));
      const singleClient = clientIds.size === 1 ? exportRows[0] : null;
      const document = buildLedgerDocument(exportRows, {
        title: scope === 'outstanding' ? 'OUTSTANDING REPORT' : 'TRANSACTION STATEMENT',
        clientName: singleClient?.client_name,
        period: period ?? (scope === 'outstanding' ? `As on ${formatDate(todayISO())}` : undefined),
        fileLabel: singleClient ? `${singleClient.client_name}-${fileLabel}` : fileLabel,
      });

      const target = singleClient ? await getShareTarget(singleClient.client_id) : null;
      openExport({
        document,
        share: target
          ? { ...target, outstanding: document.summary.find((s) => s.emphasis)?.value ?? null, outstandingLabel: 'Outstanding on these records' }
          : undefined,
      });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={ScrollText}
        title="Transactions Ledger"
        subtitle="View and manage all transactions"
        actions={
          <Link
            to="/transactions/new"
            className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-5 text-base font-medium text-white transition-colors hover:bg-accent-hover sm:flex-none"
          >
            <Plus className="size-5" aria-hidden /> Add Transaction
          </Link>
        }
      />

      <Panel className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <FilterInput
              type="search"
              aria-label="Search transactions"
              placeholder="Search by client, invoice, mobile…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="pl-11"
            />
          </div>
          <FilterSelect aria-label="Filter by client" value={filters.clientId} onChange={(e) => update({ clientId: e.target.value })} className="max-w-56 flex-1 sm:flex-none">
            <option value="">All clients</option>
            {(clientNames.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.business_name}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect aria-label="Filter by payment status" value={filters.status} onChange={(e) => update({ status: e.target.value as LedgerStatusFilter })} className="flex-1 sm:flex-none">
            {STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </FilterSelect>
          <div className="flex flex-1 items-center gap-2 sm:flex-none">
            <FilterInput type="date" aria-label="From date" title="From date" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ from: e.target.value })} className="min-w-0 flex-1 sm:w-40" />
            <span className="text-sm text-muted">to</span>
            <FilterInput type="date" aria-label="To date" title="To date" value={filters.to} min={filters.from || undefined} onChange={(e) => update({ to: e.target.value })} className="min-w-0 flex-1 sm:w-40" />
          </div>
          {filtersActive && (
            <Button variant="ghost" icon={X} onClick={clearFilters}>
              Clear
            </Button>
          )}
          <div className="ml-auto">
            <ExportMenu onExport={(scope) => void runExport(scope)} selected={count} filtered={total} busy={exporting} />
          </div>
        </div>
      </Panel>

      {count > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3" role="status">
          <p className="text-[15px] text-ink">
            {selection.mode === 'allFiltered' ? (
              <>
                <span className="font-semibold">All {count} transactions</span> that match the filters are selected, across every page.
              </>
            ) : (
              <>
                <span className="tabular font-semibold">{count}</span> {count === 1 ? 'transaction' : 'transactions'} selected
                {pageFullySelected && total > rows.length ? ' (this page only).' : '.'}
              </>
            )}
          </p>
          {selection.mode === 'some' && pageFullySelected && total > rows.length && (
            <button type="button" onClick={() => setSelection(selectAllFiltered())} className="text-[15px] font-semibold text-accent underline underline-offset-4">
              Select all {total} that match the filters
            </button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button size="sm" onClick={() => setSelection(EMPTY_SELECTION)}>
              Clear selection
            </Button>
            <Button size="sm" variant="primary" icon={Download} loading={exporting} onClick={() => void runExport('selected')}>
              Export selected
            </Button>
          </div>
        </div>
      )}

      <Panel className="overflow-hidden">
        {ledger.isLoading ? (
          <LoadingBlock label="Loading transactions…" />
        ) : ledger.error ? (
          <ErrorState error={ledger.error} onRetry={() => void ledger.refetch()} />
        ) : rows.length === 0 ? (
          filtersActive ? (
            <EmptyState icon={Search} title="No transactions match these filters" message="Try a different search, status or date range." action={<Button onClick={clearFilters}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={ScrollText}
              title="No transactions yet"
              message="Record the first order to start the ledger."
              action={
                <Link to="/transactions/new" className="inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-4 text-[15px] font-medium text-white hover:bg-accent-hover">
                  <Plus className="size-5" aria-hidden /> Add Transaction
                </Link>
              }
            />
          )
        ) : (
          <>
            {/* Desktop and tablet: full table */}
            <div className={cn('hidden overflow-x-auto md:block', ledger.isPlaceholderData && 'opacity-60')}>
              <table className="w-full min-w-[980px] border-collapse">
                <thead className="border-b border-line bg-canvas/60">
                  <tr>
                    <th className="w-12 px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select every transaction on this page"
                        className="size-[18px] rounded accent-accent"
                        checked={pageFullySelected}
                        ref={(el) => {
                          if (el) el.indeterminate = isPagePartlySelected(selection, pageIds);
                        }}
                        onChange={() => setSelection((s) => togglePage(s, pageIds))}
                      />
                    </th>
                    {COLUMNS.map((column) => (
                      <th key={column.label} className={cn(TH, column.align === 'right' && 'text-right')} aria-sort={column.key && filters.sort === column.key ? (filters.ascending ? 'ascending' : 'descending') : undefined}>
                        {column.key ? (
                          <button type="button" onClick={() => sortBy(column.key!)} className={cn('inline-flex items-center gap-1 hover:text-accent', column.align === 'right' && 'flex-row-reverse')}>
                            {column.label}
                            {filters.sort === column.key && (filters.ascending ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />)}
                          </button>
                        ) : (
                          column.label
                        )}
                      </th>
                    ))}
                    <th className={cn(TH, 'text-right')}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const checked = isSelected(selection, row.id);
                    return (
                      <tr key={row.id} className={cn('border-b border-line last:border-b-0 hover:bg-canvas/70', checked && 'bg-accent-soft/60', row.status === 'void' && 'text-muted')}>
                        <td className="px-4 py-3.5">
                          <input type="checkbox" aria-label={`Select invoice ${row.invoice_number}`} className="size-[18px] rounded accent-accent" checked={checked} onChange={() => setSelection((s) => toggleRow(s, row.id))} />
                        </td>
                        <td className={cn(TD, 'tabular whitespace-nowrap')}>{formatDate(row.transaction_date)}</td>
                        <td className={TD}>
                          <Link to={`/clients/${row.client_id}`} className="font-medium underline-offset-4 hover:text-accent hover:underline">
                            {row.client_name}
                          </Link>
                        </td>
                        <td className={cn(TD, 'whitespace-nowrap')}>
                          <button type="button" onClick={() => openInvoice(row.id)} className="font-medium underline-offset-4 hover:text-accent hover:underline">
                            {row.invoice_number}
                          </button>
                        </td>
                        <td className={cn(TD, 'max-w-60 truncate text-muted')} title={row.description ?? ''}>
                          {row.description || '—'}
                        </td>
                        <td className={cn(TD, 'text-right font-medium')}>
                          <Money value={row.total_amount} />
                        </td>
                        <td className={cn(TD, 'text-right')}>
                          <Money value={row.paid_amount} muteZero />
                        </td>
                        <td className={cn(TD, 'text-right font-semibold')}>
                          <Money value={row.balance} muteZero />
                        </td>
                        <td className={TD}>
                          <StatusBadge status={row.status} overdue={row.is_overdue} />
                        </td>
                        <td className="px-2 py-2 text-right whitespace-nowrap">
                          {row.balance > 0 && (
                            <IconButton icon={Wallet} label={`Record payment for ${row.invoice_number}`} onClick={() => openRecordPayment({ clientId: row.client_id, clientName: row.client_name, transactionId: row.id })} />
                          )}
                          <IconButton icon={Eye} label={`View invoice ${row.invoice_number}`} onClick={() => openInvoice(row.id)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Phone: compact rows */}
            <ul className={cn('divide-y divide-line md:hidden', ledger.isPlaceholderData && 'opacity-60')}>
              <li className="flex items-center gap-3 bg-canvas/60 px-4 py-2.5">
                <input
                  type="checkbox"
                  aria-label="Select every transaction on this page"
                  className="size-5 rounded accent-accent"
                  checked={pageFullySelected}
                  onChange={() => setSelection((s) => togglePage(s, pageIds))}
                />
                <span className="text-sm font-medium text-muted">Select this page</span>
              </li>
              {rows.map((row) => (
                <li key={row.id} className={cn('flex items-start gap-3 px-4 py-3.5', isSelected(selection, row.id) && 'bg-accent-soft/60')}>
                  <input type="checkbox" aria-label={`Select invoice ${row.invoice_number}`} className="mt-1 size-5 shrink-0 rounded accent-accent" checked={isSelected(selection, row.id)} onChange={() => setSelection((s) => toggleRow(s, row.id))} />
                  <button type="button" onClick={() => openInvoice(row.id)} className="min-w-0 flex-1 text-left">
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-base font-semibold text-ink">{row.client_name}</span>
                        <span className="block text-sm text-muted">
                          {formatDate(row.transaction_date)}, {row.invoice_number}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <Money value={row.total_amount} className="block text-base font-semibold" />
                        {row.balance > 0 && row.balance !== row.total_amount && (
                          <span className="block text-sm text-muted">
                            Due <Money value={row.balance} />
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="mt-2 flex items-center justify-between gap-3">
                      <span className="truncate text-sm text-muted">{row.description || ''}</span>
                      <StatusBadge status={row.status} overdue={row.is_overdue} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            <div className="border-t border-line">
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
            </div>
          </>
        )}
      </Panel>
    </>
  );
}
