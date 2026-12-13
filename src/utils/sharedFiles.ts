/** Shared statement PDFs are kept this long, then deleted to save storage. */
export const SHARE_KEEP_DAYS = 30;

/** Reads the upload date from a shared folder name such as "2026-12-13_<uuid>"; null for older, undated folders. */
export function sharedFolderDate(folderName: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})_/.exec(folderName);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}

export function isOlderThan(date: Date, now: Date, days: number): boolean {
  return now.getTime() - date.getTime() > days * 24 * 60 * 60 * 1000;
}
