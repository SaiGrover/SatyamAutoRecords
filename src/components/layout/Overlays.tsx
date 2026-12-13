import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { PaymentReceiptModal } from '@/components/payments/PaymentReceiptModal';
import { RecordPaymentModal, type RecordPaymentTarget } from '@/components/payments/RecordPaymentModal';
import { ExportDialog, type ExportRequest } from '@/components/reports/ExportDialog';
import { TransactionDetailModal } from '@/components/transactions/TransactionDetailModal';

interface OverlayApi {
  openInvoice: (transactionId: string) => void;
  openReceipt: (paymentId: string) => void;
  openRecordPayment: (target?: RecordPaymentTarget) => void;
  openExport: (request: ExportRequest) => void;
}

const OverlayContext = createContext<OverlayApi | null>(null);

/**
 * The dialogs that can be reached from anywhere in the app (invoice details,
 * payment receipt, record payment, export preview) live here once, so every
 * page opens the same one.
 */
export function OverlayProvider({ children }: { children: ReactNode }) {
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<RecordPaymentTarget | null>(null);
  const [exportRequest, setExportRequest] = useState<ExportRequest | null>(null);

  const openInvoice = useCallback((id: string) => {
    setReceiptId(null);
    setInvoiceId(id);
  }, []);
  const openReceipt = useCallback((id: string) => {
    setInvoiceId(null);
    setReceiptId(id);
  }, []);
  const openRecordPayment = useCallback((target: RecordPaymentTarget = {}) => {
    setInvoiceId(null);
    setReceiptId(null);
    setPaymentTarget(target);
  }, []);
  const openExport = useCallback((request: ExportRequest) => setExportRequest(request), []);

  const api = useMemo(() => ({ openInvoice, openReceipt, openRecordPayment, openExport }), [openInvoice, openReceipt, openRecordPayment, openExport]);

  return (
    <OverlayContext.Provider value={api}>
      {children}
      <TransactionDetailModal
        transactionId={invoiceId}
        onClose={() => setInvoiceId(null)}
        onRecordPayment={openRecordPayment}
        onOpenReceipt={openReceipt}
      />
      <PaymentReceiptModal paymentId={receiptId} onClose={() => setReceiptId(null)} onOpenInvoice={openInvoice} />
      <RecordPaymentModal target={paymentTarget} onClose={() => setPaymentTarget(null)} onRecorded={openReceipt} />
      {exportRequest && <ExportDialog request={exportRequest} onClose={() => setExportRequest(null)} />}
    </OverlayContext.Provider>
  );
}

export function useOverlays(): OverlayApi {
  const context = useContext(OverlayContext);
  if (!context) throw new Error('useOverlays must be used inside <OverlayProvider>.');
  return context;
}
