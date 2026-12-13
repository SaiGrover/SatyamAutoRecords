import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ClientPicker, type PickedClient } from '@/components/clients/ClientPicker';
import { Button } from '@/components/shared/Button';
import { LoadingBlock, Notice } from '@/components/shared/Feedback';
import { numberValue, SelectField, TextAreaField, TextField } from '@/components/shared/Field';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { useClient, useOpeningBalance } from '@/hooks/useClients';
import { useRecordPayment } from '@/hooks/usePayments';
import { useSettings } from '@/hooks/useSettings';
import { usePendingInvoices } from '@/hooks/useTransactions';
import { PAYMENT_METHODS } from '@/lib/constants';
import { formatINR } from '@/lib/currency';
import { formatDate, todayISO } from '@/lib/date';
import { errorMessage, newIdempotencyKey } from '@/lib/utils';
import { paymentSchema, type PaymentFormValues } from '@/schemas/paymentSchema';
import { autoAllocate, toAllocationPayload, totalDue, validateAllocation, type PayableItem } from '@/utils/allocation';

export interface RecordPaymentTarget {
  clientId?: string;
  clientName?: string;
  /** Pre-apply the payment to this invoice. */
  transactionId?: string;
}

interface Props {
  target: RecordPaymentTarget | null;
  onClose: () => void;
  onRecorded?: (paymentId: string) => void;
}

