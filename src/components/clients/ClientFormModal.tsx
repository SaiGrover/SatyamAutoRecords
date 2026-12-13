import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/shared/Button';
import { Notice } from '@/components/shared/Feedback';
import { numberValue, TextAreaField, TextField } from '@/components/shared/Field';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { useCreateClient, useUpdateClient } from '@/hooks/useClients';
import { todayISO } from '@/lib/date';
import { AppError, errorMessage } from '@/lib/utils';
import { clientSchema, emptyClientForm, type ClientFormValues } from '@/schemas/clientSchema';
import type { Client } from '@/types';

interface ClientFormModalProps {
  open: boolean;
  onClose: () => void;
  /** Edit this client; omit to create a new one. */
  client?: Client | null;
  initialName?: string;
  /** The owner already looked at the similar clients and chose "create new". */
  confirmedDistinct?: boolean;
  onSaved?: (client: { id: string; business_name: string }) => void;
  /** Called when the owner decides to use the existing client the database pointed to. */
  onUseExisting?: (clientId: string) => void;
}

function toFormValues(client: Client): ClientFormValues {
  return {
    business_name: client.business_name,
    contact_person: client.contact_person ?? '',
    phone: client.phone ?? '',
    alternate_phone: client.alternate_phone ?? '',
    whatsapp_number: client.whatsapp_number ?? '',
    gstin: client.gstin ?? '',
    address: client.address ?? '',
    city: client.city ?? '',
    state: client.state ?? '',
    pincode: client.pincode ?? '',
    notes: client.notes ?? '',
    opening_balance: 0,
    opening_date: '',
  };
}

export function ClientFormModal({ open, onClose, client, initialName, confirmedDistinct = false, onSaved, onUseExisting }: ClientFormModalProps) {
  const editing = Boolean(client);
  const toast = useToast();
  const createClient = useCreateClient();
  const updateClient = useUpdateClient(client?.id ?? '');
  const [conflict, setConflict] = useState<AppError | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<ClientFormValues>({ resolver: zodResolver(clientSchema), defaultValues: emptyClientForm });

  useEffect(() => {
    if (!open) return;
    setConflict(null);
    setFailure(null);
    reset(client ? toFormValues(client) : { ...emptyClientForm, business_name: initialName ?? '', opening_date: todayISO() });
  }, [open, client, initialName, reset]);

  const saving = createClient.isPending || updateClient.isPending;
  const openingBalance = watch('opening_balance');

  const save = async (values: ClientFormValues, confirmDistinct: boolean) => {
    setFailure(null);
    setConflict(null);
    try {
      if (editing && client) {
        await updateClient.mutateAsync(values);
        toast.success('Client details saved');
        onSaved?.({ id: client.id, business_name: values.business_name.trim() });
      } else {
        const id = await createClient.mutateAsync({ values, confirmDistinct });
        toast.success(`${values.business_name.trim()} added`);
        onSaved?.({ id, business_name: values.business_name.trim() });
      }
      onClose();
    } catch (error) {
      if (error instanceof AppError && (error.reason === 'SIMILAR_CLIENT_EXISTS' || error.reason === 'CLIENT_EXISTS')) setConflict(error);
      else setFailure(errorMessage(error));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={saving}
      size="lg"
      title={editing ? 'Edit client' : 'New client'}
      description={editing ? undefined : 'Only the business name is required. The rest can be filled in later.'}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" loading={saving} onClick={handleSubmit((v) => save(v, confirmedDistinct))}>
            {editing ? 'Save changes' : 'Add client'}
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit((v) => save(v, confirmedDistinct))} noValidate className="space-y-5">
        {conflict?.reason === 'CLIENT_EXISTS' && (
          <Notice tone="warning">
            <p>{conflict.message}</p>
            {onUseExisting && conflict.hint && (
              <Button
                size="sm"
                variant="primary"
                className="mt-3"
                onClick={() => {
                  onUseExisting(conflict.hint!);
                  onClose();
                }}
              >
                Use the existing client
              </Button>
            )}
          </Notice>
        )}
        {conflict?.reason === 'SIMILAR_CLIENT_EXISTS' && (
          <Notice tone="warning">
            <p>{conflict.message}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {onUseExisting && conflict.hint && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onUseExisting(conflict.hint!);
                    onClose();
                  }}
                >
                  Use the existing client
                </Button>
              )}
              <Button size="sm" loading={saving} onClick={handleSubmit((v) => save(v, true))}>
                It is a different business, add it
              </Button>
            </div>
          </Notice>
        )}
        {failure && <Notice>{failure}</Notice>}

        <TextField label="Business name" required autoFocus autoComplete="off" error={errors.business_name?.message} {...register('business_name')} />

        <div className="grid gap-5 sm:grid-cols-2">
          <TextField label="Contact person" autoComplete="off" error={errors.contact_person?.message} {...register('contact_person')} />
          <TextField label="Phone number" inputMode="tel" autoComplete="off" error={errors.phone?.message} {...register('phone')} />
          <TextField
            label="WhatsApp number"
            inputMode="tel"
            autoComplete="off"
            hint="Used for “Share on WhatsApp”. Leave empty to use the phone number."
            error={errors.whatsapp_number?.message}
            {...register('whatsapp_number')}
          />
          <TextField label="Alternate phone" inputMode="tel" autoComplete="off" error={errors.alternate_phone?.message} {...register('alternate_phone')} />
          <TextField label="GSTIN" autoComplete="off" className="uppercase" placeholder="07ABCDE1234F1Z5" error={errors.gstin?.message} {...register('gstin')} />
          <TextField label="Pincode" inputMode="numeric" autoComplete="off" error={errors.pincode?.message} {...register('pincode')} />
        </div>

        <TextField label="Address" autoComplete="off" error={errors.address?.message} {...register('address')} />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField label="City" autoComplete="off" error={errors.city?.message} {...register('city')} />
          <TextField label="State" autoComplete="off" error={errors.state?.message} {...register('state')} />
        </div>
        <TextAreaField label="Notes" rows={2} error={errors.notes?.message} {...register('notes')} />

        {!editing && (
          <fieldset className="rounded-xl border border-line bg-canvas p-4">
            <legend className="px-1 text-sm font-semibold text-ink">Opening balance</legend>
            <p className="mb-4 text-sm text-muted">
              Money this client already owed before you started using this software. It is saved as its own ledger entry and can be paid off like an invoice.
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField
                label="Amount owed"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                prefix="₹"
                error={errors.opening_balance?.message}
                {...register('opening_balance', numberValue(0))}
              />
              <TextField
                label="As on date"
                type="date"
                max={todayISO()}
                hint={openingBalance > 0 ? undefined : "Only used when an amount is entered"}
                error={errors.opening_date?.message}
                {...register('opening_date')}
              />
            </div>
          </fieldset>
        )}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
