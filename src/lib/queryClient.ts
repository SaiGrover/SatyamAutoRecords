import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
    // Financial writes are never retried automatically: the user decides.
    mutations: { retry: false },
  },
});

/**
 * Every money movement changes several derived views at once (invoice balances,
 * client totals, receipts), so after a write we refresh all ledger data rather
 * than guess which caches are affected.
 */
export const LEDGER_KEYS = ['clients', 'transactions', 'payments', 'reports'] as const;

export function invalidateLedger() {
  return Promise.all(LEDGER_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}
