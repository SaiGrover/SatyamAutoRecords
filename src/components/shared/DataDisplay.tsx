import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { STATUS_LABELS } from '@/lib/constants';
import { formatINR } from '@/lib/currency';
import { cn } from '@/lib/utils';
import type { InvoiceStatus } from '@/types';

// ------------------------------- page header --------------------------------

export function PageHeader({ icon: Icon, title, subtitle, actions }: { icon: LucideIcon; title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3.5">
        <Icon className="hidden size-9 shrink-0 text-accent sm:block" strokeWidth={1.75} aria-hidden />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-ink sm:text-[28px]">{title}</h1>
          {subtitle && <p className="mt-0.5 text-[15px] text-muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">{actions}</div>}
    </div>
  );
}

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('rounded-xl border border-line bg-surface', className)}>{children}</section>;
}

// ---------------------------------- money -----------------------------------

export function Money({ value, className, muteZero = false }: { value: number | null | undefined; className?: string; muteZero?: boolean }) {
  const amount = value ?? 0;
  return <span className={cn('tabular whitespace-nowrap', muteZero && amount === 0 && 'text-muted', className)}>{formatINR(amount)}</span>;
}

// ------------------------------- status badges ------------------------------

const BADGE = 'inline-flex items-center rounded-md px-2 py-0.5 text-[13px] font-medium whitespace-nowrap';

const INVOICE_TONES: Record<InvoiceStatus | 'overdue', string> = {
  paid: 'bg-success-soft text-success',
  partial: 'bg-warning-soft text-warning',
  unpaid: 'bg-danger-soft text-danger',
  overdue: 'bg-danger text-white',
  void: 'bg-canvas text-muted line-through',
};

export function StatusBadge({ status, overdue = false }: { status: InvoiceStatus; overdue?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={cn(BADGE, INVOICE_TONES[status])}>{STATUS_LABELS[status]}</span>
      {overdue && <span className={cn(BADGE, INVOICE_TONES.overdue)}>{STATUS_LABELS.overdue}</span>}
    </span>
  );
}

export function ClientStatusBadge({ status }: { status: 'paid' | 'outstanding' | 'overdue' }) {
  const map = {
    paid: ['Fully paid', INVOICE_TONES.paid],
    outstanding: ['Outstanding', INVOICE_TONES.partial],
    overdue: ['Overdue', INVOICE_TONES.overdue],
  } as const;
  return <span className={cn(BADGE, map[status][1])}>{map[status][0]}</span>;
}

// --------------------------------- tables -----------------------------------

export const TH = 'px-4 py-3 text-left text-sm font-semibold text-ink whitespace-nowrap';
export const TD = 'px-4 py-3.5 text-[15px] text-ink align-middle';

// -------------------------------- pagination --------------------------------

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  noun?: string;
}

export function Pagination({ page, pageSize, total, onPageChange, noun = 'records' }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const stepper = 'inline-flex size-10 items-center justify-center rounded-lg border border-line-strong bg-surface text-ink hover:bg-canvas disabled:opacity-40';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
      <p className="text-[15px] text-muted">
        Showing <span className="tabular font-medium text-ink">{from}–{to}</span> of{' '}
        <span className="tabular font-medium text-ink">{total}</span> {noun}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className={stepper} onClick={() => onPageChange(page - 1)} disabled={page <= 1} aria-label="Previous page">
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <span className="tabular inline-flex h-10 min-w-10 items-center justify-center rounded-lg bg-accent px-3 text-[15px] font-semibold text-white" aria-current="page">
          {page}
        </span>
        <span className="tabular text-[15px] text-muted">of {pages}</span>
        <button type="button" className={stepper} onClick={() => onPageChange(page + 1)} disabled={page >= pages} aria-label="Next page">
          <ChevronRight className="size-5" aria-hidden />
        </button>
      </div>
    </div>
  );
}

// ------------------------------ definition list -----------------------------

export function Detail({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-0.5 text-[15px] text-ink">{children}</dd>
    </div>
  );
}
