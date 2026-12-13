import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as settingsService from '@/services/settingsService';
import type { CompanySettingsUpdate } from '@/types';

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: settingsService.getSettings, staleTime: 5 * 60_000 });
}

/** The company logo as a data URL (the bucket is private, so it is downloaded with the session). */
export function useLogo(path: string | null | undefined) {
  return useQuery({
    queryKey: ['settings', 'logo', path],
    queryFn: () => settingsService.getLogoDataUrl(path ?? null),
    enabled: Boolean(path),
    staleTime: Infinity,
  });
}

export function useUpdateSettings(id: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (values: CompanySettingsUpdate) => settingsService.updateSettings(id!, values),
    onSuccess: () => client.invalidateQueries({ queryKey: ['settings'] }),
  });
}
