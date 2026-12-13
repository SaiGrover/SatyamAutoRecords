import { Plus, Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClientFormModal } from '@/components/clients/ClientFormModal';
import { Button } from '@/components/shared/Button';
import { ClientStatusBadge, Money, PageHeader, Pagination, Panel, TD, TH } from '@/components/shared/DataDisplay';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/shared/Feedback';
import { FilterInput, FilterSelect } from '@/components/shared/Field';
import { useClientList } from '@/hooks/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { PAGE_SIZE } from '@/lib/constants';
import { formatDate } from '@/lib/date';
import { cn } from '@/lib/utils';
import type { ClientFilter, ClientSort } from '@/services/clientService';

const FILTERS: { value: ClientFilter; label: string }[] = [
  { value: 'all', label: 'All clients' },
  { value: 'outstanding', label: 'Outstanding' },
  { value: 'paid', label: 'Fully paid' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'recent', label: 'Recently active' },
  { value: 'inactive', label: 'Inactive' },
];

const SORTS: { value: ClientSort; label: string }[] = [
  { value: 'name', label: 'Alphabetical' },
  { value: 'highest', label: 'Highest outstanding' },
  { value: 'lowest', label: 'Lowest outstanding' },
  { value: 'recent', label: 'Most recent activity' },
  { value: 'oldest_pending', label: 'Oldest pending transaction' },
];

export default function Clients() {
  const navigate = useNavigate();
  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState<ClientFilter>('all');
  const [sort, setSort] = useState<ClientSort>('name');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const search = useDebounce(searchText.trim(), 300);

  useEffect(() => setPage(1), [search, filter, sort]);

  const list = useClientList({ search, filter, sort, page, pageSize: PAGE_SIZE });
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;
  const filtered = Boolean(search) || filter !== 'all';

  return (
    <>
      <PageHeader
        icon={Users}
        title="Clients"
        subtitle="Every business you sell to, with what each one owes"
        actions={
          <Button variant="primary" size="lg" icon={Plus} className="flex-1 sm:flex-none" onClick={() => setAdding(true)}>
            Add Client
          </Button>
        }
      />

      <Panel className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden />
            <FilterInput type="search" aria-label="Search clients" placeholder="Search by name, phone or contact…" value={searchText} onChange={(e) => setSearchText(e.target.value)} className="pl-11" />
          </div>
          <FilterSelect aria-label="Filter clients" value={filter} onChange={(e) => setFilter(e.target.value as ClientFilter)} className="flex-1 sm:flex-none">
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect aria-label="Sort clients" value={filter === 'recent' ? 'recent' : sort} disabled={filter === 'recent'} onChange={(e) => setSort(e.target.value as ClientSort)} className="flex-1 sm:flex-none">
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </FilterSelect>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        {list.isLoading ? (
          <LoadingBlock label="Loading clients…" />
        ) : list.error ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={Search} title="No clients match" message="Try a different name or filter." />
          ) : (
            <EmptyState
              icon={Users}
              title="No clients yet"
              message="Add the first business you sell to. You can also add clients while recording a transaction."
              action={
                <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
                  Add Client
                </Button>
              }
            />
          )
        ) : (
          <>
            <div className={cn('hidden overflow-x-auto md:block', list.isPlaceholderData && 'opacity-60')}>
              <table className="w-full min-w-[920px] border-collapse">
                <thead className="border-b border-line bg-canvas/60">
                  <tr>
                    <th className={TH}>Client Name</th>
                    <th className={cn(TH, 'text-right')}>Total Orders</th>
                    <th className={cn(TH, 'text-right')}>Total Purchase Amount</th>
                    <th className={cn(TH, 'text-right')}>Total Paid</th>
                    <th className={cn(TH, 'text-right')}>Outstanding Balance</th>
                    <th className={TH}>Last Transaction</th>
                    <th className={TH}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((client) => (
                    <tr
                      key={client.id}
                      onClick={() => navigate(`/clients/${client.id}`)}
                      className="cursor-pointer border-b border-line last:border-b-0 hover:bg-canvas/70"
                    >
                      <td className={TD}>
                        <button type="button" className="text-left font-semibold underline-offset-4 hover:text-accent hover:underline" onClick={(e) => { e.stopPropagation(); navigate(`/clients/${client.id}`); }}>
                          {client.business_name}
                        </button>
                        <span className="block text-sm text-muted">{[client.contact_person, client.phone, client.city].filter(Boolean).join(', ') || 'No contact details'}</span>
                      </td>
                      <td className={cn(TD, 'tabular text-right')}>{client.total_orders}</td>
                      <td className={cn(TD, 'text-right')}>
                        <Money value={client.total_purchases} muteZero />
                      </td>
                      <td className={cn(TD, 'text-right')}>
                        <Money value={client.total_paid} muteZero />
                      </td>
                      <td className={cn(TD, 'text-right text-base font-semibold')}>
                        <Money value={client.outstanding} muteZero />
                      </td>
                      <td className={cn(TD, 'tabular whitespace-nowrap')}>{formatDate(client.last_transaction_date)}</td>
                      <td className={TD}>{client.is_active ? <ClientStatusBadge status={client.status} /> : <span className="text-sm text-muted">Inactive</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className={cn('divide-y divide-line md:hidden', list.isPlaceholderData && 'opacity-60')}>
              {rows.map((client) => (
                <li key={client.id}>
                  <button type="button" onClick={() => navigate(`/clients/${client.id}`)} className="flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left">
                    <span className="min-w-0">
                      <span className="block truncate text-base font-semibold text-ink">{client.business_name}</span>
                      <span className="block truncate text-sm text-muted">
                        {client.total_orders} {client.total_orders === 1 ? 'order' : 'orders'}
                        {client.last_transaction_date ? `, last ${formatDate(client.last_transaction_date)}` : ''}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <Money value={client.outstanding} muteZero className="text-base font-semibold" />
                      <ClientStatusBadge status={client.status} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            <div className="border-t border-line">
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} noun="clients" />
            </div>
          </>
        )}
      </Panel>

      <ClientFormModal open={adding} onClose={() => setAdding(false)} onSaved={(client) => navigate(`/clients/${client.id}`)} onUseExisting={(id) => navigate(`/clients/${id}`)} />
    </>
  );
}
