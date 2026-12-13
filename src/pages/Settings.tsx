import { Database, Download, ImageUp, LogOut, Settings as SettingsIcon, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/shared/Button';
import { PageHeader, Panel } from '@/components/shared/DataDisplay';
import { ErrorState, LoadingBlock, Notice } from '@/components/shared/Feedback';
import { SelectField, TextAreaField, TextField } from '@/components/shared/Field';
import { useToast } from '@/components/shared/Toast';
import { useLogo, useSettings, useUpdateSettings } from '@/hooks/useSettings';
import { PAYMENT_METHODS } from '@/lib/constants';
import { todayISO } from '@/lib/date';
import { errorMessage } from '@/lib/utils';
import { GSTIN_PATTERN } from '@/schemas/clientSchema';
import { fetchAllClientBalances } from '@/services/clientService';
import { DEFAULT_PAYMENT_FILTERS, fetchAllPayments } from '@/services/paymentService';
import { buildFinancialBackup } from '@/services/reportService';
import { changePassword, removeStoredFile, uploadLogo } from '@/services/settingsService';
import { DEFAULT_LEDGER_FILTERS, fetchAllLedger } from '@/services/transactionService';
import type { CompanySettings, PaymentMethod } from '@/types';
import { downloadCsv, downloadJson } from '@/utils/csvExport';
import { buildClientsCsv, buildLedgerDocument, buildPaymentsDocument } from '@/utils/exportDocuments';

type Draft = Pick<
  CompanySettings,
  | 'company_name' | 'address' | 'state_name' | 'state_code' | 'phone' | 'email' | 'gstin' | 'website'
  | 'letterhead_header' | 'footer_text' | 'authorized_signatory' | 'invoice_prefix' | 'default_payment_method'
>;

function toDraft(s: CompanySettings): Draft {
  return {
    company_name: s.company_name, address: s.address ?? '', state_name: s.state_name ?? '', state_code: s.state_code ?? '',
    phone: s.phone ?? '', email: s.email ?? '', gstin: s.gstin ?? '', website: s.website ?? '',
    letterhead_header: s.letterhead_header ?? '', footer_text: s.footer_text ?? '', authorized_signatory: s.authorized_signatory ?? '',
    invoice_prefix: s.invoice_prefix, default_payment_method: s.default_payment_method,
  };
}

function Section({ id, title, description, children }: { id?: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <Panel className="p-5 sm:p-6">
      <h2 id={id} className="scroll-mt-24 text-lg font-semibold text-ink">
        {title}
      </h2>
      {description && <p className="mt-1 text-[15px] text-muted">{description}</p>}
      <div className="mt-5">{children}</div>
    </Panel>
  );
}

export default function Settings() {
  const toast = useToast();
  const { user, signOut } = useAuth();
  const [params] = useSearchParams();
  const settings = useSettings();
  const logo = useLogo(settings.data?.logo_url);
  const update = useUpdateSettings(settings.data?.id);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [dataBusy, setDataBusy] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (settings.data && !draft) setDraft(toDraft(settings.data));
  }, [settings.data, draft]);

  useEffect(() => {
    if (params.get('section') === 'password') document.getElementById('password')?.scrollIntoView();
  }, [params, draft]);

  if (settings.isLoading || (!draft && !settings.error)) return <LoadingBlock label="Loading settings…" />;
  if (settings.error || !draft || !settings.data) return <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />;

  const company = settings.data;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(company));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const gstin = (draft.gstin ?? '').trim().toUpperCase();
    if (!draft.company_name.trim()) return setFormError('Company name is required.');
    if (gstin && !GSTIN_PATTERN.test(gstin)) return setFormError('The GSTIN should look like 07ABCDE1234F1Z5.');
    if (draft.email && !/^\S+@\S+\.\S+$/.test(draft.email.trim())) return setFormError('Enter a valid email address.');
    if (!draft.invoice_prefix.trim()) return setFormError('Invoice prefix is required (for example INV-).');
    const clean = (v: string | null) => (v ?? '').trim() || null;
    try {
      await update.mutateAsync({
        company_name: draft.company_name.trim(),
        address: (draft.address ?? '').replace(/[ \t]+\n/g, '\n').trim() || null,
        state_name: clean(draft.state_name), state_code: clean(draft.state_code), phone: clean(draft.phone), email: clean(draft.email),
        gstin: gstin || null, website: clean(draft.website), letterhead_header: clean(draft.letterhead_header),
        footer_text: clean(draft.footer_text), authorized_signatory: clean(draft.authorized_signatory),
        invoice_prefix: draft.invoice_prefix.trim(), default_payment_method: draft.default_payment_method,
      });
      setDraft(null); // reload from the saved row
      toast.success('Settings saved');
    } catch (error) {
      setFormError(errorMessage(error));
    }
  };

  const onLogoChosen = async (file: File | undefined) => {
    if (!file) return;
    setLogoBusy(true);
    try {
      const previous = company.logo_url;
      const path = await uploadLogo(company.business_id, file);
      await update.mutateAsync({ logo_url: path });
      if (previous) void removeStoredFile(previous);
      toast.success('Logo updated');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLogoBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const removeLogo = async () => {
    if (!company.logo_url) return;
    setLogoBusy(true);
    try {
      const previous = company.logo_url;
      await update.mutateAsync({ logo_url: null });
      void removeStoredFile(previous);
      toast.success('Logo removed');
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setLogoBusy(false);
    }
  };

  /** A one-page sample on the letterhead as currently typed, including unsaved changes. */
  const previewLetterhead = async () => {
    const sample = buildLedgerDocument([], { title: 'TRANSACTION STATEMENT', fileLabel: 'letterhead-preview' });
    sample.rows = [['01-04-2025', 'Sample Auto Parts', 'INV-0001', 'Brake pads', '25,000.00', '10,000.00', '15,000.00', 'Partially paid', '01-05-2025']];
    sample.totals = ['Total', '', '', '', '25,000.00', '10,000.00', '15,000.00', '', ''];
    sample.summary = [
      { label: 'Total transaction amount', value: 25000 },
      { label: 'Total paid', value: 10000 },
      { label: 'Total outstanding', value: 15000, emphasis: true },
    ];
    const pdf = await import('@/utils/pdfExport');
    pdf.downloadPdf(pdf.renderPdf(sample, { ...company, ...draft }, logo.data ?? null), 'letterhead-preview');
  };

  const runData = async (key: string, action: () => Promise<void>) => {
    setDataBusy(key);
    try {
      await action();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDataBusy(null);
    }
  };

  const savePassword = async (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (password.length < 8) return setPasswordError('Use at least 8 characters.');
    if (password !== confirmPassword) return setPasswordError('The two passwords do not match.');
    setPasswordBusy(true);
    try {
      await changePassword(password);
      setPassword('');
      setConfirmPassword('');
      toast.success('Password changed');
    } catch (error) {
      setPasswordError(errorMessage(error));
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <>
      <PageHeader icon={SettingsIcon} title="Settings" subtitle="Company details, PDF letterhead, data and account" />

      <div className="mx-auto max-w-4xl space-y-5">
        <form onSubmit={(e) => void save(e)} noValidate className="space-y-5">
          <Section title="Company profile" description="Shown in the app and at the top of every PDF.">
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="Company name" required value={draft.company_name} onChange={(e) => set('company_name', e.target.value)} wrapperClassName="sm:col-span-2" />
              <TextAreaField label="Address" rows={3} hint="Each line prints as its own line on the letterhead." value={draft.address ?? ''} onChange={(e) => set('address', e.target.value)} wrapperClassName="sm:col-span-2" />
              <TextField label="GSTIN / UIN" className="uppercase" value={draft.gstin ?? ''} onChange={(e) => set('gstin', e.target.value)} />
              <div className="grid grid-cols-[1fr_7rem] gap-3">
                <TextField label="State name" value={draft.state_name ?? ''} onChange={(e) => set('state_name', e.target.value)} />
                <TextField label="State code" inputMode="numeric" maxLength={2} value={draft.state_code ?? ''} onChange={(e) => set('state_code', e.target.value)} />
              </div>
              <TextField label="Phone" inputMode="tel" value={draft.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
              <TextField label="Email" type="email" value={draft.email ?? ''} onChange={(e) => set('email', e.target.value)} />
              <TextField label="Website" value={draft.website ?? ''} onChange={(e) => set('website', e.target.value)} wrapperClassName="sm:col-span-2" />
            </div>
          </Section>

          <Section title="PDF letterhead" description="How statements and reports look when printed or shared.">
            <div className="flex flex-wrap items-center gap-5">
              <div className="flex h-24 w-40 items-center justify-center rounded-xl border border-dashed border-line-strong bg-canvas">
                {logo.data ? <img src={logo.data} alt="Company logo" className="max-h-20 max-w-36 object-contain" /> : <span className="text-sm text-muted">No logo</span>}
              </div>
              <div className="space-y-2">
                <input ref={fileInput} type="file" accept="image/png,image/jpeg" className="sr-only" aria-label="Choose a logo image" onChange={(e) => void onLogoChosen(e.target.files?.[0])} />
                <div className="flex flex-wrap gap-2">
                  <Button icon={ImageUp} loading={logoBusy} onClick={() => fileInput.current?.click()}>
                    {company.logo_url ? 'Replace logo' : 'Upload logo'}
                  </Button>
                  {company.logo_url && (
                    <Button variant="ghost" icon={Trash2} disabled={logoBusy} onClick={() => void removeLogo()}>
                      Remove
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted">PNG or JPG, up to 1 MB. Stored privately.</p>
              </div>
            </div>
            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              <TextField label="Header line" hint="Optional line under the company name, e.g. “Dealers in all kinds of auto spare parts”." value={draft.letterhead_header ?? ''} onChange={(e) => set('letterhead_header', e.target.value)} wrapperClassName="sm:col-span-2" />
              <TextField label="Authorised signatory" hint="Printed under the signature line." value={draft.authorized_signatory ?? ''} onChange={(e) => set('authorized_signatory', e.target.value)} />
              <TextField label="Footer" hint="Printed at the bottom of every page." value={draft.footer_text ?? ''} onChange={(e) => set('footer_text', e.target.value)} />
            </div>
            <Button className="mt-5" icon={Download} onClick={() => void previewLetterhead().catch((error) => toast.error(errorMessage(error)))}>
              Download a sample page
            </Button>
          </Section>

          <Section title="Preferences">
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="Invoice number prefix" hint="New invoices are suggested as prefix + next number, e.g. INV-0042." value={draft.invoice_prefix} onChange={(e) => set('invoice_prefix', e.target.value)} />
              <SelectField label="Default payment method" value={draft.default_payment_method} onChange={(e) => set('default_payment_method', e.target.value as PaymentMethod)}>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </SelectField>
              <TextField label="Currency" value="Indian Rupee (INR), symbol ₹" readOnly hint="Amounts are shown in the Indian format: ₹1,25,000.00" />
              <TextField label="Date format" value="DD-MM-YYYY" readOnly hint={`Today is ${todayISO().split('-').reverse().join('-')} (India time).`} />
            </div>
          </Section>

          {formError && <Notice>{formError}</Notice>}
          <div className="sticky bottom-20 z-20 flex items-center justify-between gap-4 rounded-xl border border-line bg-surface px-5 py-3.5 shadow-panel lg:bottom-4">
            <p className="text-[15px] text-muted">{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</p>
            <div className="flex gap-3">
              {dirty && <Button onClick={() => setDraft(toDraft(company))}>Discard</Button>}
              <Button type="submit" variant="primary" loading={update.isPending && !logoBusy} disabled={!dirty}>
                Save settings
              </Button>
            </div>
          </div>
        </form>

        <Section title="Data management" description="Download your records at any time. CSV files open in Excel.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Button icon={Download} loading={dataBusy === 'clients'} onClick={() => void runData('clients', async () => downloadCsv(buildClientsCsv(await fetchAllClientBalances()), `clients-${todayISO()}`))}>
              Export all clients
            </Button>
            <Button icon={Download} loading={dataBusy === 'transactions'} onClick={() => void runData('transactions', async () => downloadCsv(buildLedgerDocument(await fetchAllLedger(DEFAULT_LEDGER_FILTERS)).csv, `transactions-${todayISO()}`))}>
              Export all transactions
            </Button>
            <Button icon={Download} loading={dataBusy === 'payments'} onClick={() => void runData('payments', async () => downloadCsv(buildPaymentsDocument(await fetchAllPayments({ ...DEFAULT_PAYMENT_FILTERS, includeVoid: true })).csv, `payments-${todayISO()}`))}>
              Export all payments
            </Button>
            <Button variant="primary" icon={Database} loading={dataBusy === 'backup'} onClick={() => void runData('backup', async () => downloadJson(await buildFinancialBackup(), `satyam-ledger-backup-${todayISO()}.json`))}>
              Download financial backup
            </Button>
          </div>
          <p className="mt-3 text-sm text-muted">
            The backup is one file with every client, invoice, line item, payment, allocation, opening balance and audit entry. Keep it somewhere safe; it contains all your business records.
          </p>
        </Section>

        <Section id="password" title="Account" description={user?.email ? `Signed in as ${user.email}` : undefined}>
          <form onSubmit={(e) => void savePassword(e)} noValidate className="space-y-4">
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} hint="At least 8 characters" />
              <TextField label="Repeat new password" type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
            </div>
            {passwordError && <Notice>{passwordError}</Notice>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button type="submit" loading={passwordBusy} disabled={!password}>
                Change password
              </Button>
              <Button variant="ghost" icon={LogOut} onClick={() => void signOut()}>
                Logout
              </Button>
            </div>
          </form>
        </Section>
      </div>
    </>
  );
}
