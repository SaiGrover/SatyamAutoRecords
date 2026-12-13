import { useQuery } from '@tanstack/react-query';
import { ScrollText, Search, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Money, StatusBadge } from '@/components/shared/DataDisplay';
import { Spinner } from '@/components/shared/Feedback';
import { useClientSearch } from '@/hooks/useClients';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDate } from '@/lib/date';
import { cn } from '@/lib/utils';
import { DEFAULT_LEDGER_FILTERS, listLedger } from '@/services/transactionService';
import { useOverlays } from './Overlays';

/** Top-bar search across clients (fuzzy) and invoices (number, client, description). */
export function GlobalSearch({ className }: { className?: string }) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const term = useDebounce(text.trim(), 300);
  const navigate = useNavigate();
  const { openInvoice } = useOverlays();
  const boxRef = useRef<HTMLDivElement>(null);

  const clients = useClientSearch(term, 5);
  const invoices = useQuery({
    queryKey: ['transactions', 'global-search', term],
    queryFn: () => listLedger({ ...DEFAULT_LEDGER_FILTERS, search: term }, 1, 5),
    enabled: term.length >= 2,
    staleTime: 15_000,
  });

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const close = () => {
    setOpen(false);
    setText('');
  };

  const active = open && term.length >= 2;
  const loading = clients.isFetching || invoices.isFetching;
  const clientRows = clients.data ?? [];
  const invoiceRows = invoices.data?.rows ?? [];
  const empty = !loading && clientRows.length === 0 && invoiceRows.length === 0;

  return (
    <div ref={boxRef} className={cn('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted" aria-hidden />
      <input
        type="search"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        placeholder="Search clients, invoices, mobile…"
        aria-label="Search clients and invoices"
        className="h-11 w-full rounded-lg border border-line-strong bg-surface pr-3 pl-11 text-[15px] text-ink placeholder:text-muted/80 focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none"
      />

      {active && (
        <div className="absolute top-full right-0 left-0 z-40 mt-2 max-h-[70dvh] overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-pop">
          {loading && clientRows.length === 0 && invoiceRows.length === 0 && (
            <div className="flex items-center gap-3 px-3 py-4 text-[15px] text-muted">
              <Spinner /> Searching…
            </div>
          )}
          {empty && <p className="px-3 py-4 text-[15px] text-muted">Nothing matches “{term}”.</p>}

          {clientRows.length > 0 && (
            <div>
              <p className="flex items-center gap-2 px-3 pt-2 pb-1 text-sm font-semibold text-muted">
                <Users className="size-4" aria-hidden /> Clients
              </p>
              {clientRows.map((client) => (
                <button
                  key={client.id}
                  type="button"
                  onClick={() => {
                    close();
                    navigate(`/clients/${client.id}`);
                  }}
                  className="flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2.5 text-left hover:bg-accent-soft"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium text-ink">{client.business_name}</span>
                    {(client.city || client.phone) && <span className="block truncate text-sm text-muted">{[client.city, client.phone].filter(Boolean).join(', ')}</span>}
                  </span>
                  <Money value={client.outstanding} muteZero className="text-[15px] font-medium" />
                </button>
              ))}
            </div>
          )}

          {invoiceRows.length > 0 && (
            <div className={cn(clientRows.length > 0 && 'mt-1 border-t border-line pt-1')}>
              <p className="flex items-center gap-2 px-3 pt-2 pb-1 text-sm font-semibold text-muted">
                <ScrollText className="size-4" aria-hidden /> Invoices
              </p>
              {invoiceRows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    close();
                    openInvoice(row.id);
                  }}
                  className="flex w-full items-center justify-between gap-4 rounded-lg px-3 py-2.5 text-left hover:bg-accent-soft"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium text-ink">
                      {row.invoice_number} <span className="font-normal text-muted">· {row.client_name}</span>
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {formatDate(row.transaction_date)}
                      {row.description ? `, ${row.description}` : ''}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <Money value={row.total_amount} className="text-[15px] font-medium" />
                    <StatusBadge status={row.status} />
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
