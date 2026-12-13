import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { invalidateLedger } from '@/lib/queryClient';
import * as transactionService from '@/services/transactionService';
import type { LedgerFilters, NewTransactionInput } from '@/services/transactionService';

export function useLedger(filters: LedgerFilters, page: number, pageSize: number) {
  return useQuery({
    queryKey: ['transactions', 'ledger', filters, page, pageSize],
    queryFn: () => transactionService.listLedger(filters, page, pageSize),
    placeholderData: keepPreviousData,
  });
}

export function useLedgerRow(id: string | null) {
  return useQuery({ queryKey: ['transactions', 'row', id], queryFn: () => transactionService.getLedgerRow(id!), enabled: Boolean(id) });
}

export function useTransactionItems(id: string | null) {
  return useQuery({ queryKey: ['transactions', 'items', id], queryFn: () => transactionService.getTransactionItems(id!), enabled: Boolean(id) });
}

export function useTransactionPayments(id: string | null) {
  return useQuery({ queryKey: ['transactions', 'payments', id], queryFn: () => transactionService.getTransactionPayments(id!), enabled: Boolean(id) });
}

export function usePendingInvoices(clientId: string | null) {
  return useQuery({
    queryKey: ['transactions', 'pending', clientId],
    queryFn: () => transactionService.listPendingInvoices(clientId!),
    enabled: Boolean(clientId),
    staleTime: 0, // balances must be fresh when money is about to be recorded
  });
}

export function useSuggestedInvoiceNumber() {
  return useQuery({ queryKey: ['transactions', 'next-number'], queryFn: transactionService.suggestInvoiceNumber, staleTime: 0, gcTime: 0 });
}

export function useCreateTransaction() {
  return useMutation({
    mutationFn: (input: NewTransactionInput) => transactionService.createTransaction(input),
    onSuccess: () => invalidateLedger(),
  });
}

export function useVoidTransaction() {
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => transactionService.voidTransaction(id, reason),
    onSuccess: () => invalidateLedger(),
  });
}

export function useUpdateTransactionDetails() {
  return useMutation({
    mutationFn: ({ id, ...values }: { id: string; dueDate: string | null; description: string | null; notes: string | null }) =>
      transactionService.updateTransactionDetails(id, values),
    onSuccess: () => invalidateLedger(),
  });
}
