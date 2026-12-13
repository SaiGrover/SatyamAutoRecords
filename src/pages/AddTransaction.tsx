import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, CirclePlus, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { ClientPicker, type PickedClient } from '@/components/clients/ClientPicker';
import { useOverlays } from '@/components/layout/Overlays';
import { Button, IconButton } from '@/components/shared/Button';
import { Money, PageHeader, Panel } from '@/components/shared/DataDisplay';
import { Notice } from '@/components/shared/Feedback';
import { numberValue, SelectField, TextAreaField, TextField } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';
import { useClient } from '@/hooks/useClients';
import { useSettings } from '@/hooks/useSettings';
import { useCreateTransaction, useSuggestedInvoiceNumber } from '@/hooks/useTransactions';
import { PAYMENT_METHODS } from '@/lib/constants';
import { formatINR, lineTotal, subtractMoney } from '@/lib/currency';
import { todayISO } from '@/lib/date';
import { AppError, errorMessage, newIdempotencyKey } from '@/lib/utils';
import { orderTotal, transactionSchema, type TransactionFormValues } from '@/schemas/transactionSchema';

const BLANK_ITEM = { item_description: '', quantity: 1, unit_price: undefined as unknown as number };

function blankForm(method: TransactionFormValues['payment_method'] = 'cash'): TransactionFormValues {
  return {
    client_id: '',
    invoice_number: '',
    transaction_date: todayISO(),
    due_date: '',
    description: '',
    notes: '',
    items: [{ ...BLANK_ITEM }],
    initial_payment: 0,
    payment_method: method,
    payment_reference: '',
  };
}

interface SavedInvoice {
  transactionId: string;
  invoiceNumber: string;
  clientId: string;
  clientName: string;
  total: number;
  paid: number;
  duplicate: boolean;
}

