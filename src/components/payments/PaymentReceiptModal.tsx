import { Ban } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/shared/Button';
import { Detail, Money } from '@/components/shared/DataDisplay';
import { ErrorState, LoadingBlock, Notice } from '@/components/shared/Feedback';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { VoidForm } from '@/components/shared/VoidForm';
import { usePayment, usePaymentAllocations, useVoidPayment } from '@/hooks/usePayments';
import { paymentMethodLabel } from '@/lib/constants';
import { formatINR } from '@/lib/currency';
import { formatDate, formatDateTime } from '@/lib/date';

interface Props {
  paymentId: string | null;
  onClose: () => void;
  onOpenInvoice: (transactionId: string) => void;
}

/** One receipt and how it was split across invoices. */
export function PaymentReceiptModal({ paymentId, onClose, onOpenInvoice }: Props) {
  const toast = useToast();
  const payment = usePayment(paymentId);
  const allocations = usePaymentAllocations(paymentId);
  const voidPayment = useVoidPayment();
  const [voiding, setVoiding] = useState(false);

  useEffect(() => setVoiding(false), [paymentId]);

  const receipt = payment.data;

  return (
    <Modal
      open={paymentId !== null}
      onClose={onClose}
      size="md"
      title="Payment receipt"
      description={receipt ? `Recorded ${formatDateTime(receipt.created_at)}` : undefined}
      footer={
        receipt && !receipt.voided_at && !voiding ? (
          <Button variant="danger" icon={Ban} onClick={() => setVoiding(true)}>
            Void payment
          </Button>
        ) : undefined
      }
    >
      {payment.isLoading && <LoadingBlock />}
      {payment.error && <ErrorState error={payment.error} onRetry={() => void payment.refetch()} />}
      {!payment.isLoading && !payment.error && !receipt && <Notice tone="warning">This payment could not be found.</Notice>}

      {receipt && (
        <div className="space-y-6">
          {receipt.voided_at && (
            <Notice tone="warning">
              This payment was voided on {formatDateTime(receipt.voided_at)}. Reason: {receipt.void_reason}. It no longer reduces any balance.
            </Notice>
          )}

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sm text-muted">Received from</p>
              <Link to={`/clients/${receipt.client_id}`} onClick={onClose} className="text-lg font-semibold text-accent underline-offset-4 hover:underline">
                {receipt.client_name}
              </Link>
            </div>
            <Money value={receipt.amount} className={`text-3xl font-semibold ${receipt.voided_at ? 'text-muted line-through' : 'text-ink'}`} />
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Detail label="Payment date">{formatDate(receipt.payment_date)}</Detail>
            <Detail label="Method">{paymentMethodLabel(receipt.payment_method)}</Detail>
            <Detail label="Reference number">{receipt.reference_number || '—'}</Detail>
            {receipt.notes && (
              <Detail label="Notes" className="col-span-2 sm:col-span-3">
                <span className="whitespace-pre-wrap">{receipt.notes}</span>
              </Detail>
            )}
          </dl>

          <section>
            <h3 className="mb-2 text-[15px] font-semibold text-ink">Applied to</h3>
            {allocations.isLoading ? (
              <LoadingBlock />
            ) : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {(allocations.data ?? []).map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-4 px-4 py-3">
                    {a.transaction_id ? (
                      <button type="button" onClick={() => onOpenInvoice(a.transaction_id!)} className="text-left">
                        <span className="block text-[15px] font-medium text-accent underline-offset-4 hover:underline">Invoice {a.invoice_number}</span>
                        <span className="block text-sm text-muted">
                          {formatDate(a.transaction_date)}, invoice total {formatINR(a.invoice_total)}
                        </span>
                      </button>
                    ) : (
                      <span className="text-[15px] font-medium text-ink">Opening balance</span>
                    )}
                    <Money value={a.allocated_amount} className="text-[15px] font-semibold" />
                  </li>
                ))}
                <li className="flex items-center justify-between gap-4 bg-canvas px-4 py-3 text-[15px] font-semibold">
                  <span>Receipt total</span>
                  <Money value={receipt.amount} />
                </li>
              </ul>
            )}
          </section>

          {voiding && (
            <VoidForm
              what="payment"
              explanation="The receipt stays in the records marked as void, and the invoices it was applied to go back to being unpaid by this amount. This cannot be undone."
              onCancel={() => setVoiding(false)}
              onConfirm={async (reason) => {
                await voidPayment.mutateAsync({ id: receipt.id, reason });
                toast.success('Payment voided');
                setVoiding(false);
              }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
