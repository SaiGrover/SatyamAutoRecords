/**
 * Canonical form of a business name, used to detect duplicates.
 *
 * This mirrors the PostgreSQL function public.normalize_business_name() exactly
 * (tests/db/matching.test.ts checks both against the same inputs). The database
 * is the source of truth; this copy only powers instant feedback in the UI.
 *
 *   "SHARMA AUTO-PARTS"  -> "sharma auto parts"
 *   "R.K. Auto Spare"    -> "rk auto spare"
 *   "Gupta & Sons"       -> "gupta and sons"
 */
export function normalizeClientName(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[.'`‘’´]/g, '')
    .replace(/[-‐-―−_/\\,;:()[\]{}|+*#@!?"“”<>=~^%$]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
