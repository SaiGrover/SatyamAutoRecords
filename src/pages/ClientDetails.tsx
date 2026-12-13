import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building2, Eye, FileDown, MessageCircle, Pencil, Plus, ScrollText, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ClientFormModal } from '@/components/clients/ClientFormModal';
import { useOverlays } from '@/components/layout/Overlays';
import { Button, IconButton } from '@/components/shared/Button';
import { ClientStatusBadge, Detail, Money, Pagination, Panel, StatusBadge, TD, TH } from '@/components/shared/DataDisplay';
import { EmptyState, ErrorState, LoadingBlock, Notice } from '@/components/shared/Feedback';
import { FilterSelect, TextAreaField, TextField } from '@/components/shared/Field';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { useClient, useClientSummary, useOpeningBalance, useSetClientActive, useSetOpeningBalance } from '@/hooks/useClients';
import { usePaymentList } from '@/hooks/usePayments';
import { useLedger } from '@/hooks/useTransactions';
import { paymentMethodLabel } from '@/lib/constants';
import { hasAtMostDecimals } from '@/lib/currency';
import { formatDate, todayISO } from '@/lib/date';
import { cn, errorMessage } from '@/lib/utils';
import { DEFAULT_PAYMENT_FILTERS, fetchAllPayments } from '@/services/paymentService';
import { DEFAULT_LEDGER_FILTERS, fetchAllLedger, type LedgerStatusFilter } from '@/services/transactionService';
import { buildPaymentsDocument, buildStatementDocument } from '@/utils/exportDocuments';

const PAGE = 10;

const INVOICE_FILTERS: { value: LedgerStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'paid', label: 'Paid' },
  { value: 'partial', label: 'Partially paid' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'void', label: 'Void' },
];

