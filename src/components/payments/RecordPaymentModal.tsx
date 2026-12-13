import { zodResolver } from '@hookform/resolvers/zod';
import { Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { ClientPicker, type PickedClient } from '@/components/clients/ClientPicker';
import { Button } from '@/components/shared/Button';
import { Money } from '@/components/shared/DataDisplay';
import { LoadingBlock, Notice } from '@/components/shared/Feedback';
import { numberValue, SelectField, TextAreaField, TextField } from '@/components/shared/Field';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { useClient, useOpeningBalance } from '@/hooks/useClients';
import { useRecordPayment } from '@/hooks/usePayments';
import { useSettings } from '@/hooks/useSettings';
import { usePendingInvoices } from '@/hooks/useTransactions';
import { PAYMENT_METHODS } from '@/lib/constants';
import { formatINR, subtractMoney } from '@/lib/currency';
import { formatDate, todayISO } from '@/lib/date';
import { errorMessage, newIdempotencyKey } from '@/lib/utils';
import { paymentSchema, type PaymentFormValues } from '@/schemas/paymentSchema';
import { allocatedTotal, autoAllocate, toAllocationPayload, totalDue, validateAllocation, type AllocationMap, type PayableItem } from '@/utils/allocation';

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
  const [allocations, setAllocations] = useState<AllocationMap>({});
  const [touchedAllocations, setTouchedAllocations] = useState(false);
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
    setAllocations({});
    setTouchedAllocations(false);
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
        key: `opening:${opening.data.id}`, kind: 'opening', id: opening.data.id, label: 'Opening balance',
        date: opening.data.effective_date, dueDate: null, total: opening.data.amount, balance: opening.data.balance,
      });
    }
    for (const row of pending.data ?? []) {
      list.push({
        key: `invoice:${row.id}`, kind: 'invoice', id: row.id, label: `invoice ${row.invoice_number}`,
        date: row.transaction_date, dueDate: row.due_date, total: row.total_amount, balance: row.balance,
      });
    }
    return list;
  }, [opening.data, pending.data]);

  const amount = watch('amount');
  const due = totalDue(items);
  const presetKey = target?.transactionId ? `invoice:${target.transactionId}` : null;

  // Until the owner edits the split by hand, keep it in step with the amount:
  // the chosen invoice first (when opened from an invoice), then oldest first.
  useEffect(() => {
    if (touchedAllocations || items.length === 0) return;
    const value = Number.isFinite(amount) ? amount : 0;
    const ordered = presetKey ? [...items.filter((i) => i.key === presetKey), ...items.filter((i) => i.key !== presetKey)] : items;
    setAllocations(autoAllocate(value, ordered));
  }, [amount, items, presetKey, touchedAllocations]);

  // Opened from an invoice: start with that invoice's full balance.
  useEffect(() => {
    if (!open || !presetKey || touchedAllocations) return;
    const preset = items.find((i) => i.key === presetKey);
    if (preset && !(amount > 0)) setValue('amount', preset.balance);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, presetKey, items]);

  const applied = allocatedTotal(allocations);
  const unapplied = subtractMoney(Number.isFinite(amount) ? amount : 0, applied);
  const allocationError = amount > 0 && items.length > 0 ? validateAllocation(amount, allocations, items) : null;
  const loadingDues = Boolean(client) && (pending.isLoading || opening.isLoading);

  const submit = handleSubmit(async (values) => {
    setFailure(null);
    const problem = validateAllocation(values.amount, allocations, items);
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
      size="lg"
      title="Record payment"
      description="Every payment is saved as a receipt and applied to one or more invoices."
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
            setAllocations({});
            setTouchedAllocations(false);
            idempotencyKey.current = newIdempotencyKey();
          }}
          label="Client"
          error={errors.client_id?.message}
          autoFocus={!target?.clientId}
        />

        {client && loadingDues && <LoadingBlock label="Loading pending invoices…" />}
        {client && (pending.error || opening.error) && <Notice>{errorMessage(pending.error ?? opening.error)}</Notice>}

        {client && !loadingDues && items.length === 0 && !pending.error && (
          <Notice tone="info">{client.business_name} has no pending invoices, so there is nothing to record a payment against.</Notice>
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

            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[15px] font-semibold text-ink">Apply to invoices</h3>
                <Button
                  size="sm"
                  icon={Wand2}
                  disabled={!(amount > 0)}
                  onClick={() => {
                    setTouchedAllocations(true);
                    setAllocations(autoAllocate(amount, items));
                  }}
                >
                  Apply to oldest first
                </Button>
              </div>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[520px] text-[15px]">
                  <thead className="bg-canvas text-left text-sm font-semibold text-ink">
                    <tr>
                      <th className="px-3 py-2.5">Invoice</th>
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5 text-right">Due</th>
                      <th className="w-40 px-3 py-2.5 text-right">Apply now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => {
                      const value = allocations[item.key] ?? 0;
                      const over = value > item.balance;
                      return (
                        <tr key={item.key} className="border-t border-line">
                          <td className="px-3 py-2.5 font-medium capitalize">{item.label.replace(/^invoice /, '')}</td>
                          <td className="px-3 py-2.5 text-muted">{formatDate(item.date)}</td>
                          <td className="px-3 py-2.5 text-right">
                            <Money value={item.balance} />
                          </td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0"
                              aria-label={`Amount to apply to ${item.label}`}
                              value={value === 0 ? '' : value}
                              placeholder="0"
                              onChange={(e) => {
                                setTouchedAllocations(true);
                                idempotencyKey.current = newIdempotencyKey();
                                const next = e.target.value === '' ? 0 : Number(e.target.value);
                                setAllocations((current) => ({ ...current, [item.key]: Number.isFinite(next) ? next : 0 }));
                              }}
                              className={`tabular h-10 w-full rounded-lg border bg-surface px-3 text-right text-[15px] focus:ring-2 focus:ring-accent/20 focus:outline-none ${over ? 'border-danger' : 'border-line-strong focus:border-accent'}`}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t border-line bg-canvas text-[15px] font-semibold">
                    <tr>
                      <td className="px-3 py-2.5" colSpan={2}>
                        Applied
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Money value={due} />
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Money value={applied} />
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {amount > 0 && (
                <p className={`mt-2 text-sm ${allocationError ? 'text-danger' : 'text-success'}`} role="status">
                  {allocationError ?? `The full ${formatINR(amount)} is applied. Remaining payment: ${formatINR(unapplied)}.`}
                </p>
              )}
            </div>

            <TextAreaField label="Notes" rows={2} error={errors.notes?.message} {...register('notes')} />
          </>
        )}

        {failure && <Notice>{failure}</Notice>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