export function RecordPaymentModal({ target, onClose, onRecorded }: Props) {
  const open = target !== null;
  const toast = useToast();
  const settings = useSettings();
  const recordPayment = useRecordPayment();

  const [client, setClient] = useState<PickedClient | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // One key per attempt to record a payment. It is reused if the same request
  // is sent again (double click, retry after a network error), so the database
  // stores the payment once. A new key is created only after success or edits.
  const idempotencyKey = useRef(newIdempotencyKey());

  const presetClient = useClient(open && target?.clientId && !target.clientName ? target.clientId : undefined);
  const pending = usePendingInvoices(open ? (client?.id ?? null) : null);
  const opening = useOpeningBalance(open ? client?.id : undefined);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentSchema),
    defaultValues: { client_id: '', amount: undefined as unknown as number, payment_date: todayISO(), payment_method: 'cash', reference_number: '', notes: '' },
  });

  useEffect(() => {
    if (!open) return;
    idempotencyKey.current = newIdempotencyKey();
    setFailure(null);
    setClient(target?.clientId && target.clientName ? { id: target.clientId, business_name: target.clientName } : null);
    reset({
      client_id: target?.clientId ?? '',
      amount: undefined as unknown as number,
      payment_date: todayISO(),
      payment_method: settings.data?.default_payment_method ?? 'cash',
      reference_number: '',
      notes: '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target]);

  useEffect(() => {
    if (open && !client && presetClient.data) setClient({ id: presetClient.data.id, business_name: presetClient.data.business_name });
  }, [open, client, presetClient.data]);

  useEffect(() => {
    setValue('client_id', client?.id ?? '', { shouldValidate: Boolean(client) });
  }, [client, setValue]);

  /** Everything this client can pay towards, oldest first (opening balance before invoices). */
  const items = useMemo<PayableItem[]>(() => {
    const list: PayableItem[] = [];
    if (opening.data && opening.data.balance > 0) {
      list.push({
        key: `opening:${opening.data.id}`, kind: 'opening', id: opening.data.id, label: 'Previous balance',
        date: opening.data.effective_date, dueDate: null, total: opening.data.amount, balance: opening.data.balance,
      });
    }
    for (const row of pending.data ?? []) {
      list.push({
        key: `invoice:${row.id}`, kind: 'invoice', id: row.id, label: `the ${formatDate(row.transaction_date)} transaction`,
        date: row.transaction_date, dueDate: row.due_date, total: row.total_amount, balance: row.balance,
      });
    }
    return list;
  }, [opening.data, pending.data]);

  const amount = watch('amount');
  const due = totalDue(items);
  const presetKey = target?.transactionId ? `invoice:${target.transactionId}` : null;

  // The payment is applied automatically: to the chosen invoice first (when
  // opened from an invoice), then to the oldest dues. Nothing to fill in by hand.
  const ordered = useMemo(
    () => (presetKey ? [...items.filter((i) => i.key === presetKey), ...items.filter((i) => i.key !== presetKey)] : items),
    [items, presetKey],
  );
  const validAmount = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const allocations = useMemo(() => autoAllocate(validAmount, ordered), [validAmount, ordered]);
  const tooMuch = validAmount > due;
  const appliedTo = ordered
    .filter((i) => (allocations[i.key] ?? 0) > 0)
    .map((i) => `${i.kind === 'opening' ? 'previous balance' : formatDate(i.date)} (${formatINR(allocations[i.key])})`)
    .join(', ');

  // Opened from an invoice: start with that invoice's full balance.
  useEffect(() => {
    if (!open || !presetKey) return;
    const preset = items.find((i) => i.key === presetKey);
    if (preset && !(amount > 0)) setValue('amount', preset.balance);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetKey, items]);

  const loadingDues = Boolean(client) && (pending.isLoading || opening.isLoading);

  const submit = handleSubmit(async (values) => {
    setFailure(null);
    const problem =
      values.amount > due
        ? `${formatINR(values.amount)} is more than the ${formatINR(due)} this client owes.`
        : validateAllocation(values.amount, allocations, items);
    if (problem) {
      setFailure(problem);
      return;
    }
    try {
      const result = await recordPayment.mutateAsync({
        clientId: values.client_id,
        amount: values.amount,
        paymentDate: values.payment_date,
        paymentMethod: values.payment_method,
        referenceNumber: values.reference_number || null,
        notes: values.notes || null,
        allocations: toAllocationPayload(allocations, items),
        idempotencyKey: idempotencyKey.current,
      });
      idempotencyKey.current = newIdempotencyKey();
      toast.success(
        result.duplicate
          ? 'This payment was already recorded. It was not added twice.'
          : `Payment of ${formatINR(values.amount)} recorded for ${client?.business_name ?? 'client'}`,
      );
      onRecorded?.(result.payment_id);
      onClose();
    } catch (error) {
      // Keep the same key: retrying this exact payment must never record it twice.
      setFailure(errorMessage(error));
    }
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={recordPayment.isPending}
      size="md"
      title="Record payment"
      footer={
        <>
          <Button onClick={onClose} disabled={recordPayment.isPending}>
            Cancel
          </Button>
          <Button variant="primary" loading={recordPayment.isPending} disabled={!client || items.length === 0} onClick={() => void submit()}>
            Record payment
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-5">
        <ClientPicker
          value={client}
          onChange={(next) => {
            setClient(next);
            idempotencyKey.current = newIdempotencyKey();
          }}
          label="Client"
          error={errors.client_id?.message}
          autoFocus={!target?.clientId}
        />

        {client && loadingDues && <LoadingBlock label="Loading what this client owes…" />}
        {client && (pending.error || opening.error) && <Notice>{errorMessage(pending.error ?? opening.error)}</Notice>}

        {client && !loadingDues && items.length === 0 && !pending.error && (
          <Notice tone="info">{client.business_name} does not owe anything, so there is nothing to record a payment against.</Notice>
        )}

        {client && items.length > 0 && (
          <>
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                label="Amount received"
                required
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                prefix="₹"
                hint={`Total due from this client: ${formatINR(due)}`}
                error={errors.amount?.message}
                {...register('amount', numberValue())}
              />
              <TextField label="Payment date" required type="date" max={todayISO()} error={errors.payment_date?.message} {...register('payment_date')} />
              <SelectField label="Payment method" required error={errors.payment_method?.message} {...register('payment_method')}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </SelectField>
              <TextField label="Reference number" placeholder="UPI ref, cheque no., etc." autoComplete="off" error={errors.reference_number?.message} {...register('reference_number')} />
            </div>

            {validAmount > 0 && (
              <p className={`rounded-lg px-3.5 py-3 text-[15px] ${tooMuch ? 'bg-danger-soft text-danger' : 'bg-canvas text-ink'}`} role="status">
                {tooMuch
                  ? `${formatINR(validAmount)} is more than the ${formatINR(due)} this client owes.`
                  : `Will be applied to ${appliedTo}. Still due after this: ${formatINR(due - validAmount)}.`}
              </p>
            )}

            <TextAreaField label="Notes" rows={2} error={errors.notes?.message} {...register('notes')} />
          </>
        )}

        {failure && <Notice>{failure}</Notice>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
