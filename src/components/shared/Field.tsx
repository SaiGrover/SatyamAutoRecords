import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const CONTROL =
  'block w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] text-ink placeholder:text-muted/70 ' +
  'transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 disabled:bg-canvas disabled:text-muted';

interface FieldShellProps {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

function FieldShell({ label, htmlFor, error, hint, required, className, children }: FieldShellProps) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
        {required && <span className="ml-0.5 text-danger" aria-hidden> *</span>}
      </label>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} role="alert" className="mt-1.5 text-sm text-danger">
          {error}
        </p>
      ) : (
        hint && <p className="mt-1.5 text-sm text-muted">{hint}</p>
      )}
    </div>
  );
}

interface CommonProps {
  label: string;
  error?: string;
  hint?: string;
  wrapperClassName?: string;
}

export const TextField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & CommonProps & { prefix?: string }>(
  function TextField({ label, error, hint, wrapperClassName, className, id, required, prefix, ...props }, ref) {
    const generated = useId();
    const inputId = id ?? generated;
    return (
      <FieldShell label={label} htmlFor={inputId} error={error} hint={hint} required={required} className={wrapperClassName}>
        <div className="relative">
          {prefix && (
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[15px] text-muted" aria-hidden>
              {prefix}
            </span>
          )}
          <input
            ref={ref}
            id={inputId}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${inputId}-error` : undefined}
            className={cn(CONTROL, 'h-11', prefix && 'pl-8', error && 'border-danger focus:border-danger focus:ring-danger/20', className)}
            {...props}
          />
        </div>
      </FieldShell>
    );
  },
);

export const SelectField = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & CommonProps>(function SelectField(
  { label, error, hint, wrapperClassName, className, id, required, children, ...props },
  ref,
) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <FieldShell label={label} htmlFor={inputId} error={error} hint={hint} required={required} className={wrapperClassName}>
      <select
        ref={ref}
        id={inputId}
        aria-invalid={Boolean(error)}
        className={cn(CONTROL, 'h-11 pr-8', error && 'border-danger', className)}
        {...props}
      >
        {children}
      </select>
    </FieldShell>
  );
});

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & CommonProps>(function TextAreaField(
  { label, error, hint, wrapperClassName, className, id, required, rows = 3, ...props },
  ref,
) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <FieldShell label={label} htmlFor={inputId} error={error} hint={hint} required={required} className={wrapperClassName}>
      <textarea
        ref={ref}
        id={inputId}
        rows={rows}
        aria-invalid={Boolean(error)}
        className={cn(CONTROL, 'py-2.5 leading-relaxed', error && 'border-danger', className)}
        {...props}
      />
    </FieldShell>
  );
});

/** Compact, label-less controls for filter bars (the accessible name comes from aria-label). */
export const FilterSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { 'aria-label': string }>(function FilterSelect(
  { className, children, ...props },
  ref,
) {
  return (
    <select ref={ref} className={cn(CONTROL.replace('block w-full ', ''), 'h-11 min-w-36 pr-8 font-medium', className)} {...props}>
      {children}
    </select>
  );
});

export const FilterInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { 'aria-label': string }>(function FilterInput(
  { className, ...props },
  ref,
) {
  return <input ref={ref} className={cn(CONTROL, 'h-11', className)} {...props} />;
});

/** For react-hook-form number inputs: an empty box becomes `empty` instead of NaN. */
export function numberValue(empty: number | undefined = undefined) {
  return { setValueAs: (value: unknown) => (value === '' || value === null || value === undefined ? empty : Number(value)) };
}
