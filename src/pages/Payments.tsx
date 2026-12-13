import { Download, Plus, Search, Wallet, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useOverlays } from '@/components/layout/Overlays';
import { Button } from '@/components/shared/Button';
import { Money, PageHeader, Pagination, Panel, TD, TH } from '@/components/shared/DataDisplay';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/shared/Feedback';
import { FilterInput, FilterSelect } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';
import { useClientNames } from '@/hooks/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { usePaymentList } from '@/hooks/usePayments';
import { PAGE_SIZE, PAYMENT_METHODS, paymentMethodLabel } from '@/lib/constants';
import { formatDate } from '@/lib/date';
import { cn, errorMessage } from '@/lib/utils';
import { getShareTarget } from '@/services/clientService';
import { DEFAULT_PAYMENT_FILTERS, fetchAllPayments, type PaymentFilters } from '@/services/paymentService';
import { buildPaymentsDocument, describePeriod } from '@/utils/exportDocuments';

export default function Payments() {
  const toast = useToast();
  const { openReceipt, openRecordPayment, openExport } = useOverlays();
  const clientNames = useClientNames();

  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState<PaymentFilters>(DEFAULT_PAYMENT_FILTERS);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  const search = useDebounce(searchText.trim(), 300);
  const active = useMemo(() => ({ ...filters, search }), [filters, search]);
  useEffect(() => setPage(1), [active]);

  const list = usePaymentList(active, page, PAGE_SIZE);
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const filtersActive = Boolean(search || filters.clientId || filters.method || filters.from || filters.to || filters.includeVoid);
  const update = (patch: Partial<PaymentFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const clear = () => {
    setSearchText('');
    setFilters(DEFAULT_PAYMENT_FILTERS);
  };

  const exportPayments = async () => {
    setExporting(true);
    try {
      const all = await fetchAllPayments(active);
      const clientName = active.clientId ? clientNames.data?.find((c) => c.id === active.clientId)?.business_name : undefined;
      const document = buildPaymentsDocument(all, { clientName, period: describePeriod(active.from, active.to) });
      const target = active.clientId ? await getShareTarget(active.clientId) : null;
      if (target) document.pending = target.outstanding;
      openExport({ document, share: target ?? undefined });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        icon={Wallet}
        title="Payments"
        subtitle="Every payment received and what it was applied to"
        actions={
          <Button variant="primary" size="lg" icon={Plus} className="flex-1 sm:flex-none" onClick={() => openRecordPayment()}>
            Record Payment
          </Button>
        }
      />

      <Panel className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <FilterInput type="search" aria-label="Search payments" placeholder="Search by client, mobile, reference…" value={searchText} onChange={(e) => setSearchText(e.target.value)} className="pl-11" />
          </div>
          <FilterSelect aria-label="Filter by client" value={filters.clientId} onChange={(e) => update({ clientId: e.target.value })} className="max-w-56 flex-1 sm:flex-none">
            <option value="">All clients</option>
            {(clientNames.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.business_name}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect aria-label="Filter by payment method" value={filters.method} onChange={(e) => update({ method: e.target.value })} className="flex-1 sm:flex-none">
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </FilterSelect>
          <div className="grid w-full min-w-0 grid-cols-2 items-center gap-2 sm:flex sm:w-auto">
            <FilterInput type="date" aria-label="From date" title="From date" value={filters.from} max={filters.to || undefined} onChange={(e) => update({ from: e.target.value })} className="min-w-0 px-2 sm:w-40 sm:px-3" />
            <span className="hidden text-sm text-muted sm:inline">to</span>
            <FilterInput type="date" aria-label="To date" title="To date" value={filters.to} min={filters.from || undefined} onChange={(e) => update({ to: e.target.value })} className="min-w-0 px-2 sm:w-40 sm:px-3" />
          </div>
          <label className="flex h-11 items-center gap-2 text-[15px] text-ink">
            <input type="checkbox" className="size-[18px] rounded accent-accent" checked={filters.includeVoid} onChange={(e) => update({ includeVoid: e.target.checked })} />
            Show voided
          </label>
          {filtersActive && (
            <Button variant="ghost" icon={X} onClick={clear}>
              Clear
            </Button>
          )}
          <div className="ml-auto">
            <Button icon={Download} loading={exporting} disabled={total === 0} onClick={() => void exportPayments()}>
              Export {filtersActive ? 'filtered' : 'all'}
            </Button>
          </div>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        {list.isLoading ? (
          <LoadingBlock label="Loading payments…" />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          filtersActive ? (
            <EmptyState icon={Search} title="No payments match these filters" action={<Button onClick={clear}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={Wallet}
              title="No payments recorded yet"
              message="When a client pays, record it here and it is applied to what they owe, oldest first."
              action={
                <Button variant="primary" icon={Plus} onClick={() => openRecordPayment()}>
                  Record Payment
                </Button>
              }
            />
          )
        ) : (
          <>
            <div className={cn('hidden overflow-x-auto md:block', list.isPlaceholderData && 'opacity-60')}>
              <table className="w-full min-w-[860px] border-collapse">
                <thead className="border-b border-line bg-canvas/60">
                  <tr>
                    <th className={TH}>Payment Date</th>
                    <th className={TH}>Client</th>
                    <th className={TH}>Applied To</th>
                    <th className={TH}>Method</th>
                    <th className={TH}>Reference No.</th>
                    <th className={cn(TH, 'text-right')}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.id} onClick={() => openReceipt(p.id)} className={cn('cursor-pointer border-b border-line last:border-b-0 hover:bg-canvas/70', p.voided_at && 'text-muted')}>
                      <td className={cn(TD, 'tabular whitespace-nowrap')}>{formatDate(p.payment_date)}</td>
                      <td className={TD}>
                        <Link to={`/clients/${p.client_id}`} onClick={(e) => e.stopPropagation()} className="font-medium underline-offset-4 hover:text-accent hover:underline">
                          {p.client_name}
                        </Link>
                      </td>
                      <td className={cn(TD, 'max-w-72 truncate')} title={p.allocated_to ?? ''}>
                        {p.allocated_to ?? '—'}
                        {p.allocation_count > 1 && <span className="ml-2 text-sm text-muted">({p.allocation_count} entries)</span>}
                      </td>
                      <td className={TD}>{paymentMethodLabel(p.payment_method)}</td>
                      <td className={cn(TD, 'text-muted')}>{p.reference_number || '—'}</td>
                      <td className={cn(TD, 'text-right text-base font-semibold')}>
                        {p.voided_at && <span className="mr-2 rounded-md bg-canvas px-2 py-0.5 text-[13px] font-medium">Void</span>}
                        <Money value={p.amount} className={p.voided_at ? 'line-through' : ''} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className={cn('divide-y divide-line md:hidden', list.isPlaceholderData && 'opacity-60')}>
              {rows.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => openReceipt(p.id)} className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left">
                    <span className="min-w-0">
                      <span className="block truncate text-base font-semibold text-ink">{p.client_name}</span>
                      <span className="block truncate text-sm text-muted">
                        {formatDate(p.payment_date)}, {paymentMethodLabel(p.payment_method)}
                      </span>
                      <span className="block truncate text-sm text-muted">Applied to {p.allocated_to ?? '—'}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <Money value={p.amount} className={cn('block text-base font-semibold', p.voided_at ? 'text-muted line-through' : 'text-success')} />
                      {p.voided_at && <span className="text-sm text-muted">Void</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            <div className="border-t border-line">
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} noun="payments" />
            </div>
          </>
        )}
      </Panel>
    </>
  );
}
