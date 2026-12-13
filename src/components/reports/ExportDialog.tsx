import { FileSpreadsheet, FileText, MessageCircle, Printer, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/shared/Button';
import { Money } from '@/components/shared/DataDisplay';
import { Notice } from '@/components/shared/Feedback';
import { TextAreaField, TextField } from '@/components/shared/Field';
import { Modal } from '@/components/shared/Modal';
import { useToast } from '@/components/shared/Toast';
import { useLogo, useSettings } from '@/hooks/useSettings';
import { errorMessage } from '@/lib/utils';
import { uploadSharedPdf } from '@/services/settingsService';
import { downloadCsv } from '@/utils/csvExport';
import type { ExportDocument } from '@/utils/exportDocuments';
import { buildStatementMessage, buildWhatsAppUrl, canShareFiles, shareFile, toWhatsAppNumber } from '@/utils/whatsapp';

export interface ExportRequest {
  document: ExportDocument;
  /** Present when the export belongs to one client, which enables "Share on WhatsApp". */
  share?: { clientName: string; number: string | null; outstanding: number | null; outstandingLabel?: string };
}

interface Props {
  request: ExportRequest | null;
  onClose: () => void;
}

/**
 * Confirmation screen shown before anything is generated. The record count and
 * totals here are computed from exactly the rows that will be written to the file.
 */
export function ExportDialog({ request, onClose }: Props) {
  const toast = useToast();
  const { user } = useAuth();
  const settings = useSettings();
  const logo = useLogo(settings.data?.logo_url);
  const [busy, setBusy] = useState<'pdf' | 'print' | 'whatsapp' | 'file' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [number, setNumber] = useState('');
  const [message, setMessage] = useState('');
  const [link, setLink] = useState<string | null>(null);

  const document = request?.document ?? null;
  const share = request?.share;

  useEffect(() => {
    setFailure(null);
    setBusy(null);
    setSharing(false);
    setLink(null);
    setNumber(share?.number ?? '');
  }, [request, share?.number]);

  if (!document) return <Modal open={false} onClose={onClose} title="Export">{null}</Modal>;

  const company = settings.data;
  // The PDF library is large, so it is only downloaded when a PDF is actually made.
  const build = async () => {
    if (!company) throw new Error('Company settings are still loading. Try again in a moment.');
    const pdf = await import('@/utils/pdfExport');
    return { pdf, doc: pdf.renderPdf(document, company, logo.data ?? null) };
  };

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void> | void) => {
    setFailure(null);
    setBusy(kind);
    try {
      await action();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  /** Stores the PDF privately, creates a 7-day link and drafts the WhatsApp message. */
  const prepareShare = () =>
    run('whatsapp', async () => {
      if (!company || !share) return;
      const businessId = company.business_id;
      let url = link;
      if (!url) {
        const { pdf, doc } = await build();
        url = await uploadSharedPdf(businessId, pdf.pdfBlob(doc), `${document.fileName}.pdf`);
      }
      setLink(url);
      setMessage(
        buildStatementMessage({
          companyName: company.company_name,
          clientName: share.clientName,
          documentTitle: document.title,
          outstanding: share.outstanding,
          outstandingLabel: share.outstandingLabel,
          recordCount: document.recordCount,
          recordLabel: document.recordLabel,
          link: url,
        }),
      );
      setSharing(true);
    });

  const openWhatsApp = () => {
    const target = toWhatsAppNumber(number);
    if (!target) {
      setFailure('Enter the client’s WhatsApp number with 10 digits (or with the country code).');
      return;
    }
    window.open(buildWhatsAppUrl(target, message), '_blank', 'noopener');
    toast.success('WhatsApp opened with the message typed. Press Send there.');
  };

  const pdfFile = async () => {
    const { pdf, doc } = await build();
    return new File([pdf.pdfBlob(doc)], `${document.fileName}.pdf`, { type: 'application/pdf' });
  };
  const fileSharing = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy !== null}
      size="md"
      title={sharing ? 'Share on WhatsApp' : 'Review before exporting'}
      description={sharing ? `To ${share?.clientName}` : document.title.charAt(0) + document.title.slice(1).toLowerCase()}
    >
      <div className="space-y-5">
        {document.pending !== undefined && (
          <div className="flex items-center justify-between gap-4 rounded-xl bg-accent-soft px-4 py-3.5">
            <p className="text-[15px] font-semibold text-ink">Payment pending{document.clientName ? ` from ${document.clientName}` : ''}</p>
            <Money value={document.pending} className="text-xl font-semibold" />
          </div>
        )}
        <dl className="rounded-xl border border-line">
          {document.clientName && (
            <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
              <dt className="text-[15px] text-muted">Client</dt>
              <dd className="text-right text-[15px] font-medium text-ink">{document.clientName}</dd>
            </div>
          )}
          {document.period && (
            <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
              <dt className="text-[15px] text-muted">Period</dt>
              <dd className="text-right text-[15px] font-medium text-ink">{document.period}</dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
            <dt className="text-[15px] text-muted">Number of records</dt>
            <dd className="tabular text-[15px] font-semibold text-ink">
              {document.recordCount} {document.recordLabel}
            </dd>
          </div>
          {document.summary.map((item, index) => (
            <div key={item.label} className={`flex items-center justify-between gap-4 px-4 py-3 ${index < document.summary.length - 1 ? 'border-b border-line' : ''} ${item.emphasis ? 'bg-canvas' : ''}`}>
              <dt className={`text-[15px] ${item.emphasis ? 'font-semibold text-ink' : 'text-muted'}`}>{item.label}</dt>
              <dd>
                <Money value={item.value} className={item.emphasis ? 'text-lg font-semibold' : 'text-[15px] font-medium'} />
              </dd>
            </div>
          ))}
        </dl>

        {document.recordCount === 0 && <Notice tone="warning">There are no records in this selection, so the file would be empty.</Notice>}
        {failure && <Notice>{failure}</Notice>}

        {!sharing ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Button variant="primary" icon={FileText} loading={busy === 'pdf'} disabled={document.recordCount === 0} onClick={() => run('pdf', async () => {
              const { pdf, doc } = await build();
              pdf.downloadPdf(doc, document.fileName);
            })}>
              Download PDF
            </Button>
            <Button
              icon={Printer}
              loading={busy === 'print'}
              disabled={document.recordCount === 0}
              onClick={() =>
                run('print', async () => {
                  const { pdf, doc } = await build();
                  if (!pdf.printPdf(doc)) throw new Error('The browser blocked the print window. Allow pop-ups for this site, or download the PDF and print it.');
                })
              }
            >
              Print
            </Button>
            <Button icon={FileSpreadsheet} disabled={document.recordCount === 0} onClick={() => downloadCsv(document.csv, document.fileName)}>
              Download CSV (Excel)
            </Button>
            {share && (
              <Button variant="whatsapp" icon={MessageCircle} loading={busy === 'whatsapp'} disabled={document.recordCount === 0} onClick={() => void prepareShare()}>
                Share on WhatsApp
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <TextField
              label="Client’s WhatsApp number"
              inputMode="tel"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              hint={share?.number ? 'Taken from the client’s details. You can change it for this message.' : 'No number is saved for this client. Add one here, or save it in the client’s details.'}
            />
            <TextAreaField
              label="Message"
              rows={9}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              hint="WhatsApp opens with this message typed in the client’s chat. You press Send. The PDF link works for 7 days for anyone who has it."
            />
            <div className="flex flex-wrap justify-end gap-3">
              <Button onClick={() => setSharing(false)}>Back</Button>
              {fileSharing && (
                <Button
                  icon={Share2}
                  loading={busy === 'file'}
                  onClick={() =>
                    run('file', async () => {
                      const file = await pdfFile();
                      if (!canShareFiles(file)) throw new Error('This device cannot share a PDF file directly. Use “Open WhatsApp” instead.');
                      await shareFile(file, message);
                    })
                  }
                >
                  Share PDF file
                </Button>
              )}
              <Button variant="whatsapp" icon={MessageCircle} onClick={openWhatsApp}>
                Open WhatsApp
              </Button>
            </div>
          </div>
        )}

        <p className="text-sm text-muted">
          Generated in your browser on the {company?.company_name ?? 'company'} letterhead{user?.email ? ` by ${user.email}` : ''}. Change the letterhead in Settings.
        </p>
      </div>
    </Modal>
  );
}
