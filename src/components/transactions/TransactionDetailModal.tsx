import { Ban, Pencil, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/shared/Button';
import { Detail, Money, StatusBadge } from '@/components/shared/DataDisplay';
import { ErrorState, LoadingBlock, Notice } from '@/components/shared/Feedback';
import { TextAreaField, TextField } from '@/components/shared/Field';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { VoidForm } from '@/components/shared/VoidForm';
import { useLedgerRow, useTransactionItems, useTransactionPayments, useUpdateTransactionDetails, useVoidTransaction } from '@/hooks/useTransactions';
import { paymentMethodLabel } from '@/lib/constants';
import { formatDate, formatDateTime } from '@/lib/date';
import { errorMessage } from '@/lib/utils';

interface Props {
  transactionId: string | null;
  onClose: () => void;
  onRecordPayment: (target: { clientId: string; clientName: string; transactionId: string }) => void;
  onOpenReceipt: (paymentId: string) => void;
}

export function TransactionDetailModal({ transactionId, onClose, onRecordPayment, onOpenReceipt }: Props) {
  const toast = useToast();
  const row = useLedgerRow(transactionId);
  const items = useTransactionItems(transactionId);
  const payments = useTransactionPayments(transactionId);
  const voidTransaction = useVoidTransaction();
  const updateDetails = useUpdateTransactionDetails();

  const [mode, setMode] = useState<'view' | 'edit' | 'void'>('view');
  const [draft, setDraft] = useState({ dueDate: '', description: '', notes: '' });
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setMode('view');
    setEditError(null);
  }, [transactionId]);

  const invoice = row.data;
  const activePayments = (payments.data ?? []).filter((p) => !p.payment_voided_at);
  const isVoid = invoice?.status === 'void';

  const startEdit = () => {
    if (!invoice) return;
    setDraft({ dueDate: invoice.due_date ?? '', description: invoice.description ?? '', notes: invoice.notes ?? '' });
    setEditError(null);
    setMode('edit');
  };

  const saveEdit = async () => {
    if (!invoice) return;
    if (draft.dueDate && draft.dueDate < invoice.transaction_date) {
      setEditError('The due date cannot be before the transaction date.');
      return;
    }
    try {
      await updateDetails.mutateAsync({ id: invoice.id, dueDate: draft.dueDate || null, description: draft.description || null, notes: draft.notes || null });
      toast.success('Details saved');
      setMode('view');
    } catch (error) {
      setEditError(errorMessage(error));
    }
  };

  return (
    <Modal
      open={transactionId !== null}
      onClose={onClose}
      size="lg"
      title={invoice ? `Transaction of ${formatDate(invoice.transaction_date)}` : 'Transaction'}
      description={invoice ? `Saved ${formatDateTime(invoice.created_at)}` : undefined}
      footer={
        invoice && mode === 'view' && !isVoid ? (
          <>
            <Button variant="danger" icon={Ban} onClick={() => setMode('void')}>
              Void transaction
            </Button>
            <Button icon={Pencil} onClick={startEdit}>
              Edit details
            </Button>
            {invoice.balance > 0 && (
              <Button
                variant="primary"
                icon={Wallet}
                onClick={() => onRecordPayment({ clientId: invoice.client_id, clientName: invoice.client_name, transactionId: invoice.id })}
              >
                Record payment
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {row.isLoading && <LoadingBlock />}
      {row.error && <ErrorState error={row.error} onRetry={() => void row.refetch()} />}
      {!row.isLoading && !row.error && !invoice && <Notice tone="warning">This transaction could not be found.</Notice>}

      {invoice && (
        <div className="space-y-6">
          {isVoid && (
            <Notice tone="warning">
              This transaction was voided on {formatDateTime(invoice.voided_at)}. Reason: {invoice.void_reason}. It no longer counts towards any balance.
            </Notice>
          )}

          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <Link to={`/clients/${invoice.client_id}`} onClick={onClose} className="text-lg font-semibold text-accent underline-offset-4 hover:underline">
                {invoice.client_name}
              </Link>
              <div className="mt-1.5">
                <StatusBadge status={invoice.status} overdue={invoice.is_overdue} />
              </div>
            </div>
            <dl className="grid grid-cols-3 gap-x-6 text-right">
              <Detail label="Total">
                <Money value={invoice.total_amount} className="text-lg font-semibold" />
              </Detail>
              <Detail label="Paid">
                <Money value={invoice.paid_amount} className="text-lg font-semibold text-success" />
              </Detail>
              <Detail label="Balance">
                <Money value={invoice.balance} className={`text-lg font-semibold ${invoice.balance > 0 ? 'text-danger' : ''}`} />
              </Detail>
            </dl>
          </div>

          {mode === 'edit' ? (
            <div className="space-y-4 rounded-xl border border-line bg-canvas p-4">
              <p className="text-sm text-muted">The amount, client and date cannot be changed. To correct those, void this transaction and add a new one.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Due date" type="date" min={invoice.transaction_date} value={draft.dueDate} onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))} />
                <TextField label="Description" value={draft.description} maxLength={300} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} />
              </div>
              <TextAreaField label="Notes" rows={2} value={draft.notes} maxLength={1000} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} />
              {editError && <Notice>{editError}</Notice>}
              <div className="flex justify-end gap-2">
                <Button onClick={() => setMode('view')} disabled={updateDetails.isPending}>
                  Cancel
                </Button>
                <Button variant="primary" loading={updateDetails.isPending} onClick={() => void saveEdit()}>
                  Save changes
                </Button>
              </div>
            </div>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Detail label="Transaction date">{formatDate(invoice.transaction_date)}</Detail>
              <Detail label="Due date">
                {formatDate(invoice.due_date)}
                {invoice.is_overdue && <span className="ml-1.5 text-sm text-danger">({invoice.days_overdue} days overdue)</span>}
              </Detail>
              <Detail label="Description" className="col-span-2">
                {invoice.description || '—'}
              </Detail>
              {invoice.notes && (
                <Detail label="Notes" className="col-span-2 sm:col-span-4">
                  <span className="whitespace-pre-wrap">{invoice.notes}</span>
                </Detail>
              )}
            </dl>
          )}

          {mode === 'void' && (
            <VoidForm
              what="transaction"
              explanation={
                activePayments.length > 0
                  ? 'This transaction has payments recorded against it. Void those payments first (open each receipt below), then void the transaction.'
                  : 'The transaction stays in the records marked as void and stops counting towards the client’s balance. This cannot be undone.'
              }
              onCancel={() => setMode('view')}
              onConfirm={async (reason) => {
                await voidTransaction.mutateAsync({ id: invoice.id, reason });
                toast.success('Transaction voided');
                setMode('view');
              }}
            />
          )}

          {/* An invoice entered as a plain amount has one line; the totals above already say it all. */}
          {!(items.data?.length === 1 && Number(items.data[0].quantity) === 1) && (
            <section>
              <h3 className="mb-2 text-[15px] font-semibold text-ink">Items</h3>
              {items.isLoading ? (
                <LoadingBlock />
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full min-w-[480px] text-[15px]">
                    <thead className="bg-canvas text-left text-sm font-semibold text-ink">
                      <tr>
                        <th className="px-3 py-2.5">Part / description</th>
                        <th className="px-3 py-2.5 text-right">Qty</th>
                        <th className="px-3 py-2.5 text-right">Unit price</th>
                        <th className="px-3 py-2.5 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(items.data ?? []).map((item) => (
                        <tr key={item.id} className="border-t border-line">
                          <td className="px-3 py-2.5">{item.item_description}</td>
                          <td className="tabular px-3 py-2.5 text-right">{item.quantity}</td>
                          <td className="px-3 py-2.5 text-right">
                            <Money value={item.unit_price} />
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <Money value={item.line_total} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t border-line bg-canvas font-semibold">
                      <tr>
                        <td className="px-3 py-2.5" colSpan={3}>
                          Order total
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Money value={invoice.total_amount} />
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>
          )}

          <section>
            <h3 className="mb-2 text-[15px] font-semibold text-ink">Payments against this transaction</h3>
            {payments.isLoading ? (
              <LoadingBlock />
            ) : (payments.data ?? []).length === 0 ? (
              <p className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-[15px] text-muted">No payment has been recorded against this transaction yet.</p>
            ) : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {(payments.data ?? []).map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => onOpenReceipt(p.payment_id)} className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left hover:bg-canvas">
                      <span className={p.payment_voided_at ? 'text-muted line-through' : ''}>
                        <span className="block text-[15px] font-medium">
                          {formatDate(p.payment_date)}, {paymentMethodLabel(p.payment_method)}
                        </span>
                        <span className="block text-sm text-muted">
                          {p.reference_number ? `Ref ${p.reference_number}. ` : ''}
                          {p.payment_amount !== p.allocated_amount ? 'Part of a larger receipt. ' : ''}
                          {p.payment_voided_at ? 'Voided.' : 'View receipt'}
                        </span>
                      </span>
                      <Money value={p.allocated_amount} className={`text-[15px] font-semibold ${p.payment_voided_at ? 'text-muted line-through' : 'text-success'}`} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
