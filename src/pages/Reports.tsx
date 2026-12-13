import { useQuery } from '@tanstack/react-query';
import { sumMoney } from '@/lib/currency';
import { Download, FileDown, type LucideIcon, ScrollText, Users, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ClientPicker, type PickedClient } from '@/components/clients/ClientPicker';
import { useOverlays } from '@/components/layout/Overlays';
import { Button } from '@/components/shared/Button';
import { Money, PageHeader, Panel, TD, TH } from '@/components/shared/DataDisplay';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/shared/Feedback';
import { FilterInput, FilterSelect } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';
import { formatDate, todayISO } from '@/lib/date';
import { cn, errorMessage } from '@/lib/utils';
import { getOpeningBalance, getShareTarget } from '@/services/clientService';
import { DEFAULT_PAYMENT_FILTERS, fetchAllPayments } from '@/services/paymentService';
import { getOutstandingReport } from '@/services/reportService';
import { DEFAULT_LEDGER_FILTERS, fetchAllLedger } from '@/services/transactionService';
import { buildLedgerDocument, buildOutstandingDocument, buildPaymentsDocument, buildStatementDocument, describePeriod } from '@/utils/exportDocuments';

type ExportKind = 'all' | 'outstanding' | 'payments' | 'client';

function ExportRow({ icon: Icon, title, detail, children }: { icon: LucideIcon; title: string; detail: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div className="flex min-w-0 items-start gap-3.5">
        <Icon className="mt-0.5 size-6 shrink-0 text-accent" strokeWidth={1.75} aria-hidden />
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          <p className="text-[15px] text-muted">{detail}</p>
        </div>
      </div>
      <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">{children}</div>
    </div>
  );
}

