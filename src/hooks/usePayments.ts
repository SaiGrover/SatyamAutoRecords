import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { invalidateLedger } from '@/lib/queryClient';
import * as paymentService from '@/services/paymentService';
import type { NewPaymentInput, PaymentFilters } from '@/services/paymentService';

export function usePaymentList(filters: PaymentFilters, page: number, pageSize: number) {
  return useQuery({
    queryKey: ['payments', 'list', filters, page, pageSize],
    queryFn: () => paymentService.listPayments(filters, page, pageSize),
    placeholderData: keepPreviousData,
  });
}

export function usePayment(id: string | null) {
  return useQuery({ queryKey: ['payments', 'detail', id], queryFn: () => paymentService.getPayment(id!), enabled: Boolean(id) });
}

export function usePaymentAllocations(id: string | null) {
  return useQuery({ queryKey: ['payments', 'allocations', id], queryFn: () => paymentService.getPaymentAllocations(id!), enabled: Boolean(id) });
}

export function useRecordPayment() {
  return useMutation({
    mutationFn: (input: NewPaymentInput) => paymentService.recordPayment(input),
    // Refresh on failure too: an "overpayment" error usually means the balances on screen were stale.
    onSettled: () => invalidateLedger(),
  });
}

export function useVoidPayment() {
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => paymentService.voidPayment(id, reason),
    onSuccess: () => invalidateLedger(),
  });
}