export default function AddTransaction() {
  const toast = useToast();
  const { openInvoice } = useOverlays();
  const [params] = useSearchParams();
  const presetClientId = params.get('client') ?? undefined;
  const presetClient = useClient(presetClientId);
  const settings = useSettings();
  const suggested = useSuggestedInvoiceNumber();
  const createTransaction = useCreateTransaction();

  const [client, setClient] = useState<PickedClient | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedInvoice | null>(null);
  // One key per invoice being entered. Sending the same form twice (double
  // click, retry after a dropped connection) reuses it, so the database
  // stores the invoice and its payment exactly once.
  const idempotencyKey = useRef(newIdempotencyKey());

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    getValues,
    setError,
    formState: { errors, dirtyFields },
  } = useForm<TransactionFormValues>({ resolver: zodResolver(transactionSchema), defaultValues: blankForm() });
  const { fields, append, remove } = useFieldArray({ control, name: 'items' });

  const items = useWatch({ control, name: 'items' });
  const initialPayment = useWatch({ control, name: 'initial_payment' });
  const total = orderTotal(items ?? []);
  const paying = Number.isFinite(initialPayment) ? initialPayment : 0;
  const balance = subtractMoney(total, paying);

  useEffect(() => {
    if (presetClient.data && !client && !saved) setClient({ id: presetClient.data.id, business_name: presetClient.data.business_name });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presetClient.data]);

  useEffect(() => {
    setValue('client_id', client?.id ?? '', { shouldValidate: Boolean(client) });
  }, [client, setValue]);

  // Offer the next invoice number, but never overwrite what the owner typed.
  useEffect(() => {
    if (suggested.data && !dirtyFields.invoice_number && !getValues('invoice_number')) setValue('invoice_number', suggested.data);
  }, [suggested.data, dirtyFields.invoice_number, getValues, setValue]);

  useEffect(() => {
    if (settings.data && !dirtyFields.payment_method) setValue('payment_method', settings.data.default_payment_method);
  }, [settings.data, dirtyFields.payment_method, setValue]);

  const submit = handleSubmit(async (values) => {
    setFailure(null);
    try {
      const result = await createTransaction.mutateAsync({
        clientId: values.client_id,
        invoiceNumber: values.invoice_number,
        transactionDate: values.transaction_date,
        dueDate: values.due_date || null,
        description: values.description || null,
        notes: values.notes || null,
        items: values.items,
        initialPayment: values.initial_payment,
        paymentMethod: values.initial_payment > 0 ? values.payment_method : null,
        paymentReference: values.initial_payment > 0 ? values.payment_reference || null : null,
        idempotencyKey: idempotencyKey.current,
      });
      const invoiceTotal = orderTotal(values.items);
      setSaved({
        transactionId: result.transaction_id,
        invoiceNumber: values.invoice_number,
        clientId: values.client_id,
        clientName: client?.business_name ?? '',
        total: invoiceTotal,
        paid: values.initial_payment,
        duplicate: result.duplicate,
      });
      toast.success(result.duplicate ? 'This transaction was already saved. It was not added twice.' : `Invoice ${values.invoice_number} saved`);
    } catch (error) {
      if (error instanceof AppError && error.reason === 'DUPLICATE_INVOICE') {
        setError('invoice_number', { message: error.message }, { shouldFocus: true });
        void suggested.refetch();
      } else {
        // The key is kept: retrying this same invoice can never create it twice.
        setFailure(errorMessage(error));
      }
    }
  });

  const startNext = (sameClient: boolean) => {
    idempotencyKey.current = newIdempotencyKey();
    setSaved(null);
    setFailure(null);
    reset(blankForm(settings.data?.default_payment_method));
    if (!sameClient) setClient(null);
    else setValue('client_id', client?.id ?? '');
    // The cached suggestion may already be the new number, so fill it in explicitly.
    void suggested.refetch().then((result) => {
      if (result.data && !getValues('invoice_number')) setValue('invoice_number', result.data);
    });
    window.scrollTo({ top: 0 });
  };

  if (saved) {
    return (
      <>
        <PageHeader icon={CirclePlus} title="Add Transaction" />
        <Panel className="mx-auto max-w-2xl p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <CheckCircle2 className="size-10 shrink-0 text-success" aria-hidden />
            <div>
              <h2 className="text-xl font-semibold text-ink">Invoice {saved.invoiceNumber} saved</h2>
              <p className="mt-1 text-[15px] text-muted">
                {saved.clientName}
                {saved.duplicate ? '. This invoice had already been saved, so nothing was added twice.' : ''}
              </p>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-3 gap-4 rounded-xl border border-line p-4 text-center">
            <div>
              <dt className="text-sm text-muted">Order total</dt>
              <dd className="mt-1 text-lg font-semibold"><Money value={saved.total} /></dd>
            </div>
            <div>
              <dt className="text-sm text-muted">Paid now</dt>
              <dd className="mt-1 text-lg font-semibold text-success"><Money value={saved.paid} /></dd>
            </div>
            <div>
              <dt className="text-sm text-muted">Balance</dt>
              <dd className="mt-1 text-lg font-semibold"><Money value={subtractMoney(saved.total, saved.paid)} /></dd>
            </div>
          </dl>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button variant="primary" icon={Plus} onClick={() => startNext(true)}>
              Another for {saved.clientName}
            </Button>
            <Button onClick={() => startNext(false)}>Add for a different client</Button>
            <Button onClick={() => openInvoice(saved.transactionId)}>View invoice</Button>
            <Link to={`/clients/${saved.clientId}`} className="inline-flex h-11 items-center rounded-lg px-4 text-[15px] font-medium text-accent hover:bg-accent-soft">
              Open client account
            </Link>
          </div>
        </Panel>
      </>
    );
  }

  const itemsError = (errors.items as { message?: string; root?: { message?: string } } | undefined)?.message ?? errors.items?.root?.message;

  return (
    <>
      <PageHeader icon={CirclePlus} title="Add Transaction" subtitle="Record an order and any payment received with it" />

      <form onSubmit={(e) => void submit(e)} noValidate className="mx-auto max-w-5xl space-y-5">
        <Panel className="p-5 sm:p-6">
          <ClientPicker value={client} onChange={setClient} allowCreate autoFocus={!presetClientId} error={errors.client_id?.message} />
        </Panel>

        {/* Locked until a client is chosen. 'inert' (not 'disabled') keeps the form values intact. */}
        <div inert={!client} className={client ? 'space-y-5' : 'space-y-5 opacity-50'}>
          <Panel className="p-5 sm:p-6">
            <div className="grid gap-5 sm:grid-cols-3">
              <TextField label="Invoice number" required autoComplete="off" error={errors.invoice_number?.message} {...register('invoice_number')} />
              <TextField label="Transaction date" required type="date" max={todayISO()} error={errors.transaction_date?.message} {...register('transaction_date')} />
              <TextField label="Due date" type="date" hint="Leave empty if there is no due date" error={errors.due_date?.message} {...register('due_date')} />
            </div>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <h2 className="text-base font-semibold text-ink">Parts and items</h2>
            <div className="mt-4 space-y-4">
              {fields.map((field, index) => {
                const row = items?.[index];
                const amount = lineTotal(Number(row?.quantity) || 0, Number(row?.unit_price) || 0);
                const rowErrors = errors.items?.[index];
                return (
                  <div key={field.id} className="grid grid-cols-12 items-start gap-3 rounded-xl border border-line p-3 sm:border-0 sm:p-0">
                    <TextField
                      label="Part / description"
                      wrapperClassName="col-span-12 sm:col-span-5"
                      autoComplete="off"
                      placeholder="e.g. Brake pads, front"
                      error={rowErrors?.item_description?.message}
                      {...register(`items.${index}.item_description`)}
                    />
                    <TextField
                      label="Quantity"
                      wrapperClassName="col-span-4 sm:col-span-2"
                      type="number"
                      inputMode="decimal"
                      step="0.001"
                      min="0"
                      error={rowErrors?.quantity?.message}
                      {...register(`items.${index}.quantity`, numberValue())}
                    />
                    <TextField
                      label="Unit price"
                      wrapperClassName="col-span-8 sm:col-span-2"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      prefix="₹"
                      error={rowErrors?.unit_price?.message}
                      {...register(`items.${index}.unit_price`, numberValue())}
                    />
                    <div className="col-span-9 sm:col-span-2">
                      <p className="mb-1.5 text-sm font-medium text-ink">Amount</p>
                      <p className="flex h-11 items-center justify-end rounded-lg bg-canvas px-3 text-[15px] font-semibold">
                        <Money value={amount} />
                      </p>
                    </div>
                    <div className="col-span-3 flex justify-end pt-7 sm:col-span-1">
                      <IconButton icon={Trash2} label={`Remove item ${index + 1}`} disabled={fields.length === 1} onClick={() => remove(index)} />
                    </div>
                  </div>
                );
              })}
            </div>
            {itemsError && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {itemsError}
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
              <Button icon={Plus} onClick={() => append({ ...BLANK_ITEM })}>
                Add another item
              </Button>
              <p className="text-base text-muted">
                Order total <Money value={total} className="ml-2 text-2xl font-semibold text-ink" />
              </p>
            </div>
            <div className="mt-5">
              <TextField
                label="Description"
                hint="Shown in the ledger. Leave empty to use the item names."
                autoComplete="off"
                error={errors.description?.message}
                {...register('description')}
              />
            </div>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <h2 className="text-base font-semibold text-ink">Payment received now</h2>
            <p className="mt-1 text-sm text-muted">Enter 0 if the client has not paid anything yet. More payments can be recorded later.</p>
            <div className="mt-4 grid gap-5 sm:grid-cols-3">
              <div>
                <TextField
                  label="Initial payment"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  prefix="₹"
                  error={errors.initial_payment?.message}
                  {...register('initial_payment', numberValue(0))}
                />
                <button
                  type="button"
                  className="mt-2 text-sm font-medium text-accent underline-offset-4 hover:underline disabled:text-muted"
                  disabled={total <= 0}
                  onClick={() => setValue('initial_payment', total, { shouldValidate: true, shouldDirty: true })}
                >
                  Paid in full ({formatINR(total)})
                </button>
              </div>
              <SelectField label="Payment method" hint={paying > 0 ? undefined : 'Used only when a payment is entered'} error={errors.payment_method?.message} {...register('payment_method')}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </SelectField>
              <TextField label="Reference number" placeholder="UPI ref, cheque no., etc." autoComplete="off" error={errors.payment_reference?.message} {...register('payment_reference')} />
            </div>
            <div className="mt-5">
              <TextAreaField label="Notes" rows={2} error={errors.notes?.message} {...register('notes')} />
            </div>
          </Panel>

          {failure && <Notice>{failure}</Notice>}

          <div className="sticky bottom-20 z-20 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-surface px-5 py-4 shadow-panel lg:bottom-4">
            <dl className="flex flex-wrap gap-x-8 gap-y-1">
              <div>
                <dt className="text-sm text-muted">Order total</dt>
                <dd className="text-lg font-semibold"><Money value={total} /></dd>
              </div>
              <div>
                <dt className="text-sm text-muted">Paid now</dt>
                <dd className="text-lg font-semibold text-success"><Money value={paying} /></dd>
              </div>
              <div>
                <dt className="text-sm text-muted">Balance after saving</dt>
                <dd className={`text-lg font-semibold ${balance < 0 ? 'text-danger' : ''}`}><Money value={balance} /></dd>
              </div>
            </dl>
            <Button type="submit" variant="primary" size="lg" loading={createTransaction.isPending} disabled={!client}>
              Save transaction
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
