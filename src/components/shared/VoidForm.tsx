import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { errorMessage } from '@/lib/utils';
import { voidSchema, type VoidFormValues } from '@/schemas/paymentSchema';
import { Button } from './Button';
import { Notice } from './Feedback';
import { TextAreaField } from './Field';

interface VoidFormProps {
  what: 'transaction' | 'payment';
  explanation: string;
  onConfirm: (reason: string) => Promise<void>;
  onCancel: () => void;
}

/** Records are never deleted. Voiding keeps the record and its history but removes it from every balance. */
export function VoidForm({ what, explanation, onConfirm, onCancel }: VoidFormProps) {
  const [failure, setFailure] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<VoidFormValues>({ resolver: zodResolver(voidSchema), defaultValues: { reason: '' } });

  const submit = handleSubmit(async ({ reason }) => {
    setFailure(null);
    try {
      await onConfirm(reason);
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4 rounded-xl border border-danger/30 bg-danger-soft/50 p-4" noValidate>
      <p className="text-[15px] text-ink">{explanation}</p>
      <TextAreaField label={`Reason for voiding this ${what}`} required rows={2} autoFocus error={errors.reason?.message} {...register('reason')} />
      {failure && <Notice>{failure}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onCancel} disabled={isSubmitting}>
          Keep {what}
        </Button>
        <Button variant="danger" type="submit" loading={isSubmitting}>
          Void {what}
        </Button>
      </div>
    </form>
  );
}
