import { AlertTriangle, Loader2, type LucideIcon } from 'lucide-react';
import { missingSupabaseSettings } from '@/lib/supabase';
import type { ReactNode } from 'react';
import { APP_NAME } from '@/lib/constants';
import { cn, errorMessage } from '@/lib/utils';
import { Button } from './Button';

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-5 animate-spin text-muted', className)} aria-hidden />;
}

export function FullPageSpinner() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas" role="status" aria-label="Loading">
      <Spinner className="size-7" />
    </div>
  );
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-14 text-muted" role="status">
      <Spinner />
      <span className="text-[15px]">{label}</span>
    </div>
  );
}

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  message?: string;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, message, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-accent-soft text-accent">
        <Icon className="size-7" aria-hidden />
      </span>
      <h3 className="mt-4 text-base font-semibold text-ink">{title}</h3>
      {message && <p className="mt-1 max-w-sm text-[15px] text-muted">{message}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center" role="alert">
      <span className="flex size-14 items-center justify-center rounded-full bg-danger-soft text-danger">
        <AlertTriangle className="size-7" aria-hidden />
      </span>
      <h3 className="mt-4 text-base font-semibold text-ink">This could not be loaded</h3>
      <p className="mt-1 max-w-md text-[15px] text-muted">{errorMessage(error)}</p>
      {onRetry && (
        <Button className="mt-5" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Inline error for forms and dialogs. */
export function Notice({ tone = 'danger', children }: { tone?: 'danger' | 'warning' | 'info' | 'success'; children: ReactNode }) {
  const tones = {
    danger: 'border-danger/30 bg-danger-soft text-[#8f2f2f]',
    warning: 'border-warning/30 bg-warning-soft text-[#7a4a0f]',
    info: 'border-line-strong bg-accent-soft text-ink',
    success: 'border-success/30 bg-success-soft text-[#1c5f43]',
  };
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('rounded-lg border px-4 py-3 text-[15px] leading-relaxed', tones[tone])}>
      {children}
    </div>
  );
}

/** Shown instead of the app when it was built without its Supabase settings. */
export function SetupNotice() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <div className="max-w-lg rounded-2xl border border-line bg-surface p-8 shadow-panel">
        <h1 className="text-xl font-semibold text-ink">{APP_NAME} is not connected to its database yet</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          Create a file named <code className="rounded bg-canvas px-1.5 py-0.5 text-ink">.env.local</code> in the project folder (or add these in
          Vercel → Settings → Environment Variables) and restart:
        </p>
        <pre className="mt-4 overflow-x-auto rounded-lg bg-canvas p-4 text-sm text-ink">
          {'VITE_SUPABASE_URL=https://your-project.supabase.co\nVITE_SUPABASE_ANON_KEY=your-publishable-key'}
        </pre>
        {missingSupabaseSettings.length > 0 && (
          <p className="mt-4 text-[15px] leading-relaxed text-ink">
            Missing in this build: <strong>{missingSupabaseSettings.join(' and ')}</strong>. On Vercel, check the name is spelled exactly like this, that
            it is ticked for Production, then redeploy.
          </p>
        )}
      </div>
    </div>
  );
}
