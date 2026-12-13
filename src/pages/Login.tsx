import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { BrandMark, BrandName } from '@/components/layout/Sidebar';
import { Button } from '@/components/shared/Button';
import { FullPageSpinner, Notice } from '@/components/shared/Feedback';
import { TextField } from '@/components/shared/Field';
import { APP_NAME } from '@/lib/constants';
import { errorMessage } from '@/lib/utils';

export default function Login() {
  const { session, loading, signIn, sendPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'signin' | 'reset'>('signin');
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  if (loading) return <FullPageSpinner />;
  if (session) return <Navigate to="/" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setFailure('Enter your email address.');
    if (mode === 'signin' && !password) return setFailure('Enter your password.');
    setSubmitting(true);
    try {
      if (mode === 'signin') await signIn(email, password);
      else {
        await sendPasswordReset(email);
        setResetSent(true);
      }
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas lg:flex-row">
      <div className="flex flex-col items-center justify-center bg-sidebar px-8 py-10 text-center text-white lg:w-[42%] lg:py-0">
        <BrandMark className="size-20 text-white lg:size-28" />
        <BrandName name={APP_NAME} className="mt-5 block text-3xl font-semibold tracking-tight lg:text-4xl" />
        <p className="mt-3 max-w-xs text-base text-white/75">Client accounts, transactions and payments for the shop, in one ledger.</p>
      </div>

      <div className="flex flex-1 items-center justify-center px-5 py-10">
        <form onSubmit={(e) => void submit(e)} noValidate className="w-full max-w-sm space-y-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{mode === 'signin' ? 'Sign in to the ledger' : 'Reset your password'}</h1>
            <p className="mt-1.5 text-[15px] text-muted">
              {mode === 'signin' ? 'Use the owner account for this business.' : 'We will email you a link to choose a new password.'}
            </p>
          </div>

          {failure && <Notice>{failure}</Notice>}
          {resetSent && mode === 'reset' && <Notice tone="success">If an account exists for {email.trim()}, a reset link is on its way. Open it on this device.</Notice>}

          <TextField label="Email" type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
          {mode === 'signin' && (
            <TextField label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          )}

          <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full">
            {mode === 'signin' ? 'Sign in' : 'Send reset link'}
          </Button>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'signin' ? 'reset' : 'signin');
              setFailure(null);
              setResetSent(false);
            }}
            className="block w-full text-center text-[15px] font-medium text-accent underline-offset-4 hover:underline"
          >
            {mode === 'signin' ? 'Forgot your password?' : 'Back to sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
