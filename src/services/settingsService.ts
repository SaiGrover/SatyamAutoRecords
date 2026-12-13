import { ASSETS_BUCKET, supabase } from '@/lib/supabase';
import { toAppError } from '@/lib/utils';
import { isOlderThan, SHARE_KEEP_DAYS, sharedFolderDate } from '@/utils/sharedFiles';
import type { CompanySettings, CompanySettingsUpdate } from '@/types';

export async function getSettings(): Promise<CompanySettings> {
  const { data, error } = await supabase.from('company_settings').select('*').limit(1).maybeSingle();
  if (error) throw toAppError(error);
  if (!data) throw new Error('Company settings were not found for this account. Run the database migrations and sign in again.');
  return data;
}

export async function updateSettings(id: string, values: CompanySettingsUpdate): Promise<void> {
  const { error } = await supabase.from('company_settings').update(values).eq('id', id);
  if (error) throw toAppError(error);
}

const LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg' };

/** Uploads the logo to the private bucket under the business's own folder and returns its storage path. */
export async function uploadLogo(businessId: string, file: File): Promise<string> {
  const extension = LOGO_TYPES[file.type];
  if (!extension) throw new Error('The logo must be a PNG or JPG image.');
  if (file.size > 1024 * 1024) throw new Error('The logo must be smaller than 1 MB.');
  const path = `${businessId}/logo-${Date.now()}.${extension}`;
  const { error } = await supabase.storage.from(ASSETS_BUCKET).upload(path, file, { contentType: file.type, upsert: true });
  if (error) throw toAppError(error);
  return path;
}

export async function removeStoredFile(path: string): Promise<void> {
  await supabase.storage.from(ASSETS_BUCKET).remove([path]);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the logo file.'));
    reader.readAsDataURL(blob);
  });
}

/** Downloads the logo through the authenticated client and returns it as a data URL (for <img> and jsPDF). */
export async function getLogoDataUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage.from(ASSETS_BUCKET).download(path);
  if (error || !data) return null;
  return blobToDataUrl(data);
}

const SHARE_LINK_SECONDS = 7 * 24 * 60 * 60;

/**
 * Stores a generated statement PDF privately and returns a signed link that
 * works for 7 days. Only someone holding the link can open the file.
 */
export async function uploadSharedPdf(businessId: string, pdf: Blob, fileName: string): Promise<string> {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '-');
  // The folder name starts with the upload date so the clean-up can tell its age without opening it.
  const path = `${businessId}/shared/${new Date().toISOString().slice(0, 10)}_${crypto.randomUUID()}/${safeName}`;
  const { error } = await supabase.storage.from(ASSETS_BUCKET).upload(path, pdf, { contentType: 'application/pdf' });
  if (error) throw toAppError(error);
  const { data, error: signError } = await supabase.storage.from(ASSETS_BUCKET).createSignedUrl(path, SHARE_LINK_SECONDS, { download: fileName });
  if (signError || !data) throw toAppError(signError ?? { message: 'Could not create a share link.' });
  return data.signedUrl;
}

const CLEANUP_BATCH = 40;

/**
 * Deletes shared statement PDFs older than 30 days. Their links stop working
 * after 7 days, so nothing a client can still open is removed. Works through
 * the Storage API under the owner's own permissions; at most 40 folders per run.
 */
export async function cleanUpSharedPdfs(businessId: string, now: Date = new Date()): Promise<number> {
  const bucket = supabase.storage.from(ASSETS_BUCKET);
  const root = `${businessId}/shared`;
  const { data: folders, error } = await bucket.list(root, { limit: 1000, sortBy: { column: 'name', order: 'asc' } });
  if (error || !folders) return 0;

  const expired: string[] = [];
  let checked = 0;
  for (const folder of folders) {
    if (checked >= CLEANUP_BATCH) break;
    const dated = sharedFolderDate(folder.name);
    if (dated && !isOlderThan(dated, now, SHARE_KEEP_DAYS)) continue; // recent: skip without a request
    checked += 1;
    const { data: files } = await bucket.list(`${root}/${folder.name}`, { limit: 100 });
    for (const file of files ?? []) {
      const created = dated ?? (file.created_at ? new Date(file.created_at) : null);
      if (created && isOlderThan(created, now, SHARE_KEEP_DAYS)) expired.push(`${root}/${folder.name}/${file.name}`);
    }
  }
  if (!expired.length) return 0;
  const { error: removeError } = await bucket.remove(expired);
  return removeError ? 0 : expired.length;
}

export async function changePassword(newPassword: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw toAppError(error);
}