export default function Reports() {
  const toast = useToast();
  const { openExport } = useOverlays();

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [client, setClient] = useState<PickedClient | null>(null);
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [minDays, setMinDays] = useState('0');
  const [busy, setBusy] = useState<ExportKind | 'report' | null>(null);

  const report = useQuery({ queryKey: ['reports', 'outstanding', onlyOverdue], queryFn: () => getOutstandingReport(onlyOverdue) });
  const reportRows = (report.data ?? []).filter((r) => r.days_overdue >= Number(minDays));
  const period = describePeriod(from, to);

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void>) => {
    setBusy(kind);
    try {
      await action();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const exportAll = () =>
    run('all', async () => {
      const rows = await fetchAllLedger({ ...DEFAULT_LEDGER_FILTERS, from, to });
      openExport({ document: buildLedgerDocument(rows, { period, fileLabel: 'all-transactions' }) });
    });

  const exportOutstandingInvoices = () =>
    run('outstanding', async () => {
      const rows = await fetchAllLedger({ ...DEFAULT_LEDGER_FILTERS, status: 'outstanding', from, to, ascending: true });
      openExport({ document: buildLedgerDocument(rows, { title: 'OUTSTANDING REPORT', period: period ?? `As on ${formatDate(todayISO())}`, fileLabel: 'outstanding-transactions' }) });
    });

  const exportPayments = () =>
    run('payments', async () => {
      const rows = await fetchAllPayments({ ...DEFAULT_PAYMENT_FILTERS, from, to });
      openExport({ document: buildPaymentsDocument(rows, { period }) });
    });

  const exportClient = () =>
    run('client', async () => {
      if (!client) return;
      const [opening, invoices, payments, target] = await Promise.all([
        getOpeningBalance(client.id),
        fetchAllLedger({ ...DEFAULT_LEDGER_FILTERS, clientId: client.id, ascending: true }),
        fetchAllPayments({ ...DEFAULT_PAYMENT_FILTERS, clientId: client.id }),
        getShareTarget(client.id),
      ]);
      const document = buildStatementDocument(client.business_name, opening, invoices, payments);
      openExport({
        document,
        share: target ? { ...target, outstanding: document.summary.find((s) => s.emphasis)?.value ?? null } : undefined,
      });
    });

  return (
    <>
      <PageHeader icon={FileDown} title="Reports & Exports" subtitle="Download records as PDF on your letterhead, or as CSV for Excel" />

      <Panel className="mb-5">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
          <p className="text-[15px] font-medium text-ink">Date range for the exports below</p>
          <div className="grid w-full min-w-0 grid-cols-2 items-center gap-2 sm:flex sm:w-auto">
            <FilterInput type="date" aria-label="From date" title="From date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="min-w-0 px-2 sm:w-40 sm:px-3" />
            <span className="hidden text-sm text-muted sm:inline">to</span>
            <FilterInput type="date" aria-label="To date" title="To date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="min-w-0 px-2 sm:w-40 sm:px-3" />
          </div>
          <p className="text-sm text-muted">{period ?? 'All dates'}</p>
        </div>
        <div className="divide-y divide-line">
          <ExportRow icon={ScrollText} title="All transactions" detail="Every transaction with its total, paid amount and balance.">
            <Button icon={Download} loading={busy === 'all'} onClick={() => void exportAll()}>
              Export all
            </Button>
          </ExportRow>
          <ExportRow icon={ScrollText} title="Outstanding only" detail="Only transactions that still have a balance due, oldest first.">
            <Button icon={Download} loading={busy === 'outstanding'} onClick={() => void exportOutstandingInvoices()}>
              Export outstanding
            </Button>
          </ExportRow>
          <ExportRow icon={Wallet} title="Payment history" detail="Every receipt with its method, reference and what it was applied to.">
            <Button icon={Download} loading={busy === 'payments'} onClick={() => void exportPayments()}>
              Export payments
            </Button>
          </ExportRow>
          <div className="px-5 py-4">
            <div className="flex items-start gap-3.5">
              <Users className="mt-0.5 size-6 shrink-0 text-accent" strokeWidth={1.75} aria-hidden />
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-semibold text-ink">Customer ledger for one client</h3>
                <p className="mb-3 text-[15px] text-muted">Every transaction and payment in date order with a running balance. Can be shared on WhatsApp.</p>
                <div className="grid items-end gap-3 lg:grid-cols-[1fr_auto]">
                  <ClientPicker value={client} onChange={setClient} label="Client" />
                  <Button icon={Download} loading={busy === 'client'} disabled={!client} onClick={() => void exportClient()}>
                    Export current client
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
        <p className="border-t border-line px-5 py-3 text-sm text-muted">
          To export hand-picked or filtered transactions, tick them in the{' '}
          <Link to="/" className="font-medium text-accent underline underline-offset-4">
            Transactions ledger
          </Link>{' '}
          and use Export there.
        </p>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">Outstanding balances by client</h2>
            <p className="text-[15px] text-muted">As on {formatDate(todayISO())}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <FilterSelect aria-label="Which clients to show" value={onlyOverdue ? 'overdue' : 'all'} onChange={(e) => setOnlyOverdue(e.target.value === 'overdue')}>
              <option value="all">All with a balance</option>
              <option value="overdue">Overdue only</option>
            </FilterSelect>
            <FilterSelect aria-label="Minimum days overdue" value={minDays} onChange={(e) => setMinDays(e.target.value)}>
              <option value="0">Any age</option>
              <option value="30">Over 30 days overdue</option>
              <option value="60">Over 60 days overdue</option>
              <option value="90">Over 90 days overdue</option>
            </FilterSelect>
            <Button
              variant="primary"
              icon={Download}
              disabled={reportRows.length === 0}
              onClick={() => openExport({ document: buildOutstandingDocument(reportRows, onlyOverdue || Number(minDays) > 0) })}
            >
              Export report
            </Button>
          </div>
        </div>

        {report.isLoading ? (
          <LoadingBlock label="Loading balances…" />
        ) : report.error ? (
          <ErrorState error={report.error} onRetry={() => void report.refetch()} />
        ) : reportRows.length === 0 ? (
          <EmptyState icon={Users} title="No outstanding balances" message={onlyOverdue || Number(minDays) > 0 ? 'No client matches this filter.' : 'Every client is fully paid.'} />
        ) : (
          <>
          <ul className="divide-y divide-line md:hidden">
            {reportRows.map((r) => (
              <li key={r.client_id} className="px-4 py-3.5">
                <div className="flex items-start justify-between gap-4">
                  <Link to={`/clients/${r.client_id}`} className="min-w-0 text-[15px] font-semibold text-ink underline-offset-4 hover:text-accent hover:underline">
                    {r.client_name}
                  </Link>
                  <Money value={r.outstanding} className="shrink-0 text-base font-semibold" />
                </div>
                <p className="mt-1 text-sm text-muted">
                  Total <Money value={sumMoney([r.total_purchases, r.opening_balance])} />, paid <Money value={r.total_payments} />
                </p>
                {r.days_overdue > 0 && <p className="mt-0.5 text-sm font-medium text-danger">{r.days_overdue} days overdue</p>}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[860px] border-collapse">
              <thead className="border-b border-line bg-canvas/60">
                <tr>
                  <th className={TH}>Client</th>
                  <th className={cn(TH, 'text-right')}>Total Amount</th>
                  <th className={cn(TH, 'text-right')}>Amount Paid</th>
                  <th className={cn(TH, 'text-right')}>Balance</th>
                  <th className={TH}>Oldest Pending</th>
                  <th className={TH}>Last Payment</th>
                  <th className={cn(TH, 'text-right')}>Days Overdue</th>
                </tr>
              </thead>
              <tbody>
                {reportRows.map((r) => (
                  <tr key={r.client_id} className="border-b border-line last:border-b-0 hover:bg-canvas/70">
                    <td className={TD}>
                      <Link to={`/clients/${r.client_id}`} className="font-semibold underline-offset-4 hover:text-accent hover:underline">
                        {r.client_name}
                      </Link>
                      {r.phone && <span className="block text-sm text-muted">{r.phone}</span>}
                    </td>
                    <td className={cn(TD, 'text-right')}>
                      <Money value={sumMoney([r.total_purchases, r.opening_balance])} muteZero />
                    </td>
                    <td className={cn(TD, 'text-right')}>
                      <Money value={r.total_payments} muteZero />
                    </td>
                    <td className={cn(TD, 'text-right text-base font-semibold')}>
                      <Money value={r.outstanding} />
                    </td>
                    <td className={cn(TD, 'whitespace-nowrap')}>
                      {r.oldest_pending_invoice ? (
                        <>
                          {formatDate(r.oldest_pending_invoice_date)}
                        </>
                      ) : r.opening_balance > 0 ? (
                        'Previous balance'
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={cn(TD, 'tabular whitespace-nowrap')}>{formatDate(r.last_payment_date)}</td>
                    <td className={cn(TD, 'tabular text-right', r.days_overdue > 0 && 'font-semibold text-danger')}>{r.days_overdue > 0 ? r.days_overdue : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Panel>
    </>
  );
}