function OpeningBalanceModal({ clientId, open, onClose }: { clientId: string; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const setOpening = useSetOpeningBalance(clientId);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const save = async () => {
    const value = Number(amount);
    if (!(value > 0) || !hasAtMostDecimals(value, 2)) return setFailure('Enter an amount above ₹0 with at most 2 decimal places.');
    if (!date || date > todayISO()) return setFailure('Choose a date that is not in the future.');
    setFailure(null);
    try {
      await setOpening.mutateAsync({ amount: value, effectiveDate: date, notes: notes.trim() || null });
      toast.success('Opening balance added');
      onClose();
    } catch (error) {
      setFailure(errorMessage(error));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={setOpening.isPending}
      size="sm"
      title="Add opening balance"
      description="Money this client already owed before you started using this software."
      footer={
        <>
          <Button onClick={onClose} disabled={setOpening.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={setOpening.isPending} onClick={() => void save()}>
            Add opening balance
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Notice tone="info">An opening balance is a permanent ledger entry. It can be set once and cannot be edited afterwards, so check the amount.</Notice>
        <TextField label="Amount owed" required type="number" inputMode="decimal" step="0.01" min="0" prefix="₹" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        <TextField label="As on date" required type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
        <TextAreaField label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        {failure && <Notice>{failure}</Notice>}
      </div>
    </Modal>
  );
}

export default function ClientDetails() {
  const { clientId = '' } = useParams();
  const toast = useToast();
  const { openInvoice, openReceipt, openRecordPayment, openExport } = useOverlays();

  const client = useClient(clientId);
  const summary = useClientSummary(clientId);
  const opening = useOpeningBalance(clientId);
  const setActive = useSetClientActive(clientId);

  const [status, setStatus] = useState<LedgerStatusFilter>('all');
  const [newestFirst, setNewestFirst] = useState(true);
  const [page, setPage] = useState(1);
  const [paymentPage, setPaymentPage] = useState(1);
  const [editing, setEditing] = useState(false);
  const [addingOpening, setAddingOpening] = useState(false);
  const [exporting, setExporting] = useState<'statement' | 'whatsapp' | 'payments' | null>(null);

  const invoices = useLedger({ ...DEFAULT_LEDGER_FILTERS, clientId, status, ascending: !newestFirst }, page, PAGE);
  const payments = usePaymentList({ ...DEFAULT_PAYMENT_FILTERS, clientId, includeVoid: true }, paymentPage, PAGE);
  const lastPayment = useQuery({
    queryKey: ['payments', 'last', clientId],
    queryFn: async () => (await fetchAllPayments({ ...DEFAULT_PAYMENT_FILTERS, clientId })).at(0) ?? null,
    enabled: Boolean(clientId),
  });

  if (client.isLoading) return <LoadingBlock label="Loading client…" />;
  if (client.error) return <ErrorState error={client.error} onRetry={() => void client.refetch()} />;
  if (!client.data) {
    return (
      <EmptyState
        icon={Building2}
        title="Client not found"
        message="This client does not exist or belongs to another account."
        action={
          <Link to="/clients" className="font-medium text-accent underline underline-offset-4">
            Back to clients
          </Link>
        }
      />
    );
  }

  const c = client.data;
  const s = summary.data;
  const shareNumber = c.whatsapp_number || c.phone || null;

  /** Builds the full customer ledger from every invoice and payment of this client. */
  const exportStatement = async (kind: 'statement' | 'whatsapp') => {
    setExporting(kind);
    try {
      const [allInvoices, allPayments] = await Promise.all([
        fetchAllLedger({ ...DEFAULT_LEDGER_FILTERS, clientId, sort: 'transaction_date', ascending: true }),
        fetchAllPayments({ ...DEFAULT_PAYMENT_FILTERS, clientId }),
      ]);
      const document = buildStatementDocument(c.business_name, opening.data ?? null, allInvoices, allPayments);
      const balance = document.summary.find((item) => item.emphasis)?.value ?? null;
      openExport({ document, share: { clientName: c.business_name, number: shareNumber, outstanding: balance } });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(null);
    }
  };

  const exportPayments = async () => {
    setExporting('payments');
    try {
      const rows = await fetchAllPayments({ ...DEFAULT_PAYMENT_FILTERS, clientId });
      openExport({ document: buildPaymentsDocument(rows, { clientName: c.business_name }), share: { clientName: c.business_name, number: shareNumber, outstanding: s?.outstanding ?? null } });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(null);
    }
  };

  const address = [c.address, [c.city, c.state].filter(Boolean).join(', '), c.pincode].filter(Boolean).join(', ');
  const invoiceRows = invoices.data?.rows ?? [];
  const paymentRows = payments.data?.rows ?? [];

  return (
    <>
      <Link to="/clients" className="mb-4 inline-flex items-center gap-2 text-[15px] font-medium text-muted hover:text-ink">
        <ArrowLeft className="size-5" aria-hidden /> All clients
      </Link>

      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">{c.business_name}</h1>
            {!c.is_active ? <span className="rounded-md bg-canvas px-2 py-0.5 text-[13px] font-medium text-muted ring-1 ring-line-strong">Inactive</span> : s && <ClientStatusBadge status={s.status} />}
          </div>
          <p className="mt-1 text-[15px] text-muted">Client since {formatDate(c.created_at)}</p>
        </div>
        <div className="flex w-full flex-wrap gap-3 sm:w-auto">
          <Link
            to={`/transactions/new?client=${c.id}`}
            className={cn('inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-[15px] font-medium text-white hover:bg-accent-hover sm:flex-none', !c.is_active && 'pointer-events-none opacity-50')}
            aria-disabled={!c.is_active}
          >
            <Plus className="size-[18px]" aria-hidden /> Add transaction
          </Link>
          <Button icon={Wallet} className="flex-1 sm:flex-none" disabled={!s || s.outstanding <= 0} onClick={() => openRecordPayment({ clientId: c.id, clientName: c.business_name })}>
            Record payment
          </Button>
          <Button icon={FileDown} className="flex-1 sm:flex-none" loading={exporting === 'statement'} onClick={() => void exportStatement('statement')}>
            Export statement
          </Button>
          <Button variant="whatsapp" icon={MessageCircle} className="flex-1 sm:flex-none" loading={exporting === 'whatsapp'} onClick={() => void exportStatement('whatsapp')}>
            Share on WhatsApp
          </Button>
        </div>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        {/* Account summary */}
        <Panel className="p-5 xl:col-span-2">
          <h2 className="text-base font-semibold text-ink">Account summary</h2>
          {summary.isLoading ? (
            <LoadingBlock />
          ) : summary.error ? (
            <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
          ) : (
            s && (
              <div className="mt-4 grid gap-5 sm:grid-cols-[auto_1fr]">
                <div className="rounded-xl bg-canvas px-5 py-4 sm:min-w-56">
                  <p className="text-sm text-muted">Current outstanding</p>
                  <Money value={s.outstanding} className={cn('mt-1 block text-3xl font-semibold', s.outstanding > 0 ? 'text-ink' : 'text-success')} />
                  {s.overdue_amount > 0 && (
                    <p className="mt-1 text-sm text-danger">
                      <Money value={s.overdue_amount} /> overdue
                    </p>
                  )}
                </div>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
                  <Detail label="Total purchases">
                    <Money value={s.total_purchases} className="font-semibold" />
                  </Detail>
                  <Detail label="Total payments">
                    <Money value={s.total_paid} className="font-semibold" />
                  </Detail>
                  <Detail label="Opening balance">
                    {s.opening_balance > 0 ? (
                      <>
                        <Money value={s.opening_balance} className="font-semibold" />
                        {s.opening_balance_due !== s.opening_balance && (
                          <span className="block text-sm text-muted">
                            <Money value={s.opening_balance_due} /> still due
                          </span>
                        )}
                      </>
                    ) : (
                      <button type="button" onClick={() => setAddingOpening(true)} className="font-medium text-accent underline-offset-4 hover:underline">
                        Add opening balance
                      </button>
                    )}
                  </Detail>
                  <Detail label="Number of orders">
                    <span className="tabular font-semibold">{s.total_orders}</span>
                  </Detail>
                  <Detail label="Last payment">
                    {lastPayment.data ? (
                      <>
                        {formatDate(lastPayment.data.payment_date)}
                        <span className="block text-sm text-muted">
                          <Money value={lastPayment.data.amount} />
                        </span>
                      </>
                    ) : (
                      formatDate(s.last_payment_date)
                    )}
                  </Detail>
                  <Detail label="Last transaction">{formatDate(s.last_transaction_date)}</Detail>
                </dl>
              </div>
            )
          )}
        </Panel>

        {/* Contact details */}
        <Panel className="p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">Contact details</h2>
            <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>
              Edit
            </Button>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4">
            <Detail label="Contact person">{c.contact_person || '—'}</Detail>
            <Detail label="Phone">
              {c.phone || '—'}
              {c.alternate_phone && <span className="block text-sm text-muted">{c.alternate_phone}</span>}
            </Detail>
            <Detail label="WhatsApp">{c.whatsapp_number || (c.phone ? `${c.phone} (phone)` : '—')}</Detail>
            <Detail label="GSTIN">{c.gstin || '—'}</Detail>
            <Detail label="Address" className="col-span-2">
              {address || '—'}
            </Detail>
            {c.notes && (
              <Detail label="Notes" className="col-span-2">
                <span className="whitespace-pre-wrap">{c.notes}</span>
              </Detail>
            )}
          </dl>
          <button
            type="button"
            disabled={setActive.isPending}
            onClick={() =>
              setActive.mutate(!c.is_active, {
                onSuccess: () => toast.success(c.is_active ? 'Client marked inactive' : 'Client reactivated'),
                onError: (error) => toast.error(errorMessage(error)),
              })
            }
            className="mt-5 text-sm font-medium text-muted underline underline-offset-4 hover:text-ink"
          >
            {c.is_active ? 'Mark this client inactive' : 'Reactivate this client'}
          </button>
        </Panel>
      </div>

      {/* Transaction history */}
      <Panel className="mt-5 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-base font-semibold text-ink">Transaction history</h2>
          <div className="flex flex-wrap items-center gap-3">
            <FilterSelect
              aria-label="Filter invoices by status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as LedgerStatusFilter);
                setPage(1);
              }}
            >
              {INVOICE_FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              aria-label="Sort invoices"
              value={newestFirst ? 'new' : 'old'}
              onChange={(e) => {
                setNewestFirst(e.target.value === 'new');
                setPage(1);
              }}
            >
              <option value="new">Newest first</option>
              <option value="old">Oldest first</option>
            </FilterSelect>
          </div>
        </div>

        {invoices.isLoading ? (
          <LoadingBlock />
        ) : invoices.error ? (
          <ErrorState error={invoices.error} onRetry={() => void invoices.refetch()} />
        ) : invoiceRows.length === 0 ? (
          <EmptyState icon={ScrollText} title={status === 'all' ? 'No transactions for this client yet' : 'No invoices with this status'} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse">
                <thead className="border-b border-line bg-canvas/60">
                  <tr>
                    <th className={TH}>Date</th>
                    <th className={TH}>Invoice No.</th>
                    <th className={TH}>Description</th>
                    <th className={cn(TH, 'text-right')}>Total Amount</th>
                    <th className={cn(TH, 'text-right')}>Amount Paid</th>
                    <th className={cn(TH, 'text-right')}>Outstanding</th>
                    <th className={TH}>Due Date</th>
                    <th className={TH}>Payment Status</th>
                    <th className={cn(TH, 'text-right')}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoiceRows.map((row) => (
                    <tr key={row.id} onClick={() => openInvoice(row.id)} className={cn('cursor-pointer border-b border-line last:border-b-0 hover:bg-canvas/70', row.status === 'void' && 'text-muted')}>
                      <td className={cn(TD, 'tabular whitespace-nowrap')}>{formatDate(row.transaction_date)}</td>
                      <td className={cn(TD, 'font-medium whitespace-nowrap')}>{row.invoice_number}</td>
                      <td className={cn(TD, 'max-w-64 truncate text-muted')}>{row.description || '—'}</td>
                      <td className={cn(TD, 'text-right font-medium')}>
                        <Money value={row.total_amount} />
                      </td>
                      <td className={cn(TD, 'text-right')}>
                        <Money value={row.paid_amount} muteZero />
                      </td>
                      <td className={cn(TD, 'text-right font-semibold')}>
                        <Money value={row.balance} muteZero />
                      </td>
                      <td className={cn(TD, 'tabular whitespace-nowrap')}>{formatDate(row.due_date)}</td>
                      <td className={TD}>
                        <StatusBadge status={row.status} overdue={row.is_overdue} />
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {row.balance > 0 && (
                          <IconButton icon={Wallet} label={`Record payment for ${row.invoice_number}`} onClick={() => openRecordPayment({ clientId: c.id, clientName: c.business_name, transactionId: row.id })} />
                        )}
                        <IconButton icon={Eye} label={`View invoice ${row.invoice_number}`} onClick={() => openInvoice(row.id)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-line">
              <Pagination page={page} pageSize={PAGE} total={invoices.data?.total ?? 0} onPageChange={setPage} noun="invoices" />
            </div>
          </>
        )}
      </Panel>

      {/* Payment history */}
      <Panel className="mt-5 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-base font-semibold text-ink">Payment history</h2>
          <Button size="sm" icon={FileDown} loading={exporting === 'payments'} disabled={paymentRows.length === 0} onClick={() => void exportPayments()}>
            Export payment history
          </Button>
        </div>
        {payments.isLoading ? (
          <LoadingBlock />
        ) : payments.error ? (
          <ErrorState error={payments.error} onRetry={() => void payments.refetch()} />
        ) : paymentRows.length === 0 ? (
          <EmptyState icon={Wallet} title="No payments recorded for this client yet" />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {paymentRows.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => openReceipt(p.id)} className="flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left hover:bg-canvas/70">
                    <span className={cn('min-w-0', p.voided_at && 'text-muted line-through')}>
                      <span className="block text-[15px] font-medium">
                        {formatDate(p.payment_date)}, {paymentMethodLabel(p.payment_method)}
                        {p.reference_number ? `, ref ${p.reference_number}` : ''}
                      </span>
                      <span className="block truncate text-sm text-muted">Applied to {p.allocated_to ?? '—'}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      {p.voided_at && <span className="rounded-md bg-canvas px-2 py-0.5 text-[13px] font-medium text-muted">Void</span>}
                      <Money value={p.amount} className={cn('text-base font-semibold', p.voided_at ? 'text-muted line-through' : 'text-success')} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="border-t border-line">
              <Pagination page={paymentPage} pageSize={PAGE} total={payments.data?.total ?? 0} onPageChange={setPaymentPage} noun="payments" />
            </div>
          </>
        )}
      </Panel>

      <ClientFormModal open={editing} onClose={() => setEditing(false)} client={c} />
      <OpeningBalanceModal clientId={c.id} open={addingOpening} onClose={() => setAddingOpening(false)} />
    </>
  );
}
