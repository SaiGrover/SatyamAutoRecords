import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { invalidateLedger } from '@/lib/queryClient';
import type { ClientFormValues } from '@/schemas/clientSchema';
import * as clientService from '@/services/clientService';
import type { ClientListParams } from '@/services/clientService';
import { normalizeClientName } from '@/utils/normalizeClientName';

export function useClientNames() {
  return useQuery({ queryKey: ['clients', 'names'], queryFn: clientService.listClientNames, staleTime: 60_000 });
}

export function useClientList(params: ClientListParams) {
  return useQuery({
    queryKey: ['clients', 'list', params],
    queryFn: () => clientService.listClients(params),
    placeholderData: keepPreviousData,
  });
}

/** Server-side fuzzy search. `query` should already be debounced by the caller. */
export function useClientSearch(query: string, limit = 8) {
  const normalized = normalizeClientName(query);
  return useQuery({
    queryKey: ['clients', 'search', normalized, limit],
    queryFn: () => clientService.searchSimilarClients(query, limit),
    enabled: normalized.length >= 2,
    staleTime: 15_000,
  });
}

export function useClient(id: string | undefined) {
  return useQuery({ queryKey: ['clients', 'detail', id], queryFn: () => clientService.getClient(id!), enabled: Boolean(id) });
}

export function useClientSummary(id: string | undefined) {
  return useQuery({ queryKey: ['clients', 'summary', id], queryFn: () => clientService.getClientSummary(id!), enabled: Boolean(id) });
}

export function useOpeningBalance(clientId: string | undefined) {
  return useQuery({ queryKey: ['clients', 'opening', clientId], queryFn: () => clientService.getOpeningBalance(clientId!), enabled: Boolean(clientId) });
}

export function useCreateClient() {
  return useMutation({
    mutationFn: ({ values, confirmDistinct }: { values: ClientFormValues; confirmDistinct: boolean }) =>
      clientService.createClient(values, { confirmDistinct }),
    onSuccess: () => invalidateLedger(),
  });
}

export function useUpdateClient(id: string) {
  return useMutation({
    mutationFn: (values: ClientFormValues) => clientService.updateClient(id, values),
    onSuccess: () => invalidateLedger(),
  });
}

export function useSetClientActive(id: string) {
  return useMutation({
    mutationFn: (isActive: boolean) => clientService.setClientActive(id, isActive),
    onSuccess: () => invalidateLedger(),
  });
}

export function useSetOpeningBalance(clientId: string) {
  return useMutation({
    mutationFn: (input: { amount: number; effectiveDate: string; notes: string | null }) =>
      clientService.setOpeningBalance(clientId, input.amount, input.effectiveDate, input.notes),
    onSuccess: () => invalidateLedger(),
  });
}
